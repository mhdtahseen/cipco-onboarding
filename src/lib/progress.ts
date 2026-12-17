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
export type Holdup = { id: string; report_id: string; kind: HoldupKind; hours: number | string; note: string | null };
export type Photo = { id: string; report_id: string; path: string; caption: string | null; created_at: string };
export type OrderLine = { id: string; work_order_id: string; wo_no: string; wo_title: string; sort: number; description: string; unit: string; qty: number | string };
export type Crew = { designation: string; present: number; half: number };

export const HOLDUPS: { key: HoldupKind; label: string }[] = [
  { key: "permit", label: "Permit" }, { key: "clearance", label: "Client clearance" }, { key: "material", label: "Material" },
  { key: "shutdown", label: "Plant shutdown" }, { key: "rain", label: "Rain / weather" }, { key: "other", label: "Other" },
];
export const holdupLabel = (k: string) => HOLDUPS.find((h) => h.key === k)?.label ?? k;
export const MIN_PHOTOS = 1, MAX_PHOTOS = 5;
export const DUE_TIME = "7:00 pm";

export const STATUS_INFO: Record<ReportStatus | "missing" | "off" | "none", { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "text-amber-800 bg-amber-50" },
  submitted: { label: "Submitted", cls: "text-blue-700 bg-blue-50" },
  reviewed: { label: "Reviewed", cls: "text-emerald-700 bg-emerald-50" },
  returned: { label: "Sent back", cls: "text-rose-700 bg-rose-50" },
  missing: { label: "Missing", cls: "text-rose-700 bg-rose-50" },
  none: { label: "Not started", cls: "text-slate-500 bg-slate-100" },
  off: { label: "Off", cls: "text-slate-400 bg-slate-50" },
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

/** A day's state for the calendar strip and the week: off (Sunday / holiday) with no report, the report's status, missing (a past working day with nothing submitted), or not started (today). */
export function dayState(iso: string, today: string, report: Pick<Report, "status"> | undefined, holiday: boolean): ReportStatus | "missing" | "off" | "none" {
  if (report && report.status !== "draft") return report.status;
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
  if (o.holdups.length) out.push("", `*Hold-ups: ${num(o.holdups.reduce((s, h) => s + n(h.hours), 0), 1)} h lost*`, ...o.holdups.map((h) => `• ${holdupLabel(h.kind)}: ${num(n(h.hours), 1)} h${h.note ? `, ${h.note}` : ""}`));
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
  const work = days.filter((d) => d.state !== "off" && d.state !== "none");
  const sent = work.filter((d) => d.state === "submitted" || d.state === "reviewed" || d.state === "returned");
  return { working: work.length, onTime: sent.filter((d) => !d.late).length, late: sent.filter((d) => d.late).length, missing: work.filter((d) => d.state === "missing" || d.state === "draft").length, reviewed: work.filter((d) => d.state === "reviewed").length };
}
export const pct = (part: number, whole: number) => (whole > 0 ? Math.min(999, (part / whole) * 100) : 0);
