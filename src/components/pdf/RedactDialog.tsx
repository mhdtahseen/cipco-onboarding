"use client";
import { useEffect, useRef, useState } from "react";
import MarkupTool from "./MarkupTool";
import { pdfFile, usePasswordPrompt } from "./common";
import { filesToPages, type Page } from "@/lib/scan/pages";
import { pagesToPdfUnder } from "@/lib/scan/build";
import { baseName } from "@/lib/scan/image";

// Redact (black out) details on a file before it is uploaded (e.g. other entries on a bank statement given as a payment proof), or on one already
// uploaded. Opens the file's pages in the PDF tool's Redact; Save gives back a PDF with the blacked-out pages redrawn as pictures (what was
// under the boxes is gone), the other pages as they were. With nothing blacked out, the original file comes back unchanged.
const MAX = 9.5 * 1024 * 1024;   // the upload limit is 10 MB

export default function RedactDialog({ file, title, saveLabel = "Save", onSave, onCancel }: { file: File; title: string; saveLabel?: string; onSave: (f: File) => void | Promise<void>; onCancel: () => void }) {
  const [pages, setPagesRaw] = useState<Page[] | null>(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState("Opening…");
  const live = useRef<Page[]>([]); const first = useRef<Page[]>([]); const pw = usePasswordPrompt();
  const setPages = (f: (p: Page[]) => Page[]) => { live.current = f(live.current); setPagesRaw(live.current); };

  useEffect(() => {
    let on = true;
    filesToPages([file], pw.prompt).then(({ pages: ps }) => { if (!on) return; if (!ps.length) { onCancel(); return; } live.current = ps; first.current = ps; setPagesRaw(ps); setBusy(""); })
      .catch((e) => { if (on) { setErr((e as Error).message); setBusy(""); } });
    return () => { on = false; };
  }, [file]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const ps = live.current; const changed = ps.length !== first.current.length || ps.some((p, i) => p !== first.current[i]);
    const locked = ps.some((p) => p.pdf?.src.locked);
    if (!changed && !locked) { await onSave(file); return; }
    setBusy("Making the PDF…"); setErr("");
    try {
      const r = await pagesToPdfUnder(ps, MAX); if (!r.fits) { setErr("The PDF is still over 10 MB. Remove pages in PDF & scan first."); setBusy(""); return; }
      setBusy("Uploading…"); await onSave(pdfFile(r.bytes, baseName(file.name)));
    } catch (e) { setErr((e as Error).message); setBusy(""); }
  }

  return (
    <div className="fixed inset-0 z-[85] bg-black/40 overflow-y-auto" role="dialog" aria-modal="true" aria-label={title}>
      <div className="min-h-full sm:p-6 flex items-start justify-center">
        <div className="bg-white w-full max-w-5xl sm:rounded-2xl p-4 space-y-3 shadow-xl">
          <div className="text-sm text-slate-500">{title} · <span className="text-slate-700">{file.name}</span></div>
          {pw.node}
          {err && <p className="warn" role="alert">{err}</p>}
          {busy && <p className="text-sm text-slate-500" role="status">{busy}</p>}
          {pages && !busy && <MarkupTool mode="redact" pages={pages} setPages={setPages} doneLabel={saveLabel} onCancel={onCancel} onClose={() => void save()} />}
          {!pages && <div className="flex justify-end"><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>}
        </div>
      </div>
    </div>);
}
