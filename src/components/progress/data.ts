"use client";
import { supabase } from "@/lib/supabase/client";
import type { Crew, Holdup, Line, OrderLine, Photo, Report } from "@/lib/progress";

// Reading the progress report and what goes with it (2026-12-progress.sql). Manpower is never stored: it is read from attendance for the day.
type Sb = ReturnType<typeof supabase>;
export const photoUrl = (path: string) => `/api/progress/file?path=${encodeURIComponent(path)}`;
export const isMissingTable = (msg?: string) => !!msg && /progress_reports|progress_lines|schema cache|does not exist|PGRST20[25]|42P01/i.test(msg);

/** Who worked each day, by designation (present = 1, half-day = ½), from attendance and the project's roster for those days. */
export async function crewByDay(sb: Sb, projectId: string, from: string, to: string): Promise<Record<string, Crew[]>> {
  const [{ data: roster }, { data: att }] = await Promise.all([
    sb.rpc("attendance_roster", { p_project: projectId, p_from: from, p_to: to }),
    sb.from("attendance").select("employee_id, work_date, status").eq("project_id", projectId).gte("work_date", from).lte("work_date", to).in("status", ["present", "half"]),
  ]);
  const desig = new Map(((roster || []) as { employee_id: string; designation: string | null }[]).map((r) => [r.employee_id, (r.designation || "").trim() || "Other"]));
  const out: Record<string, Map<string, Crew>> = {};
  ((att || []) as { employee_id: string; work_date: string; status: string }[]).forEach((a) => {
    const d = (out[a.work_date] ||= new Map()); const k = desig.get(a.employee_id) || "Other"; const c = d.get(k) ?? { designation: k, present: 0, half: 0 };
    if (a.status === "half") c.half++; else c.present++; d.set(k, c);
  });
  return Object.fromEntries(Object.entries(out).map(([day, m]) => [day, [...m.values()].sort((a, b) => b.present + b.half - (a.present + a.half) || a.designation.localeCompare(b.designation))]));
}
export const crewTotal = (c: Crew[] | undefined) => (c || []).reduce((s, x) => s + x.present + x.half * 0.5, 0);

/** Holidays (company-wide or this project's) between two days, as a set of dates */
export async function holidaysIn(sb: Sb, projectId: string | null, from: string, to: string): Promise<Map<string, string>> {
  let q = sb.from("holidays").select("on_date, name, project_id").gte("on_date", from).lte("on_date", to);
  if (projectId) q = q.or(`project_id.is.null,project_id.eq.${projectId}`);
  const { data } = await q;
  return new Map(((data || []) as { on_date: string; name: string }[]).map((h) => [h.on_date, h.name]));
}

export type DayBundle = { report: Report | null; lines: Line[]; holdups: Holdup[]; photos: Photo[] };
export async function loadDay(sb: Sb, projectId: string, date: string): Promise<DayBundle & { error?: string }> {
  const { data: r, error } = await sb.from("progress_reports").select("*").eq("project_id", projectId).eq("work_date", date).maybeSingle();
  if (error) return { report: null, lines: [], holdups: [], photos: [], error: error.message };
  if (!r) return { report: null, lines: [], holdups: [], photos: [] };
  const [l, h, p] = await Promise.all([
    sb.from("progress_lines").select("*").eq("report_id", r.id).order("sort").order("created_at"),
    sb.from("progress_holdups").select("*").eq("report_id", r.id).order("created_at"),
    sb.from("progress_photos").select("*").eq("report_id", r.id).order("created_at"),
  ]);
  return { report: r as Report, lines: (l.data || []) as Line[], holdups: (h.data || []) as Holdup[], photos: (p.data || []) as Photo[], error: l.error?.message || h.error?.message || p.error?.message };
}

export async function orderLines(sb: Sb, projectId: string): Promise<OrderLine[]> {
  const { data } = await sb.rpc("progress_order_lines", { p_project: projectId });
  return (data || []) as OrderLine[];
}
export async function names(sb: Sb, ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const list = [...new Set(ids.filter(Boolean))] as string[]; if (!list.length) return {};
  const { data } = await sb.rpc("progress_user_names", { p_ids: list });
  return Object.fromEntries(((data || []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
}
/** The project's Site Engineers' names (for the report's "Site Engineer:" line) */
export async function engineersOf(sb: Sb, projectId: string): Promise<string[]> {
  const { data } = await sb.rpc("project_site_engineers", { p_project: projectId });
  return ((data || []) as { name: string }[]).map((x) => x.name);
}
