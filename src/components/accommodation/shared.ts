import { adjustmentFor, chargeOf, chargedUpTo, dueOf, isDayRoom, monthOf, stayAmount, stayDays, stayMonth, type Adjustment, type Landlord, type Rent, type Room, type RoomPayment, type Stay } from "@/lib/accommodation";

// What every part of the Accommodation page shares: the project's rooms, rents, payments, month adjustments and landlords, and the helpers to change and reload them.
export type Acc = {
  pid: string; project: string; today: string; thisMonth: string;
  rooms: Room[]; rents: Rent[]; pays: RoomPayment[]; adjs: Adjustment[]; landlords: Landlord[];
  stays: Stay[];                                                      // day rooms' stays (2026-11-accommodation-day-rooms.sql; none before it is run)
  hasBank: Record<string, boolean>;                                   // landlord id → bank or UPI details are saved
  reload: () => Promise<void>;
  run: (p: PromiseLike<{ error: { message: string } | null }>, ok?: string) => Promise<boolean>;   // does a change, shows the result, reloads
  note: (m: string) => void; fail: (m: string) => void;
};
export const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const live = (x: RoomPayment) => !x.voided_at;
export const landlordOf = (a: Acc, r: Room) => a.landlords.find((l) => l.id === r.landlord_id);

export type RentRow = { room: Room; charge: number; paid: number; left: number; adj: Adjustment | undefined; status: "Paid" | "Part paid" | "Due" | "Overdue" | "Not charged" | "—"; late: boolean; dueOn: string; agreed: boolean };
/** One row per room for a month: what is charged, what has been paid for that month, what is still to pay, and when it is due. */
export function rentRows(a: Acc, ym: string, rooms: Room[] = a.rooms): RentRow[] {
  return rooms.filter((r) => !isDayRoom(r)).map((room) => {   // day rooms are billed by the stay (stayRows)
    const charge = chargeOf(room, a.rents, a.adjs, ym), adj = adjustmentFor(a.adjs, room.id, ym), d = dueOf(a.adjs, room.id, ym);
    const paid = a.pays.filter((x) => x.room_id === room.id && live(x) && x.for_month && monthOf(x.for_month) === ym).reduce((s, x) => s + x.amount, 0);
    const late = charge > 0 && paid < charge && a.today > d.lateAfter;
    const status: RentRow["status"] = !charge ? (adj ? "Not charged" : "—") : paid >= charge ? "Paid" : late ? "Overdue" : paid > 0 ? "Part paid" : "Due";
    return { room, charge, paid, left: Math.max(0, charge - paid), adj, status, late, dueOn: d.dueOn, agreed: d.agreed };
  });
}
/** The rent paid in one month's round of payments: that month's rent for every room, except a part month the landlord agreed to be paid at its end
 *  (it moves to the next round), plus last month's part months paid with this month's rent. `carried` marks those rows (their month is the one before). */
export type CycleRow = RentRow & { ym: string; carried: boolean };
export function cycleRows(a: Acc, ym: string, rooms: Room[] = a.rooms): CycleRow[] {
  const prev = monthBefore(ym);
  return [...rentRows(a, prev, rooms).filter((o) => o.adj?.due_on && o.charge > 0).map((o) => ({ ...o, ym: prev, carried: true })),
    ...rentRows(a, ym, rooms).filter((o) => !(o.adj?.due_on && o.charge > 0)).map((o) => ({ ...o, ym, carried: false }))];
}
const monthBefore = (ym: string) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 2, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
/** "30 Nov" */
export const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
/** Everything charged to date for these rooms minus everything paid: what is owed overall. */
export const balanceOf = (a: Acc, rooms: Room[]) => rooms.reduce((s, r) => s + chargedUpTo(r, a.rents, a.adjs, a.thisMonth) - a.pays.filter((x) => x.room_id === r.id && live(x)).reduce((t, x) => t + x.amount, 0), 0)
  + stayRows(a, rooms).filter((x) => !x.open).reduce((s, x) => s + x.charge, 0);
/** Rent that is late: for each room and month up to this one that is past its due date (the grace day, or the agreed month-end date), what was charged and not paid for that month. */
export const overdueOf = (a: Acc, rooms: Room[]) => {
  let total = 0; const months = new Set<string>(); rooms.forEach((r) => { for (let m = monthOf(r.rented_from); m <= a.thisMonth; m = monthAfter(m)) months.add(m); });
  months.forEach((m) => rentRows(a, m, rooms).forEach((o) => { if (o.late) total += o.left; }));
  stayRows(a, rooms).forEach((x) => { if (x.late) total += x.left; });
  return total;
};
const monthAfter = (ym: string) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
export const pill = (s: string) => `rounded-full px-2 py-0.5 text-[11px] ${s === "Paid" ? "bg-emerald-50 text-emerald-700" : s === "Overdue" ? "bg-rose-50 text-rose-700" : s === "Part paid" ? "bg-amber-50 text-amber-800" : s === "Not charged" ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-600"}`;
export type PeopleCount = number | null;
export type { Adjustment, Landlord, Rent, Room, RoomPayment };

/** Each stay of these rooms' day rooms: what it comes to (so far, while open), paid, left, due on its last day, late after it. Newest first. */
export type StayRow = { stay: Stay; room: Room; days: number; charge: number; paid: number; left: number; open: boolean; dueOn: string | null; late: boolean; month: string };
export function stayRows(a: Acc, rooms: Room[] = a.rooms): StayRow[] {
  const byId = new Map(rooms.filter(isDayRoom).map((r) => [r.id, r]));
  return (a.stays ?? []).filter((s) => byId.has(s.room_id)).map((stay) => {
    const charge = stayAmount(stay, a.today), paid = a.pays.filter((x) => x.stay_id === stay.id && live(x)).reduce((t, x) => t + x.amount, 0), open = !stay.to_date;
    return { stay, room: byId.get(stay.room_id)!, days: stayDays(stay, a.today), charge, paid, left: open ? 0 : Math.max(0, Math.round((charge - paid) * 100) / 100), open, dueOn: stay.to_date, late: !open && charge - paid > 0.004 && a.today > stay.to_date!, month: stayMonth(stay, a.today) };
  }).sort((x, y) => (y.stay.to_date ?? "9999").localeCompare(x.stay.to_date ?? "9999") || y.stay.from_date.localeCompare(x.stay.from_date));
}
