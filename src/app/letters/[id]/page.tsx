"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { isPractice, PRACTICE_MESSAGE, supabase } from "@/lib/supabase/client";
import { usePerms } from "@/lib/perms";
import { openViewer } from "@/lib/viewer";
import { COMPANY } from "@/lib/company";
import { useCompany } from "@/lib/useCompany";
import { LETTER_DEFAULTS, type LetterContent, type OfficialLetter } from "@/lib/officialLetters";
import LetterBodyEditor from "@/components/letters/LetterBodyEditor";
import PromptDialog, { type PromptSpec } from "@/components/PromptDialog";
import { PageLoader } from "@/components/Loader";

// One official letter. A draft is written on a sheet laid out like the PDF: the letterhead, Ref / Date, the signature and seal are fixed; the rest is typed.
// Changes save by themselves. Issue gives the number and freezes it; an issued letter can be opened, copied into a new draft, or cancelled (with a reason).
type Proj = { id: string; name: string; status: string; code?: string | null };
const dmy = (d: string | null) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }) : "");

export default function LetterPage() {
  const { id } = useParams<{ id: string }>(); const router = useRouter(); const perms = usePerms(); useCompany();
  const [l, setL] = useState<OfficialLetter | null>(null); const [projects, setProjects] = useState<Proj[]>([]); const [err, setErr] = useState(""); const [missing, setMissing] = useState(false);
  const [save, setSave] = useState<"" | "saving" | "saved" | "error">(""); const [busy, setBusy] = useState(""); const [dlg, setDlg] = useState<PromptSpec | null>(null);
  const [links, setLinks] = useState<{ replaces?: { id: string; ref_no: string | null }; replacedBy?: { id: string; ref_no: string | null; status: string } }>({});
  const pending = useRef<Partial<OfficialLetter>>({}); const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ask = (s: Omit<PromptSpec, "resolve">) => new Promise<string | null>((res) => setDlg({ ...s, resolve: (x) => { setDlg(null); res(x); } }));

  const load = useCallback(async () => {
    const sb = supabase();
    const [r, p] = await Promise.all([sb.from("official_letters").select("*").eq("id", id).maybeSingle(), sb.from("projects").select("*").order("name")]);
    if (r.error) { setErr(r.error.message); return; } if (!r.data) { setMissing(true); return; }
    const row = r.data as OfficialLetter; setL(row); setProjects((p.data ?? []) as Proj[]);
    const [a, b] = await Promise.all([
      row.replaces ? sb.from("official_letters").select("id, ref_no").eq("id", row.replaces).maybeSingle() : Promise.resolve({ data: null }),
      sb.from("official_letters").select("id, ref_no, status").eq("replaces", row.id).order("created_at", { ascending: false }).limit(1),
    ]);
    setLinks({ replaces: (a.data as { id: string; ref_no: string | null } | null) ?? undefined, replacedBy: ((b.data ?? [])[0] as { id: string; ref_no: string | null; status: string } | undefined) });
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const draft = l?.status === "draft"; const mayWrite = perms.can("letters", "create"); const edit = !!draft && mayWrite;
  // save the changed fields a moment after the last keystroke
  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const patch = pending.current; if (!Object.keys(patch).length) return true; pending.current = {};
    setSave("saving"); const { error } = await supabase().from("official_letters").update(patch).eq("id", id);
    if (error) { pending.current = { ...patch, ...pending.current }; setSave("error"); setErr(error.message); return false; }
    setSave("saved"); return true;
  }, [id]);
  const set = (p: Partial<OfficialLetter>) => {
    setL((x) => (x ? { ...x, ...p } : x)); pending.current = { ...pending.current, ...p }; setSave("saving");
    if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), 800);
  };
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (Object.keys(pending.current).length) { void flush(); e.preventDefault(); } }; window.addEventListener("beforeunload", f); return () => { window.removeEventListener("beforeunload", f); void flush(); }; }, [flush]);

  if (missing) return <div className="card text-sm">This letter was not found. It may have been a draft that was deleted. <Link className="text-blue-700" href="/letters">Back to Letters</Link></div>;
  if (!l) return err ? <p className="warn" role="alert">{err}</p> : <PageLoader />;

  const proj = projects.find((p) => p.id === l.project_id); const code = l.project_id ? proj?.code ?? null : "HO";
  const content = (): LetterContent => ({ recipient: l.recipient, subject: l.subject, salutation: l.salutation, body: l.body, closing: l.closing, signatory_name: l.signatory_name, signatory_title: l.signatory_title, with_seal: l.with_seal, enclosures: l.enclosures });

  async function preview() {
    setBusy("preview"); setErr("");
    try {
      const r = await fetch("/api/official-letters/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(content()) });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `Preview failed (${r.status})`);
      openViewer({ src: URL.createObjectURL(await r.blob()), name: "Draft preview", kind: "pdf" });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }
  async function issue() {
    if (!l) return; setErr("");
    if (isPractice()) { setErr(PRACTICE_MESSAGE); return; }   // issuing goes through the server, which practice mode cannot hold back
    if (!l.recipient.trim()) { setErr("Fill in who the letter is to."); return; } if (!l.subject.trim()) { setErr("Fill in the subject."); return; }
    if (!code) { setErr(`${proj?.name ?? "The project"} has no project code yet. Set it on the project page (Edit) first: the number is CIPCO/GEN/<code>/…`); return; }
    if (!confirm(`Issue this letter as CIPCO/GEN/${code}/${new Date().getFullYear()}/…, dated today?\n\nIt cannot be changed after this. A mistake is put right by cancelling it and issuing a corrected one.`)) return;
    if (!(await flush())) return;
    setBusy("issue");
    const r = await fetch(`/api/official-letters/${id}/issue`, { method: "POST" }); const j = await r.json().catch(() => ({}));
    setBusy(""); if (!r.ok) { setErr(j.error ?? `Could not issue (${r.status})`); return; }
    await load(); openViewer({ src: `/api/official-letters/${id}/pdf`, name: j.ref_no ?? "Letter", kind: "pdf" });
  }
  async function copy(replacing: boolean) {
    if (!l) return; setBusy("copy"); setErr(""); await flush();
    const { data, error } = await supabase().from("official_letters").insert({ project_id: l.project_id, ...content(), replaces: replacing ? l.id : null }).select("id").single();
    setBusy(""); if (error) { setErr(error.message); return; } router.push(`/letters/${(data as { id: string }).id}`);
  }
  async function cancel() {
    if (!l) return;
    const why = await ask({ title: `Cancel ${l.ref_no}`, label: "Why is it cancelled?", hint: "Kept on the letter. Its number is not used again.", confirmLabel: "Cancel the letter", validate: (v) => (v.trim().length < 3 ? "Say why" : null) });
    if (!why) return; setBusy("cancel"); setErr("");
    const { error } = await supabase().from("official_letters").update({ status: "cancelled", cancel_reason: why.trim() }).eq("id", l.id);
    if (!error && l.project_id) await supabase().from("project_documents").update({ notes: `Cancelled: ${why.trim()}`, updated_at: new Date().toISOString() }).eq("letter_id", l.id);
    setBusy(""); if (error) { setErr(error.message); return; }
    await load();
    if (confirm("Cancelled. Write the corrected letter now? It starts as a copy of this one.")) copy(true);
  }
  async function del() {
    if (!l || !confirm("Delete this draft? It has no number yet, so nothing is lost but the text.")) return;
    if (timer.current) clearTimeout(timer.current); pending.current = {};
    const { error } = await supabase().from("official_letters").delete().eq("id", l.id);
    if (error) { setErr(error.message); return; } router.push("/letters");
  }

  const ro = !edit;
  const field = (k: "recipient" | "subject" | "salutation" | "closing" | "signatory_name" | "signatory_title", o: { rows?: number; placeholder: string; bold?: boolean; label: string }) =>
    o.rows ? <textarea className={`ls-field ${o.bold ? "font-semibold" : ""}`} rows={Math.max(o.rows, l[k].split("\n").length)} value={l[k]} readOnly={ro} placeholder={o.placeholder} aria-label={o.label} onChange={(e) => set({ [k]: e.target.value } as Partial<OfficialLetter>)} />
      : <input className={`ls-field ${o.bold ? "font-semibold" : ""}`} value={l[k]} readOnly={ro} placeholder={o.placeholder} aria-label={o.label} onChange={(e) => set({ [k]: e.target.value } as Partial<OfficialLetter>)} />;

  return (
    <div className="space-y-3">
      <PromptDialog spec={dlg} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <Link href="/letters" className="text-sm text-blue-700">← Letters</Link>
          <h1 className="text-xl font-bold break-words">{l.ref_no ?? "Draft letter"}</h1>
          <p className="text-sm text-slate-500">
            {l.status === "draft" ? <>Not issued yet{edit && <> · {save === "saving" ? "Saving…" : save === "saved" ? "All changes saved" : save === "error" ? <span className="text-red-700">Not saved</span> : "Changes save by themselves"}</>}</>
              : l.status === "issued" ? <>Issued {dmy(l.issued_on)} · {proj?.name ?? "Head office"}{l.project_id && " · in the project's Documents"}</>
                : <span className="text-red-700">Cancelled: {l.cancel_reason}</span>}
          </p>
        </div>
        {draft ? <>
          {edit && <button className="btn" disabled={!!busy} onClick={preview}>{busy === "preview" ? "Making…" : "Preview PDF"}</button>}
          {edit && <button className="btn btn-primary" disabled={!!busy} onClick={issue}>{busy === "issue" ? "Issuing…" : "Issue"}</button>}
          {edit && <button className="btn btn-danger" disabled={!!busy} onClick={del}>Delete draft</button>}
        </> : <>
          <button className="btn btn-primary" onClick={() => openViewer({ src: `/api/official-letters/${l.id}/pdf`, name: l.ref_no ?? "Letter", kind: "pdf" })}>Open PDF</button>
          <a className="btn" href={`/api/official-letters/${l.id}/pdf?download=1`}>Download</a>
          {mayWrite && <button className="btn" disabled={!!busy} onClick={() => copy(false)} title="A new draft with the same content">Copy to new draft</button>}
          {l.status === "issued" && perms.can("letters", "edit") && <button className="btn btn-danger" disabled={!!busy} onClick={cancel}>Cancel letter</button>}
        </>}
      </div>
      {(links.replaces || links.replacedBy) && <div className="text-sm flex flex-wrap gap-3">
        {links.replaces && <span>Replaces <Link className="text-blue-700" href={`/letters/${links.replaces.id}`}>{links.replaces.ref_no}</Link></span>}
        {links.replacedBy && <span>Corrected by <Link className="text-blue-700" href={`/letters/${links.replacedBy.id}`}>{links.replacedBy.ref_no ?? "a draft"}</Link></span>}
      </div>}
      {err && <p className="warn" role="alert">{err}</p>}

      {edit && <div className="card !py-3 flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem]"><label className="lbl">For</label>
          <select className="inp" value={l.project_id ?? "HO"} onChange={(e) => set({ project_id: e.target.value === "HO" ? null : e.target.value })}>
            {projects.filter((p) => p.status === "active" || p.id === l.project_id).map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ""}</option>)}<option value="HO">Head office (HO)</option></select></div>
        <label className="text-sm flex items-center gap-2 pb-2"><input type="checkbox" checked={l.with_seal} onChange={(e) => set({ with_seal: e.target.checked })} /> Signature and seal on the PDF</label>
        {!code && <p className="text-xs text-amber-800 pb-2">{proj?.name} has no project code yet: <Link className="text-blue-700" href={`/projects/${l.project_id}`}>set it on the project</Link> before issuing.</p>}
      </div>}

      {/* the sheet: laid out like the PDF */}
      <div className="overflow-x-auto pb-4">
        <div className="letter-sheet mx-auto w-[794px] max-w-none min-h-[1123px] px-[88px] pt-8 pb-16">
          <div className="flex items-center gap-4 pb-5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/branding/logo.png" alt="" className="w-[150px] shrink-0" />
            <div className="flex-1 text-center -ml-8">
              <div className="text-[33px] leading-tight font-bold text-[#1a4d9e]">{COMPANY.headline1}</div>
              <div className="text-[21px] leading-tight font-bold text-[#1a4d9e]">{COMPANY.headline2}</div>
              <div className="text-[9px] font-bold leading-snug mt-1">{COMPANY.line1}<br />{COMPANY.line2}<br />{COMPANY.line3}</div>
            </div>
          </div>
          <div className="flex justify-between pt-6"><b>{l.ref_no ? `Ref: ${l.ref_no}` : <span className="text-[#94a3b8] font-normal">Ref: CIPCO/GEN/{code ?? "CODE"}/{new Date().getFullYear()}/— (given on issue)</span>}</b><span>Date: {l.issued_on ? dmy(l.issued_on) : <span className="text-[#94a3b8]">the day it is issued</span>}</span></div>
          <div className="pt-4"><b>To,</b></div>
          {field("recipient", { rows: 3, placeholder: "M/S JSSL Chromeni Steels Ltd\nMundra, Gujarat\n(first line prints in bold)", label: "To", bold: false })}
          <div className="pt-3 flex gap-1 font-semibold"><span className="shrink-0">Sub:</span>{field("subject", { placeholder: "Request for Mobile/Laptop Authorization on site", label: "Subject", bold: true })}</div>
          <div className="pt-3">{field("salutation", { placeholder: LETTER_DEFAULTS.salutation, label: "Salutation", bold: true })}</div>
          <div className="pt-1"><LetterBodyEditor key={`${l.id}-${l.status}`} value={l.body} editable={edit} onChange={(body) => set({ body })} /></div>
          <div className="pt-4">{field("closing", { placeholder: LETTER_DEFAULTS.closing, label: "Closing", bold: true })}</div>
          <div className="pt-4 font-bold">For {COMPANY.name}</div>
          <div className="h-[70px] flex items-end gap-6 text-[#94a3b8] text-xs">{l.with_seal ? <span className="pb-6">[ signature and seal ]</span> : <span className="pb-6">[ signed by hand ]</span>}</div>
          <div>___________________________</div>
          {field("signatory_title", { placeholder: LETTER_DEFAULTS.signatory_title, label: "Signatory title", bold: true })}
          {field("signatory_name", { placeholder: "Name of the person signing", label: "Signatory name" })}
          <div className="pt-5"><b>Enclosures</b> <span className="text-[#94a3b8] text-xs">{edit ? "(one per line; leave empty for none)" : ""}</span></div>
          <textarea className="ls-field" rows={Math.max(2, l.enclosures.length + 1)} readOnly={ro} aria-label="Enclosures" placeholder="Copy of Gate Pass / ID Pass"
            value={l.enclosures.join("\n")} onChange={(e) => set({ enclosures: e.target.value.split("\n") })} />
        </div>
      </div>
    </div>);
}
