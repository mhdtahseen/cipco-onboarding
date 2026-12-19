"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { MAX_UPLOAD, prepareUpload } from "@/lib/compress";
import { filesToPages } from "@/lib/scan/pages";
import { pagesToPdfUnder } from "@/lib/scan/build";
import { idChecks, idFills, type DocKind, type Fill, type IdRead } from "@/lib/idRead";
import type { Employee } from "@/lib/types";

// Employee page → "Fill in from documents" (2026-12-read-ids.sql). The Aadhaar, PAN and bank photos a new person sent (on WhatsApp, usually) are
// dropped here together; Gemini says which is which and reads them; the details are shown next to the record with the checks, the person ticks what to
// use, and Apply saves those details and files each photo in its slot on Documents (the Aadhaar's front and back as one PDF). Nothing is saved before Apply.
type Slot = "aadhaar" | "pan" | "bank" | "esic";
const SLOTS: Slot[] = ["aadhaar", "pan", "bank", "esic"];
/** The Documents slot each kind is filed in (the e-Pehchan card's slot is "esic_card") */
const DOC: Record<Slot, string> = { aadhaar: "aadhaar", pan: "pan", bank: "bank", esic: "esic_card" };
const slotOf = (docType: string) => SLOTS.find((s) => DOC[s] === docType);
const SLOT_LABEL: Record<DocKind, string> = { aadhaar: "Aadhaar", pan: "PAN", bank: "Bank proof", esic: "ESIC e-Pehchan card", other: "Not needed" };
type Row = Fill & { use: boolean; current: string };
type Dup = { field: string; id: string; full_name: string; emp_no: string | null };
const TONE = { ok: "text-green-800", warn: "text-amber-800", bad: "text-red-700" } as const;
const MARK = { ok: "✓", warn: "!", bad: "✕" } as const;

