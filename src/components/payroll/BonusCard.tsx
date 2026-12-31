"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { fyStart, proposeBonus, BONUS_IN_SALARY_FROM, BONUS_RATE, type BLine, type BPerson } from "@/lib/bonus";
import { prepareUpload, MAX_UPLOAD } from "@/lib/compress";
import RedactDialog from "@/components/pdf/RedactDialog";

// Payroll → Statutory → Statutory bonus (docs/BONUS.md; table 2026-12-bonus.sql). Settling up to the month on screen:
//   1. "Add" the bonus lines worked out from the approved payroll (everyone with 30 paid days this accounting year, every month they were paid in)
//   2. the payment statement says how much to transfer to whom; transfer it outside the payroll
//   3. tick the lines paid and record the payment: date, mode, UTR, and the proof (one file can cover several lines)
// The compliance pack of a bill takes the lines of its months (item 11: payments and proofs; item 12: Form C).
type Rec = { id: string; employee_id: string; wage_month: string; paid_days: number; basic: number; amount: number; paid_on: string | null; mode: string | null; reference: string; proof_path: string | null };
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const mShort = (m: string) => new Date(m.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
const dm = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const proofUrl = (p: string) => `/api/payroll/proof?path=${encodeURIComponent(p)}`;
const MODES = [["bank", "Bank transfer"], ["upi", "UPI"], ["cheque", "Cheque"], ["cash", "Cash"]] as const;

export default function BonusCard({ pid, ym, today }: { pid: string; ym: string; today: string }) {
  const [lines, setLines] = useState<BLine[]>([]); const [people, setPeople] = useState<BPerson[]>([]); const [recs, setRecs] = useState<Rec[]>([]);
  const [missing, setMissing] = useState(false); const [loading, setLoading] = useState(true); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState<Set<string>>(new Set()); const [pay, setPay] = useState<{ paid_on: string; mode: string; reference: string; file: File | null } | null>(null);
  // a proof (usually a bank statement of a bulk transfer) opens in Redact before it is uploaded; one already uploaded can be opened again and replaced
  const [redact, setRedact] = useState<{ file: File; what: "pay" | "row" | "replace"; rec?: Rec } | null>(null); const [opening, setOpening] = useState("");
  const from = fyStart(ym);
  async function load() {
    setLoading(true); setErr(""); const sb = supabase();
    const { data: r, error: re } = await sb.from("bonus_payments").select("id, employee_id, wage_month, paid_days, basic, amount, paid_on, mode, reference, proof_path").eq("project_id", pid).is("voided_at", null).gte("wage_month", `${from}-01`).lte("wage_month", `${ym}-01`).order("wage_month");
    if (re) { setMissing(/bonus_payments|schema cache|does not exist/i.test(re.message)); if (!/bonus_payments|schema cache|does not exist/i.test(re.message)) setErr(re.message); setLoading(false); return; }
    setMissing(false); setRecs(((r || []) as any[]).map((x) => ({ ...x, wage_month: String(x.wage_month).slice(0, 7), paid_days: Number(x.paid_days), basic: Number(x.basic), amount: Number(x.amount) })));   // eslint-disable-line @typescript-eslint/no-explicit-any
    // approved payroll of the accounting year up to this month (and the next month's run, which pays a late joiner's arrears for this one)
    const { data: runs } = await sb.from("payroll_runs").select("id, pay_month").eq("project_id", pid).eq("status", "approved").gte("pay_month", `${from}-01`).lte("pay_month", `${ym}-01`);
    const rl = (runs || []) as { id: string; pay_month: string }[]; const ls: BLine[] = [];
    for (let i = 0; i < rl.length; i += 20) { const { data } = await sb.from("payroll_lines").select("run_id, employee_id, kind, paid_days, days_in_month, items").in("run_id", rl.slice(i, i + 20).map((x) => x.id)); ((data || []) as any[]).forEach((l) => ls.push({ ...l, pay_month: rl.find((x) => x.id === l.run_id)!.pay_month, paid_days: Number(l.paid_days), days_in_month: Number(l.days_in_month), items: l.items || [] })); }   // eslint-disable-line @typescript-eslint/no-explicit-any
    const ids = [...new Set([...ls.map((l) => l.employee_id), ...((r || []) as { employee_id: string }[]).map((x) => x.employee_id)])]; const ps: BPerson[] = [];
    for (let i = 0; i < ids.length; i += 150) { const c = ids.slice(i, i + 150); const [{ data: es }, { data: xs }] = await Promise.all([sb.from("employees").select("id, full_name, emp_no, designation").in("id", c), sb.from("employee_exits").select("employee_id, exit_type, term_cause, status").in("employee_id", c).neq("status", "cancelled")]);
      ((es || []) as any[]).forEach((e) => { const x = ((xs || []) as any[]).find((y) => y.employee_id === e.id); ps.push({ ...e, exit_type: x?.exit_type ?? null, exit_cause: x?.term_cause ?? null }); }); }   // eslint-disable-line @typescript-eslint/no-explicit-any
    setLines(ls); setPeople(ps); setTick(new Set()); setLoading(false);
  }
  useEffect(() => { load(); }, [pid, ym]);   // eslint-disable-line react-hooks/exhaustive-deps
  const prop = useMemo(() => proposeBonus(lines, people, recs, ym), [lines, people, recs, ym]);
  // the bonus on this month's approved slips (paid with the salary)
  const inSalary = useMemo(() => { const bs = lines.filter((l) => l.pay_month.slice(0, 7) === ym).map((l) => l.items.filter((i) => i.kind === "earning" && /^Statutory bonus/.test(i.label)).reduce((t, i) => t + Number(i.amount), 0)).filter((a) => a > 0); return { n: bs.length, amount: bs.reduce((t, a) => t + a, 0) }; }, [lines, ym]);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.full_name ?? "—";
  const flash = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 6000); };

  async function addLines() {
    if (!prop.add.length) return; setBusy(true); setErr("");
    const { error } = await supabase().from("bonus_payments").insert(prop.add.map((a) => ({ project_id: pid, employee_id: a.employee_id, wage_month: `${a.wage_month}-01`, paid_days: a.paid_days, basic: a.basic, rate: BONUS_RATE, amount: a.amount })));
    setBusy(false); if (error) { setErr(error.message); return; } flash(`${prop.add.length} bonus lines added ✓ Download the payment statement, make the transfers, then record them below.`); load();
  }
  async function recordPay() {
    if (!pay || !tick.size) return; if (!pay.paid_on || !pay.mode) { setErr("Enter the date and how it was paid."); return; } setBusy(true); setErr("");
    let path: string | null = null;
    if (pay.file) { const p = await prepareUpload(pay.file); if (p.size > MAX_UPLOAD) { setBusy(false); setErr("The file is larger than 5 MB."); return; }
      const fd = new FormData(); fd.set("file", p); fd.set("projectId", pid); fd.set("kind", "bonus"); const r = await fetch("/api/payroll/proof", { method: "POST", body: fd }); if (!r.ok) { setBusy(false); setErr(await r.text()); return; } path = (await r.json()).path; }
    const { error } = await supabase().from("bonus_payments").update({ paid_on: pay.paid_on, mode: pay.mode, reference: pay.reference.trim(), ...(path ? { proof_path: path } : {}) }).in("id", [...tick]);
    setBusy(false); if (error) { setErr(error.message); return; } setPay(null); flash(`Payment recorded for ${tick.size} line${tick.size === 1 ? "" : "s"} ✓`); load();
  }
  async function putProof(file: File) { const p = await prepareUpload(file); if (p.size > MAX_UPLOAD) throw new Error("The file is larger than 5 MB.");
    const fd = new FormData(); fd.set("file", p); fd.set("projectId", pid); fd.set("kind", "bonus"); const res = await fetch("/api/payroll/proof", { method: "POST", body: fd }); if (!res.ok) throw new Error(await res.text()); return (await res.json()).path as string; }
  // Redact on a proof already uploaded: the redacted copy takes its place on every line that carried it (a bulk transfer has one file for all its lines)
  async function openProof(r: Rec) {
    if (!r.proof_path) return; setOpening(r.id); setErr("");
    try { const res = await fetch(proofUrl(r.proof_path)); if (!res.ok) throw new Error("Could not open the proof."); const b = await res.blob();
      setRedact({ file: new File([b], r.proof_path.split("/").pop()!.replace(/^\d+-/, "") || "proof.pdf", { type: b.type }), what: "replace", rec: r }); }
    catch (e) { setErr((e as Error).message); } setOpening("");
  }
  async function replaceProof(r: Rec, file: File) {
    if (!r.proof_path) return; setBusy(true); setErr("");
    try { const path = await putProof(file); const n = recs.filter((x) => x.proof_path === r.proof_path).length;
      const { error } = await supabase().from("bonus_payments").update({ proof_path: path }).eq("project_id", pid).eq("proof_path", r.proof_path); if (error) throw new Error(error.message);
      flash(`Proof replaced on ${n} line${n === 1 ? "" : "s"} ✓`); load(); }
    catch (e) { setErr((e as Error).message); } setBusy(false);
  }
  async function addProof(r: Rec, file: File | undefined) {
    if (!file) return; setBusy(true); setErr(""); const p = await prepareUpload(file); if (p.size > MAX_UPLOAD) { setBusy(false); setErr("The file is larger than 5 MB."); return; }
    const fd = new FormData(); fd.set("file", p); fd.set("projectId", pid); fd.set("kind", "bonus"); const res = await fetch("/api/payroll/proof", { method: "POST", body: fd }); if (!res.ok) { setBusy(false); setErr(await res.text()); return; }
    const { error } = await supabase().from("bonus_payments").update({ proof_path: (await res.json()).path }).eq("id", r.id); setBusy(false); if (error) { setErr(error.message); return; } flash("Proof attached ✓"); load();
  }
  async function voidIt(r: Rec) { if (!confirm(`Void the ${mShort(r.wage_month)} bonus of ${nameOf(r.employee_id)}? It can be added again.`)) return; const { error } = await supabase().from("bonus_payments").update({ voided_at: new Date().toISOString() }).eq("id", r.id); if (error) { setErr(error.message); return; } load(); }

  const unpaid = recs.filter((r) => !r.paid_on), noProof = recs.filter((r) => r.paid_on && !r.proof_path);
  const href = (doc: string, xlsx = false) => `/api/payroll-bonus?doc=${doc}&from=${from}&to=${ym}&project=${pid}${xlsx ? "&fmt=xlsx" : ""}`;
  const toggle = (id: string) => setTick((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

  return (
    <section className="card space-y-3" data-bonus>
      <div className="flex flex-wrap items-start gap-2"><h2 className="font-medium flex-1">Statutory bonus <span className="text-xs font-normal text-slate-400">paid in advance, {mShort(`${from}-01`)} to {mShort(`${ym}-01`)}</span></h2>
        {recs.length > 0 && <span className={`text-xs rounded-full px-2 py-0.5 ${unpaid.length ? "bg-amber-50 text-amber-800" : noProof.length ? "bg-amber-50 text-amber-800" : "bg-green-50 text-green-800"}`}>{unpaid.length ? `₹${inr(sum(unpaid))} to pay` : noProof.length ? `${noProof.length} without proof` : "Paid ✓"}</span>}</div>
      <p className="text-xs text-slate-500">{BONUS_RATE}% of the basic earned each month, for everyone with 30 paid days this accounting year (from April), every month they were paid in. Not for basic over ₹21,000 a month. Up to the wages of November 2026 it is paid outside the payroll by bank transfer and recorded here. From the wages of December 2026 it is on the salary slip and paid with the salary. The payments and Form C go into the bill&apos;s compliance pack either way.</p>
      {ym >= BONUS_IN_SALARY_FROM && !loading && <p className="text-sm rounded-lg bg-slate-50 px-3 py-2" data-bonus-salary>{inSalary.n ? `With the salary of ${mShort(`${ym}-01`)}: ₹${inr(inSalary.amount)} for ${inSalary.n} ${inSalary.n === 1 ? "person" : "people"}, on their slips.` : `The bonus for ${mShort(`${ym}-01`)} goes on the salary slips when the payroll is approved (Run tab).`}</p>}
      {missing && <p className="warn">Run <code>2026-12-bonus.sql</code> in the Supabase SQL editor to start recording the bonus.</p>}
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700" role="status">{msg}</p>}
      {loading ? <p className="text-sm text-slate-400">Working it out…</p> : !missing && <>
        {prop.add.length > 0 && <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-2" data-bonus-add>
          <div className="flex flex-wrap items-center gap-2"><b className="text-sm flex-1">To add: {new Set(prop.add.map((a) => a.employee_id)).size} people, ₹{inr(sum(prop.add))}</b>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={addLines}>{busy ? "Adding…" : "Add these lines"}</button></div>
          <div className="overflow-x-auto"><table className="w-full text-sm min-w-[28rem]"><thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Employee</th><th>Month</th><th className="text-right">Paid days</th><th className="text-right">Basic</th><th className="text-right">Bonus</th></tr></thead>
            <tbody>{prop.add.map((a) => <tr key={a.employee_id + a.wage_month} className="border-t border-blue-100"><td className="py-1">{a.name}<span className="text-xs text-slate-400"> {a.designation}</span></td><td>{mShort(`${a.wage_month}-01`)}</td><td className="text-right tabular-nums">{a.paid_days}</td><td className="text-right tabular-nums">{inr(a.basic)}</td><td className="text-right tabular-nums">{inr(a.amount)}</td></tr>)}</tbody></table></div>
        </div>}
        {prop.excluded.length > 0 && <details className="text-xs text-slate-500"><summary className="cursor-pointer">Not due yet or not eligible: {prop.excluded.length}</summary><ul className="mt-1 space-y-0.5">{prop.excluded.map((x) => <li key={x.employee_id}>{x.name}: {x.reason}</li>)}</ul></details>}
        {!recs.length && !prop.add.length && <p className="text-sm text-slate-400">No bonus due up to {mShort(`${ym}-01`)} on the approved payroll.</p>}
        {recs.length > 0 && <>
          <div className="flex flex-wrap items-center gap-2">
            <a className="btn btn-sm" href={href("pay")} target="_blank" rel="noreferrer">Payment statement (PDF)</a>
            <a className="btn btn-sm" href={href("formc")} target="_blank" rel="noreferrer">Form C (PDF)</a>
            <a className="btn btn-sm" href={href("pay", true)}>Excel</a>
            {unpaid.length > 0 && <button type="button" className="btn btn-sm sm:ml-auto" onClick={() => setTick(tick.size === unpaid.length ? new Set() : new Set(unpaid.map((r) => r.id)))}>{tick.size === unpaid.length ? "Untick all" : "Tick all unpaid"}</button>}
          </div>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">{recs.map((r) => (
            <li key={r.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {!r.paid_on ? <input type="checkbox" className="h-5 w-5" aria-label={`Tick ${nameOf(r.employee_id)} ${mShort(r.wage_month)}`} checked={tick.has(r.id)} onChange={() => toggle(r.id)} /> : <span className="w-5 text-green-700" aria-hidden>✓</span>}
              <span className="flex-1 min-w-[10rem]">{nameOf(r.employee_id)} <span className="text-xs text-slate-400">{mShort(r.wage_month)} · basic {inr(r.basic)}</span></span>
              <b className="tabular-nums">₹{inr(r.amount)}</b>
              <span className="text-xs w-full sm:w-auto text-slate-500">{r.paid_on ? <>Paid {dm(r.paid_on)}{r.reference ? ` · ${r.reference}` : ""} · {r.proof_path ? <a className="underline text-green-800" href={proofUrl(r.proof_path)} target="_blank" rel="noreferrer">proof</a> : <label className="inline-flex cursor-pointer rounded-full border border-dashed border-amber-400 text-amber-800 px-2 py-0.5">+ Proof<input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setRedact({ file: f, what: "row", rec: r }); }} /></label>}{r.proof_path && <> · <button type="button" className="text-blue-700 hover:underline disabled:opacity-50" disabled={busy || !!opening} title="Hide details on this file and replace it" onClick={() => openProof(r)}>{opening === r.id ? "Opening…" : "Redact"}</button></>}</> : <span className="text-amber-800">Not paid yet</span>}</span>
              <button type="button" className="text-xs text-red-700 underline" onClick={() => voidIt(r)}>Void</button>
            </li>))}</ul>
          {tick.size > 0 && !pay && <button type="button" className="btn btn-primary w-full sm:w-auto justify-center" onClick={() => setPay({ paid_on: today, mode: "bank", reference: "", file: null })}>Record payment for {tick.size} ticked (₹{inr(sum(recs.filter((r) => tick.has(r.id))))})</button>}
          {pay && <div className="rounded-xl border border-blue-300 p-3 space-y-3" data-bonus-pay>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
              <label><span className="lbl">Paid on</span><input type="date" className="inp" max={today} value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} /></label>
              <label><span className="lbl">How</span><select className="inp" value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>{MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label><span className="lbl">UTR / reference</span><input className="inp" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder={tick.size > 1 ? "Same for all ticked (bulk transfer)" : ""} /></label>
            </div>
            <label className="block rounded-xl border border-dashed border-slate-300 p-3"><span className="lbl">Proof of payment</span><input type="file" accept="image/*,application/pdf" className="block w-full text-sm" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setRedact({ file: f, what: "pay" }); }} />{pay.file && <span className="block text-xs text-green-800">{pay.file.name} · ready</span>}<span className="text-xs text-slate-400">Bank statement or transfer confirmation (photo or PDF). One file can cover all the ticked lines; it can be added later.</span></label>
            <p className="text-xs text-slate-500">Paid separately to each person? Tick one line at a time so each keeps its own UTR.</p>
            <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary" disabled={busy} onClick={recordPay}>{busy ? "Saving…" : "Record payment"}</button><button type="button" className="btn" onClick={() => setPay(null)}>Cancel</button></div>
          </div>}
        </>}
      </>}
      {redact && <RedactDialog key={redact.rec?.id ?? redact.file.name} file={redact.file} saveLabel={redact.what === "replace" ? "Save & replace" : redact.what === "pay" ? "Use this" : "Upload"}
        title={`Bonus payment proof: drag over what should not be shown (other entries, balances), then ${redact.what === "replace" ? "save" : "upload"}`}
        onCancel={() => setRedact(null)} onSave={async (f) => { const r = redact; setRedact(null); if (r.what === "pay") setPay((p) => (p ? { ...p, file: f } : p)); else if (r.what === "row" && r.rec) await addProof(r.rec, f); else if (r.rec) await replaceProof(r.rec, f); }} />}
    </section>);
}
