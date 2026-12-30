import type { SupabaseClient } from "@supabase/supabase-js";

// Professional Tax statement (Maharashtra): who was on the approved payroll each month, what they earned in the month, their slab and the PT
// (deducted from them, or paid by the company: payroll_pt_company, 2026-12-pt-company.sql). For all projects (the PTRC return is filed for the company)
// or one project (what a client asks for). Server only; Admin (payroll is Admin only).

export type PtRow = { empNo: string; name: string; project: string; gender: string; kind: string; earned: number; slab: string; deducted: number; company: number; total: number };
export type PtSlab = { key: string; label: string; rate: string; count: number; tax: number };
export type PtMonth = { month: string; rows: PtRow[]; slabs: PtSlab[]; deducted: number; company: number; total: number; payments: { project: string; amount: number; paid_on: string; challan_no: string }[] };
export type PtInput = { projectName: string | null; months: PtMonth[]; ptrc: string };

// the wage items of a payroll line: what was earned for the days themselves (PT is on this, not on one-off additions or reimbursements)
const WAGE_ITEM = /^(Basic salary|Basic pay|Dearness allowance|Advance bonus|Leave wages|Holiday wages|House rent allowance|Special allowance|Daily wages|Arrears )/;
const n = (x: unknown) => Number(x) || 0;

/** The slab a month's earnings fall in (Maharashtra). February's ₹300 applies to the ₹200 slab. */
export function slabOf(earned: number, gender: string, month: string): { key: string; label: string; rate: number } {
  const feb = month.slice(5, 7) === "02"; const top = feb ? 300 : 200;
  if (gender === "Female") return earned > 25000 ? { key: "f_25k", label: "Women, above ₹25,000", rate: top } : { key: "f_nil", label: "Women, up to ₹25,000", rate: 0 };
  if (earned <= 7500) return { key: "m_7500", label: "Men, up to ₹7,500", rate: 0 };
  if (earned <= 10000) return { key: "m_10k", label: "Men, ₹7,501 to ₹10,000", rate: 175 };
  return { key: "m_top", label: "Men, above ₹10,000", rate: top };
}
const SLAB_ORDER = ["m_7500", "m_10k", "m_top", "f_nil", "f_25k"];
const SLAB_LABEL: Record<string, string> = { m_7500: "Men, up to ₹7,500", m_10k: "Men, ₹7,501 to ₹10,000", m_top: "Men, above ₹10,000", f_nil: "Women, up to ₹25,000", f_25k: "Women, above ₹25,000" };

/** Months from..to (YYYY-MM), inclusive, at most 12 */
export function monthRange(from: string, to: string): string[] {
  const out: string[] = []; let [y, m] = from.split("-").map(Number); const [ty, tm] = to.split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 12) { out.push(`${y}-${String(m).padStart(2, "0")}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

export async function ptData(sb: SupabaseClient, months: string[], projectId: string | null): Promise<PtMonth[]> {
  const firsts = months.map((m) => `${m}-01`);
  let rq = sb.from("payroll_runs").select("id, project_id, pay_month").eq("status", "approved").in("pay_month", firsts); if (projectId) rq = rq.eq("project_id", projectId);
  const { data: runs } = await rq; const runList = (runs || []) as { id: string; project_id: string; pay_month: string }[];
  const { data: projs } = await sb.from("projects").select("id, name"); const pName = (id: string) => ((projs || []) as { id: string; name: string }[]).find((p) => p.id === id)?.name ?? "";
  const lines: any[] = [];
  for (let i = 0; i < runList.length; i += 50) { const { data } = await sb.from("payroll_lines").select("run_id, employee_id, kind, gross, pt, items, snapshot").in("run_id", runList.slice(i, i + 50).map((r) => r.id)); lines.push(...(data || [])); }
  const ids = [...new Set(lines.map((l) => l.employee_id))]; const gender: Record<string, string> = {}; const empNo: Record<string, string> = {};
  for (let i = 0; i < ids.length; i += 150) { const { data } = await sb.from("employees").select("id, gender, emp_no").in("id", ids.slice(i, i + 150)); (data || []).forEach((e: any) => { gender[e.id] = e.gender ?? ""; empNo[e.id] = e.emp_no ?? ""; }); }
  let cq = sb.from("payroll_pt_company").select("project_id, pay_month, employee_id, amount").in("pay_month", firsts); if (projectId) cq = cq.eq("project_id", projectId);
  const { data: co } = await cq; const company = (co || []) as { project_id: string; pay_month: string; employee_id: string; amount: number }[];
  let sq = sb.from("statutory_payments").select("project_id, pay_month, amount, paid_on, challan_no").eq("kind", "pt").is("voided_at", null).in("pay_month", firsts); if (projectId) sq = sq.eq("project_id", projectId);
  const { data: st } = await sq;
  return months.map((m) => {
    const rs = runList.filter((r) => String(r.pay_month).slice(0, 7) === m);
    const rows: PtRow[] = lines.filter((l) => rs.some((r) => r.id === l.run_id)).map((l) => {
      const run = rs.find((r) => r.id === l.run_id)!; const g = gender[l.employee_id] ?? "";
      const wages = ((l.items || []) as { kind: string; label: string; amount: number }[]).filter((i) => i.kind === "earning" && WAGE_ITEM.test(i.label)).reduce((s, i) => s + n(i.amount), 0);
      const earned = Math.round(wages || n(l.gross)); const sl = slabOf(earned, g, m);
      const paidByCo = company.filter((c) => c.employee_id === l.employee_id && c.project_id === run.project_id && String(c.pay_month).slice(0, 7) === m).reduce((s, c) => s + n(c.amount), 0);
      return { empNo: String(l.snapshot?.emp_no || empNo[l.employee_id] || ""),   // the number on the slip, or today's (people numbered after the month was approved)
         name: String(l.snapshot?.name ?? ""), project: pName(run.project_id), gender: g || "—", kind: l.kind === "daily" ? "Daily wage" : "Monthly", earned, slab: sl.label, deducted: n(l.pt), company: paidByCo, total: n(l.pt) + paidByCo };
    }).sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name));
    // the return's summary: people and tax per slab, by what they earned
    const slabs: PtSlab[] = SLAB_ORDER.map((k) => {
      const inK = rows.filter((r) => slabOf(r.earned, r.gender === "Female" ? "Female" : "Male", m).key === k);
      const rate = k === "m_7500" || k === "f_nil" ? "Nil" : k === "m_10k" ? "₹175" : m.slice(5, 7) === "02" ? "₹300" : "₹200";
      return { key: k, label: SLAB_LABEL[k], rate, count: inK.length, tax: inK.reduce((s, r) => s + r.total, 0) };
    });
    const pays = ((st || []) as any[]).filter((s) => String(s.pay_month).slice(0, 7) === m).map((s) => ({ project: pName(s.project_id), amount: n(s.amount), paid_on: s.paid_on, challan_no: s.challan_no ?? "" }));
    return { month: m, rows, slabs, deducted: rows.reduce((s, r) => s + r.deducted, 0), company: rows.reduce((s, r) => s + r.company, 0), total: rows.reduce((s, r) => s + r.total, 0), payments: pays };
  });
}
