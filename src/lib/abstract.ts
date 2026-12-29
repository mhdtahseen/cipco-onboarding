// Measurements and the abstract of a running bill (2026-12-abstract.sql; docs/ABSTRACT.md). Pure (no React, no database) so it can be tested.
// The abstract is the detailed view of an invoice: for every work-order line billed, the measurement rows that add up to the quantity billed.

export type MKind = "plate" | "length" | "weight" | "pipe" | "count" | "note";
export type Measurement = {
  id: string; work_order_id: string; work_order_item_id: string; invoice_id: string | null; sort: number; kind: MKind; label: string; ref: string | null;
  l_mm: number | null; b_mm: number | null; t_mm: number | null; nos: number; unit_wt: number | null; dia_in: number | null; length_m: number | null;
  pct: number; is_part: boolean; hold: boolean; measured_on: string | null; weight_kg: number | null; qty: number; created_at?: string;
  section?: string | null;   // the sub-section of the line's sheet it is listed under (2026-12-abstract-sections.sql); empty = none
};
export const KINDS: { key: MKind; label: string; hint: string }[] = [
  { key: "plate", label: "Plate", hint: "Nos × length × breadth × thickness (mm), steel at 7.85 g/cm³" },
  { key: "length", label: "Bar / section", hint: "Nos × length (mm) × weight per metre (kg/m): bar, angle, channel, beam, pipe by weight" },
  { key: "weight", label: "Listed weight", hint: "Nos × weight (kg) from the packing list or a weighbridge slip. Leave the weight empty to list it now and weigh it later." },
  { key: "pipe", label: "Pipe", hint: "Diameter (inch) × length (m) = inch-dia-metre" },
  { key: "count", label: "Quantity", hint: "A count or a quantity in the line's own unit" },
  { key: "note", label: "Note", hint: "Printed under the sheet: the period, a hold-up, the basis of a part claim. Counts nothing." },
];
export const kindLabel = (k: MKind) => KINDS.find((x) => x.key === k)?.label ?? k;
const NUMERIC: (keyof Measurement)[] = ["l_mm", "b_mm", "t_mm", "nos", "unit_wt", "dia_in", "length_m", "pct", "weight_kg", "qty", "sort"];
/** A row as the database returns it (numbers as text) to numbers */
export function toMeasurement(row: Record<string, unknown>): Measurement {
  const c: Record<string, unknown> = { ...row }; NUMERIC.forEach((k) => { if (c[k] !== null && c[k] !== undefined) c[k] = Number(c[k]); }); return c as unknown as Measurement;
}

export const isWeightUnit = (unit: string) => ["MT", "TON", "TONNE", "TONNES", "KG", "KGS"].includes((unit || "").trim().toUpperCase());
/** The kinds of row a line can take: weight kinds only on a line billed by weight (MT / kg); pipe on the others */
export const kindsFor = (unit: string): MKind[] => (isWeightUnit(unit) ? ["plate", "length", "weight", "note"] : ["pipe", "count", "note"]);
const r = (v: number, d: number) => { const p = 10 ** d; return Math.round((v + Number.EPSILON) * p) / p; };

/** The weight (kg) and quantity (line's unit) of one row, as the database works them out (wo_measurement_guard). `problem` says what is missing. */
export function calcRow(m: Pick<Measurement, "kind" | "l_mm" | "b_mm" | "t_mm" | "nos" | "unit_wt" | "dia_in" | "length_m" | "pct" | "is_part">, unit: string): { kg: number | null; qty: number; problem: string | null } {
  const n = (v: number | null | undefined) => Number(v || 0); const pct = n(m.pct) || 100; let kg: number | null = null, q = 0;
  if (m.kind === "plate") { if (!(n(m.l_mm) > 0 && n(m.b_mm) > 0 && n(m.t_mm) > 0)) return { kg: null, qty: 0, problem: "Enter the length, breadth and thickness in mm." }; kg = n(m.nos) * n(m.l_mm) * n(m.b_mm) * n(m.t_mm) * 0.00000785; }
  else if (m.kind === "length") { if (!(n(m.l_mm) > 0 && n(m.unit_wt) > 0)) return { kg: null, qty: 0, problem: "Enter the length in mm and the weight in kg per metre." }; kg = (n(m.nos) * n(m.l_mm) / 1000) * n(m.unit_wt); }
  else if (m.kind === "weight") kg = n(m.nos) * n(m.unit_wt);
  else if (m.kind === "pipe") { if (!(n(m.dia_in) > 0 && n(m.length_m) > 0)) return { kg: null, qty: 0, problem: "Enter the diameter in inches and the length in metres." }; q = n(m.nos) * n(m.dia_in) * n(m.length_m); }
  else if (m.kind === "count") q = n(m.nos);
  if (kg !== null) {
    if (!isWeightUnit(unit)) return { kg: null, qty: 0, problem: `This line is measured in ${unit || "its own unit"}, not by weight.` };
    kg = r((kg * pct) / 100, 2); q = unit.trim().toUpperCase().startsWith("KG") ? kg : kg / 1000;
  } else q = (q * pct) / 100;
  return { kg, qty: m.is_part || m.kind === "note" ? 0 : r(q, 5), problem: null };
}
/** One piece's weight in kg, for the sheet's "Unit kg" column */
export function unitKg(m: Measurement): number | null {
  if (m.kind === "plate") return r(Number(m.l_mm) * Number(m.b_mm) * Number(m.t_mm) * 0.00000785, 3);
  if (m.kind === "length") return r((Number(m.l_mm) / 1000) * Number(m.unit_wt), 3);
  if (m.kind === "weight") return m.unit_wt === null ? null : Number(m.unit_wt);
  return null;
}
/** The measured total of a line, to the 3 decimals an invoice quantity carries */
/** A line's rows grouped by sub-section, in the order each sub-section first appears (by the rows' order). With no sub-sections at all: one group with no name.
 *  Rows without a sub-section on a line that has others are grouped first, under "Other". kg / qty: what the group counts (parts and notes count nothing). */
