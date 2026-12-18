import type { SupabaseClient } from "@supabase/supabase-js";

// PT the company paid for someone without taking it from their wages (payroll_pt_company, 2026-12-pt-company.sql: October 2026).
// Their salary slip shows no deduction for it: the earnings, deductions and net pay are exactly the approved payroll line (the net is what the bank paid),
// and one line under the net pay says "Professional tax ₹… paid by the company on the employee's behalf". (Until 18 Dec 2026 the slip showed the PT as a
// deduction and a lower net, with the amount paid beside the note; the net then did not match the October payroll.)
// The PT statement still lists that PT per person. Nothing stored changes: the approved line, its net, its PT figure and the PT totals stay as they are.
type Item = { kind: "earning" | "deduction"; label: string; amount: number; note?: string; advance_id?: string };
type SlipLike = { kind: string; items: Item[]; gross: number; deductions: number; company_pt?: number };
const r2 = (n: number) => Math.round(n * 100) / 100;

export function showCompanyPt<L extends SlipLike>(l: L, amount: number): L {
  const a = r2(Number(amount) || 0); if (a <= 0) return l;
  return { ...l, company_pt: a };   // only the note under the net pay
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
/** A run's lines as their slips show them: the employee number filled in, and PT the company paid noted under the net pay */
export async function slipsWithCompanyPt<L extends SlipLike & { employee_id: string; snapshot?: any }>(db: SupabaseClient, run: { project_id: string; pay_month: string }, lines: L[]): Promise<L[]> {
  const [co, filled] = await Promise.all([companyPtFor(db, run.project_id, run.pay_month), fillEmpNo(db, lines)]);
  return Object.keys(co).length ? filled.map((l) => showCompanyPt(l, co[l.employee_id] ?? 0)) : filled;
}
/** The net pay a slip shows: the line's own net, what was actually paid */
export const slipNet = (l: { net: number; company_pt?: number }) => r2(Number(l.net));
