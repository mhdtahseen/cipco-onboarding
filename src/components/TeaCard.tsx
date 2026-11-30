"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { TEA_ROUNDS, type TeaCount, type TeaRound, type Vendor } from "@/lib/attendance";

// Tea for the day on the Attendance page (2026-11-tea.sql): how many cups came in each round (morning, evening) and from which vendor. Nobody's name:
// only the count. A round not saved yet starts at the number of people present that day (present + half-day), as a suggestion: Save keeps it,
// − / + change it and save after a moment, or type the number (saves when you leave the box). Billed to the vendor at their tea price, like the meals.
// Same lock as the rest of the day; a day in an approved bill of that vendor cannot change.
type Box = { cups: string; vendor: string; saved: TeaCount | null; err: string; busy: boolean; touched: boolean };

export default function TeaCard({ projectId, date, vendors, canWrite, present }: { projectId: string; date: string; vendors: Vendor[]; canWrite: boolean; present: number }) {
  const blank = (v: string): Record<TeaRound, Box> => ({ morning: { cups: "", vendor: v, saved: null, err: "", busy: false, touched: false }, evening: { cups: "", vendor: v, saved: null, err: "", busy: false, touched: false } });
  const active = vendors.filter((v) => v.active);
  const [box, setBox] = useState<Record<TeaRound, Box>>(blank(active[0]?.id ?? "")); const [off, setOff] = useState(false);   // off: the table is not there yet (migration not run)
  const [rounds, setRounds] = useState<TeaRound[]>(["morning", "evening"]);   // the rounds this project serves (2026-11-tea-settings.sql); none = tea off
  const boxRef = useRef(box); boxRef.current = box;   // the latest values, for a save that runs after a pause
  const timers = useRef<Partial<Record<TeaRound, ReturnType<typeof setTimeout>>>>({});
  useEffect(() => () => { Object.values(timers.current).forEach((t) => t && clearTimeout(t)); }, [projectId, date]);
  useEffect(() => { let live = true; (async () => {
    const sb = supabase();
    const [day, last, proj] = await Promise.all([sb.from("tea_counts").select("*").eq("project_id", projectId).eq("work_date", date), sb.from("tea_counts").select("vendor_id").eq("project_id", projectId).lt("work_date", date).order("work_date", { ascending: false }).limit(1),
      sb.from("projects").select("tea_vendor_id, tea_rounds").eq("id", projectId).maybeSingle()]);
    if (!live) return; if (day.error) { setOff(true); return; } setOff(false);
    const set0 = proj.error ? null : (proj.data as { tea_vendor_id: string | null; tea_rounds: TeaRound[] } | null);   // no settings before the migration: both rounds, last vendor
    setRounds(set0?.tea_rounds ?? ["morning", "evening"]);
    const lastUsed = ((last.data ?? [])[0] as { vendor_id: string } | undefined)?.vendor_id;
    const def = (set0?.tea_vendor_id && vendors.some((v) => v.id === set0.tea_vendor_id) ? set0.tea_vendor_id : null) ?? lastUsed ?? active[0]?.id ?? "";   // the project's tea vendor, else the one used last time
    const b = blank(def); ((day.data ?? []) as TeaCount[]).forEach((t) => { b[t.round] = { cups: String(t.cups), vendor: t.vendor_id, saved: t, err: "", busy: false, touched: false }; }); setBox(b);
  })(); return () => { live = false; }; }, [projectId, date]);   // eslint-disable-line react-hooks/exhaustive-deps
  // a round shows when the project serves it, or when this day already has cups for it (so it can be corrected)
  const shownRounds = TEA_ROUNDS.filter((r) => rounds.includes(r.key) || box[r.key].saved);
  if (off || !vendors.length || !shownRounds.length) return null;

  const set = (r: TeaRound, p: Partial<Box>) => setBox((x) => ({ ...x, [r]: { ...x[r], ...p } }));
  // what the box shows: the saved or typed count, else the suggestion (people present)
  const shown = (b: Box) => (b.saved || b.touched ? b.cups : present > 0 ? String(present) : "");
  const suggested = (b: Box) => !b.saved && !b.touched && present > 0;
  async function save(r: TeaRound, next?: Partial<Box>) {
    const b = { ...boxRef.current[r], ...next }; const raw = b.cups.trim(); const n = raw === "" ? null : Number(raw);
    if (n !== null && !(Number.isInteger(n) && n >= 0 && n <= 5000)) { set(r, { err: "Whole cups, 0 to 5000." }); return; }
    if (n !== null && !b.vendor) { set(r, { err: "Choose the vendor." }); return; }
    if (n === (b.saved?.cups ?? null) && b.vendor === (b.saved?.vendor_id ?? b.vendor)) { set(r, { err: "" }); return; }   // nothing changed
    set(r, { busy: true, err: "" }); const sb = supabase();
    const res = n === null ? (b.saved ? await sb.from("tea_counts").delete().eq("id", b.saved.id!) : { error: null, data: null })
      : await sb.from("tea_counts").upsert({ project_id: projectId, work_date: date, round: r, vendor_id: b.vendor, cups: n }, { onConflict: "project_id,work_date,round" }).select().single();
    if (res.error) { set(r, { busy: false, err: res.error.message }); return; }
    set(r, { busy: false, saved: n === null ? null : (res.data as TeaCount), cups: n === null ? "" : String(n), touched: false });
  }
  // − / +: change by one and save after a short pause, so several taps are one save
  function step(r: TeaRound, d: number) {
    const b = boxRef.current[r]; const n = Math.max(0, Math.min(5000, (Number(shown(b)) || 0) + d)); set(r, { cups: String(n), touched: true, err: "" });
    const t = timers.current[r]; if (t) clearTimeout(t);
    timers.current[r] = setTimeout(() => { timers.current[r] = undefined; save(r, { cups: String(n), touched: true }); }, 700);
  }
  const total = TEA_ROUNDS.reduce((s, x) => s + (box[x.key].saved?.cups ?? 0), 0);
  const btn = "h-9 w-9 shrink-0 grid place-items-center rounded-lg border border-slate-300 bg-white text-lg leading-none text-slate-700 active:bg-slate-100 disabled:opacity-40 touch-manipulation";

  return (
    <div className="rounded-2xl bg-white border border-slate-200/80 p-3 space-y-2" data-tea>
      <div className="flex items-center gap-2"><span className="text-sm font-medium">Tea</span><span className="text-xs text-slate-500">cups per round, no names</span><span className="ml-auto text-sm tabular-nums">{total ? <b>{total} cups</b> : <span className="text-slate-400">none saved</span>}</span></div>
      <div className="grid gap-3 sm:grid-cols-2">{shownRounds.map(({ key: r, label }) => { const b = box[r]; const dis = !canWrite || b.busy; return (
        <div key={r} className="flex flex-wrap items-center gap-2">
          <label className="w-16 text-sm text-slate-600" htmlFor={`tea-${r}`}>{label}</label>
          <div className="flex items-center gap-1">
            <button type="button" className={btn} disabled={dis || (Number(shown(b)) || 0) <= 0} onClick={() => step(r, -1)} aria-label={`${label} tea: one cup less`}>−</button>
            <input id={`tea-${r}`} className={`inp !w-16 text-center tabular-nums ${suggested(b) ? "!text-slate-400 italic" : ""}`} inputMode="numeric" placeholder="cups" disabled={dis} value={shown(b)}
              onChange={(e) => set(r, { cups: e.target.value.replace(/[^\d]/g, ""), touched: true })} onBlur={() => { if (boxRef.current[r].touched) save(r); }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} aria-label={`${label} tea: cups`} />
            <button type="button" className={btn} disabled={dis} onClick={() => step(r, 1)} aria-label={`${label} tea: one cup more`}>+</button></div>
          <select className="inp !w-auto min-w-0 flex-1 sm:flex-none sm:!w-44" disabled={dis} value={b.vendor} aria-label={`${label} tea: vendor`} onChange={(e) => { set(r, { vendor: e.target.value }); if (b.saved) save(r, { vendor: e.target.value }); }}>
            {!b.vendor && <option value="">Vendor…</option>}{vendors.filter((v) => v.active || v.id === b.vendor).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
          {suggested(b) && canWrite && <button type="button" className="btn btn-sm btn-primary" disabled={b.busy} onClick={() => save(r, { cups: String(present), touched: true })}>Save</button>}
          {b.saved && !b.busy && !b.err && !b.touched && <span className="text-xs text-green-700">✓ saved</span>}
          {b.busy && <span className="text-xs text-slate-400">saving…</span>}
          {suggested(b) && <span className="w-full text-[11px] text-slate-400">{present} = people present today. Not saved yet: Save it, or change it with − / +.</span>}
          {!rounds.includes(r) && <span className="w-full text-[11px] text-slate-400">{label} tea is switched off for this project; shown because this day has cups.</span>}
          {b.err && <span className="w-full text-xs text-red-700">{b.err}</span>}
        </div>); })}</div>
    </div>
  );
}
