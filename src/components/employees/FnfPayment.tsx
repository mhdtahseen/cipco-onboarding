"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { fmtShort } from "@/lib/employeeList";
import { MAX_UPLOAD, prepareUpload } from "@/lib/compress";
import { openViewer } from "@/lib/viewer";
import { rupees, settlementNet, type Exit, type SettlementRow } from "@/lib/offboarding";
import type { Employee, LetterRow } from "@/lib/types";
import RedactDialog from "../pdf/RedactDialog";

type Settlement = {
  id: string; exit_id: string; letter_id: string | null; amount: number; mode: string; paid_on: string; reference: string; proof_path: string | null; ack_path: string | null;
  pending_months: string[]; pending_amount: number; allocated: number; created_at: string; voided_at: string | null; void_reason: string; via_payroll?: boolean;
};
const MODES: Record<string, string> = { bank: "Bank transfer", upi: "UPI", cash: "Cash" };
const rowsOf = (l: LetterRow): SettlementRow[] => { try { return l.vars?.rows ? (JSON.parse(l.vars.rows) as SettlementRow[]) : []; } catch { return []; } };
const monthName = (iso: string) => new Date(iso.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });

/** The full and final settlement, paid (2026-12-fnf-payment.sql): record the payment of the issued letter with its proof, download it all as one PDF
 *  (also item 11 of the invoice compliance pack). The salary it covers is marked paid in payroll, now or when that month is approved. Admin only.
 *  Usually it is paid with the regular payroll instead, and recorded here by itself once their salary is paid (2026-12-fnf-payroll.sql). */
