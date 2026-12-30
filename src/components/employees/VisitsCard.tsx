"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { compressPhoto } from "@/lib/photoCompress";
import { computeLine, monthName, monthStart, type Adjustment } from "@/lib/payroll";
import { fetchPayroll, bonusFor, otFor, owedFrom } from "@/lib/payrollData";
import type { Employee } from "@/lib/types";

// On-call people and their visits (2026-12-on-call.sql; docs/ON_CALL.md). A Regular person is on a site every day from joining. An On-call person
// stays onboarded but is on site only for visits: attendance, meals and pay count the days of a visit and nothing in between.
// Here, for Admin and Operations: change someone to On-call (their time so far becomes the first visit), start a visit, end it, and hand over
// its pay when it ends ("Pay now": recorded on the visit; the month's payroll deducts it).
type Visit = { id: string; project_id: string; arrived_on: string | null; from_date: string; to_date: string | null; left_site_on: string | null; note: string;
  pay_month: string | null; pay_amount: number | null; paid_on: string | null; pay_mode: string | null; pay_ref: string; pay_proof_path: string | null };
type Proj = { id: string; name: string };
const dmy = (iso: string | null) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
const inr = (n: number) => Math.round(n).toLocaleString("en-IN");
const MODE: Record<string, string> = { bank: "bank transfer", upi: "UPI", cash: "cash" };
const stateOf = (v: Visit, today: string) => { const a = v.arrived_on ?? v.from_date, z = v.left_site_on ?? v.to_date; return a > today ? "planned" : z && z < today ? "ended" : v.from_date > today ? "arrived" : v.to_date && v.to_date < today ? "leaving" : "working"; };
const STATE: Record<string, { text: string; cls: string }> = { planned: { text: "Planned", cls: "bg-slate-100 text-slate-700" }, arrived: { text: "On site · not working yet", cls: "bg-sky-50 text-sky-800" },
  working: { text: "On site", cls: "bg-emerald-50 text-emerald-800" }, leaving: { text: "On site · work ended", cls: "bg-sky-50 text-sky-800" }, ended: { text: "Ended", cls: "bg-slate-100 text-slate-600" } };

