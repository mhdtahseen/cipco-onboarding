"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

// On the Attendance page: the project's open catch-ups (2026-12-catchup-notify.sql). A new person approved or onboarded after their joining date has their
// past days open to the site for a few days; this says whose, how many days are still blank, until when, and opens the first blank day.
// The same news reaches the Supervisors' and Site Engineers' phones (src/lib/catchupNotices.ts).
type Open = { employee_id: string; name: string; from_date: string; to_date: string; open_until: string; blank: number; first_blank: string | null };
const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const until = (ts: string) => new Date(ts).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

export default function CatchupBanner({ projectId }: { projectId: string }) {
  const [list, setList] = useState<Open[]>([]);
  useEffect(() => { let live = true; setList([]); (async () => { const { data, error } = await supabase().rpc("catchup_list", { p_project: projectId }); if (live && !error) setList(((data ?? []) as Open[]).filter((x) => x.blank > 0)); })(); return () => { live = false; }; }, [projectId]);
  if (!list.length) return null;
  const open = (d: string) => { try { sessionStorage.setItem("att_tab", "day"); } catch { /* ignore */ } window.location.href = `/attendance?p=${projectId}&d=${d}`; };
  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 p-3 space-y-2 text-sm text-amber-950" data-catchup-banner>
      <div className="font-semibold">Catch-up: past days to fill for {list.length === 1 ? "a new person" : `${list.length} new people`}</div>
      <ul className="space-y-1.5">{list.map((c) => (
        <li key={c.employee_id + c.open_until} className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 flex-1"><b>{c.name}</b>: {c.blank} day{c.blank === 1 ? "" : "s"} not filled ({c.from_date === c.to_date ? day(c.to_date) : `${day(c.from_date)} – ${day(c.to_date)}`}). Open until {until(c.open_until)}.</span>
          {c.first_blank && <button type="button" className="btn btn-sm btn-primary" onClick={() => open(c.first_blank!)}>Fill now →</button>}
        </li>))}</ul>
      <p className="text-xs text-amber-900/80">Mark their attendance and meals for these days. After the catch-up closes, unmarked days count as unpaid.</p>
    </section>);
}
