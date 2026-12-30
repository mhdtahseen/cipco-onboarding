"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { computeLine, monthEnd, monthName, monthStart, type Adjustment, type OtRow } from "@/lib/payroll";
import { bonusFor, otFor, type usePayroll } from "@/lib/payrollData";

// Payroll → Overtime (2026-12-overtime.sql, 2026-12-compoff.sql), for one project and month:
//   · the settings (Admin): holiday pay, the multiplier, a day (gross ÷ 30), an hour (day ÷ 8), the daily maximum, the quarterly warning, comp-off
//   · weekly offs worked: the Admin decides each one (OT, comp-off from its start date, or nothing extra)
//   · extended hours declared by a Site Engineer (approve or not) or an Admin, and who got them
//   · what payroll pays for overtime this month per person, overtime hours this quarter against the limit, and comp-off still to use
type P = ReturnType<typeof usePayroll>;
type Pol = { holiday_pay: boolean; multiplier: number; day_divisor: number; hour_divisor: number; compoff_from: string; compoff_days: number; max_hours_day: number; quarter_cap: number };
type Off = { employee_id: string; full_name: string; emp_no: string | null; basis: string; work_date: string; status: string; decision: string | null; note: string; compoff_allowed: boolean; locked: boolean };
type Decl = { id: string; work_date: string; hours: number; reason: string; status: string; employee_ids: string[] | null; declared_by: string | null; declared_at: string; decide_note: string };
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const dm = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const KIND: Record<OtRow["kind"], string> = { holiday: "Holiday worked", offday: "Weekly off worked (OT)", hours: "Extended hours" };

