"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { useLevelOverride, usePerms } from "@/lib/perms";
import type { Project } from "@/lib/types";
import { PageLoader } from "@/components/Loader";
import ErrorBoundary from "@/components/ErrorBoundary";
import ProgressOverview from "@/components/progress/ProgressOverview";
import ProgressDay from "@/components/progress/ProgressDay";
import ProgressWeek from "@/components/progress/ProgressWeek";
import { isMissingTable } from "@/components/progress/data";
import { addDays, dayLabel, istToday, weekStart } from "@/lib/progress";

// Progress (2026-12-progress.sql; replaces "Sites today"): the Site Engineer's daily report per project. "All sites" shows every project on a day,
// "Day" one project's report (fill / submit / review / share), "Week" the weekly summary. Address: /progress?view=day&p=<project>&d=<yyyy-mm-dd>
type View = "all" | "day" | "week";

export default function ProgressPage() {
  const { role, admin, staff } = useRole(); const perms = usePerms();
  const today = istToday();
  const [projects, setProjects] = useState<Project[] | null>(null); const [err, setErr] = useState(""); const [missing, setMissing] = useState(false);
  const [view, setView] = useState<View>("all"); const [pid, setPid] = useState(""); const [date, setDate] = useState(today);
  const canWrite = admin || perms.can("sites", "create"); const canReview = admin || perms.can("sites", "edit");
  // the database decides which report may change (a draft or a returned one, for its project's Site Engineer); the browser's Create-only guard would block editing his own lines
  useLevelOverride(canWrite ? "full" : null);

  useEffect(() => { (async () => {
    const sb = supabase();
    const [{ data, error }, probe] = await Promise.all([sb.from("projects").select("*").order("name"), sb.from("progress_reports").select("id").limit(1)]);
    if (error) { setErr(error.message); setProjects([]); return; }
    if (probe.error && isMissingTable(probe.error.message)) setMissing(true);
    const list = ((data || []) as Project[]).sort((a, b) => (a.status === b.status ? a.name.localeCompare(b.name) : a.status === "active" ? -1 : 1));
    setProjects(list);
    const q = new URLSearchParams(window.location.search); const want = q.get("p"); const d = q.get("d"); const v = q.get("view") as View | null;
    const p = list.some((x) => x.id === want) ? want! : (list.find((x) => x.status === "active") ?? list[0])?.id ?? "";
    setPid(p); if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today) setDate(d);
    // a link to a project's day opens it; one project (a Site Engineer) goes straight to that project's day
    setView(v && ["all", "day", "week"].includes(v) ? v : want ? "day" : list.filter((x) => x.status === "active").length === 1 ? "day" : "all");
  })(); }, [today]);

  // keep the address in step, so a reload or a shared link lands on the same screen
  useEffect(() => { if (!projects) return; const q = new URLSearchParams(); q.set("view", view); if (view !== "all" && pid) q.set("p", pid); if (date !== today) q.set("d", date);
    window.history.replaceState(null, "", `/progress?${q.toString()}`); }, [projects, view, pid, date, today]);

  const openDay = useCallback((p: string, d?: string) => { setPid(p); if (d) setDate(d); setView("day"); }, []);
  if (!projects || !role) return <PageLoader />;
  const project = projects.find((p) => p.id === pid);
  const ws = weekStart(date);
  const step = (n: number) => { const d = addDays(date, view === "week" ? n * 7 : n); setDate(d > today ? today : d); };

  return (
    // .mob (globals.css): 16px fields so phones never zoom, 44px tap targets on phones and tablets, full-width form buttons on phones
    <div className="mob space-y-3 sm:space-y-4 min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-semibold sm:mr-auto">Progress</h1>
        {view !== "all" && projects.length > 0 && <select className="inp w-full sm:!w-auto" aria-label="Project" value={pid} onChange={(e) => setPid(e.target.value)}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status === "closed" ? " (closed)" : ""}</option>)}</select>}
      </div>
      {err && <p className="warn">{err}</p>}
      {missing ? <p className="card text-sm text-slate-600">The progress report needs the 2026-12-progress.sql migration.</p> : <>
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
          <div role="tablist" className="flex border-b border-slate-200 sm:mr-auto [&>button]:flex-1 sm:[&>button]:flex-none">
            {([["all", "All sites"], ["day", "Day"], ["week", "Week"]] as [View, string][]).filter(([k]) => k !== "all" || projects.length > 1)
              .map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} className={`tab ${view === k ? "tab-on" : ""}`} onClick={() => setView(k)}>{l}</button>)}
          </div>
          <div className="flex items-center gap-1 w-full sm:w-auto">
            <button type="button" className="btn btn-sm" aria-label={view === "week" ? "Previous week" : "Previous day"} onClick={() => step(-1)}>‹</button>
            <span className="text-sm font-medium flex-1 sm:flex-none sm:min-w-[8.5rem] text-center">{view === "week" ? `Week of ${dayLabel(ws, { day: "numeric", month: "short" })}` : date === today ? `Today, ${dayLabel(date, { day: "numeric", month: "short" })}` : dayLabel(date)}</span>
            <button type="button" className="btn btn-sm" aria-label={view === "week" ? "Next week" : "Next day"} disabled={view === "week" ? addDays(ws, 7) > today : date >= today} onClick={() => step(1)}>›</button>
            {date !== today && <button type="button" className="btn btn-sm" onClick={() => setDate(today)}>Today</button>}
          </div>
        </div>
        <ErrorBoundary key={`${view}-${pid}`} label="Progress">
          {view === "all" && <ProgressOverview projects={projects} date={date} today={today} open={(p) => openDay(p)} />}
          {view === "day" && project && <ProgressDay key={`${pid}-${date}`} projectId={pid} projectName={project.name} date={date} today={today} setDate={setDate} canWrite={canWrite} canReview={canReview} admin={admin}
            pin={{ site_lat: project.site_lat ?? null, site_lng: project.site_lng ?? null, site_radius_m: project.site_radius_m ?? 500 }} canPin={staff} from={project.progress_from}
            onFromSaved={(f) => setProjects((ps) => ps && ps.map((x) => (x.id === pid ? { ...x, progress_from: f } : x)))}
            onPinSaved={(p) => setProjects((ps) => ps && ps.map((x) => (x.id === pid ? { ...x, ...p } : x)))} />}
          {view === "week" && project && <ProgressWeek projectId={pid} projectName={project.name} start={ws} today={today} from={project.progress_from} openDay={(d) => openDay(pid, d)} />}
          {view !== "all" && !project && <p className="card text-sm text-slate-500">No projects.</p>}
        </ErrorBoundary>
      </>}
    </div>
  );
}
