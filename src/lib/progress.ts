// The daily progress report (2026-12-progress.sql): types, labels, the WhatsApp text and the weekly summary maths. Pure (no React, no database) so it can be tested.

export type ReportStatus = "draft" | "submitted" | "reviewed" | "returned";
export type Report = {
  id: string; project_id: string; work_date: string; status: ReportStatus; tomorrow: string | null;
  submitted_at: string | null; submitted_by: string | null; resubmitted_at: string | null; late: boolean;
  reviewed_at: string | null; reviewed_by: string | null; return_note: string | null; returned_at: string | null; returned_by: string | null;
  created_by: string | null; updated_at: string;
};
export type QtyMode = "qty" | "pct" | "text";
export type Line = {
  id: string; report_id: string; sort: number; extra: boolean; wo_item_id: string | null; item_label: string | null; unit: string | null;
  qty_mode: QtyMode; qty: number | string | null; qty_text: string | null; area: string | null; done: string; note: string | null;
};
export type HoldupKind = "permit" | "clearance" | "material" | "shutdown" | "rain" | "other";
export type HoldupSide = "client" | "ours" | "neither";
export type Holdup = {
  id: string; report_id: string; kind: HoldupKind; hours: number | string; note: string | null;
  // whose side (2026-12-progress-side.sql): the Site Engineer's choice; when the office changed it, his choice (side_was), who, when and why
  side?: HoldupSide | null; side_was?: HoldupSide | null; side_by?: string | null; side_at?: string | null; side_note?: string | null;
};
export type Photo = {
  id: string; report_id: string; path: string; caption: string | null; created_at: string;
  // where and when (2026-12-progress-geo.sql); null on photos from before it
  taken_at?: string | null; lat?: number | null; lng?: number | null; acc?: number | null; geo_status?: string | null; distance_m?: number | null; far?: boolean | null;
};
export type OrderLine = { id: string; work_order_id: string; wo_no: string; wo_title: string; sort: number; description: string; unit: string; qty: number | string };
export type Crew = { designation: string; present: number; half: number };

export const HOLDUPS: { key: HoldupKind; label: string }[] = [
  { key: "permit", label: "Permit" }, { key: "clearance", label: "Client clearance" }, { key: "material", label: "Material" },
  { key: "shutdown", label: "Plant shutdown" }, { key: "rain", label: "Rain / weather" }, { key: "other", label: "Other" },
];
export const holdupLabel = (k: string) => HOLDUPS.find((h) => h.key === k)?.label ?? k;
/** Whose side a hold-up was on. A delay while we were ready is the client's; all material is client-supplied. */
export const SIDES: { key: HoldupSide; label: string; short: string; hint: string; cls: string }[] = [
  { key: "client", label: "Client's side", short: "client", hint: "Permit, clearance, their shutdown or material, or we were ready and waiting on them", cls: "text-sky-800 bg-sky-50" },
  { key: "ours", label: "Our side", short: "ours", hint: "Our people, machines, tools or a mistake of ours", cls: "text-rose-700 bg-rose-50" },
  { key: "neither", label: "Neither (weather)", short: "weather", hint: "Rain or weather", cls: "text-slate-600 bg-slate-100" },
];
export const sideInfo = (k: string | null | undefined) => SIDES.find((s) => s.key === k);
/** The side a kind of hold-up starts on (the same as progress_side_default in the database); Other has none and must be chosen. */
export const sideDefault = (k: HoldupKind): HoldupSide | "" => (k === "rain" ? "neither" : k === "other" ? "" : "client");
/** Hours lost per side (and "not set" for old Other hold-ups). */
export function sideSummary(hs: Holdup[]): { side: HoldupSide | "unset"; hours: number; count: number }[] {
  const keys: (HoldupSide | "unset")[] = ["client", "ours", "neither", "unset"];
  return keys.map((k) => { const xs = hs.filter((h) => (h.side ?? "unset") === k); return { side: k, hours: xs.reduce((s, h) => s + n(h.hours), 0), count: xs.length }; }).filter((x) => x.count > 0);
}
export const MIN_PHOTOS = 1, MAX_PHOTOS = 5;
export const DUE_TIME = "7:00 pm";

