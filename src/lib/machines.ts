// Hired machines (2026-12-machines-*.sql, docs/HIRED_MACHINES.md): documents, monthly rent, diesel and the true cost of a machine. Pure functions (no React,
// no database), so the screens and the bill check use the same numbers. The database repeats the document check on Start (machine_doc_issues), so
// what the phone shows and what the Admin is told agree.
import { addDays, daysIncl } from "./rentals";

export type Basis = "on_call" | "monthly";
export type Hire = { id: string; project_id: string; vendor_id: string; basis: Basis; title: string; on_hire: string; off_hire: string | null; note: string; voided_at: string | null; created_at: string };
export type Unit = { id: string; hire_id: string; item_id: string; from_date: string; to_date: string | null; note: string };
export type Operator = { id: string; vendor_id: string; name: string; phone: string; licence_no: string; aadhaar_last4: string };
export type Stint = { id: string; hire_id: string; operator_id: string; item_id: string | null; from_date: string; to_date: string | null; note: string; pay_by_us?: boolean; room_id?: string | null; food?: boolean };
export type DocKind = "rc" | "insurance" | "form10" | "puc" | "licence" | "aadhaar";
export type Doc = { id: string; item_id: string | null; operator_id: string | null; kind: DocKind; doc_no: string; valid_until: string | null; file_path: string; file_name: string; uploaded_by: string | null; uploaded_at: string; archived_at: string | null };
export type Waiver = { id: string; item_id: string | null; operator_id: string | null; kind: DocKind | "all"; reason: string; waived_by: string | null; waived_at: string; revoked_at: string | null };
export type Cycle = "month_end" | "month_advance" | "days30";
export type Terms = { hire_id: string; rent_month: number | null; gst_pct: number; cycle: Cycle; hours_day: number | null; ot_rate: number | null; sundays: "included" | "extra" | null;
  sunday_rate: number | null; breakdown_free_hours: number | null; terms_text: string; quotation_path: string | null; quotation_name: string };
export type MLog = { id: string; item_id: string; hire_id?: string | null; work_date: string; start_at: string; end_at: string | null; breakdown: boolean; voided_at: string | null; hmr_start?: number | string | null; hmr_end?: number | string | null };
export type Purchase = { id: string; project_id: string; bought_on: string; pump: string; litres: number | string; amount: number | string; bill_path: string | null; transport_amount: number | string; transport_note: string; note: string; status: "pending" | "approved"; entered_by: string | null; approved_by: string | null; created_at: string; voided_at: string | null };
export type Fill = { id: string; project_id: string; item_id: string; hire_id: string | null; filled_at: string; work_date: string; litres: number | string; hmr: number | string | null; note: string; entered_by: string | null; created_at: string; voided_at: string | null };

export const MACHINE_TYPES: Record<string, string> = { crane: "Crane (hydra)", farana: "Farana", forklift: "Forklift", manlift: "Manlift", truck: "Truck", other: "Other" };
export const MACHINE_DOCS: DocKind[] = ["rc", "insurance", "form10", "puc"];
export const OPERATOR_DOCS: DocKind[] = ["licence", "aadhaar"];
export const DOC_LABEL: Record<DocKind, string> = { rc: "RC", insurance: "Insurance", form10: "Form 10", puc: "PUC", licence: "Licence", aadhaar: "Aadhaar" };
export const DOC_ABOUT: Record<DocKind, string> = { rc: "Registration certificate", insurance: "Insurance policy", form10: "Lifting machine test certificate", puc: "Pollution under control", licence: "Driving / operator licence", aadhaar: "Aadhaar card" };
export const NEEDS_DATE = (k: DocKind) => k === "insurance" || k === "form10" || k === "puc" || k === "licence";
export const CYCLE_LABEL: Record<Cycle, string> = { month_end: "Calendar month, billed at month end", month_advance: "Calendar month, billed in advance", days30: "Every 30 days from the on-hire date" };

const n = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? 0 : Number(v));
export const r2 = (x: number) => Math.round(x * 100) / 100;
/** a date range (to may be open) holds a day */
export const covers = (r: { from: string; to: string | null }, d: string) => r.from <= d && (r.to === null || r.to >= d);
export const unitOn = (u: Unit, d: string) => covers({ from: u.from_date, to: u.to_date }, d);
export const hireOn = (h: Hire, d: string) => !h.voided_at && covers({ from: h.on_hire, to: h.off_hire }, d);
export const stintOn = (s: Stint, d: string) => covers({ from: s.from_date, to: s.to_date }, d);
export const dayIn = (iso: string, from: string, to: string) => iso >= from && iso <= to;