export default function VisitsCard({ emp, admin, onChanged }: { emp: Employee; admin: boolean; onChanged: () => void }) {
  const onCall = (emp as Employee & { engagement?: string }).engagement === "on_call"; const today = istToday();
  const [visits, setVisits] = useState<Visit[] | null>(null); const [projects, setProjects] = useState<Proj[]>([]); const [off, setOff] = useState(false);
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<null | { id: string | null; project: string; arrived: string; from: string; to: string; left: string; note: string }>(null);
  const [conv, setConv] = useState<null | { gone: boolean; to: string; left: string }>(null);
  const [pay, setPay] = useState<null | { visit: Visit; ym: string; amount: string; due: number | null; why: string; paid_on: string; mode: string; ref: string; file: File | null }>(null);
  const sb = () => supabase();
  const load = useCallback(async () => {
    const [v, p] = await Promise.all([sb().from("employee_visits").select("*").eq("employee_id", emp.id).order("from_date", { ascending: false }), sb().from("projects").select("id, name").eq("status", "active").order("name")]);
    if (v.error) { setOff(true); setVisits([]); return; }   // before the migration: nothing to show
    setVisits((v.data ?? []) as Visit[]); setProjects((p.data ?? []) as Proj[]);
  }, [emp.id]);
  useEffect(() => { load(); }, [load, onCall]);
  const run = async (fn: string, args: Record<string, unknown>, done: string) => { setErr(""); setMsg(""); setBusy(true); const { error } = await sb().rpc(fn, args); setBusy(false); if (error) { setErr(error.message); return false; } setMsg(done); await load(); onChanged(); return true; };
  const pname = (id: string) => projects.find((p) => p.id === id)?.name ?? "the project";

  async function saveVisit() {
    if (!form) return; if (!form.project) return setErr("Choose the project."); if (!form.from) return setErr("Enter the first working day.");
    if (await run("visit_save", { p_visit: form.id, p_employee: emp.id, p_project: form.project, p_from: form.from, p_arrived: form.arrived || null, p_to: form.to || null, p_left_site: form.left || null, p_note: form.note }, form.id ? "Visit updated ✓" : "Visit started ✓")) setForm(null);
  }
  // "Pay now": what the month's payroll would pay them as things stand (all their visits in that month, less anything already handed over)
  async function openPay(v: Visit) {
    const ym = v.to_date!.slice(0, 7); setErr(""); setMsg(""); setBusy(true);
    const { d, err: e } = await fetchPayroll(v.project_id, ym); setBusy(false);
    let due: number | null = null, why = "";
    if (!d) why = e || "The payroll figures could not be loaded.";
    else if (d.run?.status === "approved") why = `The ${monthName(ym)} payroll is already approved: it pays them itself.`;
    else { const pe = d.emps.find((x) => x.id === emp.id);
      if (!pe) why = "They have no pay to work out for that month yet.";
      else { const r = computeLine(pe, ym, d.att[pe.id] ?? {}, d.revs[pe.id] ?? [], d.adjs.filter((a) => a.employee_id === pe.id && !a.voided_at) as Adjustment[], owedFrom(d, pe.id), d.revArr[pe.id] ?? [], {}, null, otFor(d, pe.id), bonusFor(d, pe.id));
        if (r.blockers.length) why = r.blockers.join(" "); else if (!r.line) why = "Nothing to pay for that month."; else due = Math.max(0, Math.round(r.line.net)); } }
    setPay({ visit: v, ym, amount: due != null ? String(due) : "", due, why, paid_on: today, mode: "bank", ref: "", file: null });
  }
  async function savePay() {
    if (!pay) return; const amt = Math.round(Number(pay.amount.replace(/[^\d.]/g, "")) || 0);
    if (amt <= 0) return setErr("Enter the amount paid."); if (!pay.file) return setErr("Attach the proof of payment (a screenshot or the receipt).");
    setErr(""); setBusy(true);
    try {
      const file = /^image\//.test(pay.file.type) ? (await compressPhoto(pay.file)).file : pay.file;
      const fd = new FormData(); fd.append("file", file); fd.append("employeeId", emp.id); fd.append("docType", "visitpay");
      const up = await fetch("/api/docs/upload", { method: "POST", body: fd }); if (!up.ok) { setErr(await up.text()); return; }
      const { path } = await up.json();
      const { error } = await sb().rpc("visit_pay", { p_visit: pay.visit.id, p_month: monthStart(pay.ym), p_amount: amt, p_paid_on: pay.paid_on, p_mode: pay.mode, p_ref: pay.ref, p_proof: path });
      if (error) { setErr(error.message); return; }
      setMsg(`₹${inr(amt)} recorded on the visit ✓ The ${monthName(pay.ym)} payroll will deduct it.`); setPay(null); await load();
    } finally { setBusy(false); }
  }

  if (off || visits === null) return null;
  const openVisit = visits.find((v) => !v.to_date); const onSite = visits.find((v) => { const s = stateOf(v, today); return s === "working" || s === "arrived" || s === "leaving"; });
  const inp = (label: string, key: "arrived" | "from" | "to" | "left", hint = "") => <label className="block"><span className="lbl">{label}</span><input className="inp" type="date" value={form![key]} onChange={(e) => setForm({ ...form!, [key]: e.target.value })} />{hint && <span className="text-[11px] text-slate-500">{hint}</span>}</label>;
  return (
    <section className="card space-y-3" data-visits>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Employment</h3>
        <span className={`rounded-full px-2 py-0.5 text-[11px] ${onCall ? (onSite ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800") : "bg-slate-100 text-slate-700"}`}>{onCall ? (onSite ? `On-call · on site at ${pname(onSite.project_id)}` : "On-call · off site") : "Regular"}</span>
        {!onCall && !conv && <button className="btn btn-sm sm:ml-auto" onClick={() => { setErr(""); setMsg(""); setConv({ gone: false, to: today, left: "" }); }}>Change to On-call…</button>}
        {onCall && !form && <button className="btn btn-sm btn-primary sm:ml-auto" disabled={!!openVisit} title={openVisit ? "End the current visit first" : ""} onClick={() => { setErr(""); setMsg(""); setForm({ id: null, project: visits[0]?.project_id ?? projects[0]?.id ?? "", arrived: "", from: today, to: "", left: "", note: "" }); }}>Start a visit</button>}
      </div>
      {!onCall && !conv && <p className="text-xs text-slate-500">Regular: on the site&apos;s attendance every day from joining. On-call is for someone who comes for a while, goes home and may be called back: they stay onboarded, and are on the attendance and in the payroll only for their visits.</p>}
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700" role="status">{msg}</p>}

      {conv && <div className="rounded-xl border border-slate-200 p-3 space-y-3 text-sm">
        <p><b>Change {emp.full_name} to On-call.</b> Their time so far becomes their first visit: working from their joining date ({dmy(emp.join_date)}){(emp as Employee & { arrived_on?: string | null }).arrived_on ? `, arrived ${dmy((emp as Employee & { arrived_on?: string | null }).arrived_on!)}` : ""}. Attendance and payroll already recorded stay as they are.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <label className="flex items-center gap-2"><input type="radio" checked={!conv.gone} onChange={() => setConv({ ...conv, gone: false })} />Still on site</label>
          <label className="flex items-center gap-2"><input type="radio" checked={conv.gone} onChange={() => setConv({ ...conv, gone: true })} />Already gone (or leaving)</label></div>
        {conv.gone && <div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="lbl">Last working day</span><input className="inp" type="date" max={today} value={conv.to} onChange={(e) => setConv({ ...conv, to: e.target.value })} /></label>
          <label className="block"><span className="lbl">Left the site on <span className="font-normal text-slate-400">(if later)</span></span><input className="inp" type="date" min={conv.to} value={conv.left} onChange={(e) => setConv({ ...conv, left: e.target.value })} /></label></div>}
        <p className="text-xs text-slate-500">From then on: no leave, weekly offs and holidays unpaid, paid only for the days marked present, and never held back by the 20th rule.</p>
        <div className="flex flex-wrap gap-2"><button className="btn btn-primary" disabled={busy} onClick={async () => { if (await run("oncall_convert", { p_employee: emp.id, p_to: conv.gone ? conv.to || null : null, p_left_site: conv.gone ? conv.left || null : null }, `${emp.full_name} is now on call ✓`)) setConv(null); }}>{busy ? "Saving…" : "Change to On-call"}</button>
          <button className="btn" onClick={() => setConv(null)}>Cancel</button></div>
      </div>}

      {form && <div className="rounded-xl border border-slate-200 p-3 space-y-3 text-sm">
        <div className="font-medium">{form.id ? "Change the visit" : "Start a visit"}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2"><span className="lbl">Project</span><select className="inp" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value })}>{!form.project && <option value="">Choose…</option>}{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          {inp("Arrived on site (if before working)", "arrived", "Meals from this day.")}{inp("First working day", "from", "Attendance and pay from this day.")}
          {inp("Last working day", "to", "Leave blank while they are still here.")}{inp("Left the site on (if later)", "left", "Meals until this day.")}
          <label className="block sm:col-span-2"><span className="lbl">Note <span className="font-normal text-slate-400">(what they came for)</span></span><input className="inp" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label></div>
        <div className="flex flex-wrap gap-2"><button className="btn btn-primary" disabled={busy} onClick={saveVisit}>{busy ? "Saving…" : form.id ? "Save" : "Start the visit"}</button><button className="btn" onClick={() => setForm(null)}>Cancel</button></div>
      </div>}

      {pay && <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 space-y-3 text-sm" data-visit-pay>
        <div className="font-medium">Pay now: {pname(pay.visit.project_id)}, {dmy(pay.visit.from_date)} to {dmy(pay.visit.to_date)}</div>
        {pay.due != null ? <p>The {monthName(pay.ym)} payroll would pay them <b>₹{inr(pay.due)}</b> as things stand (their days in {monthName(pay.ym)}, after PF, ESI and PT, less anything already handed over).{pay.visit.from_date.slice(0, 7) !== pay.ym ? ` Days before ${monthName(pay.ym)} are paid by that month's own payroll.` : ""}</p>
          : <p className="text-amber-900">{pay.why}</p>}
        {pay.due != null && <><div className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="lbl">Amount paid (₹)</span><input className="inp" inputMode="numeric" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></label>
          <label className="block"><span className="lbl">Paid on</span><input className="inp" type="date" max={today} value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></label>
          <label className="block"><span className="lbl">How</span><select className="inp" value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}><option value="bank">Bank transfer</option><option value="upi">UPI</option><option value="cash">Cash</option></select></label>
          <label className="block"><span className="lbl">Reference <span className="font-normal text-slate-400">(UTR, if any)</span></span><input className="inp" value={pay.ref} onChange={(e) => setPay({ ...pay, ref: e.target.value })} /></label>
          <label className="block sm:col-span-2"><span className="lbl">Proof of payment</span><input className="inp" type="file" accept="image/*,application/pdf" onChange={(e) => setPay({ ...pay, file: e.target.files?.[0] ?? null })} /></label></div>
          <p className="text-xs text-slate-500">It is recorded on this visit, not as an advance. The {monthName(pay.ym)} payroll still shows their full line for the registers and deducts this amount, so it is not paid twice.</p></>}
        <div className="flex flex-wrap gap-2">{pay.due != null && <button className="btn btn-primary" disabled={busy} onClick={savePay}>{busy ? "Saving…" : "Record the payment"}</button>}<button className="btn" onClick={() => setPay(null)}>Close</button></div>
      </div>}

      {onCall && (visits.length ? <ul className="divide-y divide-slate-100" data-visit-list>{visits.map((v) => { const st = stateOf(v, today); return (
        <li key={v.id} className="py-2.5 space-y-1.5 text-sm">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{pname(v.project_id)}</span><span className={`rounded-full px-2 py-0.5 text-[11px] ${STATE[st].cls}`}>{STATE[st].text}</span>
            <span className="text-slate-600">Working {dmy(v.from_date)} {v.to_date ? `to ${dmy(v.to_date)}` : "· still here"}</span></div>
          <div className="text-xs text-slate-500">{[v.arrived_on && v.arrived_on !== v.from_date ? `arrived ${dmy(v.arrived_on)}` : "", v.left_site_on && v.left_site_on !== v.to_date ? `left the site ${dmy(v.left_site_on)}` : "", v.note].filter(Boolean).join(" · ")}</div>
          {v.pay_amount != null && <div className="text-xs text-emerald-800">Paid ₹{inr(Number(v.pay_amount))} on {dmy(v.paid_on)} by {MODE[v.pay_mode ?? ""] ?? v.pay_mode}{v.pay_ref ? `, ref. ${v.pay_ref}` : ""} (for {monthName(v.pay_month!.slice(0, 7))})
            {v.pay_proof_path && <a className="ml-2 underline text-blue-700" href={`/api/docs/view?path=${encodeURIComponent(v.pay_proof_path)}`} target="_blank" rel="noreferrer">Proof</a>}
            {admin && <button className="ml-2 underline text-slate-500" onClick={() => confirm("Remove this payment from the visit? The payroll will then pay the full amount.") && run("visit_pay_void", { p_visit: v.id }, "Payment removed.")}>Remove</button>}</div>}
          <div className="flex flex-wrap gap-2">
            {!v.to_date && <button className="btn btn-sm btn-primary" onClick={() => { setErr(""); setMsg(""); setForm({ id: v.id, project: v.project_id, arrived: v.arrived_on ?? "", from: v.from_date, to: today, left: "", note: v.note }); }}>End the visit</button>}
            {v.pay_amount == null && <button className="btn btn-sm" onClick={() => { setErr(""); setMsg(""); setForm({ id: v.id, project: v.project_id, arrived: v.arrived_on ?? "", from: v.from_date, to: v.to_date ?? "", left: v.left_site_on ?? "", note: v.note }); }}>Change dates</button>}
            {v.to_date && v.pay_amount == null && <button className="btn btn-sm" disabled={busy} onClick={() => openPay(v)}>Pay now</button>}
            {v.pay_amount == null && visits.length > 1 && <button className="text-xs underline text-slate-500" onClick={() => confirm("Remove this visit? Only possible when nothing is marked in it.") && run("visit_delete", { p_visit: v.id }, "Visit removed.")}>Remove</button>}
          </div>
        </li>); })}</ul> : <p className="text-sm text-slate-500">No visits yet.</p>)}
      {onCall && <p className="text-[11px] text-slate-400">Between visits they are on no attendance sheet and in no payroll, but stay onboarded: not on the Offboarded list and not shown as left in the compliance pack. Without "Pay now" a visit is paid with that month&apos;s payroll.
        {visits.length === 1 && onSite ? <> <button className="underline" onClick={() => confirm(`Change ${emp.full_name} back to Regular? They will be on the attendance every day again.`) && run("oncall_revert", { p_employee: emp.id }, `${emp.full_name} is Regular again ✓`)}>Change back to Regular</button></> : null}</p>}
    </section>
  );
}
