import type { SupabaseClient } from "@supabase/supabase-js";
import { bankFor, type EmpBank } from "./payee";
import { BONUS_IN_SALARY_FROM, BONUS_RATE, type SalaryBonus } from "./bonus";

// Server only: the statutory bonus lines (2026-12-bonus.sql) of some wage months, with what Form C and the payment statement print about each person
// (docs/BONUS.md). For one project, or all projects.
export type BonusRow = {
  id: string; project_id: string; project: string; employee_id: string; wage_month: string; paid_days: number; basic: number; rate: number; amount: number;
  paid_on: string | null; mode: string | null; reference: string; proof_path: string | null; note: string;
  name: string; emp_no: string; designation: string; father: string; dob: string | null; bank: string; account_no: string; ifsc: string; left_on: string | null;
  via: string | null;   // paid into this employee's account ("pay into another person's account" on the employee, as their salary is)
  with_salary?: string | null;   // YYYY-MM of the payroll run whose salary carried this bonus (from December 2026 wages; no separate transfer, no proof of its own)
};
const n = (x: unknown) => Number(x) || 0;

/** The live (not voided) bonus lines whose wage month is in `months` (YYYY-MM), oldest month first, then by employee number */
export async function bonusRows(sb: SupabaseClient, months: string[], projectId: string | null): Promise<{ rows: BonusRow[]; missingTable: boolean }> {
  if (!months.length) return { rows: [], missingTable: false };
  let q = sb.from("bonus_payments").select("*").is("voided_at", null).in("wage_month", months.map((m) => `${m.slice(0, 7)}-01`)); if (projectId) q = q.eq("project_id", projectId);
  const { data, error } = await q; if (error) return { rows: [], missingTable: /bonus_payments|schema cache|does not exist/i.test(error.message) };
  const recs = (data || []) as any[];   // eslint-disable-line @typescript-eslint/no-explicit-any
  // the bonus paid with the salary (snapshot.bonus on approved payroll lines, from BONUS_IN_SALARY_FROM): the run of the wage month or a later one.
  // Paid when the salary is: the date, mode and reference are the salary payment's, and its proof is the salary payment proof.
  const want = new Set(months.map((m) => m.slice(0, 7))), first = [...want].sort()[0];
  if ([...want].some((m) => m >= BONUS_IN_SALARY_FROM)) {
    let rq = sb.from("payroll_runs").select("id, project_id, pay_month").eq("status", "approved").gte("pay_month", `${first}-01`); if (projectId) rq = rq.eq("project_id", projectId);
    const { data: runs } = await rq; const rl = (runs || []) as { id: string; project_id: string; pay_month: string }[];
    for (let i = 0; i < rl.length; i += 20) {
      const part = rl.slice(i, i + 20).map((r) => r.id);
      const { data: ls } = await sb.from("payroll_lines").select("id, run_id, employee_id, net, pay_mode, snapshot").in("run_id", part).not("snapshot->bonus", "is", null);
      const lines = ((ls || []) as any[]).filter((l) => Array.isArray(l.snapshot?.bonus) && l.snapshot.bonus.some((b: SalaryBonus) => want.has(b.wage_month))); if (!lines.length) continue;   // eslint-disable-line @typescript-eslint/no-explicit-any
      const { data: ps } = await sb.from("payroll_payments").select("line_id, amount, mode, paid_on, reference").in("line_id", lines.map((l) => l.id)).is("voided_at", null).order("paid_on");
      for (const l of lines) { const run = rl.find((r) => r.id === l.run_id)!; const pays = ((ps || []) as any[]).filter((p) => p.line_id === l.id); const last = pays[pays.length - 1];   // eslint-disable-line @typescript-eslint/no-explicit-any
        const paid = pays.reduce((s, p) => s + n(p.amount), 0) + 0.5 >= n(l.net);   // paid once the whole salary is
        for (const b of l.snapshot.bonus as SalaryBonus[]) if (want.has(b.wage_month)) recs.push({ id: `salary:${l.id}:${b.wage_month}`, project_id: run.project_id, employee_id: l.employee_id, wage_month: `${b.wage_month}-01`, paid_days: b.paid_days, basic: b.basic, rate: BONUS_RATE, amount: b.amount,
          paid_on: paid ? last?.paid_on ?? null : null, mode: paid ? last?.mode ?? l.pay_mode ?? null : null, reference: paid ? last?.reference ?? "" : "", proof_path: null, note: "", with_salary: String(run.pay_month).slice(0, 7) }); }
    }
  }
  const ids = [...new Set(recs.map((r) => r.employee_id))]; const emp: Record<string, any> = {};   // eslint-disable-line @typescript-eslint/no-explicit-any
  for (let i = 0; i < ids.length; i += 150) { const { data: es } = await sb.from("employees").select("id, full_name, emp_no, designation, father_spouse_name, dob, bank_name, bank_branch, account_no, ifsc, left_on, pay_to_employee_id").in("id", ids.slice(i, i + 150)); (es || []).forEach((e: any) => { emp[e.id] = e; }); }   // eslint-disable-line @typescript-eslint/no-explicit-any
  // the bonus goes where their salary goes: their own account, or the account of the employee they are linked to (src/lib/payee.ts)
  const tIds = [...new Set(Object.values(emp).map((e: any) => e.pay_to_employee_id).filter((t: string | null) => t && !emp[t]))] as string[];   // eslint-disable-line @typescript-eslint/no-explicit-any
  if (tIds.length) { const { data: ts } = await sb.from("employees").select("id, full_name, emp_no, designation, father_spouse_name, dob, bank_name, bank_branch, account_no, ifsc, left_on").in("id", tIds); (ts || []).forEach((e: any) => { emp[e.id] = emp[e.id] ?? e; }); }   // eslint-disable-line @typescript-eslint/no-explicit-any
  const pool = Object.values(emp) as EmpBank[];
  const { data: projs } = await sb.from("projects").select("id, name"); const pName = (id: string) => ((projs || []) as { id: string; name: string }[]).find((p) => p.id === id)?.name ?? "";
  const rows = recs.map((r): BonusRow => { const e = emp[r.employee_id] ?? {}; const b = bankFor(r.employee_id, null, pool);
    return { id: r.id, project_id: r.project_id, project: pName(r.project_id), employee_id: r.employee_id, wage_month: String(r.wage_month).slice(0, 7), paid_days: n(r.paid_days), basic: n(r.basic), rate: n(r.rate), amount: n(r.amount),
      paid_on: r.paid_on ?? null, mode: r.mode ?? null, reference: r.reference ?? "", proof_path: r.proof_path ?? null, note: r.note ?? "",
      name: e.full_name ?? "", emp_no: e.emp_no ?? "", designation: e.designation ?? "", father: e.father_spouse_name ?? "", dob: e.dob ?? null, bank: b.bank, account_no: b.account, ifsc: b.ifsc, left_on: e.left_on ?? null, via: b.via ?? null, with_salary: r.with_salary ?? null }; });
  rows.sort((a, b) => a.wage_month.localeCompare(b.wage_month) || a.emp_no.localeCompare(b.emp_no, undefined, { numeric: true }) || a.name.localeCompare(b.name));
  return { rows, missingTable: false };
}

/** What to transfer to whom: the unpaid lines (or all of them) added up per person, with the account on file */
export type PayTo = { employee_id: string; name: string; emp_no: string; months: string[]; amount: number; bank: string; account_no: string; ifsc: string; via: string | null; paid: boolean; left_on: string | null };
export function payTo(rows: BonusRow[], onlyUnpaid: boolean): PayTo[] {
  const out = new Map<string, PayTo>();
  for (const r of rows.filter((x) => !x.with_salary && (!onlyUnpaid || !x.paid_on))) {   // a bonus paid with the salary is not a transfer of its own
    const p = out.get(r.employee_id) ?? { employee_id: r.employee_id, name: r.name, emp_no: r.emp_no, months: [], amount: 0, bank: r.bank, account_no: r.account_no, ifsc: r.ifsc, via: r.via, paid: true, left_on: r.left_on };
    p.months.push(r.wage_month); p.amount += r.amount; p.paid = p.paid && !!r.paid_on; out.set(r.employee_id, p);
  }
  return [...out.values()].sort((a, b) => a.emp_no.localeCompare(b.emp_no, undefined, { numeric: true }) || a.name.localeCompare(b.name));
}
