import type { SupabaseClient } from "@supabase/supabase-js";
import { esiEmployerOf, esiWagesOf } from "./payroll";

// ESI contribution statement (docs/ESI.md): for each month, everyone on the approved payroll who is covered by ESI, with their ESIC number, the days and
// wages of the month, the employee's 0.75% and the employer's 3.25%, and what has been remitted. For one project (what a client asks for) or all projects
// (the monthly contribution is filed for the company). Covered = the payroll worked out an ESI share for them (monthly pay of ₹21,000 or less).
// Server only; Admin (payroll is Admin only).
export type EsiRow = { ipNo: string; empNo: string; name: string; project: string; kind: string; days: number; wages: number; emp: number; er: number; total: number; borne: "Employee" | "Company"; lastDay: string };
export type EsiMonth = { month: string; rows: EsiRow[]; wages: number; emp: number; er: number; total: number; payments: { project: string; amount: number; paid_on: string; challan_no: string }[] };
export type EsiInput = { projectName: string | null; months: EsiMonth[]; code: string };
const n = (x: unknown) => Number(x) || 0;

export async function esiData(sb: SupabaseClient, months: string[], projectId: string | null): Promise<EsiMonth[]> {
  const firsts = months.map((m) => `${m}-01`);
  let rq = sb.from("payroll_runs").select("id, project_id, pay_month").eq("status", "approved").in("pay_month", firsts); if (projectId) rq = rq.eq("project_id", projectId);
  const { data: runs } = await rq; const runList = (runs || []) as { id: string; project_id: string; pay_month: string }[];
  const { data: projs } = await sb.from("projects").select("id, name"); const pName = (id: string) => ((projs || []) as { id: string; name: string }[]).find((p) => p.id === id)?.name ?? "";
  const lines: any[] = [];   // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; i < runList.length; i += 50) { const { data } = await sb.from("payroll_lines").select("run_id, employee_id, kind, gross, paid_days, pf_emp, pf_er, pf_admin, esi_emp, esi_er, pt, items, snapshot").in("run_id", runList.slice(i, i + 50).map((r) => r.id)); lines.push(...(data || [])); }
  const ids = [...new Set(lines.map((l) => l.employee_id))]; const emp: Record<string, { esic_no: string; emp_no: string; left_on: string | null }> = {};
  for (let i = 0; i < ids.length; i += 150) { const { data } = await sb.from("employees").select("id, esic_no, emp_no, left_on").in("id", ids.slice(i, i + 150)); (data || []).forEach((e: any) => { emp[e.id] = { esic_no: e.esic_no ?? "", emp_no: e.emp_no ?? "", left_on: e.left_on ?? null }; }); }   // eslint-disable-line @typescript-eslint/no-explicit-any
  let sq = sb.from("statutory_payments").select("project_id, pay_month, amount, paid_on, challan_no").eq("kind", "esi").is("voided_at", null).in("pay_month", firsts); if (projectId) sq = sq.eq("project_id", projectId);
  const { data: st } = await sq;
  return months.map((m) => {
    const rs = runList.filter((r) => String(r.pay_month).slice(0, 7) === m);
    const rows: EsiRow[] = lines.filter((l) => rs.some((r) => r.id === l.run_id) && (n(l.esi_emp) > 0 || n(l.esi_er) > 0)).map((l) => {
      const run = rs.find((r) => r.id === l.run_id)!; const e = emp[l.employee_id]; const w = esiWagesOf(l); const er = esiEmployerOf({ ...l, pf_emp: n(l.pf_emp), pf_er: n(l.pf_er), pf_admin: n(l.pf_admin), esi_emp: n(l.esi_emp), esi_er: n(l.esi_er), pt: n(l.pt) });
      const left = e?.left_on && String(e.left_on).slice(0, 7) === m ? String(e.left_on) : "";
      return { ipNo: e?.esic_no ?? "", empNo: String(l.snapshot?.emp_no || e?.emp_no || ""), name: String(l.snapshot?.name ?? ""), project: pName(run.project_id), kind: l.kind === "daily" ? "Daily wage" : "Monthly",
        days: n(l.paid_days), wages: Math.round((w.wages + w.overtime) * 100) / 100, emp: n(l.esi_emp), er, total: n(l.esi_emp) + er, borne: (l.kind === "daily" ? "Company" : "Employee") as EsiRow["borne"], lastDay: left };   // daily wage: the company pays the employee's share too
    }).sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name));
    const sum = (k: "wages" | "emp" | "er" | "total") => Math.round(rows.reduce((s, r) => s + r[k], 0) * 100) / 100;
    const pays = ((st || []) as any[]).filter((s) => String(s.pay_month).slice(0, 7) === m).map((s) => ({ project: pName(s.project_id), amount: n(s.amount), paid_on: s.paid_on, challan_no: s.challan_no ?? "" }));   // eslint-disable-line @typescript-eslint/no-explicit-any
    return { month: m, rows, wages: sum("wages"), emp: sum("emp"), er: sum("er"), total: sum("total"), payments: pays };
  });
}
