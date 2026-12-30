"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { prepareUpload } from "@/lib/compress";
import { CAN_NA, ITEMS, PF_PARTS, monthLabel, monthShort, periodLabel, type FileItem, type ItemKey, type ItemState } from "@/lib/compliance";
import PromptDialog, { type PromptSpec } from "@/components/PromptDialog";
import RedactDialog from "@/components/pdf/RedactDialog";
import { openViewer } from "@/lib/viewer";

// The compliance pack of one bill: the 13 items the client's HR asks for, for the salary months the bill covers (see src/lib/compliance.ts).
// Generated items open as PDFs; proofs are uploaded here; an item can be marked not applicable with a reason. The bill is issued only with the pack
// complete, or with an Admin's reason for issuing without it (the gate is in the database: 2026-12-compliance-pack.sql).

export type PackSummary = { id: string; complete: boolean; missing: string[]; override_reason: string | null; override_at: string | null };
type Pack = PackSummary & { from_month: string | null; to_month: string | null; na: Record<string, string> };
type PFile = { id: string; item: FileItem; month: string | null; path: string; name: string };
type Res = { none?: true; error?: string; pack: Pack; months: string[]; states: ItemState[]; files: PFile[]; pfRegistered: boolean; people: number; leavers: number; runs: { pay_month: string; status: string }[]; projectId?: string; statutory: { kind: string; pay_month: string; challan_no: string; files: { kind: string; path: string }[] }[] };

const CHIP = { ready: "bg-green-50 text-green-800", missing: "bg-amber-50 text-amber-800", na: "bg-slate-100 text-slate-600" } as const;
const CHIP_LABEL = { ready: "Ready", missing: "Missing", na: "Not applicable" } as const;
const ym = (m: string | null) => (m ? m.slice(0, 7) : "");

