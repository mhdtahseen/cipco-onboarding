"use client";
import { showCompanyPt } from "./companyPt";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase/client";
import { addMonth, isOnCall, monthEnd, monthStart, revisionArrears, OT_DEFAULT, type Visit, type LeaveCover, type OtInput, type OtPolicy, type Adjustment, type DayStatus, type OwedAdvance, type PastLine, type PayEmp, type RevArrear, type Revision } from "./payroll";
import { BONUS_IN_SALARY_FROM, bonusInput, fyStart, type BonusInput, type BPast, type BRecord } from "./bonus";

export type Run = { id: string; project_id: string; pay_month: string; status: "draft" | "approved"; note: string; approved_by: string | null; approved_at: string | null };
export type Line = { id: string; run_id: string; employee_id: string; project_id: string; kind: "salaried" | "daily"; days_in_month: number; paid_days: number; lop_days: number; gross: number; deductions: number; net: number; pf_emp: number; pf_er: number; pf_admin: number; esi_emp: number; esi_er: number; pt: number; er_total: number; pay_mode: string; items: { kind: "earning" | "deduction"; label: string; amount: number; advance_id?: string; note?: string }[]; snapshot: Record<string, any>; held: boolean; hold_reason: string };
export type Payment = { id: string; line_id: string; run_id: string; employee_id: string; project_id: string; amount: number; mode: string; paid_on: string; reference: string; voided_at: string | null };
export type AdjRow = Adjustment & { employee_id: string; pay_month: string; project_id: string; voided_at: string | null };
export type AdvanceRow = { id: string; employee_id: string; project_id: string; amount: number; given_on: string; instalment: number; note: string; voided_at: string | null; proof_path?: string | null };
export type StatPay = { id: string; project_id: string; pay_month: string; kind: "pf" | "esi" | "pt" | "tds" | "other"; amount: number; paid_on: string; challan_no: string; note: string; voided_at: string | null; proof_path?: string | null };
const num = <T extends Record<string, any>>(o: T, keys: string[]): T => { const c: Record<string, any> = { ...o }; keys.forEach((k) => { if (c[k] !== null && c[k] !== undefined) c[k] = Number(c[k]); }); return c as T; };

export type PayData = { emps: PayEmp[]; att: Record<string, Record<string, DayStatus>>; leave: Record<string, LeaveCover>; leaveBal: Record<string, number>;
  ot: { policy: OtPolicy; holidays: string[]; offdayOt: Record<string, string[]>; hours: Record<string, Record<string, number>>; pendingHours: Record<string, Record<string, number>> }; revs: Record<string, Revision[]>; revArr: Record<string, RevArrear[]>; adjs: AdjRow[]; advances: AdvanceRow[]; recovered: Record<string, number>; run: Run | null; lines: Line[]; payments: Payment[]; stat: StatPay[]; names: Record<string, string>; ptCompany: number;
  bonusIn?: Record<string, BonusInput> };   // each person's standing for the statutory bonus paid with the salary (docs/BONUS.md)