// ---------- documents ----------
export type DocState = { kind: DocKind; doc: Doc | null; state: "ok" | "expiring" | "expired" | "missing" | "waived"; waiver: Waiver | null; left: number | null };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
/** Each document a machine (item) or an operator needs, as it stands on a day: the newest copy, and whether it is missing, expired, expiring within 30 days or allowed without. */
export function docStates(owner: { item_id?: string; operator_id?: string }, docs: Doc[], waivers: Waiver[], day: string): DocState[] {
  const mine = (x: { item_id: string | null; operator_id: string | null }) => (owner.item_id ? x.item_id === owner.item_id : x.operator_id === owner.operator_id);
  const live = waivers.filter((w) => !w.revoked_at && mine(w)); const all = live.find((w) => w.kind === "all") ?? null;
  return (owner.item_id ? MACHINE_DOCS : OPERATOR_DOCS).map((kind) => {
    const doc = docs.filter((d) => mine(d) && d.kind === kind && !d.archived_at).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] ?? null;
    const waiver = all ?? live.find((w) => w.kind === kind) ?? null; const left = doc?.valid_until ? daysBetween(day, doc.valid_until) : null;
    const state: DocState["state"] = waiver ? "waived" : !doc ? "missing" : left !== null && left < 0 ? "expired" : left !== null && left <= 30 ? "expiring" : "ok";
    return { kind, doc, state, waiver, left };
  });
}
const fmt = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** The same words the database puts on the log: "RC missing", "Insurance expired 3 Dec 2026". */
export const issuesOf = (s: DocState[]) => s.filter((x) => x.state === "missing" || x.state === "expired").map((x) => `${DOC_LABEL[x.kind]} ${x.state === "missing" ? "missing" : `expired ${fmt(x.doc!.valid_until!)}`}`);

/** What stops a machine starting cleanly on a day (outside hires only): its documents, and those of whoever operates it then. */
export function machineIssues(o: { outside: boolean; itemId: string; day: string; hire: Hire | null; stints: Stint[]; operators: Operator[]; docs: Doc[]; waivers: Waiver[] }): string[] {
  if (!o.outside) return [];
  const out = issuesOf(docStates({ item_id: o.itemId }, o.docs, o.waivers, o.day));
  const ops = o.hire ? o.stints.filter((s) => s.hire_id === o.hire!.id && (!s.item_id || s.item_id === o.itemId) && stintOn(s, o.day)) : [];
  ops.forEach((s) => { const op = o.operators.find((x) => x.id === s.operator_id); issuesOf(docStates({ operator_id: s.operator_id }, o.docs, o.waivers, o.day)).forEach((i) => out.push(`${op?.name ?? "Operator"}: ${i.toLowerCase()}`)); });
  if (!ops.length) out.push("No operator recorded");
  return out;
}

// ---------- logged time ----------
const mins = (l: MLog) => (l.end_at ? Math.max(0, Math.round((Date.parse(l.end_at) - Date.parse(l.start_at)) / 60000)) : 0);
/** Minutes worked (not breakdown) and minutes broken down, per day, for the given logs. */
export function perDay(logs: MLog[], from: string, to: string): Map<string, { work: number; down: number }> {
  const m = new Map<string, { work: number; down: number }>();
  logs.forEach((l) => { if (l.voided_at || !l.end_at || !dayIn(l.work_date, from, to)) return; const x = m.get(l.work_date) ?? { work: 0, down: 0 }; if (l.breakdown) x.down += mins(l); else x.work += mins(l); m.set(l.work_date, x); });
  return m;
}