export default function CompliancePack({ invoiceId, seal, onChange }: { invoiceId: string; seal: boolean; onChange: (p: PackSummary | null) => void }) {
  const [r, setR] = useState<Res | null>(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(""); const [dlg, setDlg] = useState<PromptSpec | null>(null);
  // a payment proof (a bank statement) opens in Redact before it is uploaded; an uploaded one can be opened again and replaced
  const [redact, setRedact] = useState<{ item: FileItem; month: string | null; file: File; replace?: PFile } | null>(null);
  const ask = (s: Omit<PromptSpec, "resolve">) => new Promise<string | null>((res) => setDlg({ ...s, resolve: (x) => { setDlg(null); res(x); } }));
  const load = useCallback(async () => {
    const res = await fetch(`/api/compliance/${invoiceId}`, { cache: "no-store" }); const j = (await res.json().catch(() => ({ error: "Could not load the compliance pack." }))) as Res;
    if (!res.ok || j.error) { setErr(j.error || "Could not load the compliance pack."); onChange(null); return; }
    setErr(""); setR(j); onChange(j.none ? null : j.pack);
  }, [invoiceId]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);

  if (err) return <section className="card"><h2 className="font-semibold">Compliance pack</h2><p className="warn">{err}</p></section>;
  if (!r) return <section className="card"><h2 className="font-semibold">Compliance pack</h2><div className="skeleton h-16 w-full mt-2" /></section>;
  if (r.none) return null;
  const { pack, months, states, files } = r; const st = (k: ItemKey) => states.find((s) => s.key === k)!;
  const ready = states.filter((s) => s.state !== "missing").length;
  const doc = (part: string, xlsx = false) => `/api/compliance/${invoiceId}/doc?part=${part}${xlsx ? "&fmt=xlsx" : ""}${seal ? "" : "&seal=0"}`;
  const view = (p: string) => `/api/compliance/upload?path=${encodeURIComponent(p)}`;

  async function setMonths(from: string, to: string) {
    const f = from ? `${from}-01` : null, t = to ? `${to}-01` : null;
    if ((f && !t) || (!f && t)) { setErr("Pick both months, or clear both for a bill with no salary month."); return; }
    if (f && t && f > t) { setErr("The first month is after the last one."); return; }
    setBusy("months"); const { error } = await supabase().from("compliance_packs").update({ from_month: f, to_month: t }).eq("id", pack.id); setBusy("");
    if (error) setErr(error.message); else load();
  }
  async function upload(item: FileItem, month: string | null, picked: File, replace?: PFile) {
    setErr(""); setBusy(`${item}|${month}`);
    const file = await prepareUpload(picked); const fd = new FormData(); fd.set("file", file); fd.set("packId", pack.id); fd.set("item", item); if (month) fd.set("month", month);
    const res = await fetch("/api/compliance/upload", { method: "POST", body: fd }); setBusy("");
    if (!res.ok) { setErr((await res.json().catch(() => null))?.error ?? "Upload failed."); return; }
    if (replace) { const { error } = await supabase().from("compliance_files").delete().eq("id", replace.id); if (error) setErr(`The new copy was added, but the old one could not be removed: ${error.message}`); }
    load();
  }
  async function editFile(f: PFile) {
    setErr(""); setBusy(`edit|${f.id}`);
    try {
      // the bytes through the route first (same site); a file over ~4.4 MB is refused there (413), so then the stored copy's own link
      let res = await fetch(`${view(f.path)}&raw=1`); if (res.status === 413) res = await fetch(view(f.path)); if (!res.ok) throw new Error("Could not open the file.");
      const b = await res.blob(); setRedact({ item: f.item, month: f.month, file: new File([b], f.name || "file.pdf", { type: b.type }), replace: f });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }
  async function remove(f: PFile) { if (!confirm(f.item === "payment_proof" ? `Remove ${f.name || "this payment proof"}? It is shared: it goes from every bill of this project that covers ${f.month ? monthShort(f.month) : "that month"}.` : `Remove ${f.name || "this file"} from the pack?`)) return; const { error } = await supabase().from("compliance_files").delete().eq("id", f.id); if (error) setErr(error.message); else load(); }
  async function markNa(k: ItemKey) {
    const why = await ask({ title: "Not applicable", label: `Why does “${ITEMS.find((i) => i.key === k)!.label}” not apply?`, hint: "Printed on a signed note in the pack, in place of the item.", confirmLabel: "Mark not applicable", validate: (v) => (v.length < 5 ? "Give the reason" : null) });
    if (!why) return; const { error } = await supabase().from("compliance_packs").update({ na: { ...(pack.na || {}), [k]: why } }).eq("id", pack.id); if (error) setErr(error.message); else load();
  }
  async function undoNa(k: ItemKey) { const na = { ...(pack.na || {}) }; delete na[k]; const { error } = await supabase().from("compliance_packs").update({ na }).eq("id", pack.id); if (error) setErr(error.message); else load(); }

  const blackOut = (item: FileItem) => item === "payment_proof";
  /** Opens a file in the viewer, with the other files of the same item (every month) to step through. */
  const show = (f: PFile) => { const list = files.filter((x) => x.item === f.item).sort((a, b) => (a.month ?? "").localeCompare(b.month ?? "")); openViewer(list.map((x) => ({ src: view(x.path), name: `${x.month ? `${monthShort(x.month)} · ` : ""}${x.name || "file"}` })), Math.max(0, list.findIndex((x) => x.id === f.id))); };
  const upBtn = (item: FileItem, month: string | null, label = "Upload") => (
    <label className="btn btn-sm cursor-pointer">{busy === `${item}|${month}` ? "Uploading…" : label}
      <input type="file" className="hidden" accept="image/*,.pdf" disabled={!!busy} {...(blackOut(item) ? { "data-scan": "off" } : {})}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; if (blackOut(item)) setRedact({ item, month, file: f }); else upload(item, month, f); }} /></label>);
  const fileChips = (item: FileItem, month: string | null) => files.filter((f) => f.item === item && (month === null ? !f.month : f.month === month)).map((f) => (
    <span key={f.id} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs"><a className="underline max-w-[11rem] truncate" href={view(f.path)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); show(f); }}>{f.name || "file"}</a>
      <button type="button" className="text-blue-700 hover:underline" onClick={() => show(f)}>View</button>
      {blackOut(item) && <button type="button" className="text-blue-700 hover:underline disabled:opacity-50" disabled={!!busy} title="Hide details on this file and replace it" onClick={() => editFile(f)}>{busy === `edit|${f.id}` ? "Opening…" : "Redact"}</button>}
      <button type="button" className="text-slate-400 hover:text-red-700" aria-label={`Remove ${f.name}`} onClick={() => remove(f)}>✕</button></span>));
  // the papers attached to the remittance in Payroll → Statutory (2026-12-statutory-files.sql): shown here, never uploaded here
  const PAPER: Record<string, string> = { challan: "Challan", ecr: "ECR / statement", receipt: "Payment receipt", other: "Proof" };
  const payrollHref = (m: string) => `/payroll?tab=statutory${r.projectId ? `&p=${r.projectId}` : ""}&m=${m.slice(0, 7)}`;
  const fromPayroll = (kind: string, m: string) => r.statutory.filter((s) => s.kind === kind && s.pay_month === m).flatMap((s, i) => s.files.map((f, j) => <a key={`${i}-${j}`} className="inline-flex items-center gap-1 rounded-full bg-green-50 text-green-800 px-2 py-0.5 text-xs underline" href={`/api/payroll/proof?path=${encodeURIComponent(f.path)}`} target="_blank" rel="noreferrer" title="From Payroll → Statutory">{PAPER[f.kind] ?? "Proof"}{s.challan_no ? ` (${s.challan_no})` : ""}</a>));
  const esiMonth = (m: string) => { const got = r.statutory.some((s) => s.kind === "esi" && s.pay_month === m && s.files.length);
    return <a className={got ? "tlink text-xs" : "btn btn-sm"} href={payrollHref(m)}>{got ? "Payroll → Statutory" : "Record in Payroll → Statutory"}</a>; };
  const ptMonth = (m: string) => { const got = r.statutory.some((s) => s.kind === "pt" && s.pay_month === m && s.files.length) || files.some((f) => f.item === "pt" && f.month === m);
    return <a className={got ? "tlink text-xs" : "btn btn-sm"} href={payrollHref(m)}>{got ? "Payroll → Statutory" : "Add in Payroll → Statutory"}</a>; };

  const uploads = (k: ItemKey) => {
    const s = st(k); if (s.state === "na" && !(k === "pt" && pack.na?.pt)) return null;
    if (k === "undertaking") return <div className="flex flex-wrap items-center gap-2">{fileChips("undertaking", null)}<a className="btn btn-sm" href={`/api/compliance/${invoiceId}/doc?part=undertaking&draft=1`} target="_blank" rel="noreferrer" title="Filled in from this bill's records. Print it, sign and seal it, then upload the signed copy.">Filled-in copy to sign (PDF)</a>{upBtn("undertaking", null, files.some((f) => f.item === "undertaking") ? "Add another" : "Upload signed copy")}
      {!files.some((f) => f.item === "undertaking") && <p className="basis-full text-[11px] text-slate-500">The filled-in copy is in JSL's format: one undertaking for the bill, naming all its salary months. Print it, sign and seal it, and upload the signed copy: it replaces the filled-in copy in the pack.</p>}</div>;
    if (k === "payment_proof") return <div className="space-y-1.5">{months.map((m) => <div key={m} className="flex flex-wrap items-center gap-2"><span className="w-20 text-xs text-slate-500">{monthShort(m)}</span>{fileChips("payment_proof", m)}{upBtn("payment_proof", m)}</div>)}
      <p className="text-[11px] text-slate-500">Uploaded once for each month: every bill of this project that covers the month uses the same proof.</p></div>;
    if (k === "pf") return <div className="space-y-1.5">{months.map((m) => <div key={m} className="flex flex-wrap items-center gap-2"><span className="w-20 text-xs text-slate-500">{monthShort(m)}</span>{fromPayroll("pf", m)}{PF_PARTS.map((p) => <span key={p.key} className="inline-flex flex-wrap items-center gap-1">{fileChips(p.key, m)}{upBtn(p.key, m, p.label)}</span>)}</div>)}</div>;
    if (k === "esi") return <div className="space-y-1.5">{months.map((m) => <div key={m} className="flex flex-wrap items-center gap-2"><span className="w-20 text-xs text-slate-500">{monthShort(m)}</span>{fromPayroll("esi", m)}{esiMonth(m)}</div>)}<p className="text-xs text-slate-400">File the month on the ESIC portal and pay the challan, then record the payment in Payroll → Statutory with the challan, the contribution statement and the receipt. The pack takes them from there, with the ESI statement.</p></div>;
    if (k === "pt") return <div className="space-y-1.5">{months.map((m) => <div key={m} className="flex flex-wrap items-center gap-2"><span className="w-20 text-xs text-slate-500">{monthShort(m)}</span>{fromPayroll("pt", m)}{fileChips("pt", m)}{ptMonth(m)}</div>)}<p className="text-xs text-slate-400">The PT challan and receipt are attached to the payment in Payroll → Statutory; the pack takes them from there.</p></div>;
    return null;
  };

  return (
    <section className="card space-y-3">
      <PromptDialog spec={dlg} />
      {redact && <RedactDialog key={redact.replace?.id ?? redact.file.name} file={redact.file} saveLabel={redact.replace ? "Save & replace" : "Upload"}
        title={`Payment proof${redact.month ? ` · ${monthShort(redact.month)}` : ""}: drag over what the client should not see (other entries, balances), then ${redact.replace ? "save" : "upload"}`}
        onCancel={() => setRedact(null)} onSave={async (f) => { const r = redact; setRedact(null); await upload(r.item, r.month, f, r.replace); }} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="font-semibold">Compliance pack</h2>
        <span className={`text-xs rounded-full px-2 py-0.5 ${pack.complete ? CHIP.ready : CHIP.missing}`}>{pack.complete ? "Complete" : `${ready} of ${states.length} ready`}</span>
        <span className="text-sm text-slate-500 sm:mr-auto">Salary months: {periodLabel(months)} · {r.people} on the register{r.leavers ? ` · ${r.leavers} left` : ""}</span>
        <a className="btn btn-sm btn-primary" href={doc("pack")} target="_blank" rel="noreferrer">Download pack (PDF)</a>
        <a className="btn btn-sm" href={doc("registers", true)}>Form IV, Form I &amp; Form 14 (Excel)</a>
      </div>
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <div><label className="lbl">First salary month</label><input type="month" className="inp !w-40" disabled={busy === "months"} defaultValue={ym(pack.from_month)} key={`f${pack.from_month}`} onBlur={(e) => e.target.value !== ym(pack.from_month) && setMonths(e.target.value, ym(pack.to_month))} /></div>
        <div><label className="lbl">Last salary month</label><input type="month" className="inp !w-40" disabled={busy === "months"} defaultValue={ym(pack.to_month)} key={`t${pack.to_month}`} onBlur={(e) => e.target.value !== ym(pack.to_month) && setMonths(ym(pack.from_month), e.target.value)} /></div>
        <p className="text-xs text-slate-500 flex-1 min-w-56">Set from the bill: the month after the project&apos;s previous pack up to the month before this bill. Change it if this bill covers different months.</p>
      </div>
      {pack.override_reason && !pack.complete && <p className="text-sm rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">Issued without a complete pack: {pack.override_reason}. The pack stays open until the missing items are added.</p>}
      <ol className="divide-y divide-slate-100">
        {ITEMS.map((i) => { const s = st(i.key); const na = pack.na?.[i.key]; const gen = i.kind === "generated" && s.state !== "na"; return (
          <li key={i.key} className="py-2.5 space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="w-6 text-right text-sm text-slate-400 tabular-nums">{i.no}</span>
              <span className="font-medium text-sm">{i.label}</span>
              <span className={`text-[11px] rounded-full px-2 py-0.5 ${CHIP[s.state]}`}>{CHIP_LABEL[s.state]}</span>
              {s.note && <span className="text-xs text-slate-500">{s.note}</span>}
              <span className="ml-auto flex flex-wrap gap-1.5">
                {(gen || (i.key === "pf" && !r.pfRegistered && months.length) || ((i.key === "bonus" || i.key === "bonus_register") && months.length) || (na && months.length)) && <a className="btn btn-sm" href={doc(i.key)} target="_blank" rel="noreferrer">PDF</a>}
                {/* an uploaded item as a whole: every month's files (and, for PT, the PT statement) in one PDF */}
                {i.kind === "upload" && !na && s.state !== "na" && months.length > 0 && (i.key === "pt" || i.key === "esi" || i.key === "payment_proof" || (i.key === "pf" && r.pfRegistered && (files.some((f) => f.item.startsWith("pf_")) || r.statutory.some((z) => z.kind === "pf"))) || (i.key === "undertaking" && files.some((f) => f.item === "undertaking"))) && <a className="btn btn-sm" href={doc(i.key)} target="_blank" rel="noreferrer">View all (PDF)</a>}
                {(i.key === "form4" || i.key === "form1" || i.key === "attendance") && gen && <a className="btn btn-sm" href={doc(i.key, true)}>Excel</a>}
                {CAN_NA.includes(i.key) && (na ? <button type="button" className="btn btn-sm" onClick={() => undoNa(i.key)}>Undo not applicable</button> : s.state === "missing" && <button type="button" className="btn btn-sm" onClick={() => markNa(i.key)}>Not applicable…</button>)}
              </span>
            </div>
            {!na && <div className="pl-8">{uploads(i.key)}</div>}
          </li>); })}
      </ol>
      {months.some((m) => !r.runs.some((x) => x.pay_month === m && x.status === "approved")) && <p className="text-xs text-slate-500">The wages register, salary slips and recoveries come from the approved payroll of each month ({months.filter((m) => !r.runs.some((x) => x.pay_month === m && x.status === "approved")).map(monthLabel).join(", ")} not approved yet).</p>}
    </section>
  );
}
