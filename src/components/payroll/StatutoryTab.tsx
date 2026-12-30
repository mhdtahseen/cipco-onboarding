"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { monthName, monthStart, statDue, statutoryTotals } from "@/lib/payroll";
import type { usePayroll } from "@/lib/payrollData";
import { prepareUpload, MAX_UPLOAD } from "@/lib/compress";
import BonusCard from "./BonusCard";

type P = ReturnType<typeof usePayroll>;
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const proofUrl = (p: string) => `/api/payroll/proof?path=${encodeURIComponent(p)}`;
const KIND = { pf: "Provident fund", esi: "ESI", pt: "Professional tax", tds: "TDS", other: "Other" } as const;
type Kind = keyof typeof KIND;
type FileKind = "challan" | "receipt" | "ecr" | "other";
type SFile = { id: string; payment_id: string; kind: FileKind; path: string; name: string };
const FILE_LABEL: Record<FileKind, string> = { challan: "Challan", ecr: "ECR / contribution statement", receipt: "Payment receipt", other: "Proof" };
/** The papers each kind of remittance has (2026-12-statutory-files.sql). The compliance pack reads them from here. */
const FILES_OF: Record<Kind, FileKind[]> = { pf: ["challan", "ecr", "receipt"], esi: ["challan", "ecr", "receipt"], pt: ["challan", "receipt"], tds: ["challan", "receipt"], other: ["other"] };
const dm = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