export const STATUS_INFO: Record<ReportStatus | "missing" | "off" | "none" | "before", { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "text-amber-800 bg-amber-50" },
  submitted: { label: "Submitted", cls: "text-blue-700 bg-blue-50" },
  reviewed: { label: "Reviewed", cls: "text-emerald-700 bg-emerald-50" },
  returned: { label: "Sent back", cls: "text-rose-700 bg-rose-50" },
  missing: { label: "Missing", cls: "text-rose-700 bg-rose-50" },
  none: { label: "Not started", cls: "text-slate-500 bg-slate-100" },
  off: { label: "Off", cls: "text-slate-400 bg-slate-50" },
  before: { label: "Not tracked", cls: "text-slate-400 bg-slate-50" },
};

const n = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? 0 : Number(v));
export const num = (v: number, max = 3) => v.toLocaleString("en-IN", { maximumFractionDigits: max });

/** "40 INM", "5% of the line", "3 spools fitted" */
export function qtyText(l: Pick<Line, "qty_mode" | "qty" | "qty_text" | "unit">): string {
  if (l.qty_mode === "qty") return `${num(n(l.qty))} ${l.unit || ""}`.trim();
  if (l.qty_mode === "pct") return `${num(n(l.qty), 1)}% of the line`;
  return l.qty_text || "";
}
/** The order line as it reads on the report: the chosen line's text, or "Extra work". */
export const lineTitle = (l: Pick<Line, "extra" | "item_label">) => (l.extra ? "Extra work" : l.item_label || "Work-order line (removed from the order)");