// Everything the payroll screens need for one project and month: the people, their attendance (this month and the previous month's tail),
// salary history, adjustments, advances, the saved run with its lines and payments, and statutory remittances.
// A plain function so a screen can load several projects (Expected salary, all projects); usePayroll wraps it for one.
export async function fetchPayroll(pid: string, ym: string): Promise<{ d: PayData | null; err: string }> {
    const sb = supabase(); let err = ""; const setErr = (m: string) => { err ||= m; };
    const from = monthStart(addMonth(ym, -2)), to = monthEnd(ym);   // two months back: a final run after leaving late can carry joining arrears from the month before that
    const [emp, runQ, advQ, adjQ, statQ, recQ] = await Promise.all([
      sb.from("employees").select("*").eq("project_id", pid).neq("outcome", "rejected").eq("stage", "onboarded"),   // only people who have been onboarded are paid
      sb.from("payroll_runs").select("*").eq("project_id", pid).eq("pay_month", monthStart(ym)).maybeSingle(),
      sb.from("employee_advances").select("*").eq("project_id", pid).order("given_on", { ascending: false }),
      sb.from("payroll_adjustments").select("*").eq("project_id", pid).eq("pay_month", monthStart(ym)).is("voided_at", null),
      sb.from("statutory_payments").select("*").eq("project_id", pid).order("paid_on", { ascending: false }),
      sb.from("advance_recoveries").select("advance_id,amount,employee_advances!inner(project_id)").eq("employee_advances.project_id", pid),   // this project only (it used to fetch every recovery ever made)
    ]);
    const bad = emp.error || runQ.error || advQ.error || adjQ.error || statQ.error || recQ.error; if (bad) return { d: null, err: bad.message + " — has the accountability SQL migration been run?" };
    let emps = (emp.data || []) as PayEmp[];
    // Professional tax the company pays itself this month (2026-12-pt-company.sql; none before it is run)
    const ptc = await sb.from("payroll_pt_company").select("employee_id, amount").eq("project_id", pid).eq("pay_month", monthStart(ym));
    const ptRows = (ptc.error ? [] : ptc.data || []) as { employee_id: string; amount: number }[];
    const ptCompany = ptRows.reduce((s, r) => s + Number(r.amount), 0);
    // attendance on this project over the window (this month and last month's tail), in pages of 1000
    const rows: { employee_id: string; work_date: string; status: DayStatus }[] = [];
    for (let f = 0; ; f += 1000) { const { data, error } = await sb.from("attendance").select("employee_id, work_date, status").eq("project_id", pid).gte("work_date", from).lte("work_date", to).order("work_date").range(f, f + 999); if (error) { setErr(error.message); break; } rows.push(...((data || []) as typeof rows)); if (!data || data.length < 1000) break; }
    const have = new Set(emps.map((e) => e.id)); const extra = [...new Set(rows.map((r) => r.employee_id))].filter((i) => !have.has(i));   // people who worked here but have since moved project
    // on-call people (2026-12-on-call.sql; nothing before it is run): their visits to this project. Someone with a visit in the window is paid here even when
    // nothing is marked yet and they have gone again (no posting between visits). Visit pay already handed over for this month is deducted on their line.
    const vq = await sb.from("employee_visits").select("id, employee_id, from_date, to_date, arrived_on, left_site_on, pay_month, pay_amount, paid_on").eq("project_id", pid).order("from_date");
    type VRow = Visit & { employee_id: string; pay_month: string | null; pay_amount: number | null; paid_on: string | null };
    const visits = (vq.error ? [] : vq.data || []) as VRow[];
    const visiting = [...new Set(visits.filter((v) => v.from_date <= to && (v.to_date ?? to) >= from).map((v) => v.employee_id))].filter((i) => !have.has(i) && !extra.includes(i));
    extra.push(...visiting);
    if (extra.length) { const { data } = await sb.from("employees").select("*").in("id", extra).eq("stage", "onboarded"); emps = [...emps, ...((data || []) as PayEmp[])]; }
    emps = emps.map((e) => (isOnCall(e) ? { ...e, visits: visits.filter((v) => v.employee_id === e.id).map(({ id, from_date, to_date, arrived_on, left_site_on }) => ({ id, from_date, to_date, arrived_on, left_site_on })),
      visitPaid: visits.filter((v) => v.employee_id === e.id && v.pay_amount != null && v.pay_month === monthStart(ym)).map((v) => ({ visit_id: v.id, amount: Number(v.pay_amount), paid_on: v.paid_on!, from_date: v.from_date > monthStart(ym) ? v.from_date : monthStart(ym), to_date: v.to_date })) } : e));
    const att: Record<string, Record<string, DayStatus>> = {}; rows.forEach((r) => { if (r.status) (att[r.employee_id] ??= {})[r.work_date] = r.status; });
    const ids = emps.map((e) => e.id); const revs: Record<string, Revision[]> = {};
    // payroll follows the live revisions; replaced ones (2026-11-salary-revisions.sql) only matter for spotting changes made after a month was approved
    type Hist = { employee_id: string; effective_from: string; salary: any; created_at: string; superseded_at?: string | null };
    const hist: Hist[] = [];
    if (ids.length) { const { data } = await sb.from("salary_history").select("*").in("employee_id", ids); hist.push(...((data || []) as Hist[])); hist.filter((r) => !r.superseded_at).forEach((r) => (revs[r.employee_id] ??= []).push({ effective_from: r.effective_from, salary: r.salary })); }
    const holidayDates: string[] = [];
    // holidays (2026-12-holidays.sql): a day with no work mark that is a holiday, and not the person's weekly off, counts as "holiday" (paid)
    { const hq = await sb.from("holidays").select("on_date, name, project_id").gte("on_date", monthStart(addMonth(ym, -8))).lte("on_date", to).or(`project_id.is.null,project_id.eq.${pid}`);
      const hd = [...new Set(((hq.error ? [] : hq.data) || []).map((h: { on_date: string }) => h.on_date))]; holidayDates.push(...hd);
      const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      if (hd.length) emps.forEach((e) => { const m = (att[e.id] ??= {}); hd.forEach((d) => { if (!m[d] && e.week_off !== DOW[new Date(d + "T00:00:00").getDay()]) m[d] = "holiday"; }); }); }
    // leave (2026-12-leave.sql): the part of each absent / half day that leave covers, and each person's balance at the month end (empty before it is run)
    const leave: Record<string, LeaveCover> = {}; const leaveBal: Record<string, number> = {};
    if (ids.length) {
      const [lq, bq] = await Promise.all([sb.rpc("leave_days", { p_employees: ids, p_from: monthStart(addMonth(ym, -7)), p_to: to }), sb.rpc("leave_balances", { p_employees: ids, p_on: to })]);
      ((lq.error ? [] : lq.data) || []).forEach((r: { employee_id: string; on_date: string; covered: number }) => { if (Number(r.covered) > 0) (leave[r.employee_id] ??= {})[r.on_date] = Number(r.covered); });
      ((bq.error ? [] : bq.data) || []).forEach((r: { employee_id: string; balance: number; eligible: boolean }) => { if (r.eligible) leaveBal[r.employee_id] = Number(r.balance); });
    }
    // overtime (2026-12-overtime.sql): the settings, the weekly offs the Admin decided to pay as OT, extended hours (approved and still pending)
    const ot: PayData["ot"] = { policy: OT_DEFAULT, holidays: holidayDates, offdayOt: {}, hours: {}, pendingHours: {} };
    if (ids.length) {
      const [pq, oq, hq2] = await Promise.all([sb.from("ot_policy").select("holiday_pay, multiplier, day_divisor, hour_divisor").eq("id", 1).maybeSingle(),
        sb.from("offday_work").select("employee_id, work_date, decision").in("employee_id", ids).gte("work_date", from).lte("work_date", to).eq("decision", "ot"),
        sb.rpc("ot_hours", { p_employees: ids, p_from: from, p_to: to })]);
      if (!pq.error && pq.data) ot.policy = { holiday_pay: !!pq.data.holiday_pay, multiplier: Number(pq.data.multiplier), day_divisor: Number(pq.data.day_divisor), hour_divisor: Number(pq.data.hour_divisor) };
      ((oq.error ? [] : oq.data) || []).forEach((r: { employee_id: string; work_date: string }) => (ot.offdayOt[r.employee_id] ??= []).push(r.work_date));
      ((hq2.error ? [] : hq2.data) || []).forEach((r: { employee_id: string; work_date: string; hours: number; status: string }) => { const m = r.status === "approved" ? ot.hours : ot.pendingHours; const x = (m[r.employee_id] ??= {}); x[r.work_date] = (x[r.work_date] || 0) + Number(r.hours); });
    }
    // revision arrears: approved months (up to 6 back) in which this person's salary history changed after the month was approved
    const revArr: Record<string, RevArrear[]> = {};
    const past = await sb.from("payroll_runs").select("id, pay_month, approved_at").eq("project_id", pid).eq("status", "approved").gte("pay_month", monthStart(addMonth(ym, -6))).lt("pay_month", monthStart(ym));
    const pastRuns = (past.data || []) as { id: string; pay_month: string; approved_at: string | null }[];
    if (pastRuns.length && hist.length) {
      const pl = await sb.from("payroll_lines").select("run_id, employee_id, kind, pf_emp, pf_er, pf_admin, esi_emp, esi_er, items, snapshot").in("run_id", pastRuns.map((r) => r.id)).in("employee_id", ids);
      const runOf = new Map(pastRuns.map((r) => [r.id, r]));
      const byEmp: Record<string, (PastLine & { approved_at: string | null })[]> = {};
      ((pl.data || []) as (PastLine & { run_id: string; employee_id: string })[]).forEach((l) => { const r = runOf.get(l.run_id)!; (byEmp[l.employee_id] ??= []).push({ ...num(l, ["pf_emp", "pf_er", "pf_admin", "esi_emp", "esi_er"]), pay_month: r.pay_month, approved_at: r.approved_at }); });
      const want: Record<string, Set<string>> = {};
      for (const [eid, ls] of Object.entries(byEmp)) {
        const hs = hist.filter((h) => h.employee_id === eid);
        for (const l of ls) { const at = l.approved_at ?? ""; if (hs.some((h) => h.created_at > at || (!!h.superseded_at && h.superseded_at > at))) (want[eid] ??= new Set()).add(l.pay_month.slice(0, 7)); }
      }
      const who = Object.keys(want);
      if (who.length) {
        const first = [...who.flatMap((i) => [...want[i]])].sort()[0]; const pFrom = monthStart(addMonth(first, -1));
        if (pFrom < from) for (let f = 0; ; f += 1000) {   // the older attendance those months were paid on
          const { data, error } = await sb.from("attendance").select("employee_id, work_date, status").eq("project_id", pid).in("employee_id", who).gte("work_date", pFrom).lt("work_date", from).order("work_date").range(f, f + 999);
          if (error) { setErr(error.message); break; } ((data || []) as typeof rows).forEach((r) => { if (r.status) (att[r.employee_id] ??= {})[r.work_date] = r.status; }); if (!data || data.length < 1000) break;
        }
        const empOf = new Map(emps.map((e) => [e.id, e]));
        for (const eid of who) { const e = empOf.get(eid); if (!e) continue; const a = revisionArrears(e, att[eid] ?? {}, revs[eid] ?? [], byEmp[eid], want[eid], leave[eid]); if (a.length) revArr[eid] = a; }
      }
    }
    const run = (runQ.data as Run | null) ?? null; let lines: Line[] = [], payments: Payment[] = [];
    if (run) { const [l, p] = await Promise.all([sb.from("payroll_lines").select("*").eq("run_id", run.id), sb.from("payroll_payments").select("*").eq("run_id", run.id).order("paid_on", { ascending: false })]); lines = ((l.data || []) as Line[]).map((x) => num(x, ["paid_days", "lop_days", "gross", "deductions", "net", "pf_emp", "pf_er", "pf_admin", "esi_emp", "esi_er", "pt", "er_total"])); payments = ((p.data || []) as Payment[]).map((x) => num(x, ["amount"])); }
    const recovered: Record<string, number> = {}; ((recQ.data || []) as { advance_id: string; amount: number }[]).forEach((r) => (recovered[r.advance_id] = (recovered[r.advance_id] || 0) + Number(r.amount)));
    const names: Record<string, string> = {}; emps.forEach((e) => (names[e.id] = e.full_name));
    // PT the company paid for someone shows on their slip as a deduction, with the same amount in their earnings (src/lib/companyPt.ts)
    // lines approved before the person was numbered show today's number (display only; the approved line is unchanged)
    { const noOf = new Map(emps.map((e) => [e.id, e.emp_no])); lines = lines.map((l) => (!l.snapshot?.emp_no && noOf.get(l.employee_id) ? { ...l, snapshot: { ...l.snapshot, emp_no: noOf.get(l.employee_id) } } : l)); }
    if (ptRows.length) lines = lines.map((l) => showCompanyPt(l, ptRows.filter((r) => r.employee_id === l.employee_id).reduce((s, r) => s + Number(r.amount), 0)));
    // Statutory bonus with the salary (docs/BONUS.md): from the approved payroll of the accounting year before this run (any project), each person's paid
    // days so far, what bars them, and the wage months still owed. Soft: without the bonus table (2026-12-bonus.sql) nobody gets a bonus on the line.
    let bonusIn: Record<string, BonusInput> | undefined;
    if (ym >= BONUS_IN_SALARY_FROM && emps.length) {
      const ids = emps.map((e) => e.id), fy = fyStart(ym); const past: BPast[] = [], recs: (BRecord & { employee_id: string })[] = [], exits: { employee_id: string; exit_type: string | null; term_cause: string | null }[] = []; let ok = true;
      const { data: runs } = await sb.from("payroll_runs").select("id, pay_month").eq("status", "approved").gte("pay_month", `${fy}-01`).lt("pay_month", monthStart(ym));
      const rl = (runs || []) as { id: string; pay_month: string }[];
      for (let i = 0; i < ids.length && ok; i += 100) { const c = ids.slice(i, i + 100);
        const [l, r, x] = await Promise.all([
          rl.length ? sb.from("payroll_lines").select("run_id, employee_id, kind, paid_days, days_in_month, items, snapshot").in("run_id", rl.map((q) => q.id)).in("employee_id", c) : Promise.resolve({ data: [], error: null }),
          sb.from("bonus_payments").select("employee_id, wage_month").in("employee_id", c).is("voided_at", null).gte("wage_month", `${fy}-01`),
          sb.from("employee_exits").select("employee_id, exit_type, term_cause, status").in("employee_id", c).neq("status", "cancelled")]);
        if (r.error) { ok = false; break; }
        ((l.data || []) as any[]).forEach((q) => past.push({ employee_id: q.employee_id, pay_month: String(rl.find((z) => z.id === q.run_id)!.pay_month), kind: q.kind, paid_days: Number(q.paid_days), days_in_month: Number(q.days_in_month), items: q.items || [], snapshot: q.snapshot }));
        ((r.data || []) as any[]).forEach((q) => recs.push({ employee_id: q.employee_id, wage_month: String(q.wage_month) })); ((x.data || []) as any[]).forEach((q) => exits.push(q));
      }
      if (ok) { bonusIn = {}; for (const e of emps) { const x = exits.find((q) => q.employee_id === e.id);
        bonusIn[e.id] = bonusInput(past.filter((l) => l.employee_id === e.id), { id: e.id, full_name: e.full_name, emp_no: e.emp_no, designation: e.designation, exit_type: x?.exit_type ?? null, exit_cause: x?.term_cause ?? null }, recs.filter((r) => r.employee_id === e.id), ym); } }
    }
    return { d: { bonusIn, emps, att, leave, leaveBal, ot, revs, revArr, adjs: ((adjQ.data || []) as AdjRow[]).map((x) => num(x, ["amount", "days"])), advances: ((advQ.data || []) as AdvanceRow[]).map((x) => num(x, ["amount", "instalment"])), recovered, run, lines, payments, stat: ((statQ.data || []) as StatPay[]).map((x) => num(x, ["amount"])), names, ptCompany }, err };
}