export default function OvertimeTab({ P, pid, ym, today }: { P: P; pid: string; ym: string; today: string }) {
  const { admin } = useRole(); const d = P.d!;
  const [pol, setPol] = useState<Pol | null>(null); const [edit, setEdit] = useState<Pol | null>(null); const [missing, setMissing] = useState(false);
  const [offs, setOffs] = useState<Off[]>([]); const [decls, setDecls] = useState<Decl[]>([]); const [counts, setCounts] = useState<Record<string, number>>({});
  const [qtr, setQtr] = useState<Record<string, number>>({}); const [co, setCo] = useState<Record<string, number>>({}); const [names, setNames] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ work_date: today, hours: "3", reason: "" }); const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const from = monthStart(ym), to = monthEnd(ym); const ids = useMemo(() => d.emps.map((e) => e.id), [d.emps]);
  const qFrom = `${ym.slice(0, 4)}-${String(Math.floor((Number(ym.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;   // the quarter's first day

  const load = useCallback(async () => {
    const sb = supabase();
    const [p, o, dq, b, q, u] = await Promise.all([sb.from("ot_policy").select("*").eq("id", 1).maybeSingle(), sb.rpc("offday_list", { p_project: pid, p_from: from, p_to: to }),
      sb.from("ot_declarations").select("*").eq("project_id", pid).gte("work_date", from).lte("work_date", to).order("work_date"),
      ids.length ? sb.rpc("leave_balances", { p_employees: ids, p_on: to < today ? to : today }) : Promise.resolve({ data: [], error: null }),
      ids.length ? sb.rpc("ot_hours", { p_employees: ids, p_from: qFrom, p_to: to }) : Promise.resolve({ data: [], error: null }),
      sb.from("user_profiles").select("user_id, full_name")]);
    if (p.error || !p.data) { setMissing(true); return; }
    const x = p.data as any; const po: Pol = { holiday_pay: !!x.holiday_pay, multiplier: Number(x.multiplier), day_divisor: Number(x.day_divisor), hour_divisor: Number(x.hour_divisor), compoff_from: x.compoff_from, compoff_days: Number(x.compoff_days), max_hours_day: Number(x.max_hours_day ?? 3), quarter_cap: Number(x.quarter_cap ?? 125) };
    setPol(po); setOffs((o.error ? [] : o.data || []) as Off[]);
    const ds = ((dq.error ? [] : dq.data) || []) as Decl[]; setDecls(ds.map((y) => ({ ...y, hours: Number(y.hours) })));
    const c: Record<string, number> = {}; const qh: Record<string, number> = {};
    ((q.error ? [] : q.data) || []).forEach((r: { employee_id: string; work_date: string; hours: number; status: string; declaration_id: string }) => {
      if (r.work_date >= from) c[r.declaration_id] = (c[r.declaration_id] || 0) + 1; if (r.status === "approved") qh[r.employee_id] = (qh[r.employee_id] || 0) + Number(r.hours); });
    setCounts(c); setQtr(qh);
    const cb: Record<string, number> = {}; ((b.error ? [] : b.data) || []).forEach((r: { employee_id: string; co_balance?: number }) => { if (Number(r.co_balance ?? 0) > 0) cb[r.employee_id] = Number(r.co_balance); }); setCo(cb);
    setNames(Object.fromEntries(((u.data || []) as { user_id: string; full_name: string }[]).map((y) => [y.user_id, y.full_name])));
  }, [pid, from, to, ids, qFrom, today]);
  useEffect(() => { load(); }, [load]);
  const after = (m: string) => { setOk(m); setErr(""); load(); P.load(); };
  const fail = (m: string) => { setErr(m); setOk(""); };

  // what payroll pays for overtime this month (the run's own calculation)
  const otOf = useMemo(() => d.emps.map((e) => { const r = computeLine(e, ym, d.att[e.id] ?? {}, d.revs[e.id] ?? [], d.adjs.filter((a) => a.employee_id === e.id && !a.voided_at) as Adjustment[], [], d.revArr[e.id] ?? [], d.leave?.[e.id] ?? {}, d.leaveBal?.[e.id] ?? null, otFor(d, e.id), bonusFor(d, e.id));
    return { e, rows: ((r.line?.snapshot?.ot ?? []) as OtRow[]) }; }).filter((x) => x.rows.length), [d, ym]);
  const pendingH = d.ot?.pendingHours ?? {};

  async function savePol() {
    if (!edit) return; setBusy("pol");
    const { error } = await supabase().rpc("ot_policy_set", { p_holiday_pay: edit.holiday_pay, p_multiplier: edit.multiplier, p_day_divisor: edit.day_divisor, p_hour_divisor: edit.hour_divisor, p_compoff_from: edit.compoff_from, p_compoff_days: edit.compoff_days, p_max_hours_day: edit.max_hours_day, p_quarter_cap: edit.quarter_cap });
    setBusy(""); if (error) fail(error.message); else { setEdit(null); after("Settings saved ✓ They apply to months whose payroll is not approved yet."); }
  }
  async function decide(o: Off, decision: string | null) {
    setBusy(o.employee_id + o.work_date); const { error } = await supabase().rpc("offday_decide", { p_employee: o.employee_id, p_date: o.work_date, p_decision: decision, p_note: "" }); setBusy("");
    if (error) fail(error.message); else after(decision === "ot" ? `${o.full_name}: OT on ${dm(o.work_date)} ✓` : decision === "compoff" ? `${o.full_name}: comp-off for ${dm(o.work_date)} ✓` : decision === "none" ? `${o.full_name}: nothing extra for ${dm(o.work_date)} ✓` : "Undecided again ✓");
  }
  async function decideDecl(x: Decl, approve: boolean) {
    let note = ""; if (!approve) { const n = prompt("Why is it not approved?"); if (!n?.trim()) return; note = n.trim(); }
    setBusy(x.id); const { error } = await supabase().rpc("ot_decide", { p_id: x.id, p_approve: approve, p_note: note }); setBusy("");
    if (error) fail(error.message); else after(approve ? "Approved ✓" : "Not approved ✓");
  }
  async function cancelDecl(x: Decl) { if (!confirm("Cancel these extended hours?")) return; setBusy(x.id); const { error } = await supabase().rpc("ot_cancel", { p_id: x.id }); setBusy(""); if (error) fail(error.message); else after("Cancelled ✓"); }
  async function declare() {
    const h = Number(form.hours); if (!(h > 0) || form.reason.trim().length < 3) { fail("Choose the hours and give the reason."); return; }
    setBusy("decl"); const { error } = await supabase().rpc("ot_declare", { p_project: pid, p_date: form.work_date, p_hours: h, p_reason: form.reason.trim(), p_employees: null }); setBusy("");
    if (error) fail(error.message); else { setForm({ ...form, reason: "" }); after(`Extended hours +${h} h on ${dm(form.work_date)} declared and approved ✓`); }
  }

  if (missing) return <p className="card text-sm text-slate-600">Overtime needs the 2026-12-overtime.sql migration.</p>;
  if (!pol) return <p className="card text-sm text-slate-500">Loading…</p>;
  const pend = offs.filter((o) => !o.decision); const empName = (id: string) => d.emps.find((e) => e.id === id)?.full_name ?? "Someone";
  const hh = (n: number) => String(n).replace(/\.5$/, "½");
  return (
    <div className="space-y-4" data-overtime>
      {/* settings */}
      <div className="card space-y-2">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">Overtime settings</h3>{admin && !edit && <button type="button" className="btn btn-sm" onClick={() => setEdit(pol)}>Change</button>}</div>
        {!edit ? <p className="text-sm text-slate-600">Holiday worked: {pol.holiday_pay ? `paid ${pol.multiplier}× in total` : "no extra pay"} · weekly off worked: the Admin decides (OT {pol.multiplier}× in total, or comp-off from {dm(pol.compoff_from)}, used within {pol.compoff_days} days) · a day = monthly gross ÷ {pol.day_divisor} (daily wage: the daily rate) · an hour = a day ÷ {pol.hour_divisor} · extended hours up to {hh(pol.max_hours_day)} h a day, paid {pol.multiplier}× · warning above {pol.quarter_cap} overtime hours a quarter.</p>
          : <div className="grid gap-2 sm:grid-cols-4 text-xs text-slate-500">
            <label className="flex items-center gap-2 sm:col-span-4 text-sm text-slate-700"><input type="checkbox" checked={edit.holiday_pay} onChange={(e) => setEdit({ ...edit, holiday_pay: e.target.checked })} /> Pay extra for work on a holiday</label>
            <label>Overtime pay (× in total)<input className="inp mt-1" inputMode="decimal" value={edit.multiplier} onChange={(e) => setEdit({ ...edit, multiplier: Number(e.target.value) || 0 })} /></label>
            <label>A day = monthly gross ÷<input className="inp mt-1" inputMode="decimal" value={edit.day_divisor} onChange={(e) => setEdit({ ...edit, day_divisor: Number(e.target.value) || 0 })} /></label>
            <label>An hour = a day ÷<input className="inp mt-1" inputMode="decimal" value={edit.hour_divisor} onChange={(e) => setEdit({ ...edit, hour_divisor: Number(e.target.value) || 0 })} /></label>
            <label>Most extended hours a day<input className="inp mt-1" inputMode="decimal" value={edit.max_hours_day} onChange={(e) => setEdit({ ...edit, max_hours_day: Number(e.target.value) || 0 })} /></label>
            <label>Comp-off from<input type="date" className="inp mt-1" value={edit.compoff_from} onChange={(e) => setEdit({ ...edit, compoff_from: e.target.value })} /></label>
            <label>Use comp-off within (days)<input className="inp mt-1" inputMode="numeric" value={edit.compoff_days} onChange={(e) => setEdit({ ...edit, compoff_days: Number(e.target.value) || 0 })} /></label>
            <label>Warn above (hours a quarter)<input className="inp mt-1" inputMode="decimal" value={edit.quarter_cap} onChange={(e) => setEdit({ ...edit, quarter_cap: Number(e.target.value) || 0 })} /></label>
            <div className="flex items-end gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy === "pol"} onClick={savePol}>Save</button><button type="button" className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button></div>
          </div>}
      </div>

      {/* weekly offs worked */}
      <div className="card space-y-2">
        <h3 className="font-semibold">Weekly offs worked · {monthName(ym)}{pend.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{pend.length} to decide</span>}</h3>
        <p className="text-xs text-slate-500">Someone marked present on their weekly off. Until you decide, nothing extra is paid. OT: {pol.multiplier}× in total for the day. Comp-off: a day off to take within {pol.compoff_days} days (from {dm(pol.compoff_from)}), used automatically on their next absence before leave.</p>
        {!offs.length ? <p className="text-sm text-slate-500">Nobody worked their weekly off this month.</p> :
          <ul className="divide-y divide-slate-100 text-sm">{offs.map((o) => { const k = o.employee_id + o.work_date; return (
            <li key={k} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="w-28 text-slate-600">{dm(o.work_date)}{o.status === "half" ? " (½)" : ""}</span><span className="flex-1 min-w-0 font-medium">{o.full_name} <span className="text-xs font-normal text-slate-500">{o.basis === "daily" ? "daily wage" : "salaried"}</span></span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${o.decision === "ot" ? "bg-violet-100 text-violet-800" : o.decision === "compoff" ? "bg-teal-100 text-teal-800" : o.decision === "none" ? "bg-slate-100 text-slate-600" : "bg-amber-100 text-amber-900"}`}>{o.decision === "ot" ? "OT" : o.decision === "compoff" ? "Comp-off" : o.decision === "none" ? "Nothing extra" : "To decide"}</span>
              {admin && !o.locked && <span className="flex flex-wrap gap-1">
                {o.decision !== "ot" && <button type="button" className="btn btn-sm" disabled={busy === k} onClick={() => decide(o, "ot")}>OT</button>}
                {o.decision !== "compoff" && <button type="button" className="btn btn-sm" disabled={busy === k || !o.compoff_allowed} title={o.compoff_allowed ? undefined : `Comp-off starts on ${dm(pol.compoff_from)}`} onClick={() => decide(o, "compoff")}>Comp-off</button>}
                {o.decision !== "none" && <button type="button" className="btn btn-sm" disabled={busy === k} onClick={() => decide(o, "none")}>Nothing extra</button>}
                {o.decision && <button type="button" className="text-xs underline text-slate-500" disabled={busy === k} onClick={() => decide(o, null)}>undo</button>}</span>}
              {o.locked && <span className="text-xs text-slate-400">payroll approved</span>}
            </li>); })}</ul>}
      </div>

      {/* extended hours */}
      <div className="card space-y-2">
        <h3 className="font-semibold">Extended hours · {monthName(ym)}</h3>
        <p className="text-xs text-slate-500">Declared on the daily sheet by a Site Engineer (an Admin approves it here) or an Admin (approved at once). Everyone marked present gets it, unless the site taps "left on time". Paid {pol.multiplier}× the hourly rate once approved.</p>
        {!decls.length ? <p className="text-sm text-slate-500">None this month.</p> :
          <ul className="divide-y divide-slate-100 text-sm">{decls.map((x) => (
            <li key={x.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="w-28 text-slate-600">{dm(x.work_date)}</span><span className="flex-1 min-w-0"><b>+{hh(x.hours)} h</b> · {x.reason} <span className="text-xs text-slate-500">· {counts[x.id] ?? 0} {counts[x.id] === 1 ? "person" : "people"} · by {x.declared_by ? names[x.declared_by] ?? "someone" : "?"}</span>{x.decide_note && <span className="text-xs text-rose-700"> · {x.decide_note}</span>}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${x.status === "approved" ? "bg-violet-100 text-violet-800" : x.status === "pending" ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-500"}`}>{x.status === "pending" ? "Awaiting approval" : x.status === "approved" ? "Approved" : x.status === "rejected" ? "Not approved" : "Cancelled"}</span>
              {admin && x.status === "pending" && <><button type="button" className="btn btn-sm btn-primary" disabled={busy === x.id} onClick={() => decideDecl(x, true)}>Approve</button><button type="button" className="btn btn-sm" disabled={busy === x.id} onClick={() => decideDecl(x, false)}>Not approve</button></>}
              {admin && (x.status === "pending" || x.status === "approved") && <button type="button" className="text-xs underline text-red-700" disabled={busy === x.id} onClick={() => cancelDecl(x)}>cancel</button>}
            </li>))}</ul>}
        {admin && <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-2 text-xs text-slate-500">
          <label>Day<input type="date" className="inp mt-1 !w-auto" value={form.work_date} max={today} onChange={(e) => setForm({ ...form, work_date: e.target.value })} /></label>
          <label>Extra hours<select className="inp mt-1 !w-auto" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })}>{Array.from({ length: Math.round(pol.max_hours_day * 2) }, (_, i) => String((i + 1) / 2)).map((h) => <option key={h} value={h}>+{h} h</option>)}</select></label>
          <label className="flex-1 min-w-[12rem]">Reason<input className="inp mt-1" maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. pipe erection deadline" /></label>
          <button type="button" className="btn btn-sm" disabled={busy === "decl"} onClick={declare}>Declare for everyone present</button></div>}
      </div>

      {/* what is paid */}
      <div className="card space-y-2">
        <h3 className="font-semibold">Overtime paid · {monthName(ym)}</h3>
        {!otOf.length ? <p className="text-sm text-slate-500">No overtime in this month's payroll yet.</p> :
          <table className="w-full text-sm"><thead className="text-[11px] uppercase text-slate-500"><tr><th className="text-left py-1">Employee</th><th className="text-left">What</th><th className="text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{otOf.map(({ e, rows }) => (
              <tr key={e.id}><td className="py-1.5 font-medium">{e.full_name}</td>
                <td className="text-xs text-slate-600">{(["holiday", "offday", "hours"] as const).map((k) => { const rs = rows.filter((r) => r.kind === k); if (!rs.length) return null; return <div key={k}>{KIND[k]}: {k === "hours" ? `${hh(rs.reduce((t, r) => t + r.qty, 0))} h (${rs.map((r) => dm(r.date)).join(", ")})` : rs.map((r) => dm(r.date) + (r.qty < 1 ? " ½" : "")).join(", ")}</div>; })}</td>
                <td className="text-right tabular-nums">{inr(rows.reduce((t, r) => t + r.amount, 0))}</td></tr>))}</tbody>
            <tfoot><tr className="font-semibold"><td className="pt-2">Total</td><td /><td className="text-right pt-2">{inr(otOf.reduce((t, x) => t + x.rows.reduce((s, r) => s + r.amount, 0), 0))}</td></tr></tfoot></table>}
        {Object.keys(pendingH).length > 0 && <p className="text-xs text-amber-800">Awaiting approval (not paid yet): {Object.entries(pendingH).map(([id, m]) => `${empName(id)} ${hh(Object.values(m).reduce((t, v) => t + v, 0))} h`).join(", ")}.</p>}
        {Object.keys(qtr).length > 0 && <p className="text-xs text-slate-600">Extended hours this quarter (approved): {Object.entries(qtr).sort((a, b) => b[1] - a[1]).map(([id, h]) => <span key={id} className={h > pol.quarter_cap ? "text-rose-700 font-semibold" : ""}>{empName(id)} {hh(h)} h{h > pol.quarter_cap ? ` (above ${pol.quarter_cap})` : ""}; </span>)}</p>}
        {Object.keys(co).length > 0 && <p className="text-xs text-teal-800">Comp-off still to use: {Object.entries(co).map(([id, n]) => `${empName(id)} ${hh(n)}`).join(", ")}.</p>}
      </div>
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