export default function ReadDocs({ emp, onApplied, onClose }: { emp: Employee; onApplied: (e: Employee) => void; onClose: () => void }) {
  const [files, setFiles] = useState<File[]>([]); const [stored, setStored] = useState<Partial<Record<Slot, string>>>({}); const [useStored, setUseStored] = useState<Slot[]>([]);
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [drag, setDrag] = useState(false);
  const [read, setRead] = useState<IdRead | null>(null); const [sources, setSources] = useState<string[]>([]); const [rows, setRows] = useState<Row[]>([]);
  const [kinds, setKinds] = useState<DocKind[]>([]); const [replace, setReplace] = useState<Slot[]>([]); const [dups, setDups] = useState<Dup[]>([]);

  useEffect(() => {
    supabase().from("employee_documents").select("doc_type, file_path").eq("employee_id", emp.id).in("doc_type", SLOTS.map((s) => DOC[s])).then(({ data }) => {
      const m: Partial<Record<Slot, string>> = {}; (data ?? []).forEach((d: { doc_type: string; file_path: string | null }) => { const sl = slotOf(d.doc_type); if (d.file_path && sl) m[sl] = d.file_path; });
      setStored(m);
    });
  }, [emp.id]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [busy, onClose]);

  const add = (list: FileList | File[] | null) => { const ok = Array.from(list ?? []).filter((f) => /^image\//.test(f.type) || f.type === "application/pdf"); if (ok.length) setFiles((x) => [...x, ...ok].slice(0, 8)); };

  async function readThem() {
    setErr(""); if (!files.length && !useStored.length) { setErr("Add the photos, or tick the documents already on the record."); return; }
    setBusy("Reading the documents with Gemini… (up to a minute)");
    try {
      const fd = new FormData(); fd.set("employeeId", emp.id);
      for (const f of files) fd.append("files", f.type.startsWith("image/") ? await prepareUpload(f) : f);
      useStored.forEach((s) => fd.append("stored", DOC[s]));
      const r = await fetch("/api/ai/read-ids", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error ?? `Could not read them (${r.status}).`); return; }
      const rd = j.read as IdRead; setRead(rd); setSources(j.sources as string[]);
      // the new files' kinds as Gemini saw them (the stored ones are already in their slots)
      setKinds(files.map((_, i) => rd.files.find((f) => f.index === i)?.kind ?? "other"));
      const cur = emp as unknown as Record<string, unknown>;
      setRows(idFills(rd).map((f) => { const current = String(cur[f.key] ?? "").trim(); return { ...f, current, use: !current }; }));
      const { data } = await supabase().rpc("id_duplicates", { p_employee: emp.id, p_aadhaar: rd.aadhaar.number, p_pan: rd.pan.number, p_account: rd.bank.account_no });
      const dd = (data ?? []) as Dup[];
      // the same ESIC Insurance Number on another employee (checked here: id_duplicates covers Aadhaar, PAN and account)
      if (rd.esic?.number) { const { data: o } = await supabase().from("employees").select("id, full_name, emp_no").eq("esic_no", rd.esic.number).neq("id", emp.id); ((o ?? []) as { id: string; full_name: string; emp_no: string | null }[]).forEach((x) => dd.push({ field: "esic_no", id: x.id, full_name: x.full_name, emp_no: x.emp_no })); }
      setDups(dd);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  const checks = useMemo(() => (read ? idChecks(read, { full_name: emp.full_name, dob: emp.dob }) : []), [read, emp.full_name, emp.dob]);
  const setRow = (i: number, p: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const newBySlot = (s: Slot) => files.filter((_, i) => kinds[i] === s);
  const toFile = SLOTS.filter((s) => newBySlot(s).length && (!stored[s] || replace.includes(s)));

  async function apply() {
    setErr(""); const patch: Record<string, string> = {};
    rows.filter((r) => r.use && r.value.trim() && r.value.trim() !== r.current).forEach((r) => { patch[r.key] = r.value.trim(); });
    if (!Object.keys(patch).length && !toFile.length) { setErr("Nothing is ticked to apply."); return; }
    setBusy("Saving…");
    try {
      // the photos first, each into its slot on Documents (several pages of one document, e.g. the Aadhaar's two sides, become one PDF)
      for (const s of toFile) {
        const fs = newBySlot(s); setBusy(`Filing the ${SLOT_LABEL[s]}…`);
        let file: File;
        if (fs.length === 1) file = await prepareUpload(fs[0]);
        else {
          const { pages } = await filesToPages(fs, async () => null); const r = await pagesToPdfUnder(pages, MAX_UPLOAD - 200_000);
          if (!r.fits) throw new Error(`The ${SLOT_LABEL[s]} pages are over 5 MB together. Send smaller photos.`);
          file = new File([r.bytes as BlobPart], `${s}.pdf`, { type: "application/pdf" });
        }
        if (file.size > MAX_UPLOAD) throw new Error(`The ${SLOT_LABEL[s]} file is over 5 MB.`);
        const fd = new FormData(); fd.set("file", file); fd.set("employeeId", emp.id); fd.set("docType", DOC[s]);
        const up = await fetch("/api/docs/upload", { method: "POST", body: fd }); if (!up.ok) throw new Error(await up.text());
        const { path } = await up.json();
        const { error } = await supabase().from("employee_documents").upsert({ employee_id: emp.id, doc_type: DOC[s], file_path: path, status: "received", updated_at: new Date().toISOString() }, { onConflict: "employee_id,doc_type" });
        if (error) throw new Error(error.message);
      }
      let saved = emp;
      if (Object.keys(patch).length) {
        setBusy("Saving the details…");
        const { data, error } = await supabase().from("employees").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", emp.id).select().single();
        if (error) throw new Error(error.message); saved = data as Employee;
      }
      onApplied(saved); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  const fresh = (i: number) => sources[i]?.startsWith("new:");
  return (
    <div className="fixed inset-0 z-[80] bg-black/40 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Fill in from documents">
      <div className="min-h-full sm:p-6 flex items-start justify-center">
        <div className="bg-white w-full max-w-4xl sm:rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl">
          <div className="flex items-start gap-3">
            <div className="flex-1"><h2 className="font-semibold text-lg">✨ Fill in from documents</h2>
              <p className="text-sm text-slate-500">{emp.full_name}: drop the Aadhaar (both sides), PAN and passbook / cheque / statement photos. Gemini reads them; you check everything before it is saved.</p></div>
            <button className="btn" onClick={onClose} disabled={!!busy}>Close</button>
          </div>

          {!read ? <>
            <label className={`block rounded-xl border-2 border-dashed p-6 text-center cursor-pointer ${drag ? "border-blue-500 bg-blue-50" : "border-slate-300 hover:bg-slate-50"}`}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
              <input type="file" className="sr-only" multiple accept="image/*,application/pdf" data-scan="off" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
              <div className="font-medium">Drop the photos / PDFs here, or tap to choose</div>
              <div className="text-xs text-slate-500 mt-1">Up to 8 files, in any order. Gemini works out which is which.</div>
            </label>
            {files.length > 0 && <ul className="text-sm space-y-1">{files.map((f, i) => <li key={i} className="flex items-center gap-2"><span className="flex-1 truncate">📄 {f.name}</span><span className="text-xs text-slate-400">{Math.round(f.size / 1024)} KB</span><button className="text-red-700 text-xs" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>Remove</button></li>)}</ul>}
            {SLOTS.some((s) => stored[s]) && <div className="text-sm"><span className="text-slate-500">Also read what is already on Documents:</span>
              {SLOTS.filter((s) => stored[s]).map((s) => <label key={s} className="ml-3 inline-flex items-center gap-1"><input type="checkbox" checked={useStored.includes(s)} onChange={(e) => setUseStored((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} /> {SLOT_LABEL[s]}</label>)}</div>}
            <p className="text-xs text-slate-500">Sent to Google Gemini on the free tier, which Google may use to improve its products. Counts towards the daily limit in Settings.</p>
            {err && <p className="warn" role="alert">{err}</p>}
            <div className="flex gap-2"><button className="btn btn-primary" disabled={!!busy} onClick={readThem}>{busy || "Read the documents"}</button></div>
          </> : <>
            {/* the checks */}
            <section className="rounded-xl border border-slate-200 p-3 space-y-1">
              <h3 className="font-medium text-sm">Checks</h3>
              {checks.length ? checks.map((c, i) => <p key={i} className={`text-sm ${TONE[c.level]}`}><span className="inline-block w-4 font-bold">{MARK[c.level]}</span>{c.text}</p>) : <p className="text-sm text-slate-500">Nothing to compare.</p>}
              {dups.map((d, i) => <p key={`d${i}`} className="text-sm text-red-700"><span className="inline-block w-4 font-bold">✕</span>The same {d.field === "account_no" ? "bank account" : d.field === "esic_no" ? "ESIC Insurance Number" : d.field === "pan" ? "PAN" : "Aadhaar"} is on <a className="underline" href={`/employees/${d.id}`} target="_blank" rel="noreferrer">{d.full_name}{d.emp_no ? ` (${d.emp_no})` : ""}</a>: a re-joiner, or a misread number.</p>)}
            </section>

            {/* the details */}
            <section className="space-y-2">
              <h3 className="font-medium text-sm">Details read <span className="font-normal text-slate-500">— ticked ones are saved. Empty fields on the record are ticked for you; correct anything that was misread.</span></h3>
              {!rows.length ? <p className="text-sm text-amber-800">Nothing could be read. Check the photos are clear and the right way up.</p> :
                <div className="overflow-x-auto"><table className="w-full text-sm">
                  <thead className="text-left text-slate-500"><tr><th className="p-1.5 w-8"></th><th className="p-1.5">Field</th><th className="p-1.5">Read from documents</th><th className="p-1.5">On the record now</th></tr></thead>
                  <tbody>{rows.map((r, i) => { const same = r.current && r.current.toLowerCase() === r.value.trim().toLowerCase(); return (
                    <tr key={r.key} className="border-t border-slate-100 align-top">
                      <td className="p-1.5">{same ? <span className="text-green-700" title="Same as the record">✓</span> : <input type="checkbox" checked={r.use} aria-label={`Use ${r.label}`} onChange={(e) => setRow(i, { use: e.target.checked })} />}</td>
                      <td className="p-1.5 whitespace-nowrap">{r.label}<div className="text-[11px] text-slate-400">{r.from}</div></td>
                      <td className="p-1.5 min-w-[14rem]">{r.key === "permanent_address" ? <textarea className="inp !py-1" rows={2} value={r.value} onChange={(e) => setRow(i, { value: e.target.value, use: !same })} />
                        : <input className="inp !py-1" type={r.key === "dob" ? "date" : "text"} value={r.value} onChange={(e) => setRow(i, { value: e.target.value, use: true })} />}</td>
                      <td className={`p-1.5 ${same ? "text-green-800" : r.current ? "text-amber-800" : "text-slate-400"}`}>{r.current || "empty"}{r.current && !same && <div className="text-[11px]">differs: tick to replace</div>}</td>
                    </tr>); })}</tbody>
                </table></div>}
            </section>

            {/* filing the photos */}
            {files.length > 0 && <section className="space-y-2">
              <h3 className="font-medium text-sm">File the photos on Documents</h3>
              <ul className="text-sm space-y-1">{files.map((f, i) => <li key={i} className="flex flex-wrap items-center gap-2"><span className="flex-1 min-w-0 truncate">📄 {f.name}</span>
                <select className="inp !w-auto !py-1" value={kinds[i] ?? "other"} aria-label={`What ${f.name} is`} onChange={(e) => setKinds((k) => k.map((x, j) => (j === i ? (e.target.value as DocKind) : x)))}>
                  {(["aadhaar", "pan", "bank", "esic", "other"] as DocKind[]).map((k) => <option key={k} value={k}>{SLOT_LABEL[k]}</option>)}</select>
                {!fresh(i) && <span className="text-xs text-slate-400">(not read)</span>}</li>)}</ul>
              {SLOTS.filter((s) => newBySlot(s).length && stored[s]).map((s) => <label key={s} className="text-sm flex items-center gap-2"><input type="checkbox" checked={replace.includes(s)} onChange={(e) => setReplace((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} /> Replace the {SLOT_LABEL[s]} already on Documents</label>)}
              <p className="text-xs text-slate-500">{toFile.length ? `Will be filed: ${toFile.map((s) => `${SLOT_LABEL[s]}${newBySlot(s).length > 1 ? ` (${newBySlot(s).length} pages as one PDF)` : ""}`).join(", ")}.` : "No photos will be filed."}</p>
            </section>}

            {err && <p className="warn" role="alert">{err}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary" disabled={!!busy} onClick={apply}>{busy || "Apply"}</button>
              <button className="btn" disabled={!!busy} onClick={() => { setRead(null); setRows([]); setDups([]); }}>Back</button>
            </div>
          </>}
        </div>
      </div>
    </div>);
}