/** What is still owed on each live advance of a person (the recovery in an approved run is already counted). */
export const owedFrom = (d: PayData | null, employeeId: string): OwedAdvance[] => (d?.advances ?? []).filter((a) => a.employee_id === employeeId && !a.voided_at).map((a) => ({ id: a.id, instalment: Number(a.instalment), owed: Number(a.amount) - (d!.recovered[a.id] || 0), note: a.note })).filter((a) => a.owed > 0);

export function usePayroll(pid: string, ym: string) {
  const [d, setD] = useState<PayData | null>(null);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState("");
  const load = useCallback(async () => {
    if (!pid) return; setErr("");
    const r = await fetchPayroll(pid, ym); if (r.d) setD(r.d); setErr(r.err); setLoading(false);
  }, [pid, ym]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  const owedFor = (employeeId: string): OwedAdvance[] => owedFrom(d, employeeId);
  return { d, loading, err, load, owedFor };
}

/** One person's overtime input for computeLine (null before 2026-12-overtime.sql: no overtime) */
export const bonusFor = (d: PayData | null, employeeId: string): BonusInput | null => d?.bonusIn?.[employeeId] ?? null;
export const otFor = (d: PayData | null, employeeId: string): OtInput | null =>
  d?.ot ? { policy: d.ot.policy, holidays: new Set(d.ot.holidays), offdayOt: new Set(d.ot.offdayOt[employeeId] ?? []), hours: d.ot.hours[employeeId] ?? {} } : null;
