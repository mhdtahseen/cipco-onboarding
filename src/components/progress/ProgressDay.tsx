"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isPractice, PRACTICE_MESSAGE, supabase } from "@/lib/supabase/client";
import { compressPhoto, sizeLabel } from "@/lib/photoCompress";
import { photoFix, type PhotoFix } from "@/lib/geo";
import SitePin, { type Pin } from "./SitePin";
import PromptDialog, { type PromptSpec } from "@/components/PromptDialog";
import { PageLoader } from "@/components/Loader";
import {
  addDays, dayLabel, dayState, DUE_TIME, photoFlags, stampLines, HOLDUPS, holdupLabel, lineTitle, MAX_PHOTOS, MIN_PHOTOS, num, qtyText, shareText, sideDefault, sideInfo, SIDES, stampLabel, STATUS_INFO, timeLabel, weekday,
  type Crew, type HoldupKind, type HoldupSide, type Line, type OrderLine, type QtyMode, type Report,
} from "@/lib/progress";
import { crewByDay, crewTotal, engineersOf, holidaysIn, loadDay, names, orderLines, photoUrl, type DayBundle } from "./data";

// One project's report for one day: read it, fill it (the Site Engineer, or an Admin at any time), submit it, review it or send it back (the office), share it on WhatsApp.
type Props = { projectId: string; projectName: string; date: string; today: string; setDate: (d: string) => void; canWrite: boolean; canReview: boolean; admin: boolean;
  pin: Pin; canPin: boolean; onPinSaved: (p: Pin) => void;
  from?: string | null; onFromSaved: (f: string | null) => void };   // the project's "tracking from" date (undefined before 2026-12-progress-from.sql)
type LineForm = { id?: string; extra: boolean; wo_item_id: string; mode: QtyMode; qty: string; unit: string; qty_text: string; area: string; done: string; note: string };
const STRIP = 14;
/** The days in the strip: two weeks up to the chosen day, and up to 3 days after it (not past today) so the next days are a tap away. */
function stripOf(date: string, today: string): string[] {
  const out = Array.from({ length: STRIP }, (_, i) => addDays(date, i - (STRIP - 1)));
  for (let d = addDays(date, 1), k = 0; k < 3 && d <= today; d = addDays(d, 1), k++) out.push(d);
  return out;
}

