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
/** A run's lines as their slips show them */
export async function slipsWithCompanyPt<L extends SlipLike & { employee_id: string }>(db: SupabaseClient, run: { project_id: string; pay_month: string }, lines: L[]): Promise<L[]> {
  const co = await companyPtFor(db, run.project_id, run.pay_month); if (!Object.keys(co).length) return lines;
  return lines.map((l) => showCompanyPt(l, co[l.employee_id] ?? 0));
}
/** The net pay a slip shows (after every deduction, PT the company paid included); the line's own net stays what was actually paid */
export const slipNet = (l: { net: number; company_pt?: number }) => r2(Number(l.net) - Number(l.company_pt || 0));