export default function FnfPayment({ emp, exit, letters, onChange }: { emp: Employee; exit: Exit; letters: LetterRow[]; onChange: () => void }) {
  const letter = letters.filter((l) => l.kind === "settlement" && (!l.exit_id || l.exit_id === exit.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const [list, setList] = useState<Settlement[] | null>(null); const [missing, setMissing] = useState(false);
  const [form, setForm] = useState({ paid_on: istToday(), mode: emp.pay_mode === "upi" ? "upi" : emp.pay_mode === "cash" ? "cash" : "bank", reference: "" });
  const [now, setNow] = useState(!!exit.term_instant);   // pay it now instead of with the payroll (open already for an instant termination)
  const [proof, setProof] = useState<File | null>(null); const [redact, setRedact] = useState<{ file: File; what: "proof" | "ack" | "new" } | null>(null);
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await supabase().from("exit_settlements").select("*").eq("exit_id", exit.id).order("created_at", { ascending: false });
    if (error) { setMissing(true); setList([]); return; } setList((data || []) as Settlement[]);
  }, [exit.id]);
  useEffect(() => { load(); }, [load]);
  const live = (list || []).find((s) => !s.voided_at) ?? null;
  // the letter's leave encashment against the balance on the last working day now (attendance changed after the letter was issued?)
  const encDays = (() => { const r = letter ? rowsOf(letter).find((x) => x.label.startsWith("Leave encashment (")) : undefined; const m = r && /^Leave encashment \(([\d.]+) day/.exec(r.label); return m ? Number(m[1]) : null; })();
  const [balNow, setBalNow] = useState<number | null>(null);
  useEffect(() => { if (encDays === null || !exit.last_day) { setBalNow(null); return; } let on = true;
    supabase().rpc("leave_balances", { p_employees: [emp.id], p_on: exit.last_day }).then(({ data, error }) => { if (on && !error) { const r = ((data || []) as { balance: number }[])[0]; setBalNow(r ? Number(r.balance) : null); } });
    return () => { on = false; }; }, [encDays, emp.id, exit.last_day]);
  const net = letter ? settlementNet(rowsOf(letter)) : 0;
  const project = exit.project_id || emp.project_id;

  async function put(f: File): Promise<string | null> {
    if (!project) { setErr("They have no project, so the file cannot be stored."); return null; }
    const file = await prepareUpload(f); if (file.size > MAX_UPLOAD) { setErr("That file is larger than 5 MB."); return null; }
    const fd = new FormData(); fd.set("file", file); fd.set("projectId", project); fd.set("kind", "fnf");
    const r = await fetch("/api/payroll/proof", { method: "POST", body: fd }); if (!r.ok) { setErr(await r.text()); return null; }
    return (await r.json()).path as string;
  }
  async function record() {
    if (!letter) return; setErr(""); setOk("");
    if (!form.reference.trim() && form.mode !== "cash" && !confirm("No UTR / reference entered. Record the payment anyway?")) return;
    setBusy("pay"); let path: string | null = null;
    if (proof) { path = await put(proof); if (!path) { setBusy(""); return; } }
    const { error } = await supabase().rpc("fnf_pay", { p_exit: exit.id, p_letter: letter.id, p_paid_on: form.paid_on, p_mode: form.mode, p_reference: form.reference.trim(), p_proof: path });
    setBusy(""); if (error) { setErr(error.message); return; }
    setProof(null); setOk("Payment recorded ✓ Download the settlement with its proof below."); await load(); onChange();
  }
  async function attach(what: "proof" | "ack", f: File) {
    if (!live) return; setErr(""); setBusy(what); const path = await put(f); if (!path) { setBusy(""); return; }
    const { error } = await supabase().rpc("fnf_files", { p_id: live.id, p_proof: what === "proof" ? path : null, p_ack: what === "ack" ? path : null }); setBusy("");
    if (error) setErr(error.message); else { setOk(what === "proof" ? "Proof added ✓" : "Signed acknowledgement added ✓"); load(); }
  }
  async function voidIt() {
    if (!live) return; const why = prompt("Void this full and final payment? Its salary payments and payroll entries (notice pay, recoveries) are voided too.\n\nReason:"); if (!why?.trim()) return;
    setBusy("void"); setErr(""); const { error } = await supabase().rpc("fnf_void", { p_id: live.id, p_reason: why.trim() }); setBusy("");
    if (error) setErr(error.message); else { setOk("Voided ✓"); load(); onChange(); }
  }
  const pick = (what: "proof" | "ack" | "new") => (e: React.ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setRedact({ file: f, what }); };
  const view = (p: string, name: string) => openViewer({ src: `/api/payroll/proof?path=${encodeURIComponent(p)}`, name });

  if (missing || list === null) return null;
  if (!letter && !live) return null;
  const waiting = live ? Math.round((Number(live.pending_amount) - Number(live.allocated)) * 100) / 100 : 0;
  return (
    <div className="card space-y-3" data-fnf-payment>
      {redact && <RedactDialog file={redact.file} saveLabel={redact.what === "new" ? "Use this" : "Upload"} title="Drag over what should not be shown (other entries, balances), then save"
        onCancel={() => setRedact(null)} onSave={async (f) => { const r = redact; setRedact(null); if (r.what === "new") setProof(f); else await attach(r.what, f); }} />}
      <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">Full and final payment</h3>
        {live && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700">Paid {live.via_payroll ? "with the payroll " : ""}{fmtShort(live.paid_on, true)}</span>}</div>

      {!live && encDays !== null && balNow !== null && Math.abs(balNow - encDays) > 0.01 && <p className="text-sm rounded-xl bg-amber-50 text-amber-900 px-3 py-2" data-leave-changed>Their leave balance on the last working day is now {balNow} day{balNow === 1 ? "" : "s"}, but the letter pays {encDays}. Attendance changed after it was issued: issue the settlement letter again.</p>}
      {live ? <>
        <div className="grid gap-3 sm:grid-cols-3 text-sm">
          <div><div className="lbl">Paid</div><b>{rupees(Number(live.amount))}</b> · {live.via_payroll ? "with the payroll" : MODES[live.mode] ?? live.mode}{live.reference ? <div className="text-xs text-slate-500">Ref. {live.reference}</div> : null}</div>
          <div><div className="lbl">Proof of payment</div>{live.proof_path ? <button type="button" className="text-blue-700 underline" onClick={() => view(live.proof_path!, "Proof of payment")}>View</button> : <span className="text-amber-700">Not added (needed for the invoice compliance pack)</span>}
            <label className="ml-2 text-xs text-blue-700 underline cursor-pointer">{busy === "proof" ? "…" : live.proof_path ? "Replace" : "Add"}<input type="file" accept="image/*,application/pdf" className="hidden" onChange={pick("proof")} /></label></div>
          <div><div className="lbl">Signed acknowledgement</div>{live.ack_path ? <button type="button" className="text-blue-700 underline" onClick={() => view(live.ack_path!, "Signed acknowledgement")}>View</button> : <span className="text-slate-500">Not added</span>}
            <label className="ml-2 text-xs text-blue-700 underline cursor-pointer">{busy === "ack" ? "…" : live.ack_path ? "Replace" : "Add scan"}<input type="file" accept="image/*,application/pdf" className="hidden" onChange={pick("ack")} /></label></div>
        </div>
        {live.via_payroll && <p className="text-xs rounded-lg bg-slate-50 text-slate-600 px-2.5 py-1.5">Paid with the regular payroll (Payroll → Pay). Add the bank proof here for the invoice compliance pack (black out the other people). To undo it, void the payment in Payroll → Pay.</p>}
        {live.pending_months.length > 0 && <p className={`text-xs rounded-lg px-2.5 py-1.5 ${waiting > 0.5 ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-600"}`}>
          {waiting > 0.5 ? `₹${Math.round(waiting).toLocaleString("en-IN")} of this payment is for ${live.pending_months.map(monthName).join(" and ")}. Their salary there is marked paid from it when that payroll is approved; the notice pay and recoveries are already in it.`
            : `Matched to the ${live.pending_months.map(monthName).join(" and ")} payroll.`}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={() => openViewer({ src: `/api/fnf/${live.id}`, kind: "pdf", name: `Full and final settlement - ${emp.full_name}.pdf` })}>View settlement with proof</button>
          <a className="btn btn-sm" href={`/api/fnf/${live.id}?download=1`}>Download PDF</a>
          {!live.via_payroll && <button type="button" className="btn btn-sm btn-danger ml-auto" disabled={busy === "void"} onClick={voidIt}>Void</button>}
        </div>
      </> : <>
        <p className="text-sm text-slate-600">Settlement {letter!.ref_no} ({fmtShort(letter!.issued_on, true)}): <b>{rupees(net)}</b> {net < 0 ? "recoverable from them" : "payable to them"}.
          {net > 0 ? " It is paid with the regular payroll: its other lines (ex-gratia, notice pay, recoveries) are in their last month's payroll, and once their salary is paid in Payroll → Pay (bulk is fine) it is marked paid here, with the exit checklist ticked." : " Nothing is payable, so there is no payment to record."}</p>
        {net > 0 && !now && <button type="button" className="btn btn-sm" onClick={() => setNow(true)}>Pay it now instead (termination, early payment)</button>}
        {net > 0 && now && <p className="text-xs text-slate-500">Paying it now: the salary it covers is marked paid in payroll, and the notice pay and recoveries go into their final payroll month.</p>}
        {net > 0 && now && <div className="grid gap-2 sm:grid-cols-4 items-end">
          <label className="block text-xs text-slate-500">Paid on<input type="date" className="inp mt-1" max={istToday()} value={form.paid_on} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} /></label>
          <label className="block text-xs text-slate-500">Mode<select className="inp mt-1" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="block text-xs text-slate-500">UTR / reference<input className="inp mt-1" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label>
          <div className="block text-xs text-slate-500">Proof of payment<span className="mt-1 flex items-center gap-2"><label className="btn btn-sm cursor-pointer">{proof ? "Change" : "Choose file"}<input type="file" accept="image/*,application/pdf" className="hidden" onChange={pick("new")} /></label>{proof && <span className="truncate text-slate-700">{proof.name}</span>}</span></div>
        </div>}
        {net > 0 && now && <div className="flex flex-wrap items-center gap-3"><button type="button" className="btn btn-primary" disabled={busy === "pay"} onClick={record}>{busy === "pay" ? "Recording…" : `Record payment of ${rupees(net)}`}</button>
          <span className="text-xs text-slate-500">The proof can also be added later. It goes into the invoice compliance pack (item 11).</span></div>}
      </>}
      {(list || []).filter((s) => s.voided_at).length > 0 && <p className="text-xs text-slate-500">Voided earlier: {(list || []).filter((s) => s.voided_at).map((s) => `${rupees(Number(s.amount))} on ${fmtShort(s.paid_on, true)} (${s.void_reason})`).join("; ")}</p>}
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
