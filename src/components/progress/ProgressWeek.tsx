"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { PageLoader } from "@/components/Loader";
import {
  addDays, dayLabel, dayState, discipline, photoFlags, holdupLabel, holdupSummary, itemSummary, sideInfo, sideSummary, num, pct, qtyText, STATUS_INFO, weekday,
  type Crew, type OrderLine, type Photo, type Report, type WeekHoldup, type WeekLine,
} from "@/lib/progress";
import { crewByDay, crewTotal, holidaysIn, orderLines, photoUrl } from "./data";

// One project's week (Monday to Saturday; a Sunday report counts if there is one): how regularly the report came in, manpower, progress per work-order line
// against the order (this week and to date), extra work, hold-ups, the photos, and this week against last week. Drafts are not counted.
type Data = { reports: Report[]; lines: WeekLine[]; holds: WeekHoldup[]; photos: (Photo & { work_date: string })[]; items: OrderLine[]; holidays: Map<string, string>; crew: Record<string, Crew[]> };
type Embedded = { progress_reports: { work_date: string; status: string; project_id: string } };

export default function ProgressWeek({ projectId, projectName, start, today, from, openDay }: { projectId: string; projectName: string; start: string; today: string; from?: string | null; openDay: (d: string) => void }) {
  const [d, setD] = useState<Data | null>(null); const [err, setErr] = useState("");
  const end = addDays(start, 6), prev = addDays(start, -7);
  useEffect(() => { let alive = true; setD(null); (async () => {
    const sb = supabase();
    const [rs, ls, hs, items, hol, crew] = await Promise.all([
      sb.from("progress_reports").select("*").eq("project_id", projectId).gte("work_date", prev).lte("work_date", end),
      sb.from("progress_lines").select("*, progress_reports!inner(work_date, status, project_id)").eq("progress_reports.project_id", projectId).lte("progress_reports.work_date", end).neq("progress_reports.status", "draft"),
      sb.from("progress_holdups").select("*, progress_reports!inner(work_date, status, project_id)").eq("progress_reports.project_id", projectId).gte("progress_reports.work_date", prev).lte("progress_reports.work_date", end).neq("progress_reports.status", "draft"),
      orderLines(sb, projectId), holidaysIn(sb, projectId, prev, end), crewByDay(sb, projectId, prev, end),
    ]);
    const err0 = rs.error?.message || ls.error?.message || hs.error?.message; if (err0) { if (alive) { setErr(err0); setD(null); } return; }
    const reports = (rs.data || []) as Report[]; const weekIds = reports.filter((r) => r.work_date >= start && r.status !== "draft").map((r) => r.id);
    const ph = weekIds.length ? await sb.from("progress_photos").select("*").in("report_id", weekIds).order("created_at") : { data: [] };
    const flat = <T,>(rows: unknown[]) => (rows as (T & Embedded)[]).map(({ progress_reports, ...x }) => ({ ...(x as unknown as T), work_date: progress_reports.work_date }));
    if (alive) { setErr(""); setD({
      reports, lines: flat<WeekLine>(ls.data || []), holds: flat<WeekHoldup>(hs.data || []), items, holidays: hol, crew,
      photos: ((ph.data || []) as Photo[]).map((p) => ({ ...p, work_date: reports.find((r) => r.id === p.report_id)?.work_date || "" })).sort((a, b) => a.work_date.localeCompare(b.work_date)),
    }); }
  })(); return () => { alive = false; }; }, [projectId, start, end, prev]);

  const view = useMemo(() => {
    if (!d) return null;
    const rep = (day: string) => d.reports.find((r) => r.work_date === day);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((day) => weekday(day) !== 0 || !!rep(day));
    const states = days.map((day) => ({ date: day, state: dayState(day, today, rep(day), d.holidays.has(day), from), late: !!rep(day)?.late, report: rep(day) }));
    const inWeek = <T extends { work_date: string }>(xs: T[], a: string, b: string) => xs.filter((x) => x.work_date >= a && x.work_date <= b);
    const personDays = (a: string, b: string) => Object.entries(d.crew).filter(([day]) => day >= a && day <= b).reduce((s, [, c]) => s + crewTotal(c), 0);
    const workedDays = (a: string, b: string) => Object.entries(d.crew).filter(([day, c]) => day >= a && day <= b && crewTotal(c) > 0).length;
    const wk = { lines: inWeek(d.lines, start, end), holds: inWeek(d.holds, start, end) }, last = { lines: inWeek(d.lines, prev, addDays(start, -1)), holds: inWeek(d.holds, prev, addDays(start, -1)) };
    return {
      states, disc: discipline(states), items: itemSummary(d.items, d.lines, start, end),
      extra: wk.lines.filter((l) => l.extra).sort((a, b) => a.work_date.localeCompare(b.work_date)),
      holdKinds: holdupSummary(wk.holds), sides: sideSummary(wk.holds), sidesBefore: sideSummary(last.holds), holds: wk.holds.sort((a, b) => a.work_date.localeCompare(b.work_date)),
      now: { pd: personDays(start, end), days: workedDays(start, end), lines: wk.lines.length, hold: wk.holds.reduce((s, h) => s + Number(h.hours), 0) },
      before: { pd: personDays(prev, addDays(start, -1)), days: workedDays(prev, addDays(start, -1)), lines: last.lines.length, hold: last.holds.reduce((s, h) => s + Number(h.hours), 0) },
    };
  }, [d, start, end, prev, today, from]);

  if (err) return <p className="warn !text-sm">{err}</p>;
  if (!d || !view) return <PageLoader />;
  const { disc, now, before } = view;
  const delta = (a: number, b: number, goodUp = true) => { const x = a - b; if (!x) return <span className="text-slate-400">same as last week</span>; const good = goodUp ? x > 0 : x < 0; return <span className={good ? "text-emerald-700" : "text-rose-700"}>{x > 0 ? "▲" : "▼"} {num(Math.abs(x), 1)} vs last week</span>; };

  return (
    <div className="space-y-3">
      <section className="card !p-4 space-y-3">
        <h2 className="text-sm font-semibold">{projectName}: {dayLabel(start, { day: "numeric", month: "short" })} – {dayLabel(addDays(start, 5), { day: "numeric", month: "short", year: "numeric" })}</h2>
        <div className="grid grid-cols-3 sm:grid-cols-7 gap-1.5">
          {view.states.map((s) => <button key={s.date} type="button" onClick={() => openDay(s.date)} className={`rounded-lg p-2 text-center ${STATUS_INFO[s.state].cls}`} title="Open this day">
            <div className="text-[11px] opacity-75">{dayLabel(s.date, { weekday: "short", day: "numeric" })}</div><div className="text-xs font-medium">{STATUS_INFO[s.state].label}{s.late ? " · late" : ""}</div></button>)}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
          <Stat label="On time" value={`${disc.onTime} of ${disc.working}`} />
          <Stat label="Late" value={String(disc.late)} warn={disc.late > 0} />
          <Stat label="Missing" value={String(disc.missing)} warn={disc.missing > 0} />
          <Stat label="Reviewed" value={`${disc.reviewed} of ${disc.working}`} />
        </div>
      </section>

      <section className="card !p-4 space-y-1">
        <h2 className="text-sm font-semibold">Manpower</h2>
        <p className="text-sm"><b className="tabular-nums">{num(now.pd, 1)}</b> person-days over {now.days} working {now.days === 1 ? "day" : "days"}{now.days > 0 && <> · <b>{num(now.pd / now.days, 1)}</b> a day on average</>}</p>
        <p className="text-xs">{delta(now.pd, before.pd)}</p>
      </section>

      <section className="card !p-4 space-y-2">
        <h2 className="text-sm font-semibold">Work-order progress <span className="font-normal text-slate-500">· approximate, from the reports; not the billed quantity</span></h2>
        {!d.items.length ? <p className="text-sm text-slate-500">This project has no work order.</p> : !view.items.length ? <p className="text-sm text-slate-500">Nothing reported against the work order yet.</p> :
          <div className="space-y-2">{view.items.map((s) => { const q = Number(s.item.qty); const toDate = pct(s.qtyToDate, q) + s.pctToDate; return (
            <div key={s.item.id} className="rounded-lg border border-slate-200 p-3 text-sm space-y-1">
              <div className="font-medium">{s.item.description}</div>
              <div className="text-xs text-slate-500">Order: {num(q)} {s.item.unit}</div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden" aria-hidden><div className="h-full bg-[#1e4fa3]" style={{ width: `${Math.min(100, toDate)}%` }} /></div>
              <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-slate-700">
                {(s.qtyWeek > 0 || s.qtyToDate > 0) && <span>This week <b>{num(s.qtyWeek)} {s.item.unit}</b> · to date <b>{num(s.qtyToDate)} {s.item.unit}</b> ({num(pct(s.qtyToDate, q), 1)}%)</span>}
                {(s.pctWeek > 0 || s.pctToDate > 0) && <span>This week <b>{num(s.pctWeek, 1)}%</b> · to date <b>{num(s.pctToDate, 1)}%</b></span>}
              </div>
              {s.texts.length > 0 && <ul className="text-xs text-slate-600 list-disc pl-4">{s.texts.map((t, i) => <li key={i}>{dayLabel(t.date, { weekday: "short", day: "numeric" })}: {t.text} · {t.done}</li>)}</ul>}
            </div>); })}</div>}
      </section>

      <section className="card !p-4 space-y-2">
        <h2 className="text-sm font-semibold">Extra work <span className="font-normal text-slate-500">· outside the order, not billed</span></h2>
        {!view.extra.length ? <p className="text-sm text-slate-500">None this week.</p> : <ul className="text-sm space-y-1.5">{view.extra.map((l) => <li key={l.id} className="border-b border-slate-100 last:border-0 pb-1.5">
          <span className="text-xs text-slate-500">{dayLabel(l.work_date, { weekday: "short", day: "numeric" })} · </span>{l.done} <span className="text-slate-600">({qtyText(l)})</span>{l.area && <span className="text-xs text-slate-500"> · {l.area}</span>}</li>)}</ul>}
      </section>

      <section className="card !p-4 space-y-2">
        <h2 className="text-sm font-semibold">Hold-ups <span className="font-normal text-slate-500">· {num(now.hold, 1)} h lost</span> <span className="text-xs font-normal">{delta(now.hold, before.hold, false)}</span></h2>
        {!view.holdKinds.length ? <p className="text-sm text-slate-500">None this week.</p> : <>
          {/* whose side: the client's hours back a claim for time or idle charges; ours show where the team loses time */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" data-holdup-sides>{view.sides.map((x) => { const i = sideInfo(x.side), lw = view.sidesBefore.find((y) => y.side === x.side)?.hours ?? 0; return (
            <div key={x.side} className={`rounded-lg p-2.5 ${i?.cls ?? "text-slate-500 bg-slate-50"}`}><div className="text-xs">{i?.label ?? "Side not set"}</div>
              <div className="text-base font-semibold tabular-nums">{num(x.hours, 1)} h <span className="text-xs font-normal">({x.count})</span></div>
              <div className="text-[11px] opacity-80">last week {num(lw, 1)} h</div></div>); })}</div>
          <div className="flex flex-wrap gap-1.5">{view.holdKinds.map((k) => <span key={k.kind} className="pill">{holdupLabel(k.kind)}: {num(k.hours, 1)} h ({k.count})</span>)}</div>
          <ul className="text-sm space-y-1">{view.holds.map((h) => <li key={h.id}><span className="text-xs text-slate-500">{dayLabel(h.work_date, { weekday: "short", day: "numeric" })} · </span>{holdupLabel(h.kind)}, {num(Number(h.hours), 1)} h
            {sideInfo(h.side) && <span className="text-xs text-slate-500"> · {sideInfo(h.side)!.label}{h.side_at ? " (changed by the office)" : ""}</span>}{h.note && <span className="text-slate-600"> · {h.note}</span>}</li>)}</ul></>}
      </section>

      <section className="card !p-4 space-y-2">
        <h2 className="text-sm font-semibold">This week against last week</h2>
        <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="font-medium py-1"></th><th className="font-medium">This week</th><th className="font-medium">Last week</th></tr></thead>
          <tbody>
            <tr className="border-t border-slate-100"><td className="py-1">Work lines reported</td><td className="tabular-nums">{now.lines}</td><td className="tabular-nums">{before.lines}</td></tr>
            <tr className="border-t border-slate-100"><td className="py-1">Person-days</td><td className="tabular-nums">{num(now.pd, 1)}</td><td className="tabular-nums">{num(before.pd, 1)}</td></tr>
            <tr className="border-t border-slate-100"><td className="py-1">Hours held up</td><td className="tabular-nums">{num(now.hold, 1)}</td><td className="tabular-nums">{num(before.hold, 1)}</td></tr>
          </tbody></table>
      </section>

      <section className="card !p-4 space-y-2">
        {(() => { const n = d.photos.filter((p) => photoFlags(p, p.work_date).length).length; return <h2 className="text-sm font-semibold">Photos <span className="font-normal text-slate-500">· {d.photos.length}</span>
          {n > 0 && <span className="ml-2 text-xs font-medium text-rose-700">⚠ {n} flagged (not that day, far from site, or no location)</span>}</h2>; })()}
        {!d.photos.length ? <p className="text-sm text-slate-500">No photos this week.</p> : <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {d.photos.map((p) => <a key={p.id} href={photoUrl(p.path)} target="_blank" rel="noreferrer" data-view-name={`${projectName} ${p.work_date}`} className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}<img src={photoUrl(p.path)} alt={`Work photo ${p.work_date}`} loading="lazy" className="w-full aspect-square object-cover rounded-lg border border-slate-200" />
            <div className="text-[11px] text-slate-500 mt-0.5">{dayLabel(p.work_date, { weekday: "short", day: "numeric" })}</div>
            {photoFlags(p, p.work_date).map((f) => <div key={f} className="text-[11px] leading-tight text-rose-700 font-medium">⚠ {f}</div>)}</a>)}
        </div>}
      </section>
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return <div className={`rounded-lg border p-2 ${warn ? "border-rose-200 bg-rose-50 text-rose-800" : "border-slate-200"}`}><div className="text-xs opacity-75">{label}</div><div className="font-semibold tabular-nums">{value}</div></div>;
}