// ---------- dates (India time) ----------
export const istToday = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10);
export const addDays = (iso: string, d: number) => { const x = new Date(iso + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
export const weekday = (iso: string) => new Date(iso + "T00:00:00Z").getUTCDay();   // 0 = Sunday
/** The Monday of the week holding this day */
export const weekStart = (iso: string) => addDays(iso, -((weekday(iso) + 6) % 7));
export const dayLabel = (iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { ...opts, timeZone: "UTC" });
export const timeLabel = (ts: string | null) => (ts ? new Date(ts).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "");
export const stampLabel = (ts: string | null) => (ts ? new Date(ts).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "");

/** A day's state for the calendar strip and the week: off (Sunday / holiday) with no report, the report's status, missing (a past working day with nothing submitted),
 *  not started (today), or not tracked: before the project's "tracking from" date, or no date set (2026-12-progress-from.sql). A report made anyway still shows. */
export function dayState(iso: string, today: string, report: Pick<Report, "status"> | undefined, holiday: boolean, from?: string | null): ReportStatus | "missing" | "off" | "none" | "before" {
  if (report && report.status !== "draft") return report.status;
  if (from !== undefined && (!from || iso < from)) return report ? "draft" : "before";
  if (weekday(iso) === 0 || holiday) return report ? "draft" : "off";
  if (iso < today) return "missing";
  return report ? "draft" : "none";
}

// ---------- WhatsApp text ----------
export function shareText(o: { project: string; date: string; report: Report | null; crew: Crew[]; lines: Line[]; holdups: Holdup[]; by?: string }): string {
  const out: string[] = [`*${o.project}: progress report*`, dayLabel(o.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })];
  if (o.by) out.push(`Site Engineer: ${o.by}`);
  const people = o.crew.reduce((s, c) => s + c.present + c.half * 0.5, 0);
  if (o.crew.length) out.push("", `*Manpower: ${num(people, 1)}*`, ...o.crew.map((c) => `• ${c.designation}: ${num(c.present + c.half * 0.5, 1)}`));
  const work = o.lines.filter((l) => !l.extra), extra = o.lines.filter((l) => l.extra);
  const line = (l: Line, i: number) => `${i + 1}. ${l.extra ? "" : `${lineTitle(l)}\n   `}${l.done}${qtyText(l) ? ` (${qtyText(l)})` : ""}${l.area ? `\n   Area / drawing: ${l.area}` : ""}${l.note ? `\n   Note: ${l.note}` : ""}`;
  if (work.length) out.push("", "*Work done*", ...work.map(line));
  if (extra.length) out.push("", "*Extra work (outside the order)*", ...extra.map(line));
  if (o.holdups.length) out.push("", `*Hold-ups: ${num(o.holdups.reduce((s, h) => s + n(h.hours), 0), 1)} h lost*`, ...o.holdups.map((h) => `• ${holdupLabel(h.kind)}: ${num(n(h.hours), 1)} h${sideInfo(h.side) ? ` (${sideInfo(h.side)!.short})` : ""}${h.note ? `, ${h.note}` : ""}`));
  if (o.report?.tomorrow?.trim()) out.push("", "*Tomorrow*", o.report.tomorrow.trim());
  return out.join("\n");
}

// ---------- the week ----------
export type WeekLine = Line & { work_date: string };
export type WeekHoldup = Holdup & { work_date: string };
export type ItemSummary = {
  item: OrderLine; qtyWeek: number; qtyToDate: number; pctWeek: number; pctToDate: number;
  texts: { date: string; text: string; done: string }[]; entries: number;
};
/** Per order line: quantity (in its unit) and % reported this week and up to the week's end, and the free-text entries of the week. Lines from reports in `counted`
 *  only (submitted / reviewed / returned: drafts do not count). Order lines with nothing reported at all are left out. */
export function itemSummary(items: OrderLine[], linesToDate: WeekLine[], from: string, to: string): ItemSummary[] {
  return items.map((item) => {
    const mine = linesToDate.filter((l) => !l.extra && l.wo_item_id === item.id && l.work_date <= to);
    const week = mine.filter((l) => l.work_date >= from);
    const sum = (ls: WeekLine[], mode: QtyMode) => ls.filter((l) => l.qty_mode === mode).reduce((s, l) => s + n(l.qty), 0);
    return {
      item, qtyWeek: sum(week, "qty"), qtyToDate: sum(mine, "qty"), pctWeek: sum(week, "pct"), pctToDate: sum(mine, "pct"),
      texts: week.filter((l) => l.qty_mode === "text").map((l) => ({ date: l.work_date, text: l.qty_text || "", done: l.done })), entries: week.length,
    };
  }).filter((s) => s.qtyToDate > 0 || s.pctToDate > 0 || s.entries > 0);
}
export function holdupSummary(hs: WeekHoldup[]): { kind: HoldupKind; hours: number; count: number }[] {
  const m = new Map<HoldupKind, { hours: number; count: number }>();
  hs.forEach((h) => { const x = m.get(h.kind) ?? { hours: 0, count: 0 }; x.hours += n(h.hours); x.count++; m.set(h.kind, x); });
  return HOLDUPS.map((k) => ({ kind: k.key, ...(m.get(k.key) ?? { hours: 0, count: 0 }) })).filter((x) => x.count > 0);
}
/** On time / late / missing / reviewed over the working days of the week (Mon–Sat, not holidays, not after today). */
export function discipline(days: { date: string; state: ReturnType<typeof dayState>; late: boolean }[]) {
  const work = days.filter((d) => d.state !== "off" && d.state !== "none" && d.state !== "before");
  const sent = work.filter((d) => d.state === "submitted" || d.state === "reviewed" || d.state === "returned");
  return { working: work.length, onTime: sent.filter((d) => !d.late).length, late: sent.filter((d) => d.late).length, missing: work.filter((d) => d.state === "missing" || d.state === "draft").length, reviewed: work.filter((d) => d.state === "reviewed").length };
}
export const pct = (part: number, whole: number) => (whole > 0 ? Math.min(999, (part / whole) * 100) : 0);

// ---------- photo place and time (2026-12-progress-geo.sql) ----------
export const istDateOf = (ts: string) => new Date(ts).toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 10);
const dist = (m: number) => (m >= 1000 ? `${num(m / 1000, 1)} km` : `${m} m`);
/** What is wrong with where or when a photo was taken. "Not taken on this day" uses the server's time of saving, not the phone's clock. */
export function photoFlags(p: Photo, workDate: string): string[] {
  const out: string[] = [];
  if (p.geo_status === undefined || p.geo_status === null) return out;   // from before place and time were recorded
  if (istDateOf(p.created_at) !== workDate) out.push(`Taken ${dayLabel(istDateOf(p.created_at), { day: "numeric", month: "short" })}, not on this day`);
  if (p.geo_status !== "ok") out.push("No location");
  else if (p.far && p.distance_m !== null && p.distance_m !== undefined) out.push(`${dist(p.distance_m)} from site`);
  return out;
}
/** The lines stamped on the picture: project and time; position and accuracy (or why there is none). */
export function stampLines(project: string, at: Date, fix: { lat: number | null; lng: number | null; acc: number | null; status: string }): string[] {
  const when = at.toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  const pos = fix.status === "ok" && fix.lat !== null && fix.lng !== null
    ? `${Math.abs(fix.lat).toFixed(5)}° ${fix.lat >= 0 ? "N" : "S"}, ${Math.abs(fix.lng).toFixed(5)}° ${fix.lng >= 0 ? "E" : "W"}${fix.acc ? ` ±${Math.round(fix.acc)} m` : ""}`
    : `Location not available (${fix.status === "denied" ? "blocked on the phone" : fix.status})`;
  return [`${project} · ${when}`, pos];
}