export default function ProgressDay({ projectId, projectName, date, today, setDate, canWrite, canReview, admin, pin, canPin, onPinSaved, from, onFromSaved }: Props) {
  const [b, setB] = useState<DayBundle | null>(null); const [items, setItems] = useState<OrderLine[]>([]); const [crew, setCrew] = useState<Crew[]>([]);
  const [strip, setStrip] = useState<{ reports: Report[]; holidays: Map<string, string> }>({ reports: [], holidays: new Map() });
  const [who, setWho] = useState<Record<string, string>>({}); const [engineers, setEngineers] = useState<string[]>([]);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(""); const [form, setForm] = useState<LineForm | null>(null);
  const [hold, setHold] = useState<{ kind: HoldupKind; side: HoldupSide | ""; hours: string; note: string } | null>(null); const [tomorrow, setTomorrow] = useState("");
  const [sideEdit, setSideEdit] = useState<{ id: string; side: HoldupSide; note: string } | null>(null);   // the office changing whose side a hold-up was on
  const [prompt, setPrompt] = useState<PromptSpec | null>(null); const camRef = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState(""); const [pinOpen, setPinOpen] = useState(false);
  const fixRef = useRef<Promise<PhotoFix> | null>(null);   // the position, started when "Take photo" is pressed
  const sb = useMemo(() => supabase(), []);

  const load = useCallback(async () => {
    const days = stripOf(date, today), from = days[0], to = days[days.length - 1];
    const [d, it, c, rs, hs, eng] = await Promise.all([loadDay(sb, projectId, date), orderLines(sb, projectId), crewByDay(sb, projectId, date, date),
      sb.from("progress_reports").select("*").eq("project_id", projectId).gte("work_date", from).lte("work_date", to), holidaysIn(sb, projectId, from, to), engineersOf(sb, projectId)]);
    setB(d); setErr(d.error || ""); setItems(it); setCrew(c[date] || []); setStrip({ reports: (rs.data || []) as Report[], holidays: hs }); setTomorrow(d.report?.tomorrow || ""); setEngineers(eng);
    if (d.report) setWho(await names(sb, [d.report.submitted_by, d.report.reviewed_by, d.report.returned_by, ...d.holdups.map((h) => h.side_by ?? null)]));
  }, [sb, projectId, date, today]);
  useEffect(() => { setB(null); setForm(null); setHold(null); setSideEdit(null); load(); }, [load]);

  if (!b) return <PageLoader />;
  const r = b.report;
  const editable = !!r && (admin || (canWrite && (r.status === "draft" || r.status === "returned")));
  const canStart = !r && canWrite && date <= today;
  const holiday = strip.holidays.get(date);
  const off = weekday(date) === 0 || !!holiday;
  const workCount = b.lines.length + b.holdups.length;
  const fail = (e: { message?: string } | null | undefined) => { if (e?.message) { setErr(e.message); return true; } return false; };

  async function ensureReport(): Promise<Report | null> {
    if (r) return r;
    const { data, error } = await sb.from("progress_reports").insert({ project_id: projectId, work_date: date }).select("*").single();
    if (fail(error)) return null; return data as Report;
  }
  async function act(label: string, fn: () => Promise<unknown>) { setBusy(label); setErr(""); try { await fn(); } finally { setBusy(""); } await load(); }

  // ---------- lines ----------
  const blankLine = (extra = items.length === 0): LineForm => ({ extra, wo_item_id: "", mode: extra ? "text" : "qty", qty: "", unit: "", qty_text: "", area: "", done: "", note: "" });
  const editLine = (l: Line) => setForm({ id: l.id, extra: l.extra, wo_item_id: l.wo_item_id || "", mode: l.qty_mode, qty: l.qty === null ? "" : String(Number(l.qty)), unit: l.unit || "", qty_text: l.qty_text || "", area: l.area || "", done: l.done, note: l.note || "" });
  const formItem = form && !form.extra ? items.find((i) => i.id === form.wo_item_id) : undefined;
  function lineProblem(f: LineForm): string | null {
    if (!f.extra && !f.wo_item_id && !f.id) return "Choose the work-order line.";
    if (f.mode === "qty" && !(Number(f.qty) > 0)) return "Enter today's quantity.";
    if (f.mode === "qty" && f.extra && !f.unit.trim()) return "Enter the unit (MT, m, Nos…).";
    if (f.mode === "pct" && !(Number(f.qty) > 0 && Number(f.qty) <= 100)) return "Enter the % done today (up to 100).";
    if (f.mode === "text" && !f.qty_text.trim()) return "Describe today's quantity.";
    if (!f.done.trim()) return "Say exactly what was done.";
    return null;
  }
  // "Save and add another": the form opens again for the next line, keeping the kind of work, the way the quantity is given and the area / drawing
  async function saveLine(again = false) {
    if (!form) return; const bad = lineProblem(form); if (bad) { setErr(bad); return; }
    await act("line", async () => {
      const rep = await ensureReport(); if (!rep) return;
      const item = !form.extra ? items.find((i) => i.id === form.wo_item_id) : undefined;
      const row = {
        extra: form.extra, wo_item_id: form.extra ? null : form.wo_item_id || null,
        ...(form.extra ? { item_label: null } : item ? { item_label: item.description } : {}),
        unit: form.extra ? (form.mode === "qty" ? form.unit.trim() : null) : item?.unit ?? form.unit ?? null,
        qty_mode: form.mode, qty: form.mode === "text" ? null : Number(form.qty), qty_text: form.mode === "text" ? form.qty_text.trim() : null,
        area: form.area.trim() || null, done: form.done.trim(), note: form.note.trim() || null,
      };
      const { error } = form.id ? await sb.from("progress_lines").update(row).eq("id", form.id) : await sb.from("progress_lines").insert({ ...row, report_id: rep.id, sort: b!.lines.length });
      if (!fail(error)) setForm(again ? { ...blankLine(form.extra), mode: form.mode, area: form.area } : null);
    });
  }
  const removeLine = (id: string) => { if (confirm("Remove this line?")) act("line", async () => { fail((await sb.from("progress_lines").delete().eq("id", id)).error); }); };

  // ---------- hold-ups ----------
  const blankHold = () => ({ kind: "permit" as HoldupKind, side: sideDefault("permit"), hours: "", note: "" });
  async function saveHold(again = false) {
    if (!hold) return; const h = Number(hold.hours);
    if (!(h >= 0 && h <= 24) || hold.hours === "") { setErr("Enter the hours lost (0 to 24)."); return; }
    if (hold.kind === "other" && !hold.note.trim()) { setErr("Say what the hold-up was."); return; }
    if (!hold.side) { setErr("Say whose side it was on: the client's, ours, or neither (weather)."); return; }
    await act("hold", async () => { const rep = await ensureReport(); if (!rep) return;
      if (!fail((await sb.from("progress_holdups").insert({ report_id: rep.id, kind: hold.kind, side: hold.side, hours: h, note: hold.note.trim() || null })).error)) setHold(again ? blankHold() : null); });
  }
  const saveSide = () => { if (!sideEdit) return; act("side", async () => { if (!fail((await sb.rpc("progress_holdup_side", { p_id: sideEdit.id, p_side: sideEdit.side, p_note: sideEdit.note.trim() })).error)) setSideEdit(null); }); };
  const removeHold = (id: string) => act("hold", async () => { fail((await sb.from("progress_holdups").delete().eq("id", id)).error); });

  // ---------- photos ----------
  async function addPhotos(files: FileList | null) {
    if (!files?.length) return; if (isPractice()) { setErr(PRACTICE_MESSAGE); return; }
    const room = MAX_PHOTOS - b!.photos.length; const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, room);
    if (!list.length) { setErr(room <= 0 ? `At most ${MAX_PHOTOS} photos a day. Remove one first.` : "Choose photos (images)."); return; }
    setSaved("");
    await act("photo", async () => {
      const rep = await ensureReport(); if (!rep) return; let before = 0, after = 0;
      const takenAt = new Date(); const fix = await (fixRef.current ?? photoFix()); fixRef.current = null;   // where and when: stamped on the picture and saved with it
      for (const f of list) {
        const c = await compressPhoto(f, { stamp: stampLines(projectName, takenAt, fix) }); before += c.before; after += c.file.size;   // ~1600 px, WebP / JPEG, ~200–450 KB (lib/photoCompress.ts)
        const fd = new FormData(); fd.set("file", c.file); fd.set("projectId", projectId);
        const res = await fetch("/api/progress/upload", { method: "POST", body: fd }); if (!res.ok) { setErr(await res.text()); return; }
        if (fail((await sb.from("progress_photos").insert({ report_id: rep.id, path: (await res.json()).path, taken_at: takenAt.toISOString(), lat: fix.lat, lng: fix.lng, acc: fix.acc, geo_status: fix.status })).error)) return;
      }
      setSaved(`${list.length === 1 ? "Photo" : `${list.length} photos`} saved${after < before ? `: ${sizeLabel(before)} → ${sizeLabel(after)}` : ""}${fix.status === "ok" ? "" : ". No location: turn on location for this site to place photos."}`);
      if (files.length > list.length) setErr(`Only ${MAX_PHOTOS} photos a day: ${files.length - list.length} not added.`);
    });
    if (camRef.current) camRef.current.value = "";
  }
  const removePhoto = (id: string) => { if (confirm("Remove this photo?")) act("photo", async () => { fail((await sb.from("progress_photos").delete().eq("id", id)).error); }); };

  // ---------- the report ----------
  async function saveTomorrow() { if (!r || tomorrow === (r.tomorrow || "")) return; fail((await sb.from("progress_reports").update({ tomorrow: tomorrow.trim() || null }).eq("id", r.id)).error); }
  const submit = () => act("submit", async () => { await saveTomorrow(); fail((await sb.rpc("progress_submit", { p_id: r!.id })).error); });
  const review = () => act("review", async () => { fail((await sb.rpc("progress_review", { p_id: r!.id })).error); });
  const sendBack = () => setPrompt({ title: "Send the report back", label: "What needs fixing", confirmLabel: "Send back", validate: (v) => (v ? null : "Say what needs fixing."),
    resolve: (v) => { setPrompt(null); if (v) act("return", async () => { fail((await sb.rpc("progress_return", { p_id: r!.id, p_note: v })).error); }); } });
  const deleteDraft = () => { if (confirm("Delete this draft report with its lines and photos?")) act("delete", async () => { fail((await sb.from("progress_reports").delete().eq("id", r!.id)).error); }); };
  async function share() {
    const text = shareText({ project: projectName, date, report: r, crew, lines: b!.lines, holdups: b!.holdups, by: engineers.join(", ") || undefined });
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if ((e as Error).name === "AbortError") return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }

  const st = STATUS_INFO[dayState(date, today, r ?? undefined, !!holiday, from)];
  // "Tracking from": the Admin or Operations sets the first day a report is expected (days before it are not counted as missing, and no reminders)
  const setFrom = () => setPrompt({ title: "Progress tracking from", label: "First day a report is expected", type: "date", initial: from || today, max: addDays(today, 60),
    hint: "Days before it are not counted as missing and get no reminders. Leave empty to stop tracking this project.", confirmLabel: "Save",
    resolve: (v) => { setPrompt(null); if (v === null) return; act("from", async () => { const f = v || null;
      if (!fail((await sb.from("projects").update({ progress_from: f }).eq("id", projectId)).error)) onFromSaved(f); }); } });
  const missingForSubmit = [b.photos.length < MIN_PHOTOS && "a photo", workCount < 1 && "what was done (or a hold-up)"].filter(Boolean) as string[];
  const stripDays = stripOf(date, today);

  return (
    <div className="space-y-3">
      <PromptDialog spec={prompt} />
      {/* the last two weeks: tap a day */}
      <div className="tabs-scroll flex gap-1 overflow-x-auto pb-1" aria-label="Days">
        {stripDays.map((d) => { const rep = strip.reports.find((x) => x.work_date === d); const s = dayState(d, today, rep, strip.holidays.has(d), from); const on = d === date; return (
          <button key={d} type="button" onClick={() => setDate(d)} title={`${dayLabel(d)}: ${STATUS_INFO[s].label}${rep?.late ? " (late)" : ""}${strip.holidays.get(d) ? ` · ${strip.holidays.get(d)}` : ""}`}
            className={`shrink-0 w-11 rounded-lg border text-center py-1 ${on ? "border-[#1e4fa3] ring-2 ring-[#1e4fa3]/30" : "border-slate-200"} ${STATUS_INFO[s].cls}`}>
            <div className="text-[10px] uppercase opacity-70">{dayLabel(d, { weekday: "short" }).slice(0, 2)}</div><div className="text-sm font-semibold tabular-nums">{Number(d.slice(8))}</div>
            <div className="h-1.5 flex justify-center">{rep?.late && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}</div>
          </button>); })}
      </div>

      <div className="card !p-4 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto"><div className="font-semibold">{dayLabel(date, { weekday: "long", day: "numeric", month: "long" })}</div>
            <div className="text-xs text-slate-500">{engineers.length ? `Site Engineer: ${engineers.join(", ")}` : "No Site Engineer assigned to this project"}{holiday ? ` · Holiday: ${holiday}` : weekday(date) === 0 ? " · Sunday" : ""}</div></div>
          <span className={`text-xs rounded-full px-2.5 py-1 ${st.cls}`}>{st.label}{r?.late ? " · late" : ""}</span>
        </div>
        {canPin && from !== undefined && <div className="text-xs text-slate-500">{from ? <>Tracking from {dayLabel(from, { day: "numeric", month: "short", year: "numeric" })} · </> : <span className="text-amber-800">Progress not tracked for this project yet: no reminders, nothing counted as missing · </span>}
          <button type="button" className="underline text-[#1e4fa3]" disabled={!!busy} onClick={setFrom}>{from ? "Change" : "Start tracking"}</button></div>}
        {canPin && <div className="text-xs text-slate-500">{pin.site_lat !== null ? <>Site pin set · photos beyond {pin.site_radius_m} m are flagged · </> : <span className="text-amber-800">No site pin: photos cannot be checked for distance · </span>}
          <button type="button" className="underline text-[#1e4fa3]" onClick={() => setPinOpen(true)}>{pin.site_lat !== null ? "Change pin" : "Set site pin"}</button></div>}
        {pinOpen && <SitePin projectId={projectId} projectName={projectName} pin={pin} onClose={() => setPinOpen(false)} onSaved={(p) => { setPinOpen(false); onPinSaved(p); load(); }} />}
        {r && r.status !== "draft" && <div className="text-xs text-slate-500 space-y-0.5">
          {r.submitted_at && <div>Submitted {stampLabel(r.submitted_at)}{who[r.submitted_by || ""] ? ` by ${who[r.submitted_by!]}` : ""}{r.late && <span className="text-amber-700"> · after {DUE_TIME}</span>}{r.resubmitted_at && ` · corrected ${stampLabel(r.resubmitted_at)}`}</div>}
          {r.reviewed_at && <div className="text-emerald-700">Reviewed {stampLabel(r.reviewed_at)}{who[r.reviewed_by || ""] ? ` by ${who[r.reviewed_by!]}` : ""}</div>}
        </div>}
        {r?.status === "returned" && <div className="rounded-lg bg-rose-50 text-rose-800 text-sm p-3"><b>Sent back</b>{who[r.returned_by || ""] ? ` by ${who[r.returned_by!]}` : ""} {timeLabel(r.returned_at)}: {r.return_note}</div>}
        {!r && date === today && !off && canWrite && (from === undefined || (!!from && from <= today)) && <p className="text-sm text-slate-600">Due by {DUE_TIME} today: what was done, any hold-ups, and {MIN_PHOTOS}–{MAX_PHOTOS} photos.</p>}
        {!r && date > today && <p className="text-sm text-slate-500">This day has not come yet.</p>}
        {!r && date <= today && !canWrite && <p className="text-sm text-slate-500">{off ? "Day off: no report expected." : "No report for this day."}</p>}
      </div>
      {err && <p className="warn !text-sm" role="alert">{err}</p>}

      {/* manpower, from attendance */}
      <section className="card !p-4">
        <h2 className="text-sm font-semibold mb-2">Manpower <span className="font-normal text-slate-500">(from attendance) · {num(crewTotal(crew), 1)}</span></h2>
        {crew.length ? <div className="flex flex-wrap gap-1.5">{crew.map((c) => <span key={c.designation} className="pill">{c.designation}: {num(c.present + c.half * 0.5, 1)}</span>)}</div>
          : <p className="text-sm text-slate-500">No one marked present{date === today ? " yet" : ""}.</p>}
      </section>

      {/* work done */}
      <section className="card !p-4 space-y-2">
        <div className="flex items-center gap-2"><h2 className="text-sm font-semibold mr-auto">Work done</h2>
          {(editable || canStart) && !form && <button type="button" className="btn btn-sm" onClick={() => { setErr(""); setForm(blankLine()); }}>+ Add work</button>}</div>
        {!b.lines.length && !form && <p className="text-sm text-slate-500">Nothing yet.</p>}
        {b.lines.map((l, i) => form?.id === l.id ? null : (
          <div key={l.id} className={`rounded-lg border p-3 text-sm ${l.extra ? "border-amber-200 bg-amber-50/40" : "border-slate-200"}`}>
            <div className="flex flex-col sm:flex-row sm:items-start gap-2"><div className="min-w-0 sm:mr-auto">
              <div className="text-xs text-slate-500">{i + 1}. {lineTitle(l)}{l.extra && <span className="ml-1 text-amber-800">· not billed</span>}</div>
              <div className="font-medium text-slate-900 whitespace-pre-wrap">{l.done}</div>
              <div className="text-slate-600">{qtyText(l)}{l.area && <> · <span className="text-slate-500">Area / drawing:</span> {l.area}</>}</div>
              {l.note && <div className="text-slate-500 text-xs mt-0.5">Note: {l.note}</div>}</div>
              {editable && <div className="grid grid-cols-2 sm:flex gap-2 shrink-0"><button type="button" className="btn btn-sm justify-center" onClick={() => editLine(l)}>Edit</button><button type="button" className="btn btn-sm justify-center text-rose-700" onClick={() => removeLine(l.id)}>Remove</button></div>}</div>
          </div>))}
        {form && <LineEditor form={form} setForm={setForm} items={items} item={formItem} busy={busy === "line"} onSave={() => saveLine()} onSaveAnother={() => saveLine(true)} onCancel={() => setForm(null)} />}
      </section>

      {/* hold-ups */}
      <section className="card !p-4 space-y-2">
        <div className="flex items-center gap-2"><h2 className="text-sm font-semibold mr-auto">Hold-ups {b.holdups.length > 0 && <span className="font-normal text-slate-500">· {num(b.holdups.reduce((s, h) => s + Number(h.hours), 0), 1)} h lost</span>}</h2>
          {(editable || canStart) && !hold && <button type="button" className="btn btn-sm" onClick={() => { setErr(""); setHold(blankHold()); }}>+ Add hold-up</button>}</div>
        {!b.holdups.length && !hold && <p className="text-sm text-slate-500">None.</p>}
        {b.holdups.map((h) => { const sd = sideInfo(h.side), was = sideInfo(h.side_was); const canSide = canReview && r?.status !== "draft"; return (
          <div key={h.id} className="text-sm border-b border-slate-100 last:border-0 py-1.5 space-y-1">
            <div className="flex items-start gap-2"><div className="mr-auto"><b>{holdupLabel(h.kind)}</b> · {num(Number(h.hours), 1)} h
              {sd ? <span className={`ml-1.5 text-[11px] rounded-full px-2 py-0.5 ${sd.cls}`}>{sd.label}</span> : <span className="ml-1.5 text-[11px] text-slate-400">side not set</span>}
              {h.note && <span className="text-slate-600"> · {h.note}</span>}</div>
              {canSide && sideEdit?.id !== h.id && <button type="button" className="btn btn-sm shrink-0" onClick={() => { setErr(""); setSideEdit({ id: h.id, side: (h.side ?? "client") as HoldupSide, note: "" }); }}>Change side</button>}
              {editable && <button type="button" className="btn btn-sm shrink-0 text-rose-700" onClick={() => removeHold(h.id)}>Remove</button>}</div>
            {/* the office's change stays visible to the Site Engineer: his own choice, who changed it, when and why */}
            {h.side_at && <div className="text-xs text-amber-800">Changed by the office{who[h.side_by || ""] ? ` (${who[h.side_by!]})` : ""} {stampLabel(h.side_at)}{was ? `; the Site Engineer had put ${was.label.toLowerCase()}` : ""}{h.side_note ? `. ${h.side_note}` : ""}</div>}
            {sideEdit?.id === h.id && <div className="rounded-lg border border-slate-200 p-3 space-y-2">
              <SideChips value={sideEdit.side} onChange={(v) => setSideEdit({ ...sideEdit, side: v })} />
              <label className="block"><span className="lbl">Why (the Site Engineer sees this)</span><input className="inp" value={sideEdit.note} onChange={(e) => setSideEdit({ ...sideEdit, note: e.target.value })} placeholder="e.g. We were ready; the client's crane came at 2 pm" /></label>
              <div className="form-actions flex gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy === "side" || sideEdit.side === h.side} onClick={saveSide}>{busy === "side" ? "Saving…" : "Save"}</button><button type="button" className="btn btn-sm" onClick={() => setSideEdit(null)}>Cancel</button></div>
            </div>}
          </div>); })}
        {hold && <div className="rounded-lg border border-slate-200 p-3 grid gap-2 sm:grid-cols-[1fr_7rem]">
          <label><span className="lbl">What held work up</span><select className="inp" value={hold.kind} onChange={(e) => { const k = e.target.value as HoldupKind; setHold({ ...hold, kind: k, side: sideDefault(k) }); }}>{HOLDUPS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></label>
          <label><span className="lbl">Hours lost</span><input className="inp" inputMode="decimal" value={hold.hours} onChange={(e) => setHold({ ...hold, hours: e.target.value })} placeholder="e.g. 2" /></label>
          <label className="sm:col-span-2"><span className="lbl">Details{hold.kind === "other" ? "" : " (optional)"}</span><input className="inp" value={hold.note} onChange={(e) => setHold({ ...hold, note: e.target.value })} placeholder="e.g. Hot work permit came at 11:30" /></label>
          <div className="sm:col-span-2"><span className="lbl">Whose side</span><SideChips value={hold.side} onChange={(v) => setHold({ ...hold, side: v })} /></div>
          <div className="sm:col-span-2 form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy === "hold"} onClick={() => saveHold()}>{busy === "hold" ? "Saving…" : "Add"}</button>
            <button type="button" className="btn btn-sm" disabled={busy === "hold"} onClick={() => saveHold(true)}>Add and add another</button><button type="button" className="btn btn-sm" onClick={() => setHold(null)}>Cancel</button></div>
        </div>}
      </section>

      {/* photos */}
      <section className="card !p-4 space-y-2">
        <div className="flex items-center gap-2"><h2 className="text-sm font-semibold mr-auto">Photos <span className="font-normal text-slate-500">· {b.photos.length} of {MAX_PHOTOS}{editable || canStart ? `, at least ${MIN_PHOTOS}` : ""}</span></h2>
        </div>
        {/* camera only, no gallery (the user's decision, 2026-12-18): capture opens the back camera on phones, one photo at a time.
            A laptop has no such camera choice and shows its file picker (only an Admin fixing a report would do that). */}
        {(editable || canStart) && b.photos.length < MAX_PHOTOS && <div className="flex gap-2">
          <input ref={camRef} type="file" data-scan="off" accept="image/*" capture="environment" className="hidden" onChange={(e) => addPhotos(e.target.files)} />
          <button type="button" className="btn btn-sm justify-center max-sm:w-full" disabled={busy === "photo"} onClick={() => { fixRef.current = photoFix(); camRef.current?.click(); }}>{busy === "photo" ? "Saving…" : "📷 Take photo"}</button>
        </div>}
        {saved && <p className="text-xs text-emerald-700">{saved}</p>}
        {!b.photos.length ? <p className="text-sm text-slate-500">No photos.</p> : <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          {b.photos.map((p) => { const flags = photoFlags(p, date); return <div key={p.id} className="relative min-w-0"><a href={photoUrl(p.path)} target="_blank" rel="noreferrer" data-view-name={`${projectName} ${date}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}<img src={photoUrl(p.path)} alt="Work photo" loading="lazy" className="w-full aspect-square object-cover rounded-lg border border-slate-200" /></a>
            {editable && <button type="button" aria-label="Remove photo" className="absolute top-1 right-1 w-9 h-9 rounded-full bg-black/60 text-white text-sm" onClick={() => removePhoto(p.id)}>✕</button>}
            <div className="text-[11px] leading-tight mt-0.5 space-y-0.5">{p.taken_at && <div className="text-slate-500">{timeLabel(p.taken_at)}{p.geo_status === "ok" && !p.far && p.distance_m !== null && p.distance_m !== undefined ? ` · ${p.distance_m} m from pin` : ""}</div>}
              {flags.map((f) => <div key={f} className="text-rose-700 font-medium">⚠ {f}</div>)}</div></div>; })}
        </div>}
      </section>

      {/* tomorrow */}
      <section className="card !p-4 space-y-2">
        <h2 className="text-sm font-semibold">Tomorrow&apos;s plan</h2>
        {editable ? <textarea className="inp min-h-[4.5rem]" value={tomorrow} onChange={(e) => setTomorrow(e.target.value)} onBlur={saveTomorrow} placeholder="What the team will do tomorrow" />
          : canStart ? <p className="text-sm text-slate-500">Start the report to add it.</p>
          : <p className="text-sm whitespace-pre-wrap">{r?.tomorrow || <span className="text-slate-500">—</span>}</p>}
      </section>

      {/* actions */}
      {/* on phones the actions stay in reach at the bottom of the screen (above the bottom bar), full width */}
      <div className="flex flex-wrap gap-2 items-center max-sm:sticky max-sm:z-10 max-sm:-mx-4 max-sm:px-4 max-sm:py-2 max-sm:bg-white/95 max-sm:backdrop-blur max-sm:border-t max-sm:border-slate-200 max-sm:[&>.btn]:flex-1 max-sm:[&>.btn]:justify-center" style={{ bottom: "var(--bottom-nav-h, 0px)" }}>
        {r && editable && (r.status === "draft" || r.status === "returned") && <>
          <button type="button" className="btn btn-primary" disabled={!!busy || missingForSubmit.length > 0} onClick={submit}>{busy === "submit" ? "Submitting…" : r.status === "returned" ? "Submit again" : "Submit report"}</button>
          {missingForSubmit.length > 0 && <span className="text-xs text-slate-500 w-full sm:w-auto">Add {missingForSubmit.join(" and ")} to submit.</span>}</>}
        {r && canReview && r.status === "submitted" && <button type="button" className="btn btn-primary" disabled={!!busy} onClick={review}>{busy === "review" ? "Saving…" : "Mark reviewed"}</button>}
        {r && canReview && (r.status === "submitted" || r.status === "reviewed") && <button type="button" className="btn" disabled={!!busy} onClick={sendBack}>Send back</button>}
        {r && (b.lines.length > 0 || b.holdups.length > 0) && <button type="button" className="btn" onClick={share}>Share on WhatsApp</button>}
        {r && r.status === "draft" && (admin || canWrite) && <button type="button" className="btn btn-danger ml-auto" disabled={!!busy} onClick={deleteDraft}>Delete draft</button>}
      </div>
    </div>
  );
}

/** Client's side / Our side / Neither, with what each means under it */
function SideChips({ value, onChange }: { value: HoldupSide | ""; onChange: (v: HoldupSide) => void }) {
  const on = sideInfo(value);
  return <div>
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Whose side">{SIDES.map((x) => <button key={x.key} type="button" role="radio" aria-checked={value === x.key} className={`chip ${value === x.key ? "chip-on" : ""}`} onClick={() => onChange(x.key)}>{x.label}</button>)}</div>
    <p className="text-[11px] text-slate-500 mt-1">{on ? on.hint : "Choose one. A delay while we were ready is the client's."}</p>
  </div>;
}

function LineEditor({ form, setForm, items, item, busy, onSave, onSaveAnother, onCancel }: { form: LineForm; setForm: (f: LineForm) => void; items: OrderLine[]; item?: OrderLine; busy: boolean; onSave: () => void; onSaveAnother: () => void; onCancel: () => void }) {
  const set = (p: Partial<LineForm>) => setForm({ ...form, ...p });
  const modes: [QtyMode, string][] = form.extra ? [["qty", "Quantity"], ["text", "Free text"]] : [["qty", `Quantity${item ? ` (${item.unit})` : ""}`], ["pct", "% done today"], ["text", "Free text"]];
  const groups = useMemo(() => { const m = new Map<string, OrderLine[]>(); items.forEach((i) => { const k = `${i.wo_no} · ${i.wo_title}`; m.set(k, [...(m.get(k) || []), i]); }); return [...m.entries()]; }, [items]);
  return (
    <div className="rounded-lg border border-[#1e4fa3]/30 bg-slate-50/60 p-3 space-y-2">
      {items.length > 0 && <div className="flex gap-1.5" role="radiogroup" aria-label="Kind of work">
        <button type="button" className={`chip ${!form.extra ? "chip-on" : ""}`} aria-pressed={!form.extra} onClick={() => set({ extra: false, mode: form.mode === "text" ? "text" : "qty" })}>Work-order line</button>
        <button type="button" className={`chip ${form.extra ? "chip-on" : ""}`} aria-pressed={form.extra} onClick={() => set({ extra: true, wo_item_id: "", mode: form.mode === "pct" ? "text" : form.mode })}>Extra work (not billed)</button></div>}
      {!form.extra && <label className="block"><span className="lbl">Work-order line</span>
        <select className="inp" value={form.wo_item_id} onChange={(e) => set({ wo_item_id: e.target.value })}><option value="">Choose…</option>
          {groups.map(([g, ls]) => <optgroup key={g} label={g}>{ls.map((i) => <option key={i.id} value={i.id}>{i.description} ({num(Number(i.qty))} {i.unit})</option>)}</optgroup>)}</select></label>}
      {form.extra && items.length === 0 && <p className="text-xs text-slate-500">This project has no work order: every line is free text and is not billed.</p>}
      <div><span className="lbl">Today&apos;s quantity (approximate)</span>
        <div className="flex flex-wrap gap-1.5 mb-1.5">{modes.map(([k, l]) => <button key={k} type="button" className={`chip ${form.mode === k ? "chip-on" : ""}`} aria-pressed={form.mode === k} onClick={() => set({ mode: k })}>{l}</button>)}</div>
        {form.mode === "qty" && <div className="flex gap-2"><input className="inp" inputMode="decimal" value={form.qty} onChange={(e) => set({ qty: e.target.value })} placeholder="e.g. 2.5" aria-label="Quantity" />
          {form.extra ? <input className="inp !w-28" value={form.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="Unit (MT, m…)" aria-label="Unit" /> : <span className="self-center text-sm text-slate-600 w-16">{item?.unit || ""}</span>}</div>}
        {form.mode === "pct" && <div className="flex gap-2 items-center"><input className="inp !w-32" inputMode="decimal" value={form.qty} onChange={(e) => set({ qty: e.target.value })} placeholder="e.g. 5" aria-label="Percent done today" /><span className="text-sm text-slate-600">% of the line, done today</span></div>}
        {form.mode === "text" && <input className="inp" value={form.qty_text} onChange={(e) => set({ qty_text: e.target.value })} placeholder="e.g. 4 spools fitted, 12 joints welded" aria-label="Quantity in words" />}
      </div>
      <label className="block"><span className="lbl">Area / drawing</span><input className="inp" value={form.area} onChange={(e) => set({ area: e.target.value })} placeholder="e.g. Bay 3, drawing SGL-ST-104 rev 2" /></label>
      <label className="block"><span className="lbl">Exactly what was done</span><textarea className="inp min-h-[4rem]" value={form.done} onChange={(e) => set({ done: e.target.value })} placeholder="e.g. Erected and aligned columns C4 to C6, bolting done, grouting pending" /></label>
      <label className="block"><span className="lbl">Note (optional)</span><input className="inp" value={form.note} onChange={(e) => set({ note: e.target.value })} /></label>
      <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onSave}>{busy ? "Saving…" : form.id ? "Save" : "Add"}</button>
        {!form.id && <button type="button" className="btn btn-sm" disabled={busy} onClick={onSaveAnother}>Add and add another</button>}<button type="button" className="btn btn-sm" onClick={onCancel}>Cancel</button></div>
    </div>
  );
}
