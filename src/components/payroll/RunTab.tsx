"use client";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { computeLine, monthEnd, monthName, monthStart, type LineResult, type Adjustment } from "@/lib/payroll";
import { bonusFor, otFor, type usePayroll, type Line } from "@/lib/payrollData";
import SalarySlip from "./SalarySlip";

type P = ReturnType<typeof usePayroll>;
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
const fmtD = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "");

/** Left during the month this line pays for (their last working day is in it): settled with a full and final settlement */
/** "Left this month" or, in a final run, "Left on 25 Dec, after the 20th: their final pay" */
const l0 = (l: Line) => (l.snapshot?.final_for ? `Left on ${new Date(String(l.snapshot.left_on) + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, after the 20th: this is their final pay` : "Left this month");
const leftIn = (l: Line) => { const d = l.snapshot?.left_on as string | null | undefined; const m = (l.snapshot?.month as string | undefined) ?? ""; return !!d && !!m && (d.slice(0, 7) === m || l.snapshot?.final_for === d.slice(0, 7)); };   // or left after the 20th of last month: their final run

export default function RunTab({ P, pid, ym, today, projectName }: { P: P; pid: string; ym: string; today: string; projectName: string }) {
  const { admin } = useRole();   // approving, reopening and the pay-slip links stay with an Admin whatever the level
  const d = P.d!; const run = d.run; const approved = run?.status === "approved";
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [open, setOpen] = useState<string | null>(null);
  const [af, setAf] = useState({ kind: "earning", label: "", amount: "", days: "", reason: "" });
  const exportMenu = useRef<HTMLDetailsElement>(null);
  const note = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 5000); };
  // full and final settlements already paid on the day (Exit tab) for this month: the line is marked paid from them when the payroll is approved (2026-12-fnf-payment.sql)
  type FnfDay = { employee_id: string; paid_on: string; pending_amount: number; allocated: number };
  const [fnf, setFnf] = useState<Record<string, FnfDay>>({});
  useEffect(() => { let live = true;
    supabase().from("exit_settlements").select("employee_id, paid_on, pending_amount, allocated, via_payroll").is("voided_at", null).contains("pending_months", [monthStart(ym)])
      .then(({ data, error }) => { if (!live || error) return; const m: Record<string, FnfDay> = {}; ((data || []) as (FnfDay & { via_payroll?: boolean })[]).filter((x) => !x.via_payroll && Number(x.pending_amount) > 0).forEach((x) => { m[x.employee_id] = { ...x, pending_amount: Number(x.pending_amount), allocated: Number(x.allocated) }; }); setFnf(m); });
    return () => { live = false; }; }, [ym, run?.status]);
  const fnfNote = (id: string) => { const f = fnf[id]; if (!f) return null; const day = new Date(f.paid_on + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    return approved ? (f.allocated > 0 ? `F&F paid ₹${inr(f.pending_amount)} on ${day}: this salary is marked paid from it` : `F&F paid ₹${inr(f.pending_amount)} on ${day}: not matched to this salary, check the Pay tab`) : `F&F paid ₹${inr(f.pending_amount)} on ${day}: marked paid on approval`; };

  // the fresh calculation for everyone on the project
  const results = useMemo(() => d.emps.map((e) => ({ e, r: computeLine(e, ym, d.att[e.id] ?? {}, d.revs[e.id] ?? [], d.adjs.filter((a) => a.employee_id === e.id && !a.voided_at) as Adjustment[], approved ? [] : P.owedFor(e.id), d.revArr[e.id] ?? [], d.leave?.[e.id] ?? {}, d.leaveBal?.[e.id] ?? null, otFor(d, e.id), bonusFor(d, e.id)) })), [d, ym, approved]);
  const inRun = results.filter((x) => x.r.treatment === "in_run"); const next = results.filter((x) => x.r.treatment === "next_run"); const noDate = results.filter((x) => x.r.treatment === "no_joining_date");
  const blockers = results.flatMap((x) => x.r.blockers); const warnings = inRun.flatMap((x) => x.r.warnings);
  const fresh = inRun.filter((x) => x.r.line);
  const saved = new Map(d.lines.map((l) => [l.employee_id, l]));
  const sigOf = (net: number, gross: number, items: number) => `${Math.round(net)}|${Math.round(gross)}|${items}`;
  const stale = !approved && !!run && (saved.size !== fresh.length || fresh.some((x) => { const l = saved.get(x.e.id); return !l || sigOf(l.net, l.gross, l.items.length) !== sigOf(x.r.line!.net, x.r.line!.gross, x.r.line!.items.length); }));
  const shown = approved ? d.lines.map((l) => ({ id: l.employee_id, name: l.snapshot.name as string, emp_no: l.snapshot.emp_no as string | null, line: l, flags: [] as string[] })) : fresh.map((x) => ({ id: x.e.id, name: x.e.full_name, emp_no: x.e.emp_no, line: { ...x.r.line!, employee_id: x.e.id } as any, flags: x.r.flags }));
  const sum = (k: "gross" | "deductions" | "net" | "er_total") => shown.reduce((s, x) => s + Number(x.line[k]), 0);

  async function calculate() {
    if (blockers.length) { setErr("Fix what blocks the payroll first (listed above)."); return; } if (!fresh.length) { setErr("Nobody is in this month's payroll."); return; }
    setBusy(true); setErr(""); const sb = supabase(); let runId = run?.id;
    if (!runId) { const { data, error } = await sb.from("payroll_runs").insert({ project_id: pid, pay_month: monthStart(ym) }).select().single(); if (error || !data) { setErr(error?.message ?? "Couldn't start the payroll."); setBusy(false); return; } runId = data.id; }
    const del = await sb.from("payroll_lines").delete().eq("run_id", runId); if (del.error) { setErr(del.error.message); setBusy(false); return; }
    const rows = fresh.map((x) => ({ run_id: runId, employee_id: x.e.id, project_id: pid, kind: x.r.line!.kind, days_in_month: x.r.line!.days_in_month, paid_days: x.r.line!.paid_days, lop_days: x.r.line!.lop_days, gross: x.r.line!.gross, deductions: x.r.line!.deductions, net: x.r.line!.net, pf_emp: x.r.line!.pf_emp, pf_er: x.r.line!.pf_er, pf_admin: x.r.line!.pf_admin, esi_emp: x.r.line!.esi_emp, esi_er: x.r.line!.esi_er, pt: x.r.line!.pt, er_total: x.r.line!.er_total, pay_mode: x.r.line!.pay_mode, items: x.r.line!.items, snapshot: x.r.line!.snapshot }));
    const ins = await sb.from("payroll_lines").insert(rows); setBusy(false); if (ins.error) { setErr(ins.error.message); return; } note(`Draft saved for ${rows.length} people ✓`); P.load();
  }
  async function approve() { if (!run) return; if (!confirm(`Approve ${monthName(ym)} payroll for ${projectName}? The figures are locked. Net pay ₹${inr(sum("net"))} for ${shown.length} people.`)) return; setBusy(true); setErr(""); const { error } = await supabase().rpc("payroll_approve", { p_run: run.id }); setBusy(false); if (error) { setErr(error.message); return; } note("Approved ✓ Record payments on the Pay tab."); P.load(); }
  async function reopen() { if (!run || !confirm("Reopen this payroll? The figures become editable again, and advance recoveries are undone.")) return; setBusy(true); setErr(""); const { error } = await supabase().rpc("payroll_reopen", { p_run: run.id }); setBusy(false); if (error) { setErr(error.message); return; } note("Reopened ✓"); P.load(); }
  async function addAdj(employeeId: string) {
    const amount = parseFloat(af.amount), days = parseFloat(af.days); if (!af.label.trim() && af.kind !== "lop_waiver") { setErr("Give the adjustment a label."); return; } setErr("");
    const row: Record<string, any> = { project_id: pid, employee_id: employeeId, pay_month: monthStart(ym), kind: af.kind, label: af.label.trim() || "LOP waived", reason: af.reason.trim(), amount: af.kind === "lop_waiver" ? 0 : amount || 0 }; if (af.kind === "lop_waiver") row.days = days || null;
    const { error } = await supabase().from("payroll_adjustments").insert(row); if (error) { setErr(error.message); return; } setAf({ kind: af.kind, label: "", amount: "", days: "", reason: "" }); note("Adjustment added. Recalculate to include it."); P.load();
  }
  async function voidAdj(id: string) { const { error } = await supabase().from("payroll_adjustments").update({ voided_at: new Date().toISOString() }).eq("id", id); if (error) { setErr(error.message); return; } P.load(); }
  function csv() {
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`; const rows = [["Name", "Emp no.", "Type", "Paid days", "LOP days", "Gross", "Deductions", "Net", "Employer cost"], ...shown.map((x) => [x.name, x.emp_no ?? "", x.line.kind, x.line.paid_days, x.line.lop_days, x.line.gross, x.line.deductions, x.line.net, x.line.er_total])];
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + rows.map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" })); a.download = `${projectName} - payroll ${ym}.csv`; a.click();
  }
  const chip = !run ? <span className="rounded-full bg-slate-100 text-slate-600 text-xs px-2.5 py-1">Not started</span> : approved ? <span className="rounded-full bg-emerald-50 text-emerald-700 text-xs px-2.5 py-1">Approved {fmtD(run.approved_at)}</span> : stale ? <span className="rounded-full bg-amber-50 text-amber-800 text-xs px-2.5 py-1">Draft · out of date</span> : <span className="rounded-full bg-blue-50 text-blue-800 text-xs px-2.5 py-1">Draft saved</span>;
  const card = (l: string, v: string, sub?: string) => <div className="rounded-2xl bg-white border border-slate-200/80 p-3"><div className="text-xs text-slate-400">{l}</div><div className="text-lg font-medium tabular-nums">{v}</div>{sub && <div className="text-[11px] text-slate-400">{sub}</div>}</div>;
  const adjFor = (id: string) => d.adjs.filter((a) => a.employee_id === id && !a.voided_at);
  // salaried people whose off days count as LOP this month (chosen here; daily-wage workers are paid per day worked, so they are not listed)
  const offSel = new Set(d.adjs.filter((a) => a.kind === "off_lop" && !a.voided_at).map((a) => a.employee_id));
  const salariedRows = inRun.filter((x) => x.r.line && x.r.line.kind === "salaried");
  // people leaving this month are paid up to their last day unless "Don't pay" is ticked here (e.g. someone who absconded); the tick is saved like the off-day one
  const leaving = inRun.filter((x) => x.e.left_on && x.e.left_on <= monthEnd(ym)); const noPaySel = new Set(d.adjs.filter((a) => a.kind === "no_pay" && !a.voided_at).map((a) => a.employee_id));
  const [leaveErr, setLeaveErr] = useState("");
  async function setNoPay(id: string, name: string, on: boolean) {
    setErr(""); setLeaveErr(""); const sb = supabase();
    if (on) { const why = prompt(`Don't pay ${name} for ${monthName(ym)}? Nothing will be paid or counted as salary. Reason:`, "Absconded"); if (why === null) return;
      const { error } = await sb.from("payroll_adjustments").insert({ project_id: pid, employee_id: id, pay_month: monthStart(ym), kind: "no_pay", label: "Salary not paid", reason: why.trim(), amount: 0 });
      if (error) { setLeaveErr(/no_pay|check constraint|violates/i.test(error.message) ? "Couldn't save the tick: the database has not had the payroll migration yet. Run 2026-11-payroll-no-pay.sql in Supabase, then try again." : error.message); return; } }
    else { const ids = d.adjs.filter((a) => a.kind === "no_pay" && !a.voided_at && a.employee_id === id).map((a) => a.id); if (!ids.length) return;
      const { error } = await sb.from("payroll_adjustments").update({ voided_at: new Date().toISOString() }).in("id", ids); if (error) { setLeaveErr(error.message); return; } }
    note(on ? `${name} will not be paid. Recalculate to apply it.` : `${name} will be paid. Recalculate to apply it.`); P.load();
  }
  // salary revisions dated in months already approved: the arrears are shown here and paid only for the people ticked
  const arrRows = inRun.filter((x) => (d.revArr[x.e.id] ?? []).length > 0); const arrSel = new Set(d.adjs.filter((a) => a.kind === "rev_arrears" && !a.voided_at).map((a) => a.employee_id));
  const [arrErr, setArrErr] = useState("");
  const monthOnly = new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long" });
  async function setRevArr(id: string, name: string, on: boolean) {
    setErr(""); setArrErr(""); const sb = supabase();
    if (on) { const { error } = await sb.from("payroll_adjustments").insert({ project_id: pid, employee_id: id, pay_month: monthStart(ym), kind: "rev_arrears", label: "Salary revision arrears", reason: "", amount: 0 });
      if (error) { setArrErr(/rev_arrears|check constraint|violates/i.test(error.message) ? "Couldn't save the tick: the database has not had the salary migration yet. Run 2026-11-salary-revisions.sql in Supabase, then try again." : error.message); return; } }
    else { const ids = d.adjs.filter((a) => a.kind === "rev_arrears" && !a.voided_at && a.employee_id === id).map((a) => a.id); if (!ids.length) return;
      const { error } = await sb.from("payroll_adjustments").update({ voided_at: new Date().toISOString() }).in("id", ids); if (error) { setArrErr(error.message); return; } }
    note(on ? `${name}'s arrears will be paid. Recalculate to apply it.` : `${name}'s arrears left out. Recalculate to apply it.`); P.load();
  }
  const [offErr, setOffErr] = useState("");   // shown inside the panel, where the tick was made (the page-level message is easy to miss from here)
  async function setOffLop(ids: string[], on: boolean) {
    setErr(""); setOffErr(""); const sb = supabase();
    if (on) { const rows = ids.filter((i) => !offSel.has(i)).map((i) => ({ project_id: pid, employee_id: i, pay_month: monthStart(ym), kind: "off_lop", label: "Off days counted as LOP", reason: "", amount: 0 })); if (!rows.length) return;
      const { error } = await sb.from("payroll_adjustments").insert(rows); if (error) { setOffErr(/off_lop|check constraint|violates/i.test(error.message) ? "Couldn't save the tick: the database has not had the payroll migration yet. Run 2026-11-payroll-off-lop.sql in Supabase, then try again." : error.message); return; } }
    else { const adjIds = d.adjs.filter((a) => a.kind === "off_lop" && !a.voided_at && ids.includes(a.employee_id)).map((a) => a.id); if (!adjIds.length) return;
      const { error } = await sb.from("payroll_adjustments").update({ voided_at: new Date().toISOString() }).in("id", adjIds); if (error) { setOffErr(error.message); return; } }
    note(on ? "Marked. Recalculate to apply it." : "Cleared. Recalculate to apply it."); P.load();
  }

  return (
    <div className="space-y-4" data-run>
      <div className="flex flex-wrap items-center gap-2">{chip}
        <div className="ml-auto flex flex-wrap gap-2">
          <details ref={exportMenu} className="relative">
            <summary className="btn cursor-pointer list-none select-none">⬇ Export ▾</summary>
            <div className="absolute right-0 z-20 mt-1 w-44 rounded-xl border border-slate-200 bg-white shadow-lg p-1 text-sm">
              <button className="block w-full text-left rounded-lg px-3 py-2 hover:bg-slate-50 disabled:opacity-40 disabled:hover:bg-transparent" disabled={!shown.length} onClick={() => { csv(); exportMenu.current?.removeAttribute("open"); }}>CSV</button>
              {run && saved.size
                ? <a className="block rounded-lg px-3 py-2 hover:bg-slate-50" href={`/api/payroll-register?run=${run.id}`} target="_blank" onClick={() => exportMenu.current?.removeAttribute("open")}>PDF{approved ? "" : " (draft)"}</a>
                : <span className="block rounded-lg px-3 py-2 text-slate-400" title="Calculate the payroll first">PDF</span>}
            </div>
          </details>
          {approved && <a className="btn" href={`/api/payslips?run=${run!.id}`} target="_blank">All salary slips (PDF)</a>}
          {admin && approved && <button className="btn btn-danger" disabled={busy} onClick={reopen}>Reopen</button>}
          {!approved && <button className="btn" disabled={busy || !!blockers.length || !fresh.length} onClick={calculate}>{run ? "Recalculate draft" : "Calculate draft"}</button>}
          {admin && !approved && <button className="btn btn-primary" disabled={busy || !run || stale || !!blockers.length || !saved.size} onClick={approve}>Approve payroll</button>}</div></div>
      {err && <p className="warn">{err}</p>}{msg && <p className="text-sm text-green-700">{msg}</p>}
      {!approved && <section className={`rounded-2xl border p-3 space-y-1.5 text-sm ${blockers.length ? "border-rose-200 bg-rose-50 text-rose-900" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`} data-readiness>
        <div className="font-medium">{blockers.length ? `Not ready: ${blockers.length} thing${blockers.length > 1 ? "s" : ""} to fix` : "Ready to calculate"}</div>
        {blockers.slice(0, 12).map((b, i) => <div key={i}>• {b}{/not marked/.test(b) && <> · <Link className="underline" href={`/attendance?p=${pid}&d=${monthEnd(ym)}`}>open attendance</Link></>}</div>)}{blockers.length > 12 && <div>…and {blockers.length - 12} more</div>}
        {warnings.length > 0 && <div className="text-amber-900 pt-1">{warnings.slice(0, 6).map((w, i) => <div key={i}>⚠ {w}</div>)}{warnings.length > 6 && <div>…and {warnings.length - 6} more</div>}</div>}
        {stale && !blockers.length && <div className="text-amber-900">Something changed since the draft was saved (attendance, salary or an adjustment). Recalculate before approving.</div>}</section>}
      {noDate.length > 0 && <p className="text-xs text-amber-800">No joining date, so not in the payroll: {noDate.map((x) => x.e.full_name).join(", ")}.</p>}
      {next.length > 0 && <p className="text-xs text-slate-500" data-next>Joined or left after the 20th, so paid in the next run: {next.map((x) => { const lv = !!x.e.left_on && x.e.left_on.slice(0, 7) === ym; return `${x.e.full_name} (${lv ? "left" : "joined"} ${new Date((lv ? x.e.left_on! : x.e.join_date!) + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })})`; }).join(", ")}.{next.some((x) => !!x.e.left_on && x.e.left_on.slice(0, 7) === ym) ? " Their full and final settlement goes with that run." : ""}</p>}
      {leaving.length > 0 && (!approved || noPaySel.size > 0) && <details className="card !p-3" open={noPaySel.size > 0 || !!leaveErr} data-leaving><summary className="cursor-pointer text-sm font-medium">Leaving this month · {leaving.length}{noPaySel.size > 0 ? ` · ${noPaySel.size} not paid` : ""}</summary>
        <p className="text-xs text-slate-500 mt-1">These people are paid up to their last day. Tick "Don't pay" for anyone who should get nothing this month (for example someone who absconded): they are left out of the payroll and their salary is not counted as an expense.</p>
        {leaveErr && <p className="warn mt-2" role="alert">{leaveErr}</p>}
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">{leaving.map((x) => { const on = noPaySel.has(x.e.id); const why = d.adjs.find((a) => a.kind === "no_pay" && !a.voided_at && a.employee_id === x.e.id)?.reason; return (
          <label key={x.e.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm ${on ? "border-rose-300 bg-rose-50/60" : "border-slate-200"} ${approved ? "opacity-70" : "cursor-pointer"}`}>
            <input type="checkbox" checked={on} disabled={approved} onChange={(ev) => setNoPay(x.e.id, x.e.full_name, ev.target.checked)} /><span className="flex-1 min-w-0"><span className="block truncate">{x.e.full_name}</span><span className="block text-xs text-slate-500">left {new Date(x.e.left_on! + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}{on ? ` · not paid${why ? `: ${why}` : ""}` : ""}</span></span><span className={`text-xs whitespace-nowrap ${on ? "text-rose-700 font-medium" : "text-slate-500"}`}>Don't pay</span></label>); })}</div></details>}
      {(arrRows.length > 0 && !approved || (approved && arrSel.size > 0)) && <details className="card !p-3 border-amber-200" data-rev-arrears><summary className="cursor-pointer text-sm font-medium">⚑ Arrears from salary revisions · {arrRows.length} {arrRows.length === 1 ? "person" : "people"}{arrSel.size > 0 ? ` · ${arrSel.size} added to ${monthOnly}'s pay` : " · optional, none added"}</summary>
        <p className="text-xs text-slate-500 mt-1">A salary revision was dated in a month that is already approved. Below is the difference for each month: what it comes to with the revised salary, minus what was paid. Nothing is added unless you tick the person. Ticked: the difference (and the PF / ESI on it) goes into this month's pay. A negative difference is taken back as a deduction.</p>
        {arrErr && <p className="warn mt-2" role="alert">{arrErr}</p>}
        <div className="mt-2 space-y-1.5">{(approved ? inRun.filter((x) => arrSel.has(x.e.id)) : arrRows).map((x) => { const on = arrSel.has(x.e.id); const as = d.revArr[x.e.id] ?? []; const tot = as.reduce((s, a) => s + a.gross, 0); return (
          <label key={x.e.id} className={`flex flex-wrap items-start gap-x-2 gap-y-1 rounded-lg border px-2.5 py-2 text-sm ${on ? "border-amber-300 bg-amber-50/60" : "border-slate-200"} ${approved ? "opacity-70" : "cursor-pointer"}`}>
            <input type="checkbox" className="mt-0.5" checked={on} disabled={approved} onChange={(ev) => setRevArr(x.e.id, x.e.full_name, ev.target.checked)} />
            <span className="flex-1 min-w-0"><span className="font-medium">{x.e.full_name}</span>
              {as.map((a) => <span key={a.ym} className="block text-xs text-slate-600">{monthName(a.ym)}: paid ₹{inr(a.oldGross)}, revised ₹{inr(a.newGross)} → <b className={a.gross < 0 ? "text-rose-700" : "text-emerald-700"}>{a.gross < 0 ? "−" : "+"}₹{inr(Math.abs(a.gross))}</b>
                {Math.abs(a.pf) >= 1 && <> · PF {a.pf < 0 ? "−" : "+"}₹{inr(Math.abs(a.pf))}</>}{Math.abs(a.esi) >= 1 && <> · ESI {a.esi < 0 ? "−" : "+"}₹{inr(Math.abs(a.esi))}</>}
                {a.attChanged && <span className="text-amber-800"> · ⚠ attendance for this month changed since it was approved, so the difference includes that too</span>}</span>)}</span>
            <span className="text-right whitespace-nowrap"><span className={`block text-sm tabular-nums ${tot < 0 ? "text-rose-700" : "text-emerald-700"}`}>{tot < 0 ? "−" : "+"}₹{inr(Math.abs(tot))}</span><span className={`block text-xs ${on ? "text-amber-800 font-medium" : "text-slate-500"}`}>{on ? `Added to ${monthOnly}'s pay` : `Add to ${monthOnly}'s pay`}</span></span></label>); })}</div>
        <p className="text-xs text-slate-400 mt-2">PF / ESI already filed for those months is not changed here: the arrears PF / ESI is in this month's figures.</p></details>}
      {salariedRows.length > 0 && (!approved || offSel.size > 0) && <details className="card !p-3" open={offSel.size > 0}><summary className="cursor-pointer text-sm font-medium">Off days as LOP{offSel.size > 0 ? ` · ${offSel.size} of ${salariedRows.length} salaried selected` : ""}</summary>
        <p className="text-xs text-slate-500 mt-1">Tick the salaried people whose off days (a marked Off and the weekly off) are unpaid this month and count as LOP. Everyone else is paid for off days as usual. Daily-wage workers are not affected.</p>
        {offErr && <p className="warn mt-2" role="alert">{offErr}</p>}
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">{salariedRows.map((x) => { const offs = (x.r.line!.snapshot?.counts?.off ?? 0) as number; const on = offSel.has(x.e.id); return (
          <label key={x.e.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm ${on ? "border-blue-300 bg-blue-50/60" : "border-slate-200"} ${approved ? "opacity-70" : "cursor-pointer"}`}>
            <input type="checkbox" checked={on} disabled={approved} onChange={(ev) => setOffLop([x.e.id], ev.target.checked)} /><span className="flex-1 min-w-0 truncate">{x.e.full_name}</span><span className="text-xs text-slate-500 whitespace-nowrap">{on ? `${offs} off day${offs === 1 ? "" : "s"} → LOP` : `${offs} off day${offs === 1 ? "" : "s"}`}</span></label>); })}</div>
        {!approved && <div className="mt-2 flex flex-wrap gap-2"><button className="btn btn-sm" onClick={() => setOffLop(salariedRows.map((x) => x.e.id), true)}>Select all salaried</button><button className="btn btn-sm" disabled={!offSel.size} onClick={() => setOffLop([...offSel], false)}>Clear all</button></div>}</details>}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">{card("People", String(shown.length))}{card("Gross", `₹${inr(sum("gross"))}`)}{card("Deductions", `₹${inr(sum("deductions"))}`)}{card("Net to pay", `₹${inr(sum("net"))}`)}{card("Cost to company", `₹${inr(sum("gross") + sum("er_total"))}`, `incl. employer PF / ESI ₹${inr(sum("er_total"))}`)}</div>
      <div className="card !p-0 overflow-x-auto"><table className="w-full text-sm min-w-[52rem]" data-lines><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr><th className="text-left p-2.5">Employee</th><th className="text-left">Type</th><th className="text-right">P / ½ / A / Off</th><th className="text-right">LOP</th><th className="text-right">Gross</th><th className="text-right">Deductions</th><th className="text-right">Net</th><th className="text-left pl-3">Pay by</th><th></th></tr></thead>
        <tbody className="divide-y divide-slate-100">{shown.map((x) => { const c = (x.line.snapshot?.counts ?? {}) as Record<string, number>; const isOpen = open === x.id; return (<Fragment key={x.id}>
          <tr key={x.id} className="hover:bg-slate-50/70 cursor-pointer" onClick={() => setOpen(isOpen ? null : x.id)}>
            <td className="p-2.5"><div className="font-medium">{x.name}{leftIn(x.line) && <span className="ml-1.5 rounded-full bg-amber-50 text-amber-800 px-1.5 py-0.5 text-[10px] font-normal align-middle">left {new Date(String(x.line.snapshot.left_on) + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>}</div><div className="text-xs text-slate-400">{x.emp_no ?? ""}{x.flags.length > 0 && <span className="text-amber-700"> ⚑ {x.flags.join(" · ")}</span>}</div>{fnfNote(x.id) && <div className="text-[11px] text-emerald-700" data-fnf-note>{fnfNote(x.id)}</div>}</td>
            <td>{x.line.kind === "daily" ? "Daily" : "Salaried"}</td><td className="text-right tabular-nums">{c.present ?? 0} / {c.half ?? 0} / {c.absent ?? 0} / {c.off ?? 0}</td><td className="text-right tabular-nums">{x.line.kind === "salaried" ? x.line.lop_days || "–" : "–"}</td>
            <td className="text-right tabular-nums">₹{inr(x.line.gross)}</td><td className="text-right tabular-nums">₹{inr(x.line.deductions)}</td><td className="text-right tabular-nums font-medium">₹{inr(x.line.net)}</td><td className="pl-3 capitalize">{x.line.pay_mode}</td><td className="text-right pr-2 text-slate-400">{isOpen ? "▾" : "▸"}</td></tr>
          {isOpen && <tr key={x.id + "-d"} className="bg-slate-50/60"><td colSpan={9} className="p-3"><div className="fade-in grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div onClick={(e) => e.stopPropagation()}>
              {leftIn(x.line) && <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"><span className="flex-1 min-w-0">{fnf[x.id] ? `${l0(x.line)}. Their full and final settlement was paid on the day (${fnfNote(x.id)}), so nothing more is paid for it here.` : approved ? `${l0(x.line)}. Their full and final settlement is paid with this payroll: once this salary is paid on the Pay tab, the settlement is marked paid.` : `${l0(x.line)}. Issue their full and final settlement letter before approving, so its ex-gratia, notice pay and recoveries are in this payroll (recalculate after issuing it). Once this salary is paid, the settlement is marked paid.`}</span><Link className="btn btn-sm btn-primary" href={`/employees/${x.id}?tab=exit&letter=settlement`}>Full &amp; final settlement</Link></div>}
              <SalarySlip projectName={projectName} payMonth={monthStart(ym)} line={x.line} draft={!approved} /></div>
            <div className="space-y-2"><div className="text-xs font-medium text-slate-500">Adjustments for {monthName(ym)}</div>
              {adjFor(x.id).map((a) => <div key={a.id} className="flex items-center gap-2 text-sm"><span className="flex-1">{a.kind === "off_lop" || a.kind === "rev_arrears" ? "" : a.kind === "deduction" ? "− " : "+ "}{a.label}{a.kind === "off_lop" || a.kind === "rev_arrears" ? "" : a.kind === "lop_waiver" ? ` (${a.days} days)` : ` ₹${inr(a.amount)}`}{a.reason ? <span className="text-xs text-slate-400"> · {a.reason}</span> : null}</span>{!approved && <button className="text-xs text-red-700 underline" onClick={(e) => { e.stopPropagation(); voidAdj(a.id); }}>Void</button>}</div>)}
              {!adjFor(x.id).length && <div className="text-xs text-slate-400">None.</div>}
              {!approved && <div className="flex flex-wrap gap-1.5 items-end" onClick={(e) => e.stopPropagation()}>
                <select className="inp !w-32 !py-1" aria-label="Adjustment type" value={af.kind} onChange={(e) => setAf({ ...af, kind: e.target.value })}><option value="earning">Bonus / earning</option><option value="deduction">Deduction / fine</option><option value="lop_waiver">Waive LOP days</option></select>
                <input className="inp !w-32 !py-1" placeholder="Label" aria-label="Adjustment label" value={af.label} onChange={(e) => setAf({ ...af, label: e.target.value })} />
                {af.kind === "lop_waiver" ? <input className="inp !w-20 !py-1" inputMode="decimal" placeholder="Days" aria-label="Days to waive" value={af.days} onChange={(e) => setAf({ ...af, days: e.target.value })} /> : <input className="inp !w-24 !py-1" inputMode="decimal" placeholder="Amount ₹" aria-label="Adjustment amount" value={af.amount} onChange={(e) => setAf({ ...af, amount: e.target.value })} />}
                <input className="inp !w-36 !py-1" placeholder="Reason" aria-label="Adjustment reason" value={af.reason} onChange={(e) => setAf({ ...af, reason: e.target.value })} /><button className="btn !min-h-8" onClick={() => addAdj(x.id)}>Add</button></div>}
              {approved && <a className="btn inline-flex" href={`/api/payslips/${(x.line as Line).id}`} target="_blank" onClick={(e) => e.stopPropagation()}>Salary slip (PDF)</a>}</div></div></td></tr>}
        </Fragment>); })}</tbody></table>
        {!shown.length && <p className="p-6 text-center text-sm text-slate-500">{d.emps.length ? "Nobody is in this month's payroll yet. Calculate the draft once the month's attendance is complete." : "Nobody is on this project."}</p>}</div>
      <p className="text-xs text-slate-400">Salaried: gross × paid days ÷ calendar days (weekly off paid; absent and unmarked days are LOP). Daily wage: rate × days worked (weekly off unpaid). Everyone who joined on or before the 20th is paid from their joining date; later joiners are paid in the next run with arrears. PF, ESI and Professional Tax follow each salaried person's salary structure; daily-wage workers have no deductions (the company pays their ESI as an added cost).</p>
    </div>
  );
}