// Payroll → Statutory: what is to be remitted to the authorities for the month (from the approved payroll), what has been remitted, and its papers.
//   One card each for PF, ESI and Professional tax: the amount, when it is due, where it stands, and "Record payment". A payment is recorded with its
//   challan and receipt (and the ECR for PF); a paper can be added later. The compliance pack of a bill takes the PF and PT papers from here.
//   Each remittance posts a Statutory / compliance expense on the project; the salary expense is the net, so nothing is counted twice.
export default function StatutoryTab({ P, pid, ym, today }: { P: P; pid: string; ym: string; today: string }) {
  const d = P.d!; const run = d.run; const approved = run?.status === "approved";
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState("");
  const [rec, setRec] = useState<{ kind: Kind; amount: string; paid_on: string; challan_no: string; note: string; files: Partial<Record<FileKind, File>> } | null>(null);
  const [files, setFiles] = useState<SFile[]>([]); const [legacy, setLegacy] = useState(false);   // legacy: before 2026-12-statutory-files.sql, one proof per payment
  const t = statutoryTotals(approved ? d.lines : [], approved ? d.ptCompany : 0, ym);
  const mine = d.stat.filter((s) => s.pay_month === monthStart(ym) || s.pay_month.slice(0, 7) === ym);
  const ids = mine.map((s) => s.id).join(",");
  async function loadFiles() {
    if (!ids) { setFiles([]); return; }
    const { data, error } = await supabase().from("statutory_payment_files").select("id, payment_id, kind, path, name").in("payment_id", ids.split(",")).order("created_at");
    if (error) { setLegacy(true); setFiles(mine.filter((s) => s.proof_path).map((s) => ({ id: "p" + s.id, payment_id: s.id, kind: "other", path: s.proof_path!, name: "Proof" }))); return; }
    setLegacy(false); setFiles((data || []) as SFile[]);
  }
  useEffect(() => { loadFiles(); }, [ids]);   // eslint-disable-line react-hooks/exhaustive-deps
  const paidOf = (k: string) => mine.filter((s) => s.kind === k && !s.voided_at).reduce((s, x) => s + x.amount, 0);
  const cards = [{ k: "pf" as const, parts: `Employee ₹${inr(t.pfEmp)} + employer ₹${inr(t.pfEr)} + admin / EDLI ₹${inr(t.pfAdmin)}`, total: t.pf }, { k: "esi" as const, parts: `Employee ₹${inr(t.esiEmp)} + employer ₹${inr(t.esiEr)}`, total: t.esi },
    { k: "pt" as const, parts: t.ptEr ? `Deducted from employees ₹${inr(t.ptEmp)} + paid by the company ₹${inr(t.ptEr)}` : "Deducted from employees", total: t.pt }];
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 5000); };
  // Sends a challan / receipt to storage and returns where it is, or null (with the error shown).
  async function upload(picked: File): Promise<string | null> {
    const p = await prepareUpload(picked); if (p.size > MAX_UPLOAD) { setErr("The file is larger than 5 MB."); return null; }
    const fd = new FormData(); fd.set("file", p); fd.set("projectId", pid); fd.set("kind", "statutory"); const r = await fetch("/api/payroll/proof", { method: "POST", body: fd });
    if (!r.ok) { setErr(await r.text()); return null; } return (await r.json()).path;
  }
  async function attach(id: string, kind: FileKind, picked: File | undefined) {
    if (!picked) return; setErr(""); setBusy(id + kind); const path = await upload(picked); if (!path) { setBusy(""); return; }
    const { error } = legacy ? await supabase().from("statutory_payments").update({ proof_path: path }).eq("id", id) : await supabase().from("statutory_payment_files").insert({ payment_id: id, kind, path, name: picked.name });
    setBusy(""); if (error) { setErr(error.message); return; } flash(`${FILE_LABEL[kind]} attached ✓`); if (legacy) P.load(); else loadFiles();
  }
  async function removeFile(f: SFile) { if (!confirm(`Remove this ${FILE_LABEL[f.kind].toLowerCase()}?`)) return; setErr(""); const { error } = await supabase().from("statutory_payment_files").delete().eq("id", f.id); if (error) { setErr(error.message); return; } loadFiles(); }
  const open = (kind: Kind, total = 0) => { setErr(""); setRec({ kind, amount: total ? String(Math.max(0, Math.round((total - paidOf(kind)) * 100) / 100) || "") : "", paid_on: today, challan_no: "", note: "", files: {} }); };
  async function save() {
    if (!rec) return; const amount = parseFloat(rec.amount); if (!(amount > 0)) { setErr("Enter the amount paid."); return; } setErr(""); setBusy("new");
    const up: { kind: FileKind; path: string; name: string }[] = [];
    for (const k of FILES_OF[rec.kind]) { const f = rec.files[k]; if (!f) continue; const path = await upload(f); if (!path) { setBusy(""); return; } up.push({ kind: k, path, name: f.name }); }
    const { data, error } = await supabase().from("statutory_payments").insert({ project_id: pid, pay_month: monthStart(ym), kind: rec.kind, amount, paid_on: rec.paid_on, challan_no: rec.challan_no.trim(), note: rec.note.trim(), ...(legacy && up[0] ? { proof_path: up[0].path } : {}) }).select("id").single();
    if (error) { setBusy(""); setErr(error.message); return; }
    if (!legacy && up.length) { const r = await supabase().from("statutory_payment_files").insert(up.map((u) => ({ ...u, payment_id: data.id }))); if (r.error) setErr(`The payment is recorded, but its files were not saved: ${r.error.message}. Add them on the payment below.`); }
    setBusy(""); setRec(null); flash("Recorded and posted to the project's Statutory / compliance expenses ✓"); P.load();
  }
  async function voidIt(id: string) { if (!confirm("Void this remittance? It stays in the list, marked void, and its expense is removed.")) return; const { error } = await supabase().from("statutory_payments").update({ voided_at: new Date().toISOString() }).eq("id", id); if (error) { setErr(error.message); return; } P.load(); }

  const payment = (s: (typeof mine)[number]) => { const fs = files.filter((f) => f.payment_id === s.id); const want = legacy ? (["other"] as FileKind[]) : FILES_OF[s.kind as Kind]; const missing = want.filter((k) => !fs.some((f) => f.kind === k));
    return (
      <li key={s.id} className={`py-2 space-y-1.5 ${s.voided_at ? "opacity-60" : ""}`}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm"><span className="tabular-nums text-slate-500">{dm(s.paid_on)}</span><b className={`tabular-nums ${s.voided_at ? "line-through" : ""}`}>₹{inr(s.amount)}</b>{s.challan_no && <span className="text-slate-600">Challan {s.challan_no}</span>}{s.note && <span className="text-xs text-slate-400">{s.note}</span>}
          {s.voided_at ? <span className="text-xs rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">void</span> : <button type="button" className="ml-auto text-xs text-red-700 underline" onClick={() => voidIt(s.id)}>Void</button>}</div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {fs.map((f) => <span key={f.id} className="inline-flex items-center gap-1 rounded-full bg-green-50 text-green-800 pl-2 pr-1 py-0.5"><a className="underline" href={proofUrl(f.path)} target="_blank" rel="noreferrer">{FILE_LABEL[f.kind]}</a>{!s.voided_at && !legacy && <button type="button" className="px-1 text-green-700 hover:text-red-700" aria-label={`Remove ${FILE_LABEL[f.kind]}`} onClick={() => removeFile(f)}>✕</button>}</span>)}
          {!s.voided_at && missing.map((k) => busy === s.id + k ? <span key={k} className="text-slate-400">Uploading…</span> : <label key={k} className="inline-flex items-center rounded-full border border-dashed border-amber-400 text-amber-800 px-2 py-0.5 cursor-pointer hover:bg-amber-50">+ {FILE_LABEL[k]}<input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { attach(s.id, k, e.target.files?.[0]); e.target.value = ""; }} /></label>)}
        </div>
      </li>); };
  const others = mine.filter((s) => s.kind === "tds" || s.kind === "other");
  const form = rec && <section className="card space-y-3 !border-blue-300" data-stat-form>
    <h2 className="font-medium">Record a payment: {KIND[rec.kind]}, {monthName(ym)}</h2>
    <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
      <label><span className="lbl">Amount paid (₹)</span><input className="inp" inputMode="decimal" autoFocus value={rec.amount} onChange={(e) => setRec({ ...rec, amount: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <label><span className="lbl">Paid on</span><input className="inp" type="date" max={today} value={rec.paid_on} onChange={(e) => setRec({ ...rec, paid_on: e.target.value })} /></label>
      <label><span className="lbl">Challan / reference no.</span><input className="inp" value={rec.challan_no} onChange={(e) => setRec({ ...rec, challan_no: e.target.value })} /></label>
      <label><span className="lbl">Note (optional)</span><input className="inp" value={rec.note} onChange={(e) => setRec({ ...rec, note: e.target.value })} /></label>
    </div>
    <div className={`grid gap-3 ${FILES_OF[rec.kind].length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>{(legacy ? (["other"] as FileKind[]) : FILES_OF[rec.kind]).map((k) => <label key={k} className="block rounded-xl border border-dashed border-slate-300 p-3"><span className="lbl">{FILE_LABEL[k]}</span>
      <input type="file" accept="image/*,application/pdf" className="block w-full text-sm" onChange={(e) => setRec({ ...rec, files: { ...rec.files, [k]: e.target.files?.[0] } })} /><span className="text-xs text-slate-400">{rec.files[k] ? rec.files[k]!.name : "Photo or PDF. It can be added later."}</span></label>)}</div>
    <p className="text-xs text-slate-500">It posts to the project&apos;s Statutory / compliance expenses and comes off Expenses → Due.{rec.kind === "pf" || rec.kind === "pt" || rec.kind === "esi" ? " The papers go into the compliance pack of the bill for this month: nothing needs uploading there." : ""} A payment is never edited: void it and record the right one.</p>
    <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary" disabled={busy === "new"} onClick={save}>{busy === "new" ? "Saving…" : "Record payment"}</button><button type="button" className="btn" onClick={() => setRec(null)}>Cancel</button></div>
  </section>;
  return (
    <div className="space-y-4" data-stat>
      {!approved && <p className="card text-sm text-slate-500">The amounts come from the approved payroll for {monthName(ym)}. Approve the payroll first. You can still record a payment.</p>}
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700" role="status">{msg}</p>}
      <div className="grid gap-3 lg:grid-cols-3">{cards.map((r) => { const paid = paidOf(r.k), left = Math.max(0, Math.round((r.total - paid) * 100) / 100), by = statDue(ym, r.k); const list = mine.filter((s) => s.kind === r.k);
        const st = r.total <= 0 && paid <= 0 ? { t: "Nothing due", c: "bg-slate-100 text-slate-600" } : left <= 0.5 ? { t: "Remitted ✓", c: "bg-green-50 text-green-800" } : today > by ? { t: `Overdue since ${dm(by)}`, c: "bg-rose-50 text-rose-800" } : paid > 0 ? { t: `Part remitted · due ${dm(by)}`, c: "bg-amber-50 text-amber-800" } : { t: `Due by ${dm(by)}`, c: "bg-amber-50 text-amber-800" };
        return (
          <section key={r.k} className="card !p-4 space-y-3" data-stat-card={r.k}>
            <div className="flex items-start gap-2"><h2 className="font-medium flex-1">{KIND[r.k]}</h2><span className={`text-xs rounded-full px-2 py-0.5 whitespace-nowrap ${st.c}`}>{st.t}</span></div>
            <div><div className="text-2xl font-semibold tabular-nums">₹{inr(r.total)}</div><div className="text-xs text-slate-500">{approved ? r.parts : "From the approved payroll"}</div></div>
            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden><div className="h-full bg-green-500" style={{ width: `${r.total > 0 ? Math.min(100, (paid / r.total) * 100) : 0}%` }} /></div>
            <div className="flex justify-between text-sm tabular-nums"><span className="text-slate-500">Remitted <b className="text-slate-800">₹{inr(paid)}</b></span><span className={left > 0 ? "text-amber-800" : "text-slate-500"}>Left <b>₹{inr(left)}</b></span></div>
            {(left > 0 || r.total <= 0) && rec?.kind !== r.k && <button type="button" className={`btn w-full justify-center ${left > 0 ? "btn-primary" : ""}`} onClick={() => open(r.k, r.total)}>Record payment</button>}
            {list.length > 0 && <ul className="divide-y divide-slate-100 border-t border-slate-100">{list.map(payment)}</ul>}
          </section>); })}</div>
      {form}
      <p className="text-xs text-slate-400">PF and ESI are due by the 15th of the next month; Professional tax by the last day of the payroll month. Check the dates and the wage month with your CA.</p>
      <section className="card space-y-2"><div className="flex flex-wrap items-center gap-2"><h2 className="font-medium sm:mr-auto">Other remittances <span className="text-xs font-normal text-slate-400">TDS and anything else</span></h2>
        {!rec && <><button type="button" className="btn btn-sm" onClick={() => open("tds")}>Record TDS</button><button type="button" className="btn btn-sm" onClick={() => open("other")}>Record another</button></>}</div>
        {others.length ? <div className="divide-y divide-slate-100">{others.map((s) => <div key={s.id}><div className="text-xs text-slate-400 pt-1.5">{KIND[s.kind]}</div><ul>{payment(s)}</ul></div>)}</div> : <p className="text-sm text-slate-400">None for {monthName(ym)}.</p>}</section>
      <BonusCard pid={pid} ym={ym} today={today} />
      <EsiStatement pid={pid} ym={ym} />
      <PtStatement pid={pid} ym={ym} />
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

/** The ESI contribution statement for one or more months: everyone covered on the approved payroll, with their ESIC number, days, wages and both shares, and
 *  what was remitted. The Excel also has a sheet in the ESIC portal's upload columns. For this project, or all projects (the contribution is filed for the company). */
function EsiStatement({ pid, ym }: { pid: string; ym: string }) {
  const [from, setFrom] = useState(ym); const [to, setTo] = useState(ym); const [all, setAll] = useState(false);
  useEffect(() => { setFrom(ym); setTo(ym); }, [ym]);
  const ok = /^\d{4}-\d{2}$/.test(from) && /^\d{4}-\d{2}$/.test(to) && from <= to;
  const href = (xlsx: boolean) => `/api/payroll-esi?from=${from}&to=${to}${all ? "" : `&project=${pid}`}${xlsx ? "&fmt=xlsx" : ""}`;
  return (
    <section className="card space-y-2" data-esi-statement><h2 className="font-medium">ESI contribution statement</h2>
      <p className="text-xs text-slate-500">Everyone covered by ESI on the approved payroll (monthly pay of ₹21,000 or less): ESIC number, days, wages, the employee&apos;s 0.75% and the employer&apos;s 3.25%. The Excel also has a sheet in the ESIC portal&apos;s upload columns: copy its rows into the portal&apos;s template, file the monthly contribution, pay the challan, then record the payment above with the challan, the contribution statement and the receipt.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="lbl">From</label><input type="month" className="inp !w-40" value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value); }} /></div>
        <div><label className="lbl">To</label><input type="month" className="inp !w-40" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
        <div><label className="lbl">For</label><select className="inp !w-44" value={all ? "all" : "this"} onChange={(e) => setAll(e.target.value === "all")}><option value="this">This project</option><option value="all">All projects</option></select></div>
        <a className={`btn btn-primary ${ok ? "" : "pointer-events-none opacity-50"}`} href={href(false)} target="_blank" rel="noreferrer">PDF</a>
        <a className={`btn ${ok ? "" : "pointer-events-none opacity-50"}`} href={href(true)}>Excel (with portal upload sheet)</a>
      </div>
    </section>);
}