export type Section = { name: string | null; rows: Measurement[]; kg: number; qty: number };
export function sectionsOf(rows: Measurement[]): Section[] {
  const name = (m: Measurement) => (m.section || "").trim();
  const sorted = [...rows].sort((a, b) => a.sort - b.sort);
  if (!sorted.some((m) => name(m))) return [{ name: null, rows: sorted, kg: r(sorted.reduce((s, m) => s + (m.is_part ? 0 : Number(m.weight_kg || 0)), 0), 2), qty: measuredTotal(sorted) }];
  const order: string[] = []; sorted.forEach((m) => { const n = name(m) || "Other"; if (!order.includes(n)) order.push(n); });
  if (order.includes("Other") && sorted.some((m) => !name(m))) { order.splice(order.indexOf("Other"), 1); order.unshift("Other"); }
  return order.map((n) => { const rs = sorted.filter((m) => (name(m) || "Other") === n); return { name: n, rows: rs, kg: r(rs.reduce((s, m) => s + (m.is_part ? 0 : Number(m.weight_kg || 0)), 0), 2), qty: measuredTotal(rs) }; });
}
/** The quantity a line's rows add up to, to the 3 decimals a bill carries, rounded as the database rounds it (half up). Each row's quantity is stored to
 *  5 decimals, so the rows are added as whole numbers of 0.00001 and rounded once: adding them as decimals made 45.5185 come out as 45.518499999… and round
 *  down, a thousandth short of the database (found on Bill 1, 29 Dec 2026). */
export const sumQty = (qtys: (number | string | null | undefined)[]) => { const units = qtys.reduce<number>((s, q) => s + Math.round((Number(q) || 0) * 100000), 0); return Math.sign(units) * Math.round(Math.abs(units) / 100) / 1000; };
export const measuredTotal = (rows: Measurement[]) => sumQty(rows.map((m) => m.qty));
/** Rows listed but not yet measurable: equipment without a weight */
export const pendingRows = (rows: Measurement[]) => rows.filter((m) => m.kind === "weight" && !m.is_part && !(Number(m.unit_wt) > 0));

export type LineStatus = "match" | "short" | "over" | "none";
/** Measured against billed: match (to 0.001), short (measured less than billed), over (more), none (no measurements on the line) */
export function lineStatus(measured: number, billed: number, rowCount: number): LineStatus {
  if (!rowCount) return "none"; const d = r(measured - billed, 3);
  return Math.abs(d) < 0.0005 ? "match" : d < 0 ? "short" : "over";
}
export const STATUS_TEXT: Record<LineStatus, string> = { match: "Matches the bill", short: "Measured less than billed", over: "Measured more than billed", none: "No measurements" };

export type AbstractItem = { id: string; description: string; unit: string; poQty: number; rate: number };
export type AbstractLine = { item: AbstractItem; earlier: number; thisBill: number; rows: Measurement[]; measured: number; status: LineStatus; sheet: string };
/** The lines of an abstract: every line billed on this bill (or, with no bill, every line with measurements), with its rows and sheet letter (A, B, C…). */
export function abstractLines(items: AbstractItem[], rows: Measurement[], billed: Record<string, { earlier: number; thisBill: number }> | null, earlierOnly: Record<string, number> = {}): AbstractLine[] {
  const out: AbstractLine[] = [];
  for (const item of items) {
    const mine = rows.filter((m) => m.work_order_item_id === item.id).sort((a, b) => a.sort - b.sort || (a.created_at || "").localeCompare(b.created_at || ""));
    const measured = measuredTotal(mine);
    const b = billed ? billed[item.id] : { earlier: earlierOnly[item.id] || 0, thisBill: measured };
    if (billed ? !b || !(b.thisBill > 0) : !mine.length) continue;
    out.push({ item, earlier: b.earlier, thisBill: b.thisBill, rows: mine, measured, status: lineStatus(measured, b.thisBill, mine.length), sheet: "" });
  }
  out.forEach((l, i) => { l.sheet = i < 26 ? String.fromCharCode(65 + i) : `A${String.fromCharCode(65 + i - 26)}`; });
  return out;
}
/** The value of a set of lines at their rates (the abstract's total; equal to the invoice's taxable value when it covers every billed line) */
export const abstractValue = (lines: AbstractLine[]) => Math.round(lines.reduce((s, l) => s + Math.round(l.thisBill * l.item.rate * 100) / 100, 0) * 100) / 100;
