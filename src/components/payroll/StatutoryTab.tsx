"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { monthName, monthStart, statDue, statutoryTotals } from "@/lib/payroll";
import type { usePayroll } from "@/lib/payrollData";
import { prepareUpload, MAX_UPLOAD } from "@/lib/compress";

type P = ReturnType<typeof usePayroll>;
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const proofUrl = (p: string) => `/api/payroll/proof?path=${encodeURIComponent(p)}`;
const KIND = { pf: "Provident fund", esi: "ESI", pt: "Professional tax", tds: "TDS", other: "Other" } as const;

// What is to be remitted to the authorities for the month (from the approved payroll) and what has been remitted.
// Each remittance posts a Statutory / compliance expense on the project; the salary expense is the net, so nothing is counted twice.
export default function StatutoryTab({ P, pid, ym, today }: { P: P; pid: string; ym: string; today: string }) {
  const d = P.d!; const run = d.run; const approved = run?.status === "approved";
  const [f, setF] = useState({ kind: "pf", amount: "", paid_on: today, challan_no: "", note: "" }); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [file, setFile] = useState<File | null>(null); const [busy, setBusy] = useState("");
  const t = statutoryTotals(approved ? d.lines : [], approved ? d.ptCompany : 0);
  const mine = d.stat.filter((s) => s.pay_month === monthStart(ym) || s.pay_month.slice(0, 7) === ym);
  const paidOf = (k: string) => mine.filter((s) => s.kind === k && !s.voided_at).reduce((s, x) => s + x.amount, 0);
  const rows = [{ k: "pf" as const, label: "Provident fund", parts: `employee ₹${inr(t.pfEmp)} + employer ₹${inr(t.pfEr)} + admin / EDLI ₹${inr(t.pfAdmin)}`, total: t.pf }, { k: "esi" as const, label: "ESI", parts: `employee ₹${inr(t.esiEmp)} + employer ₹${inr(t.esiEr)}`, total: t.esi }, { k: "pt" as const, label: "Professional tax", parts: t.ptEr ? `deducted from employees ₹${inr(t.ptEmp)} + paid by the company ₹${inr(t.ptEr)}` : "deducted from employees", total: t.pt }];
  // Sends the challan / receipt to storage and returns where it is, or null (with the error shown).
  async function upload(picked: File): Promise<string | null> {
    const p = await prepareUpload(picked); if (p.size > MAX_UPLOAD) { setErr("The file is larger than 5 MB."); return null; }
    const fd = new FormData(); fd.set("file", p); fd.set("projectId", pid); fd.set("kind", "statutory"); const r = await fetch("/api/payroll/proof", { method: "POST", body: fd });
    if (!r.ok) { setErr(await r.text()); return null; } return (await r.json()).path;
  }
  async function attach(id: string, picked: File | undefined) {
    if (!picked) return; setErr(""); setBusy(id); const path = await upload(picked); if (!path) { setBusy(""); return; }
    const { error } = await supabase().from("statutory_payments").update({ proof_path: path }).eq("id", id); setBusy(""); if (error) { setErr(error.message); return; }
    setMsg("Proof of payment attached ✓"); setTimeout(() => setMsg(""), 4000); P.load();
  }
  async function add() {
    const amount = parseFloat(f.amount); if (!(amount > 0)) { setErr("Enter the amount."); return; } setErr(""); setBusy("new");
    let proof_path: string | null = null; if (file) { proof_path = await upload(file); if (!proof_path) { setBusy(""); return; } }
    const { error } = await supabase().from("statutory_payments").insert({ project_id: pid, pay_month: monthStart(ym), kind: f.kind, amount, paid_on: f.paid_on, challan_no: f.challan_no.trim(), note: f.note.trim(), ...(proof_path ? { proof_path } : {}) }); setBusy(""); if (error) { setErr(error.message); return; }
    setF({ ...f, amount: "", challan_no: "", note: "" }); setFile(null); setMsg("Recorded and posted to the project's Statutory / compliance expenses ✓"); setTimeout(() => setMsg(""), 5000); P.load();
  }
  async function voidIt(id: string) { if (!confirm("Void this remittance? It stays in the list, marked void, and its expense is removed.")) return; const { error } = await supabase().from("statutory_payments").update({ voided_at: new Date().toISOString() }).eq("id", id); if (error) { setErr(error.message); return; } P.load(); }
  return (
    <div className="space-y-4" data-stat>
      {!approved && <p className="card text-sm text-slate-500">The statutory amounts come from the approved payroll for {monthName(ym)}. Approve the payroll first. You can still record a remittance below.</p>}
      <section className="card space-y-2"><h2 className="font-medium">To remit for {monthName(ym)}</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm min-w-[36rem]"><thead className="text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="text-left py-1">Item</th><th className="text-left">Made up of</th><th className="text-right">Due</th><th className="text-left pl-3">By</th><th className="text-right">Remitted</th><th className="text-right">Left</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{rows.map((r) => { const left = Math.max(0, r.total - paidOf(r.k)); const by = statDue(ym, r.k); return <tr key={r.k}><td className="py-2 font-medium">{r.label}</td><td className="text-xs text-slate-500">{approved ? r.parts : "—"}</td><td className="text-right tabular-nums">₹{inr(r.total)}</td><td className={`pl-3 ${left > 0 && today > by ? "text-rose-700 font-medium" : "text-slate-500"}`}>{new Date(by + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</td><td className="text-right tabular-nums">₹{inr(paidOf(r.k))}</td><td className={`text-right tabular-nums ${left > 0 ? "text-amber-800 font-medium" : ""}`}>₹{inr(left)}</td></tr>; })}</tbody></table></div>
        <p className="text-xs text-slate-400">PF and ESI are due by the 15th of the next month; Professional tax by the last day of the payroll month. Check the dates and the wage month with your CA.</p></section>
      <PtStatement pid={pid} ym={ym} />
      <section className="card space-y-3"><h2 className="font-medium">Record a remittance</h2>
        {err && <p className="warn">{err}</p>}{msg && <p className="text-sm text-green-700">{msg}</p>}
        <div className="flex flex-wrap gap-2 items-end"><select className="inp !w-40" aria-label="Remittance type" value={f.kind} onChange={(e) => { const k = e.target.value; const r = rows.find((x) => x.k === k); setF({ ...f, kind: k, amount: r ? String(Math.max(0, r.total - paidOf(k)) || "") : f.amount }); }}>{(Object.keys(KIND) as (keyof typeof KIND)[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>
          <input className="inp !w-32" inputMode="decimal" placeholder="Amount ₹" aria-label="Remittance amount" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /><input className="inp !w-40" type="date" aria-label="Remitted on" value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} />
          <input className="inp !w-40" placeholder="Challan no." aria-label="Challan number" value={f.challan_no} onChange={(e) => setF({ ...f, challan_no: e.target.value })} /><input className="inp !w-48" placeholder="Note" aria-label="Remittance note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          <label className="text-xs text-slate-500">Proof of payment (optional)<input key={file ? "f" : "n"} type="file" accept="image/*,application/pdf" aria-label="Proof of payment" className="ml-2 text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          <button className="btn btn-primary" disabled={busy === "new"} onClick={add}>{busy === "new" ? "Saving…" : "Record"}</button></div>
        <ul className="divide-y divide-slate-100 text-sm" data-stat-list>{mine.map((s) => <li key={s.id} className={`py-2 flex flex-wrap items-center gap-x-3 ${s.voided_at ? "text-slate-400 line-through" : ""}`}><span className="tabular-nums w-24">{s.paid_on}</span><span className="w-32">{KIND[s.kind]}</span><span className="tabular-nums w-28">₹{inr(s.amount)}</span><span className="text-xs text-slate-400 flex-1 truncate">{s.challan_no}{s.note ? ` · ${s.note}` : ""}</span><span className="text-xs no-underline">{s.proof_path && <a className="tlink" href={proofUrl(s.proof_path)} target="_blank" rel="noreferrer">Proof</a>}{!s.voided_at && (busy === s.id ? <span className="text-slate-400 ml-2">Uploading…</span> : <label className="tlink cursor-pointer ml-2">{s.proof_path ? "Replace proof" : "Attach proof"}<input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { attach(s.id, e.target.files?.[0]); e.target.value = ""; }} /></label>)}</span>{s.voided_at ? <span className="text-xs">void</span> : <button className="text-xs text-red-700 underline" onClick={() => voidIt(s.id)}>Void</button>}</li>)}</ul>
        {!mine.length && <p className="text-sm text-slate-400">Nothing remitted for {monthName(ym)} yet.</p>}</section>
    </div>
  );
}

/** The Professional Tax statement for one or more months: who was on the approved payroll, what they earned, their slab and the PT (deducted or paid by the
 *  company), with the summary by slab and the payments. For this project, or all projects (the PTRC return is filed for the company). PDF or Excel. */
function PtStatement({ pid, ym }: { pid: string; ym: string }) {
  const [from, setFrom] = useState(ym); const [to, setTo] = useState(ym); const [all, setAll] = useState(false);
  useEffect(() => { setFrom(ym); setTo(ym); }, [ym]);
  const ok = /^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to) && from <= to;
  const href = (xlsx: boolean) => `/api/payroll-pt?from=${from}&to=${to}${all ? "" : `&project=${pid}`}${xlsx ? "&fmt=xlsx" : ""}`;
  return (
    <section className="card space-y-2" data-pt-statement><h2 className="font-medium">Professional Tax statement</h2>
      <p className="text-xs text-slate-500">Everyone on the approved payroll each month, what they earned for the days worked, their slab and their PT (as on their salary slip), then the summary by slab and the payments. Ready to hand to a client. All projects is what is filed under the company&apos;s PTRC.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="lbl">From</label><input type="month" className="inp !w-40" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} /></div>
        <div><label className="lbl">To</label><input type="month" className="inp !w-40" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        <div><label className="lbl">For</label><select className="inp !w-44" value={all ? "all" : "this"} onChange={(e) => setAll(e.target.value === "all")}><option value="this">This project</option><option value="all">All projects</option></select></div>
        <a className={`btn btn-primary ${ok ? "" : "pointer-events-none opacity-50"}`} href={href(false)} target="_blank" rel="noreferrer">PDF</a>
        <a className={`btn ${ok ? "" : "pointer-events-none opacity-50"}`} href={href(true)}>Excel</a>
      </div>
    </section>);
}
