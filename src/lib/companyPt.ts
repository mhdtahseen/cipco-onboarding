import type { SupabaseClient } from "@supabase/supabase-js";

// PT the company paid for someone without taking it from their wages (payroll_pt_company, 2026-12-pt-company.sql: October 2026).
// Their salary slip shows Professional tax as a deduction (as the law expects) on the wages they earned, so the slab matches the PT statement; the net pay
// after it is shown, then a line that the company paid that PT on their behalf and the amount actually paid (the line's net, as paid by the bank).
// Only what is shown changes: the approved payroll line, its net (what was paid), its PT figure and the PT totals stay as they are.
type Item = { kind: "earning" | "deduction"; label: string; amount: number; note?: string; advance_id?: string };
type SlipLike = { kind: string; items: Item[]; gross: number; deductions: number; company_pt?: number };
const r2 = (n: number) => Math.round(n * 100) / 100;

export function showCompanyPt<L extends SlipLike>(l: L, amount: number): L {
  const a = r2(Number(amount) || 0); if (a <= 0) return l;
  const items = l.items.map((i) => ({ ...i }));
  const pt = items.find((i) => i.kind === "deduction" && /^Professional tax/i.test(i.label));
  if (pt) pt.amount = r2(Number(pt.amount) + a); else items.push({ kind: "deduction", label: "Professional tax", amount: a });
  return { ...l, items, deductions: r2(Number(l.deductions) + a), company_pt: a };
}

/** PT paid by the company for each person on a project's payroll month (empty before the table exists) */
export async function companyPtFor(db: SupabaseClient, projectId: string, payMonth: string): Promise<Record<string, number>> {
  const { data, error } = await db.from("payroll_pt_company").select("employee_id, amount").eq("project_id", projectId).eq("pay_month", `${String(payMonth).slice(0, 7)}-01`);
  if (error) return {};
  const out: Record<string, number> = {}; ((data || []) as { employee_id: string; amount: number }[]).forEach((x) => { out[x.employee_id] = (out[x.employee_id] || 0) + Number(x.amount); });
  return out;
}
/** Lines whose snapshot has no employee number (approved before the person was numbered) take today's number from the employee record. Display only. */
export async function fillEmpNo<L extends { employee_id: string; snapshot?: any }>(db: SupabaseClient, lines: L[]): Promise<L[]> {
  const ids = [...new Set(lines.filter((l) => !l.snapshot?.emp_no).map((l) => l.employee_id))]; if (!ids.length) return lines;
  const no: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 150) { const { data } = await db.from("employees").select("id, emp_no").in("id", ids.slice(i, i + 150)); ((data || []) as { id: string; emp_no: string | null }[]).forEach((e) => { if (e.emp_no) no[e.id] = e.emp_no; }); }
  return lines.map((l) => (!l.snapshot?.emp_no && no[l.employee_id] ? { ...l, snapshot: { ...(l.snapshot || {}), emp_no: no[l.employee_id] } } : l));
}
/** A run's lines as their slips show them: the employee number filled in, and PT the company paid shown as a deduction */
export async function slipsWithCompanyPt<L extends SlipLike & { employee_id: string; snapshot?: any }>(db: SupabaseClient, run: { project_id: string; pay_month: string }, lines: L[]): Promise<L[]> {
  const [co, filled] = await Promise.all([companyPtFor(db, run.project_id, run.pay_month), fillEmpNo(db, lines)]);
  return Object.keys(co).length ? filled.map((l) => showCompanyPt(l, co[l.employee_id] ?? 0)) : filled;
}
/** The net pay a slip shows (after every deduction, PT the company paid included); the line's own net stays what was actually paid */
export const slipNet = (l: { net: number; company_pt?: number }) => r2(Number(l.net) - Number(l.company_pt || 0));
