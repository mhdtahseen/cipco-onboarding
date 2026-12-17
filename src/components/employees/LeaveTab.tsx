"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { istToday } from "@/lib/attendance";
import type { Employee } from "@/lib/types";

// An employee's leave (2026-12-leave.sql): the balance and every credit, use, LOP, adjustment and lapse since leave began (leave_policy.start_date). Leave is worked out from
// attendance: an absence uses it automatically (L, or ½L + ½ LOP), half a day at a time. An Admin can adjust the balance with a reason, and turn one
// leave day into LOP to keep the balance (e.g. an unauthorised absence). Months whose payroll is approved are frozen ("frozen" in the list).
type Ev = { on_date: string; kind: "open" | "lapse" | "credit" | "adjust" | "used" | "lop" | "close" | "co_earn" | "co_used" | "co_lapse"; days: number | null; balance: number | null; note: string | null };
type Adj = { id: string; on_date: string; days: number; reason: string; voided_at: string | null };
const d = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const mon = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const n = (x: number | null) => (x === null ? "" : (x === 0.5 ? "½" : String(Math.abs(x)).replace(/\.5$/, "½")));

export default function LeaveTab({ emp }: { emp: Employee }) {
  const { admin } = useRole();
  const [ev, setEv] = useState<Ev[] | null>(null); const [bal, setBal] = useState<{ balance: number; eligible: boolean; co: number } | null>(null); const [missing, setMissing] = useState(false);
  const [adjs, setAdjs] = useState<Adj[]>([]); const [form, setForm] = useState({ on_date: istToday(), days: "", reason: "" });
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const load = useCallback(async () => {
    const sb = supabase(); const today = istToday();
    const [l, b, a] = await Promise.all([sb.rpc("leave_ledger", { p_employee: emp.id }), sb.rpc("leave_balances", { p_employees: [emp.id], p_on: today }), sb.from("leave_adjustments").select("id, on_date, days, reason, voided_at").eq("employee_id", emp.id).order("on_date", { ascending: false })]);
    if (l.error) { setMissing(true); setEv([]); return; }
    setEv(((l.data || []) as Ev[]).map((x) => ({ ...x, days: x.days === null ? null : Number(x.days), balance: x.balance === null ? null : Number(x.balance) })));
    const r = ((b.data || []) as { balance: number; eligible: boolean; co_balance?: number }[])[0]; setBal(r ? { balance: Number(r.balance), eligible: !!r.eligible, co: Number(r.co_balance ?? 0) } : null);
    setAdjs(((a.data || []) as Adj[]).map((x) => ({ ...x, days: Number(x.days) })));
  }, [emp.id]);
  useEffect(() => { load(); }, [load]);
  // when leave began (leave_policy, 2026-12-leave-start.sql: 1 Jan 2027)
  const [start, setStart] = useState("2027-01-01");
  useEffect(() => { supabase().from("leave_policy").select("start_date").eq("id", 1).maybeSingle().then(({ data }) => { if (data?.start_date) setStart(String(data.start_date)); }); }, []);
  // after leaving: the leave paid in the full and final settlement (the latest settlement letter's "Leave encashment" line)
  const [enc, setEnc] = useState<{ days: number; amount: number; ref: string } | null>(null);
  useEffect(() => { let on = true; supabase().from("letters").select("ref_no, vars, created_at").eq("employee_id", emp.id).eq("kind", "settlement").order("created_at", { ascending: false }).limit(1)
    .then(({ data }) => { if (!on) return; const l = (data || [])[0] as { ref_no: string; vars: { rows?: string } } | undefined; let rs: { label: string; amount: number }[] = []; try { rs = l?.vars?.rows ? JSON.parse(l.vars.rows) : []; } catch { rs = []; }
      const r = rs.find((x) => x.label.startsWith("Leave encashment (")); const m = r && /^Leave encashment \(([\d.]+) day/.exec(r.label); setEnc(m && l ? { days: Number(m[1]), amount: Number(r!.amount), ref: l.ref_no } : null); });
    return () => { on = false; }; }, [emp.id]);

  async function adjust() {
    setErr(""); setOk(""); const days = Number(form.days); if (!days || days * 2 !== Math.round(days * 2)) { setErr("Enter half days, e.g. 1, 0.5 or -1."); return; }
    if (form.reason.trim().length < 3) { setErr("Give the reason."); return; }
    setBusy("adj"); const { error } = await supabase().rpc("leave_adjust", { p_employee: emp.id, p_date: form.on_date, p_days: days, p_reason: form.reason.trim() }); setBusy("");
    if (error) { setErr(error.message); return; } setOk(`Balance ${days > 0 ? "increased" : "reduced"} by ${n(days)} ✓`); setForm({ on_date: istToday(), days: "", reason: "" }); load();
  }
  async function undoAdj(id: string) { if (!confirm("Undo this adjustment?")) return; setBusy(id); const { error } = await supabase().rpc("leave_adjust_void", { p_id: id }); setBusy(""); if (error) setErr(error.message); else load(); }
  async function keep(day: string, on: boolean) {
    setErr(""); setOk(""); let reason: string | null = null;
    if (on) { reason = prompt(`Make ${d(day)} LOP and keep the leave balance?\n\nReason (e.g. unauthorised absence):`); if (!reason?.trim()) return; }
    else if (!confirm(`Let leave cover ${d(day)} again?`)) return;
    setBusy(day); const { error } = await supabase().rpc("leave_keep_set", { p_employee: emp.id, p_date: day, p_reason: on ? reason!.trim() : null }); setBusy("");
    if (error) setErr(error.message); else { setOk(on ? `${d(day)} is LOP; the balance is kept ✓` : `${d(day)} is covered by leave again ✓`); load(); }
  }

  if (missing) return <p className="card text-sm text-slate-600">Leave needs the 2026-12-leave.sql migration.</p>;
  if (!ev) return <p className="card text-sm text-slate-500">Loading…</p>;
  const months = [...new Set(ev.map((x) => x.on_date.slice(0, 7)))].sort().reverse();
  const frozen = (ym: string) => ev.some((x) => x.kind === "open" && x.on_date.slice(0, 7) === ym && x.note === "frozen");
  const taken = ev.filter((x) => x.kind === "used").reduce((s, x) => s + -(x.days ?? 0), 0);
  return (
    <div className="space-y-4" data-leave>
      <div className="card grid gap-3 sm:grid-cols-3 text-sm">
        <div><div className="lbl">Balance today</div><div className="text-2xl font-semibold">{bal ? n(bal.balance) || "0" : "–"} <span className="text-sm font-normal text-slate-500">days</span></div></div>
        <div><div className="lbl">Taken since {d(start)}</div><div className="text-2xl font-semibold">{n(taken) || "0"}</div>{bal && bal.co > 0 && <div className="mt-1 text-sm text-teal-800">Comp-off to use: <b>{n(bal.co)}</b> day{bal.co === 1 ? "" : "s"}</div>}</div>
        <div className="text-xs text-slate-500">{bal && !bal.eligible ? "Daily-wage workers do not earn leave: an absence is unpaid as before." : "1.5 days a month (less in the joining and leaving months). An absence uses leave automatically; with none left it is LOP. Above 30 days lapses on 1 January; unused leave is paid on leaving."}</div>
      </div>
      {enc && <p className="card text-sm" data-leave-encashed>Encashed <b>{n(enc.days)} day{enc.days === 1 ? "" : "s"}</b> (₹{enc.amount.toLocaleString("en-IN")}) in the full and final settlement {enc.ref}.</p>}
      {admin && bal?.eligible !== false && <div className="card space-y-2">
        <h3 className="font-semibold">Adjust the balance</h3>
        <div className="grid gap-2 sm:grid-cols-[auto_8rem_1fr_auto] items-end">
          <label className="block text-xs text-slate-500">Date<input type="date" className="inp mt-1" value={form.on_date} min={start} onChange={(e) => setForm({ ...form, on_date: e.target.value })} /></label>
          <label className="block text-xs text-slate-500">Days (+ / −)<input className="inp mt-1" inputMode="decimal" placeholder="e.g. 1 or -0.5" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label>
          <label className="block text-xs text-slate-500">Reason<input className="inp mt-1" maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
          <button type="button" className="btn btn-primary" disabled={busy === "adj"} onClick={adjust}>{busy === "adj" ? "Saving…" : "Adjust"}</button>
        </div>
        {adjs.length > 0 && <ul className="text-xs text-slate-600 space-y-1">{adjs.map((a) => <li key={a.id} className={a.voided_at ? "line-through text-slate-400" : ""}>{d(a.on_date)}: {a.days > 0 ? "+" : "−"}{n(a.days)} · {a.reason}{!a.voided_at && <button type="button" className="ml-2 text-red-700 underline" disabled={busy === a.id} onClick={() => undoAdj(a.id)}>undo</button>}</li>)}</ul>}
      </div>}
      {months.map((ym) => { const rows = ev.filter((x) => x.on_date.slice(0, 7) === ym && x.kind !== "open" && x.kind !== "close"); const close = ev.filter((x) => x.kind === "close" && x.on_date.slice(0, 7) === ym).slice(-1)[0];
        return (
          <div key={ym} className="card !p-0 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-sm"><b className="mr-auto">{mon(ym + "-01")}</b>{frozen(ym) && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] text-slate-600">payroll approved</span>}<span className="text-slate-600">Closing balance <b>{close ? n(close.balance) || "0" : "–"}</b></span></div>
            {!rows.length ? <p className="px-4 py-2.5 text-sm text-slate-500">Nothing this month.</p> :
              <ul className="divide-y divide-slate-100 text-sm">{rows.map((x, i) => <li key={i} className="px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="w-28 tabular-nums text-slate-600">{d(x.on_date)}</span>
                <span className="flex-1 min-w-0">{x.kind === "credit" ? `Credited ${n(x.days)}` : x.kind === "lapse" ? `Lapsed ${n(x.days)} (${x.note})` : x.kind === "adjust" ? `Adjusted ${(x.days ?? 0) > 0 ? "+" : "−"}${n(x.days)}${x.note && x.note !== "adjustments this month" ? ` · ${x.note}` : ""}` : x.kind === "co_earn" ? <><b className="text-teal-700">CO</b> earned {n(x.days)}{x.note ? ` · ${x.note}` : ""}</> : x.kind === "co_used" ? <><b className="text-teal-700">CO</b> {n(x.days)} day{(x.days ?? 0) <= -1 ? "" : ""} of comp-off used</> : x.kind === "co_lapse" ? <>Comp-off lapsed {n(x.days)}{x.note ? ` (${x.note})` : ""}</> : x.kind === "used" ? <><b className="text-indigo-700">{(x.days ?? 0) <= -1 ? "L" : "½L"}</b> {n(x.days)} day{(x.days ?? 0) <= -1 ? "" : ""} of leave</> : <><b className="text-rose-700">LOP</b> {n(x.days)}{x.note ? ` · ${x.note}` : " (no leave left)"}</>}</span>
                {x.balance !== null && !x.kind.startsWith("co_") && <span className="text-xs text-slate-500">balance {n(x.balance) || "0"}</span>}
                {admin && !frozen(ym) && (x.kind === "used" || x.kind === "co_used") && <button type="button" className="text-xs text-red-700 underline" disabled={busy === x.on_date} onClick={() => keep(x.on_date, true)}>Make LOP, keep balance</button>}
                {admin && !frozen(ym) && x.kind === "lop" && x.note === "LOP, balance kept" && <button type="button" className="text-xs text-blue-700 underline" disabled={busy === x.on_date} onClick={() => keep(x.on_date, false)}>Use leave again</button>}
              </li>)}</ul>}
          </div>); })}
      {!months.length && <p className="card text-sm text-slate-500">No leave yet: it starts on {d(start)} (or the joining date).</p>}
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