// ---------- monthly rent ----------
const monthEnd = (iso: string) => { const [y, mo] = iso.split("-").map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const lo = (a: string, b: string) => (a < b ? a : b), hi = (a: string, b: string) => (a > b ? a : b);
export const isSunday = (iso: string) => new Date(iso + "T00:00:00Z").getUTCDay() === 0;
export type Monthly = { days: number; rent: number; otHours: number; ot: number; sundaysWorked: number; sundayPay: number; downHours: number; deduction: number; base: number; gst: number; total: number; workHours: number; notes: string[] };
/** What a monthly hire comes to for the days of [from, to] it was on hire: rent by calendar month (rent × days on hire ÷ days in that month), overtime past the
 *  included hours a day, Sundays worked if paid extra, less breakdown past the month's allowance (in days of rent: hours ÷ included hours a day, or ÷ 24).
 *  Only filled-in terms count; what is missing is said in notes. */
export function monthlyFor(h: Hire, t: Terms | null, logs: MLog[], from: string, to: string): Monthly {
  const out: Monthly = { days: 0, rent: 0, otHours: 0, ot: 0, sundaysWorked: 0, sundayPay: 0, downHours: 0, deduction: 0, base: 0, gst: 0, total: 0, workHours: 0, notes: [] };
  const a = hi(from, h.on_hire), b = lo(to, h.off_hire ?? to); if (h.voided_at || b < a) return out;
  const mine = logs.filter((l) => l.hire_id === h.id); const day = perDay(mine, a, b);
  day.forEach((x, d) => { out.workHours += x.work / 60; if (t?.hours_day && t.ot_rate !== null) { const over = Math.max(0, x.work / 60 - t.hours_day); out.otHours += over; } if (t?.sundays === "extra" && isSunday(d) && x.work > 0) out.sundaysWorked++; });
  if (!t || t.rent_month === null) out.notes.push("Monthly rent not entered yet");
  for (let m = a; m <= b; m = addDays(monthEnd(m), 1)) {
    const end = lo(monthEnd(m), b), dim = daysIncl(m.slice(0, 8) + "01", monthEnd(m)), d = daysIncl(m, end); out.days += d;
    const rent = n(t?.rent_month) * d / dim; out.rent += rent;
    const down = [...day].filter(([k]) => dayIn(k, m, end)).reduce((s, [, x]) => s + x.down / 60, 0); out.downHours += down;
    if (t && t.breakdown_free_hours !== null && down > t.breakdown_free_hours) out.deduction += (down - t.breakdown_free_hours) / (t.hours_day || 24) * (n(t.rent_month) / dim);
  }
  if (t?.hours_day && t.ot_rate !== null) out.ot = out.otHours * n(t.ot_rate); else if (t && !t.hours_day) out.notes.push("Included hours a day not entered: overtime not worked out");
  if (t?.sundays === "extra") { out.sundayPay = out.sundaysWorked * n(t.sunday_rate); if (t.sunday_rate === null) out.notes.push("Sunday rate not entered"); }
  if (t && t.breakdown_free_hours === null && out.downHours > 0) out.notes.push(`${r2(out.downHours)} h of breakdown, no breakdown clause entered: nothing deducted`);
  out.base = r2(out.rent + out.ot + out.sundayPay - out.deduction); out.gst = r2(out.base * n(t?.gst_pct ?? 0) / 100); out.total = r2(out.base + out.gst);
  out.rent = r2(out.rent); out.ot = r2(out.ot); out.deduction = r2(out.deduction); out.otHours = r2(out.otHours); out.downHours = r2(out.downHours); out.workHours = r2(out.workHours);
  return out;
}

// ---------- diesel ----------
export const liveBuys = (ps: Purchase[]) => ps.filter((p) => !p.voided_at);
export const liveFills = (fs: Fill[]) => fs.filter((f) => !f.voided_at);
/** Litres bought and not yet poured into a machine: what should be in the cans at the site. */
export const inCans = (ps: Purchase[], fs: Fill[]) => r2(liveBuys(ps).reduce((s, p) => s + n(p.litres), 0) - liveFills(fs).reduce((s, f) => s + n(f.litres), 0));
/** Average price per litre over the purchases (all of them when none fall in the range), before ferrying. */
export function pricePerLitre(ps: Purchase[], from?: string, to?: string): number | null {
  const all = liveBuys(ps); const inR = from && to ? all.filter((p) => dayIn(p.bought_on, from, to)) : all; const use = inR.length ? inR : all;
  const l = use.reduce((s, p) => s + n(p.litres), 0); return l > 0 ? use.reduce((s, p) => s + n(p.amount), 0) / l : null;
}
/** Litres poured into one machine in a range, the hours it worked, and litres per hour (by the hour meter where two readings exist, else by logged hours). */
export function consumption(fs: Fill[], logs: MLog[], itemId: string, from: string, to: string): { litres: number; hours: number; meterHours: number | null; perHour: number | null } {
  const f = liveFills(fs).filter((x) => x.item_id === itemId && dayIn(x.work_date, from, to)); const litres = f.reduce((s, x) => s + n(x.litres), 0);
  const ls = logs.filter((l) => l.item_id === itemId && !l.voided_at); const hours = [...perDay(ls, from, to).values()].reduce((s, x) => s + x.work, 0) / 60;
  const reads = [...f.map((x) => x.hmr), ...ls.filter((l) => dayIn(l.work_date, from, to)).flatMap((l) => [l.hmr_start, l.hmr_end])].filter((x) => x !== null && x !== undefined && x !== "").map(Number);
  const meterHours = reads.length >= 2 ? Math.max(...reads) - Math.min(...reads) : null; const base = meterHours && meterHours > 0 ? meterHours : hours;
  return { litres: r2(litres), hours: r2(hours), meterHours: meterHours === null ? null : r2(meterHours), perHour: base > 0 && litres > 0 ? r2(litres / base) : null };
}
