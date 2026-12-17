"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday, type Holiday } from "@/lib/attendance";
import type { Project } from "@/lib/types";

// Attendance → Holidays (Admin; 2026-12-holidays.sql). A holiday is for every project or for one. Adding one makes that day H on the sheets: absent marks
// of that date are cleared (meals kept, logged), present / half-day stay as "worked on the holiday", the weekly off stays W. The sites are told.
// It is paid (salaried as usual, daily wage at the daily rate unless it is their weekly off). A month whose payroll is approved cannot be changed.
const dfull = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });

export default function HolidaysPanel({ projects, projectId }: { projects: Project[]; projectId: string }) {
  const [year, setYear] = useState(istToday().slice(0, 4)); const [list, setList] = useState<Holiday[] | null>(null); const [missing, setMissing] = useState(false);
  const [form, setForm] = useState({ on_date: "", name: "", scope: "all" as "all" | "project" }); const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const load = useCallback(async () => {
    const { data, error } = await supabase().from("holidays").select("id, on_date, name, project_id").gte("on_date", `${year}-01-01`).lte("on_date", `${year}-12-31`).order("on_date");
    if (error) { setMissing(true); setList([]); return; } setMissing(false); setList((data || []) as Holiday[]);
  }, [year]);
  useEffect(() => { load(); }, [load]);
  const pname = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? "A project" : "All projects");
  const here = projects.find((p) => p.id === projectId);

  async function add() {
    setErr(""); setOk(""); if (!form.on_date || form.name.trim().length < 2) { setErr("Choose the date and give the holiday a name."); return; }
    const proj = form.scope === "project" ? projectId : null;
    if (!confirm(`Make ${dfull(form.on_date)} a holiday (${form.name.trim()}) for ${proj ? here?.name : "all projects"}?\n\nAbsent marks on that day are cleared (meals stay). Anyone marked present stays present, as working on the holiday. The sites are told.`)) return;
    setBusy("add"); const { error } = await supabase().rpc("holiday_add", { p_date: form.on_date, p_name: form.name.trim(), p_project: proj }); setBusy("");
    if (error) { setErr(/holiday_add|schema cache/i.test(error.message) ? "Run 2026-12-holidays.sql first." : error.message); return; }
    setOk(`${dfull(form.on_date)} is now a holiday ✓`); setForm({ on_date: "", name: "", scope: form.scope }); if (form.on_date.slice(0, 4) !== year) setYear(form.on_date.slice(0, 4)); else load();
  }
  async function remove(h: Holiday) {
    setErr(""); setOk("");
    if (!confirm(`Remove ${h.name} (${dfull(h.on_date)}, ${pname(h.project_id)})?\n\nThat day becomes a normal working day again: anyone not marked shows as not marked, for the site to fill in. The sites are told.`)) return;
    setBusy(h.id); const { error } = await supabase().rpc("holiday_remove", { p_id: h.id }); setBusy("");
    if (error) { setErr(error.message); return; } setOk("Removed ✓"); load();
  }

  if (missing) return <p className="card text-sm text-slate-600">Holidays need the 2026-12-holidays.sql migration.</p>;
  const thisYear = Number(istToday().slice(0, 4));
  return (
    <div className="card space-y-4" data-holidays>
      <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">Holidays</h3>
        <select className="inp !w-auto" aria-label="Year" value={year} onChange={(e) => setYear(e.target.value)}>{[thisYear - 1, thisYear, thisYear + 1].map((y) => <option key={y} value={String(y)}>{y}</option>)}</select></div>
      <p className="text-xs text-slate-500">A holiday shows as H on the sheets and is paid: salaried staff as usual, daily-wage workers at their daily rate (unless it is their weekly off).
        Absent marks on that day are cleared (meals stay); anyone marked present stays present, as working on the holiday. The sites are told.</p>
      <div className="grid gap-2 sm:grid-cols-[auto_1fr_auto_auto] items-end">
        <label className="block text-xs text-slate-500">Date<input type="date" className="inp mt-1" value={form.on_date} onChange={(e) => setForm({ ...form, on_date: e.target.value })} /></label>
        <label className="block text-xs text-slate-500">Name<input className="inp mt-1" maxLength={80} placeholder="e.g. Republic Day" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className="block text-xs text-slate-500">For<select className="inp mt-1" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value as "all" | "project" })}><option value="all">All projects</option><option value="project">{here?.name ?? "This project"} only</option></select></label>
        <button type="button" className="btn btn-primary" disabled={busy === "add"} onClick={add}>{busy === "add" ? "Adding…" : "Add holiday"}</button>
      </div>
      {list === null ? <p className="text-sm text-slate-500">Loading…</p> : !list.length ? <p className="text-sm text-slate-500">No holidays in {year} yet.</p> :
        <ul className="divide-y divide-slate-100 text-sm">{list.map((h) => <li key={h.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="w-36 tabular-nums text-slate-600">{dfull(h.on_date)}</span><span className="font-medium flex-1 min-w-0">{h.name}</span>
          <span className={`rounded-full px-2 py-0.5 text-xs ${h.project_id ? "bg-amber-50 text-amber-800" : "bg-sky-50 text-sky-800"}`}>{pname(h.project_id)}</span>
          <button type="button" className="text-xs text-red-700 underline" disabled={busy === h.id} onClick={() => remove(h)}>{busy === h.id ? "…" : "Remove"}</button></li>)}</ul>}
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
