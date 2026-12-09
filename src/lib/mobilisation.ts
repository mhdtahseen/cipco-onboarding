// Mobilisation: travel to and from site (2026-12-mobilisation.sql). Not the local transport (pickups and drops).
// A journey has its people and cost lines; a line is for the whole group (split equally among its people) or for one person,
// and was paid by the company or by a person, who is reimbursed with their salary or paid directly.

export type Direction = "to_site" | "from_site" | "between_sites";
export type LineKind = "ticket" | "local" | "food" | "other";
export type Journey = { id: string; project_id: string; direction: Direction; from_place: string; to_place: string; travel_on: string; note: string; voided_at: string | null; void_reason: string; created_at: string };
export type JLine = { id: string; mobilisation_id: string; kind: LineKind; description: string; amount: number; employee_id: string | null; paid_by: string | null; settle: "salary" | "direct" | null; adjustment_id: string | null; reimbursed_on: string | null; reimbursed_mode: string | null; reimbursed_ref: string; bill_path: string | null };

export const DIRECTION: Record<Direction, string> = { to_site: "To site (joining)", from_site: "From site (leaving)", between_sites: "Between sites" };
export const DIRECTION_SHORT: Record<Direction, string> = { to_site: "To site", from_site: "From site", between_sites: "Between sites" };
export const KIND: Record<LineKind, string> = { ticket: "Ticket (train / bus / flight)", local: "Local fare (auto / cab)", food: "Food on the journey", other: "Other" };
export const KIND_SHORT: Record<LineKind, string> = { ticket: "Ticket", local: "Local fare", food: "Food", other: "Other" };

/** What each person on a journey cost: their share of the group lines (split equally) plus the lines that were for them. Rounded to the rupee. */
export function sharesOf(people: string[], lines: Pick<JLine, "amount" | "employee_id">[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(people.map((p) => [p, 0]));
  const group = lines.filter((l) => !l.employee_id || !people.includes(l.employee_id)).reduce((s, l) => s + Number(l.amount), 0);
  people.forEach((p) => { out[p] = group / Math.max(1, people.length) + lines.filter((l) => l.employee_id === p).reduce((s, l) => s + Number(l.amount), 0); });
  Object.keys(out).forEach((k) => { out[k] = Math.round(out[k]); });
  return out;
}
/** Still owed to a person who paid and is reimbursed directly (not with salary) */
export const owedDirect = (l: JLine) => (l.paid_by && l.settle === "direct" && !l.reimbursed_on ? Number(l.amount) : 0);
