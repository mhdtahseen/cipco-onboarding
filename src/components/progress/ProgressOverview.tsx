"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import type { Project } from "@/lib/types";
import { PageLoader } from "@/components/Loader";
import { dayLabel, dayState, DUE_TIME, num, STATUS_INFO, timeLabel, type Report } from "@/lib/progress";
import { crewByDay, crewTotal, photoUrl } from "./data";

// Every active project on one day: the report's state, manpower from attendance, how much was reported, hold-up hours and the first photo. Tap a card to open the day.
type Card = { p: Project; report: Report | null; people: number; lines: number; extra: number; holdHours: number; photo: string | null; holiday: string | null };

export default function ProgressOverview({ projects, date, today, open }: { projects: Project[]; date: string; today: string; open: (projectId: string) => void }) {
  const [cards, setCards] = useState<Card[] | null>(null); const [err, setErr] = useState("");
  const active = useMemo(() => projects.filter((p) => p.status === "active"), [projects]);
  useEffect(() => { let alive = true; setCards(null); (async () => {
    const sb = supabase(); const ids = active.map((p) => p.id);
    const { data: reps, error } = ids.length ? await sb.from("progress_reports").select("*").eq("work_date", date).in("project_id", ids) : { data: [], error: null };
    if (error) { if (alive) { setErr(error.message); setCards([]); } return; }
    const rs = (reps || []) as Report[]; const rids = rs.map((r) => r.id);
    const [l, h, ph, hol] = await Promise.all([
      rids.length ? sb.from("progress_lines").select("report_id, extra").in("report_id", rids) : Promise.resolve({ data: [] }),
      rids.length ? sb.from("progress_holdups").select("report_id, hours").in("report_id", rids) : Promise.resolve({ data: [] }),
      rids.length ? sb.from("progress_photos").select("report_id, path, created_at").in("report_id", rids).order("created_at") : Promise.resolve({ data: [] }),
      sb.from("holidays").select("project_id, name").eq("on_date", date),
    ]);
    const lines = (l.data || []) as { report_id: string; extra: boolean }[], holds = (h.data || []) as { report_id: string; hours: number }[], photos = (ph.data || []) as { report_id: string; path: string }[];
    const hols = (hol.data || []) as { project_id: string | null; name: string }[];
    const crews = await Promise.all(active.map((p) => crewByDay(sb, p.id, date, date).catch(() => ({} as Record<string, never>))));
    const out: Card[] = active.map((p, i) => { const r = rs.find((x) => x.project_id === p.id) ?? null; const mine = (x: { report_id: string }) => !!r && x.report_id === r.id; return {
      p, report: r, people: crewTotal(crews[i][date]), lines: lines.filter((x) => mine(x) && !x.extra).length, extra: lines.filter((x) => mine(x) && x.extra).length,
      holdHours: holds.filter(mine).reduce((s, x) => s + Number(x.hours), 0), photo: photos.find(mine)?.path ?? null,
      holiday: hols.find((x) => x.project_id === p.id)?.name ?? hols.find((x) => !x.project_id)?.name ?? null,
    }; });
    if (alive) { setCards(out); setErr(""); }
  })(); return () => { alive = false; }; }, [active, date]);

  if (!cards) return <PageLoader />;
  const sent = cards.filter((c) => c.report && c.report.status !== "draft").length;
  return (
    <div className="space-y-3">
      {err && <p className="warn !text-sm">{err}</p>}
      {!cards.length && !err && <p className="card text-center text-sm text-slate-500">No active projects.</p>}
      {cards.length > 0 && <p className="text-sm text-slate-500">{sent} of {cards.length} submitted{date === today ? ` · due by ${DUE_TIME}` : ""}</p>}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => { const s = dayState(date, today, c.report ?? undefined, !!c.holiday, c.p.progress_from); const st = STATUS_INFO[s]; return (
          <button key={c.p.id} type="button" onClick={() => open(c.p.id)} className="text-left rounded-2xl bg-white border border-slate-200/80 p-4 hover:border-slate-300 flex gap-3 min-w-0">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-start gap-2"><div className="min-w-0"><div className="font-medium text-slate-900 truncate">{c.p.name}</div><div className="text-xs text-slate-400 truncate">{c.p.location || "—"}</div></div>
                <span className={`ml-auto shrink-0 text-xs rounded-full px-2.5 py-1 ${st.cls}`}>{st.label}{c.report?.late ? " · late" : ""}</span></div>
              <div className="text-sm text-slate-600"><b className="text-slate-900 tabular-nums">{num(c.people, 1)}</b> working · <b className="text-slate-900 tabular-nums">{c.lines}</b> {c.lines === 1 ? "line" : "lines"}{c.extra > 0 && <> · {c.extra} extra</>}
                {c.holdHours > 0 && <> · <span className="text-rose-700">{num(c.holdHours, 1)} h held up</span></>}</div>
              <div className="text-xs text-slate-400">{c.holiday ? `Holiday: ${c.holiday}` : c.report?.submitted_at ? `Submitted ${timeLabel(c.report.submitted_at)}` : s === "off" ? "Sunday" : s === "before" ? (c.p.progress_from ? `Tracking starts ${dayLabel(c.p.progress_from)}` : "Progress not tracked yet") : date === today ? `Due by ${DUE_TIME}` : dayLabel(date)}</div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {c.photo && <img src={photoUrl(c.photo)} alt="" loading="lazy" className="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0 self-center" />}
          </button>); })}
      </div>
    </div>
  );
}
