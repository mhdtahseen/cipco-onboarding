// Accommodation: rooms rented for a project, rent paid a full month in advance, capacity in beds.
export type Room = { id: string; project_id: string; name: string; room_type: "ac" | "non_ac"; capacity: number; landlord: string; landlord_id?: string | null; rented_from: string; vacated_on: string | null; notes: string; sort_order: number; billing?: "monthly" | "daily" };
export type Rent = { id: string; room_id: string; rent: number; effective_from: string };
export type RoomPayment = { id: string; batch_id?: string | null; bill_path?: string | null; room_id: string; project_id: string | null; for_month: string | null; paid_on: string; amount: number; reference: string; note: string; voided_at: string | null; stay_id?: string | null };
export const ROOM_TYPE: Record<Room["room_type"], string> = { ac: "AC", non_ac: "Non-AC" };
/** Rent for a month is due on the 1st (paid in advance) and shown as overdue after this day of the month. */
export const RENT_GRACE_DAY = 5;

export const monthOf = (iso: string) => iso.slice(0, 7);                                   // "2026-10"
export const monthFirst = (ym: string) => `${ym}-01`;
export const addMonths = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
export const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** The rent in force on the 1st of a month (a rent set later than that month does not apply to it; before the first rent, the first rent is used). */
export const rentFor = (rents: Rent[], roomId: string, ym: string): number => {
  const mine = rents.filter((r) => r.room_id === roomId).sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  const hit = [...mine].reverse().find((r) => r.effective_from <= monthFirst(ym)) ?? mine[0];
  return hit ? Number(hit.rent) : 0;
};
/** Is a full month's rent due for this room in that month? From the month it was rented to the month it was vacated (a part month is billed in full). A day room is never billed by month: by its stays. */
export const billedIn = (room: Room, ym: string) => room.billing !== "daily" && monthOf(room.rented_from) <= ym && (!room.vacated_on || monthOf(room.vacated_on) >= ym);
/** Every month billed up to and including `upto`. */
export const monthsBilled = (room: Room, upto: string) => { const out: string[] = []; for (let m = monthOf(room.rented_from); m <= upto && out.length < 600; m = addMonths(m, 1)) if (billedIn(room, m)) out.push(m); return out; };
export const isActive = (room: Room, today: string) => !room.vacated_on || room.vacated_on >= today;

// ── landlords and month adjustments ──
export type Landlord = { id: string; name: string; phone: string; pan: string; notes: string; agreement_path: string | null; active: boolean };
/** What was actually charged for one room in one month, when that differs from the full rent: nothing (0), a part month, or any other amount. */
export type Adjustment = { id: string; room_id: string; for_month: string; amount: number; reason: string; due_on?: string | null };

export const daysInMonth = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
export const adjustmentFor = (adjs: Adjustment[], roomId: string, ym: string) => adjs.find((a) => a.room_id === roomId && monthOf(a.for_month) === ym);
/** What is charged for a room in a month: nothing outside the months it was rented; otherwise the amount agreed for that month if there is one (it may be 0), else the full rent. */
export const chargeOf = (room: Room, rents: Rent[], adjs: Adjustment[], ym: string): number => (billedIn(room, ym) ? adjustmentFor(adjs, room.id, ym)?.amount ?? rentFor(rents, room.id, ym) : 0);
/** Everything charged for a room, month by month, up to and including `upto`. */
export const chargedUpTo = (room: Room, rents: Rent[], adjs: Adjustment[], upto: string) => monthsBilled(room, upto).reduce((s, m) => s + chargeOf(room, rents, adjs, m), 0);
/** Rent for the days from `fromDay` to `toDay` (inclusive) of a month: the full rent × days ÷ days in the month, to the rupee. */
export const rentByDays = (rent: number, ym: string, fromDay: number, toDay: number) => Math.round((rent * Math.max(0, toDay - fromDay + 1)) / daysInMonth(ym));
/** Is this month's rent overdue? It is due on the 1st and late after the grace day. */
export const lastDay = (ym: string) => `${ym}-${String(daysInMonth(ym)).padStart(2, "0")}`;
/** When a room's rent for a month is due (2026-11-accommodation-advance.sql). Normally the 1st, late after the grace day.
 *  A month the landlord agreed to be paid at its end carries a due date (the adjustment's due_on); next month's rent is then paid on that same day, with it. */
export function dueOf(adjs: Adjustment[], roomId: string, ym: string): { dueOn: string; lateAfter: string; agreed: boolean } {
  const own = adjustmentFor(adjs, roomId, ym)?.due_on;
  const prev = adjustmentFor(adjs, roomId, addMonths(ym, -1))?.due_on;
  const d = own || (prev && prev < `${ym}-01` ? prev : null);
  return d ? { dueOn: d, lateAfter: d, agreed: true } : { dueOn: `${ym}-01`, lateAfter: `${ym}-${String(RENT_GRACE_DAY).padStart(2, "0")}`, agreed: false };
}
export const isOverdueMonth =(ym: string, thisMonth: string, today: string) => ym < thisMonth || (ym === thisMonth && Number(today.slice(8)) > RENT_GRACE_DAY);

// ── day rooms (2026-11-accommodation-day-rooms.sql): rented by the day on site visits, billed by the stay ──
/** One stay of one or more day rooms, from check in to check out (empty while still there). The amount (closed stays) comes from the database:
 *  the monthly rent on the first day ÷ 30 × days (first and last both counted) × rooms. Due on the last day; counts in the month it ends. */
export type Stay = { id: string; room_id: string; from_date: string; to_date: string | null; rooms: number; rate_month: number; amount: number | null; note: string };
export const isDayRoom = (r: Room) => r.billing === "daily";
export const dayRate = (rateMonth: number) => rateMonth / 30;
const dayNo = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000;
/** Days of a stay, both ends counted; an open stay counts up to `upto` (today). */
export const stayDays = (s: Stay, upto: string) => Math.max(0, dayNo(s.to_date ?? upto) - dayNo(s.from_date) + 1);
/** What a stay comes to: its amount once checked out; while open, so far (up to `upto`). */
export const stayAmount = (s: Stay, upto: string) => (s.to_date && s.amount != null ? Number(s.amount) : Math.round(dayRate(Number(s.rate_month)) * stayDays(s, upto) * s.rooms * 100) / 100);
/** The month a stay counts in: the month it ends (or, while open, the month it is in now). */
export const stayMonth = (s: Stay, today: string) => monthOf(s.to_date ?? today);
