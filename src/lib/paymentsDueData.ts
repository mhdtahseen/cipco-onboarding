import type { SupabaseClient } from "@supabase/supabase-js";
import { MEALS, addDays, istToday, rateFor, tripRate, type MealRate, type TransportRate } from "./attendance";
import { addMonths, billedIn, chargeOf, dueOf, isDayRoom, monthOf, monthsBilled, stayAmount, stayDays, type Adjustment, type Landlord, type Rent, type Room, type Stay } from "./accommodation";
import { creditWindow, monthName, statDue, statutoryTotals } from "./payroll";
import type { Bank, NotIncluded, Payee, ProjectDues } from "./pdf/paymentsDue";
import { bankFor } from "./payee";
import { groupRuns, runCharge, type GOrder, type GPricing, type GProduct, type GRate, type GRunMove, type GTerms } from "./gas";
import { chargeFor, type EqLog, type EqRate } from "./equipment";
import { rentFor } from "./rentals";
import { loadRentalBook } from "./rentalBook";
import type { Category, DueItem } from "./paymentsDueLabels";

export type KeyedPayee = Payee & { key: string };
/** What a payee will cost for the rest of this month, on top of what is billed or recorded so far: meals and per-trip transport at the last
 *  7 days' average per day, gas deliveries and equipment hours at their average a day since the 1st, a monthly vehicle not recorded yet this month,
 *  rented items' rent to the month end, and next month's room rent
 *  due on the 1st. Salaries are forecast in the browser (Expected salary). Read by the "Expected for the month" panel; not owed, not in the PDF. */
export type MonthEndLine = { pid: string; key: string; category: Category; name: string; amount: number; note: string };
export type PaymentsDue = { projects: (Omit<ProjectDues, "payees"> & { id: string; payees: KeyedPayee[] })[]; notIncluded: NotIncluded; monthEnd?: MonthEndLine[] };

const num = (v: unknown) => Number(v ?? 0);
const dm = (iso: string) => new Date(iso + "T00:00:00+05:30").toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
const span = (a: string, b: string) => (a === b ? dm(a) : `${dm(a)}–${dm(b)}`);

// Whole tables, 1000 rows at a time (the database returns at most that many per request).
async function all<T>(q: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let off = 0; ; off += 1000) { const { data, error } = await q().range(off, off + 999); if (error) throw new Error(error.message); out.push(...((data || []) as T[])); if (!data || data.length < 1000) break; }
  return out;
}

/** Who is owed what, project by project: the total billed, how much of it is paid, and the pending part. Anything paid beyond the billed total is an advance (shown by the report as a credit). Admin only (reads payroll). */
export async function loadPaymentsDue(sb: SupabaseClient): Promise<PaymentsDue> {
  const today = istToday(), thisMonth = monthOf(today);
  const [projects, vendors, bills, vpays, vehicles, rates, runsT, errands, tpays, rooms, rents, rpays, pruns, plines, ppays, spays, bank] = await Promise.all([
    all<{ id: string; name: string }>(() => sb.from("projects").select("id, name").order("name")),
    all<{ id: string; name: string; project_id: string | null }>(() => sb.from("food_vendors").select("id, name, project_id").order("sort_order")),
    all<any>(() => sb.from("vendor_bills").select("id, vendor_id, project_id, bill_no, bill_from, bill_to, bill_amount, approved_amount, status").is("voided_at", null).order("bill_from")),
    all<{ vendor_id: string; amount: number }>(() => sb.from("vendor_payments").select("vendor_id, amount").is("voided_at", null)),
    all<{ id: string; name: string; operator: string; billing: string; project_id: string | null; active?: boolean | null; staff_transport?: boolean | null }>(() => sb.from("transport_vehicles").select("*")),
    all<TransportRate>(() => sb.from("transport_rates").select("id, vehicle_id, price, effective_from")),
    all<{ vehicle_id: string; work_date: string; status: string }>(() => sb.from("transport_runs").select("vehicle_id, work_date, status").order("work_date")),
    all<{ vehicle_id: string; amount: number; work_date: string }>(() => sb.from("transport_errands").select("vehicle_id, amount, work_date").is("voided_at", null)),
    all<{ vehicle_id: string; amount: number }>(() => sb.from("transport_payments").select("vehicle_id, amount").is("voided_at", null)),
    all<Room>(() => sb.from("accommodation_rooms").select("*")),
    all<Rent>(() => sb.from("accommodation_rents").select("*")),
    all<{ room_id: string; amount: number; for_month: string | null; stay_id?: string | null }>(() => sb.from("accommodation_payments").select("*").is("voided_at", null)),   // * : stay_id exists once 2026-11-accommodation-day-rooms.sql is run
    all<{ id: string; project_id: string; pay_month: string; status: string }>(() => sb.from("payroll_runs").select("id, project_id, pay_month, status")),
    all<any>(() => sb.from("payroll_lines").select("id, run_id, employee_id, project_id, net, held, pay_mode, kind, pf_emp, pf_er, pf_admin, esi_emp, esi_er, pt, gross, items, paid_days, days_in_month, snapshot")),
    all<{ line_id: string; amount: number }>(() => sb.from("payroll_payments").select("line_id, amount").is("voided_at", null)),
    all<{ project_id: string; pay_month: string; kind: string; amount: number }>(() => sb.from("statutory_payments").select("project_id, pay_month, kind, amount").is("voided_at", null)),
    sb.from("payee_bank").select("*").then((r: any) => (r.error ? [] : (r.data || []) as any[])),   // not created yet = no bank details yet
  ]);
  const soft = async <T,>(q: () => any): Promise<T[]> => { try { return await all<T>(q); } catch { return []; } };   // tables that exist only after a later migration: nothing there is not an error
  const monthStart = `${thisMonth}-01`; const payDay = (ym: string) => creditWindow(ym).to;   // last month's bills are cleared on the 1st to 4th of the next month
  /** The days from `from` to `to` that no period covers, as ranges (what has not been billed yet). */
  const uncovered = (from: string, to: string, periods: { from: string; to: string }[]): [string, string][] => { const out: [string, string][] = []; let start: string | null = null; for (let d = from, n = 0; d <= to && n < 40; d = addDays(d, 1), n++) { const cov = periods.some((p) => d >= p.from && d <= p.to); if (!cov && start === null) start = d; if (cov && start !== null) { out.push([start, addDays(d, -1)]); start = null; } if (!cov && d === to && start !== null) out.push([start, d]); } return out; };
  const pname = new Map(projects.map((p) => [p.id, p.name]));
  // the rest of this month, per payee (see MonthEndLine)
  const monthEndDay = `${thisMonth}-${String(new Date(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5, 7)), 0).getDate()).padStart(2, "0")}`;
  const monthEnd: MonthEndLine[] = [];
  const dshort = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const dspan = (a: string, b: string) => (a === b ? dshort(a) : `${dshort(a)}–${dshort(b)}`);
  const inr0 = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
  /** From a cost per day this month: the average of the last 7 days up to the last day with a cost (fewer if it started later), times the days left after it to the month end. */
  const restOfMonth = (perDay: Map<string, number>, unit: string): { amount: number; note: string } | null => {
    const days = [...perDay.entries()].filter(([, v]) => v > 0).map(([d]) => d).sort(); if (!days.length) return null;
    const last = days[days.length - 1], first = days[0]; if (last >= monthEndDay) return null;
    let from = addDays(last, -6); if (from < first) from = first;
    let sum = 0, n = 0; for (let d = from; d <= last; d = addDays(d, 1)) { sum += perDay.get(d) ?? 0; n++; }
    let left = 0; for (let d = addDays(last, 1); d <= monthEndDay; d = addDays(d, 1)) left++;
    const rate = sum / Math.max(1, n); if (rate <= 0 || !left) return null;
    return { amount: Math.round(rate * left), note: `${left} day${left === 1 ? "" : "s"} (${dspan(addDays(last, 1), monthEndDay)}) at ${inr0(rate)} a day, the ${n === 1 ? "last day's" : `last ${n} days'`} average ${unit}` };
  };
  /** For costs that come in bursts (gas deliveries, equipment hours): the average a day from `from` (the 1st, or the day it started this month) to today, times the days after today. */
  const restAvg = (perDay: Map<string, number>, from: string, unit: string): { amount: number; note: string } | null => {
    if (today >= monthEndDay) return null; const start = from > monthStart ? from : monthStart; if (start > today) return null;
    let sum = 0, n = 0; for (let d = start; d <= today; d = addDays(d, 1)) { sum += perDay.get(d) ?? 0; n++; }
    let left = 0; for (let d = addDays(today, 1); d <= monthEndDay; d = addDays(d, 1)) left++;
    const rate = sum / Math.max(1, n); if (rate <= 0 || !left) return null;
    return { amount: Math.round(rate * left), note: `${left} day${left === 1 ? "" : "s"} (${dspan(addDays(today, 1), monthEndDay)}) at ${inr0(rate)} a day, the average ${unit} since ${dshort(start)}` };
  };
  const by = new Map<string, KeyedPayee[]>(); const notIncluded: NotIncluded = [];
  const add = (pid: string | null, p: KeyedPayee) => { const running = (p.items ?? []).filter((i) => i.state === "running").reduce((s, i) => s + i.total, 0); if (running > 0.004) p.running = running; if (!pid || (p.total - p.paid <= 0.004 && p.paid - p.total <= 0.004 && !p.running)) return; (by.get(pid) ?? by.set(pid, []).get(pid)!).push(p); };
  /** Payments are not tied to a bill, so they are applied to the oldest first. */
  const allocate = (items: DueItem[], paid: number) => { let left = paid; items.forEach((i) => { if (i.state === "running") return; const q = Math.min(i.total, left); i.paid = q; left -= q; }); };
  const sumBy = <T extends Record<string, any>>(rows: T[], k: string, id: string, f: string = "amount") => rows.filter((r) => r[k] === id).reduce((s, r) => s + num(r[f]), 0);
  const bankOf = (kind: string, id: string): Bank | null => { const b = bank.find((x: any) => x.kind === kind && x.ref_id === id); if (!b || !(b.account_no || b.upi)) return null; return { holder: b.holder, bank: b.bank, branch: b.branch, accountNo: b.account_no, ifsc: b.ifsc, upi: b.upi }; };

  // Food: approved bills are what is owed (each in the month it covers, due on the 1st to 4th of the next month). What this month's meals have cost so far and no bill covers yet is "running".
  const [mrates, matt] = await Promise.all([soft<any>(() => sb.from("meal_rates").select("*")).then((r) => r.map((x: any) => ({ ...x, price: num(x.price) })) as MealRate[]), soft<any>(() => sb.from("attendance").select("project_id, work_date, breakfast_vendor_id, lunch_vendor_id, dinner_vendor_id").gte("work_date", monthStart).lte("work_date", today))]);
  const mops = await soft<any>(() => sb.from("operator_days").select("project_id, work_date, breakfast_vendor_id, lunch_vendor_id, dinner_vendor_id").eq("status", "present").gte("work_date", monthStart).lte("work_date", today));   // machine operators we feed (2026-12-machines-operators.sql)
  const mtea = await soft<any>(() => sb.from("tea_counts").select("project_id, work_date, vendor_id, cups").gte("work_date", monthStart).lte("work_date", today));   // tea by the cup (2026-11-tea.sql)
  vendors.forEach((v) => {
    const mine = bills.filter((b) => b.vendor_id === v.id); const ap = mine.filter((b) => b.status === "approved");
    mine.filter((b) => b.status !== "approved").forEach((b) => notIncluded.push({ label: `${pname.get(b.project_id ?? v.project_id ?? "") ?? "—"} · ${v.name} · Bill ${b.bill_no || "(no number)"}, ${span(b.bill_from, b.bill_to)} (received, not approved yet)`, amount: num(b.bill_amount) }));
    const items: DueItem[] = ap.map((b) => ({ month: b.bill_from.slice(0, 7), label: `Bill ${b.bill_no || "–"} · ${span(b.bill_from, b.bill_to)}`, total: num(b.approved_amount ?? b.bill_amount), paid: 0, dueOn: payDay(b.bill_from.slice(0, 7)), state: "billed" as const }));
    const paidAll = sumBy(vpays, "vendor_id", v.id); allocate(items, paidAll);
    const periods = mine.map((b) => ({ from: b.bill_from, to: b.bill_to })); let running = 0;
    const mealDay = new Map<string, number>();
    [...(matt as any[]), ...mops].filter((r) => r.project_id === v.project_id && !periods.some((p) => r.work_date >= p.from && r.work_date <= p.to)).forEach((r) => MEALS.forEach((m) => { if (r[m.col] === v.id) { const c = rateFor(mrates, v.id, m.key, r.work_date) ?? 0; running += c; mealDay.set(r.work_date, (mealDay.get(r.work_date) ?? 0) + c); } }));
    (mtea as any[]).filter((t) => t.vendor_id === v.id && !periods.some((p) => t.work_date >= p.from && t.work_date <= p.to)).forEach((t) => { const c = (rateFor(mrates, v.id, "tea", t.work_date) ?? 0) * num(t.cups); running += c; mealDay.set(t.work_date, (mealDay.get(t.work_date) ?? 0) + c); });
    { const r = restOfMonth(mealDay, "of meals and tea"); if (r && v.project_id) monthEnd.push({ pid: v.project_id, key: `food:${v.id}`, category: "food", name: v.name, ...r }); }
    if (running > 0) items.push({ month: thisMonth, label: `Meals${(mtea as any[]).some((t) => t.vendor_id === v.id) ? " and tea" : ""} so far this month, not billed yet`, total: running, paid: 0, dueOn: payDay(thisMonth), state: "running" });
    const billed = items.filter((i) => i.state !== "running"), firstOpen = billed.find((i) => i.total - i.paid > 0.004);
    add(v.project_id, { key: `food:${v.id}`, category: "food", name: v.name, forWhat: ap.length ? `${ap.length} approved bill${ap.length === 1 ? "" : "s"}` : running > 0 ? "This month's meals, not billed yet" : "Paid ahead of any approved bill", total: billed.reduce((s, i) => s + i.total, 0), paid: paidAll, oldestDue: firstOpen?.dueOn ?? null, bank: bankOf("food_vendor", v.id), lines: billed.map((i) => ({ label: i.label, total: i.total, paid: i.paid })), items });
  });

  // Transport: per-trip vehicles bill the trips that showed up; monthly vehicles bill each month that has records; errands are extra. Each month is one amount, due on the 1st to 4th of the next month;
  // the month still running is "running" until it has passed.
  vehicles.forEach((v) => {
    const mine = runsT.filter((r) => r.vehicle_id === v.id); let unpriced = 0; const perMonth = new Map<string, number>(); const addMonth = (m: string, a: number) => perMonth.set(m, (perMonth.get(m) ?? 0) + a);
    if (v.billing === "per_trip") mine.filter((r) => r.status === "showed").forEach((r) => { const pr = tripRate(rates, v.id, r.work_date); if (pr === null) unpriced++; else addMonth(r.work_date.slice(0, 7), pr); });
    else { const first: Record<string, string> = {}; mine.forEach((r) => { const m = r.work_date.slice(0, 7); if (!first[m] || r.work_date < first[m]) first[m] = r.work_date; }); Object.values(first).forEach((d) => { const pr = tripRate(rates, v.id, d); if (pr === null) unpriced++; else addMonth(d.slice(0, 7), pr); }); }
    if (v.project_id && v.active !== false) {
      if (v.billing === "per_trip") { const day = new Map<string, number>(); mine.filter((r) => r.status === "showed" && r.work_date.startsWith(thisMonth)).forEach((r) => day.set(r.work_date, (day.get(r.work_date) ?? 0) + (tripRate(rates, v.id, r.work_date) ?? 0)));
        const r = restOfMonth(day, "of trips"); if (r) monthEnd.push({ pid: v.project_id, key: `transport:${v.id}`, category: "transport", name: v.operator || v.name, ...r }); }
      else if (!mine.some((r) => r.work_date.startsWith(thisMonth)) && mine.some((r) => r.work_date.startsWith(addMonths(thisMonth, -1)))) { const pr = tripRate(rates, v.id, today); if (pr) monthEnd.push({ pid: v.project_id, key: `transport:${v.id}`, category: "transport", name: v.operator || v.name, amount: pr, note: `${v.name}: monthly hire, nothing recorded this month yet` }); }
    }
    const er = errands.filter((e) => e.vehicle_id === v.id); er.forEach((e) => addMonth(String((e as any).work_date).slice(0, 7), num(e.amount)));
    if (unpriced) notIncluded.push({ label: `${pname.get(v.project_id ?? "") ?? "—"} · ${v.name}: ${unpriced} ${v.billing === "monthly" ? "month" : "trip"}${unpriced === 1 ? " has" : "s have"} no price set, so ${unpriced === 1 ? "it is" : "they are"} not in the amount` });
    const items: DueItem[] = [...perMonth.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([m, amt]) => ({ month: m, label: m >= thisMonth ? `${monthName(m)} so far, not billed yet` : `${monthName(m)}${v.billing === "monthly" ? " hire" : " trips"}`, total: amt, paid: 0, dueOn: payDay(m), state: m >= thisMonth ? "running" as const : "billed" as const }));
    const paidAll = sumBy(tpays, "vehicle_id", v.id); allocate(items, paidAll); const billed = items.filter((i) => i.state !== "running"), firstOpen = billed.find((i) => i.total - i.paid > 0.004);
    add(v.project_id, { key: `transport:${v.id}`, category: "transport", name: v.operator || v.name, forWhat: `${v.name} · ${v.billing === "monthly" ? "monthly hire" : "per-trip hire"}${er.length ? ` + ${er.length} errand${er.length === 1 ? "" : "s"}` : ""}`, total: billed.reduce((s, i) => s + i.total, 0), paid: paidAll, oldestDue: firstOpen?.dueOn ?? null, bank: bankOf("vehicle", v.id), lines: billed.map((i) => ({ label: i.label, total: i.total, paid: i.paid })), items });
  });

  // landlords and month adjustments (2026-11-accommodation-landlords.sql): without them, rooms are grouped by the landlord name typed on them and every month is charged in full
  const landlords = await (async () => { try { return await all<Landlord>(() => sb.from("accommodation_landlords").select("id, name")); } catch { return [] as Landlord[]; } })();
  const adjs = await (async () => { try { return (await all<any>(() => sb.from("accommodation_adjustments").select("*"))).map((a) => ({ ...a, amount: num(a.amount) })) as Adjustment[]; } catch { return [] as Adjustment[]; } })();
  const landlordName = new Map(landlords.map((l) => [l.id, l.name]));
  // day rooms' stays (2026-11-accommodation-day-rooms.sql): each closed stay is owed on its last day; one still open is expected up to the month end
  const stays = (await soft<any>(() => sb.from("accommodation_stays").select("*"))).map((x) => ({ ...x, rooms: num(x.rooms), rate_month: num(x.rate_month), amount: x.amount == null ? null : num(x.amount) })) as Stay[];
  // Accommodation: the rent charged for every month billed up to this month (a full month, unless a month was adjusted to a part amount or to nothing); payments are applied to the oldest month first.
  // Rooms of the same landlord on a project are one person to pay, so they are one row, with the landlord's bank details.
  const lords = new Map<string, { pid: string; name: string; id: string; landlordId: string | null; rooms: Room[] }>();
  rooms.forEach((r) => { const lid = (r as Room).landlord_id ?? null; const k = lid ? `${r.project_id}:${lid}` : r.landlord.trim() ? `${r.project_id}:${r.landlord.trim().toLowerCase()}` : `room:${r.id}`;
    const e = lords.get(k) ?? { pid: r.project_id, name: (lid && landlordName.get(lid)) || r.landlord.trim() || r.name, id: r.id, landlordId: lid, rooms: [] }; e.rooms.push(r); lords.set(k, e); });
  lords.forEach((g, k) => {
    const allRooms = g.rooms; g = { ...g, rooms: g.rooms.filter((r) => !isDayRoom(r)) };   // the monthly rooms; day rooms go by their stays, below
    const rid = new Set(g.rooms.map((r) => r.id)); const months = new Set<string>(); g.rooms.forEach((r) => monthsBilled(r, thisMonth).forEach((m) => months.add(m))); rpays.filter((x) => rid.has(x.room_id) && x.for_month && !x.stay_id).forEach((x) => months.add(monthOf(String(x.for_month))));
    // next month's rent of a room whose month is paid at its end (2026-11-accommodation-advance.sql) falls due this month, with it
    const nextM = addMonths(thisMonth, 1); if (g.rooms.some((r) => billedIn(r, nextM) && dueOf(adjs, r.id, nextM).dueOn < `${nextM}-01`)) months.add(nextM);
    // rent is charged a month in advance and falls due on the 1st: each month is one amount, with the payments recorded for that month.
    // Rooms whose landlord agreed to be paid at the month end are their own line in that month, due on that day. A later month counts only when it is due now or was paid ahead.
    const items: DueItem[] = [...months].sort().flatMap((m) => { const byDue = new Map<string, Room[]>(); g.rooms.forEach((r) => { const d = dueOf(adjs, r.id, m); if (m > thisMonth && !d.agreed && !rpays.some((x) => x.room_id === r.id && x.for_month && monthOf(String(x.for_month)) === m)) return; byDue.set(d.dueOn, [...(byDue.get(d.dueOn) ?? []), r]); });
      return [...byDue.entries()].map(([dueOn, rs]) => { const ids = new Set(rs.map((r) => r.id)); return { month: m, label: `Rent ${monthName(m)}${dueOn.endsWith("-01") ? "" : ` · ${rs.map((r) => r.name).join(", ")}, paid at the month end`}`, total: rs.reduce((s, r) => s + chargeOf(r, rents, adjs, m), 0), paid: rpays.filter((x) => ids.has(x.room_id) && x.for_month && monthOf(String(x.for_month)) === m).reduce((s, x) => s + num(x.amount), 0), dueOn, state: "billed" as const }; }); })
      .filter((i) => i.total > 0 || i.paid > 0).sort((x, y) => x.dueOn.localeCompare(y.dueOn) || x.month.localeCompare(y.month));
    // day rooms: each stay that has ended is its own line, due on its last day (paid with this landlord's rent); one still in use is expected to the month end
    const dayRooms = allRooms.filter(isDayRoom); let stayPaid = 0;
    stays.filter((st) => dayRooms.some((r) => r.id === st.room_id)).forEach((st) => {
      const r = dayRooms.find((x) => x.id === st.room_id)!;
      if (!st.to_date) { const so = stayAmount(st, today), full = stayAmount(st, monthEndDay); monthEnd.push({ pid: g.pid, key: k.startsWith("room:") ? k : `landlord:${k}`, category: "accommodation", name: g.name, amount: Math.round(full - so), note: `${r.name}: in use since ${dshort(st.from_date)} (${st.rooms} room${st.rooms === 1 ? "" : "s"}), ${inr0(so)} so far; taken as staying to ${dshort(monthEndDay)}` });
        if (so > 0.004) items.push({ month: thisMonth, label: `${r.name} · in use since ${dshort(st.from_date)} · ${st.rooms} × ${stayDays(st, today)} days so far`, total: Math.round(so * 100) / 100, paid: 0, dueOn: null, state: "running" });
        return; }
      const total = stayAmount(st, today), paid = rpays.filter((x) => x.stay_id === st.id).reduce((t, x) => t + num(x.amount), 0); stayPaid += paid;
      items.push({ month: monthOf(st.to_date), label: `${r.name} · stay ${span(st.from_date, st.to_date)} · ${st.rooms} × ${stayDays(st, today)} days`, total, paid: Math.min(paid, total), dueOn: st.to_date, state: "billed" });
    });
    items.sort((x, y) => (x.dueOn ?? "9999").localeCompare(y.dueOn ?? "9999") || x.month.localeCompare(y.month));
    const billedItems = items.filter((i) => i.state !== "running");
    const paidAll = g.rooms.reduce((s, r) => s + sumBy(rpays, "room_id", r.id), 0) + stayPaid, total = billedItems.reduce((s, i) => s + i.total, 0), firstOpen = billedItems.find((i) => i.total - i.paid > 0.004);
    const lines = g.rooms.map((r) => ({ label: `${r.name}`, total: monthsBilled(r, thisMonth).reduce((s, m) => s + chargeOf(r, rents, adjs, m), 0), paid: Math.min(sumBy(rpays, "room_id", r.id), monthsBilled(r, thisMonth).reduce((s, m) => s + chargeOf(r, rents, adjs, m), 0)) }));
    { const nx = g.rooms.filter((r) => billedIn(r, nextM) && !dueOf(adjs, r.id, nextM).agreed).map((r) => ({ r, left: Math.max(0, chargeOf(r, rents, adjs, nextM) - rpays.filter((x) => x.room_id === r.id && x.for_month && monthOf(String(x.for_month)) === nextM).reduce((s, x) => s + num(x.amount), 0)) })).filter((x) => x.left > 0);
      if (nx.length) monthEnd.push({ pid: g.pid, key: k.startsWith("room:") ? k : `landlord:${k}`, category: "accommodation", name: g.name, amount: nx.reduce((s, x) => s + x.left, 0), note: `${monthName(nextM)} rent, due on the 1st (paid in advance): ${nx.map((x) => x.r.name).join(", ")}` }); }
    const b = (g.landlordId ? bankOf("landlord", g.landlordId) : null) ?? g.rooms.map((r) => bankOf("room", r.id)).find(Boolean) ?? null; const nMonths = g.rooms.reduce((n, r) => n + monthsBilled(r, thisMonth).length, 0);
    add(g.pid, { key: k.startsWith("room:") ? k : `landlord:${k}`, category: "accommodation", name: g.name, forWhat: (g.rooms.length === 0 ? "Rooms by the day" : g.rooms.length === 1 ? `${g.rooms[0].name} · rent, ${nMonths} month${nMonths === 1 ? "" : "s"} billed` : `${g.rooms.length} rooms · rent`) + (g.rooms.length && dayRooms.length ? " + rooms by the day" : ""), total, paid: paidAll, oldestDue: firstOpen?.dueOn ?? null, bank: b, lines: g.rooms.length > 1 ? lines : undefined, items });
  });

  // Gas and hired equipment: approved site bills only; payments are applied to the oldest bill first. Not created until the consumables migration is run: then there is simply nothing here.
  // people whose salary goes into another employee's account (the column exists once 2026-11-pay-to-account.sql is run)
  const linked = await soft<{ id: string; pay_to_employee_id: string }>(() => sb.from("employees").select("id, pay_to_employee_id").not("pay_to_employee_id", "is", null));
  const linkTargets = linked.length ? await soft<any>(() => sb.from("employees").select("id, full_name, bank_name, bank_branch, account_no, ifsc").in("id", [...new Set(linked.map((x) => x.pay_to_employee_id))])) : [];
  const linkPool = [...linked.map((x) => ({ id: x.id, full_name: "", pay_to_employee_id: x.pay_to_employee_id })), ...linkTargets];
  const [gvendors, sbills, spayments, gterms] = await Promise.all([
    soft<{ id: string; name: string; kind: string }>(() => sb.from("gas_vendors").select("id, name, kind")),
    soft<any>(() => sb.from("site_bills").select("id, kind, vendor_id, project_id, bill_no, bill_date, period_from, period_to, bill_amount, approved_amount, status").is("voided_at", null).order("bill_date")),
    soft<{ vendor_id: string; project_id: string; kind: string; amount: number }>(() => sb.from("site_payments").select("vendor_id, project_id, kind, amount").is("voided_at", null)),
    soft<any>(() => sb.from("gas_terms").select("*")),
  ]);
  // what this month has delivered or logged and no bill covers yet ("running")
  const [gmoves, gorders, gpricing, grates, gprods, elogs, eitems, erates] = await Promise.all([
    soft<any>(() => sb.from("gas_movements").select("*").gte("moved_on", monthStart).is("voided_at", null)),
    soft<any>(() => sb.from("gas_orders").select("id, gas_order_lines(id, product_id, qty)")), soft<any>(() => sb.from("gas_order_pricing").select("line_id, rate, gst_pct")), soft<any>(() => sb.from("gas_rates").select("product_id, rate, gst_pct, valid_from")),
    soft<any>(() => sb.from("gas_products").select("id, vendor_id, name, deposit_per_cylinder")),
    soft<any>(() => sb.from("equipment_logs").select("project_id, vendor_id, item_id, work_date, start_at, end_at, voided_at, verified_at").gte("work_date", monthStart).is("voided_at", null)), soft<any>(() => sb.from("equipment_items").select("id, vendor_id")), soft<any>(() => sb.from("equipment_rates").select("*")),
  ]);
  const gtermsN: GTerms[] = gterms.map((t: any) => ({ vendor_id: t.vendor_id, loss_charge_per_cylinder: num(t.loss_charge_per_cylinder), damage_charge_per_cylinder: num(t.damage_charge_per_cylinder), charges_gst_pct: num(t.charges_gst_pct), transport_per_trip: num(t.transport_per_trip), transport_gst_pct: num(t.transport_gst_pct) }));
  // gas is owed run by run (2026-11-gas-runs.sql): each run at its vendor invoice once attached, until then at what it should cost
  const [gAll, gDocs] = await Promise.all([soft<any>(() => sb.from("gas_movements").select("*").is("voided_at", null)), soft<any>(() => sb.from("gas_runs").select("run_ref, invoice_no, invoice_date, invoice_amount"))]);
  const gPrice = { orders: gorders as GOrder[], pricing: gpricing.map((x: any) => ({ ...x, rate: num(x.rate), gst_pct: num(x.gst_pct) })) as GPricing[], rates: grates.map((x: any) => ({ ...x, rate: num(x.rate), gst_pct: num(x.gst_pct) })) as GRate[], products: gprods.map((p: any) => ({ ...p, deposit_per_cylinder: num(p.deposit_per_cylinder) })) as GProduct[], terms: gtermsN };
  const gRuns = groupRuns(gAll as GRunMove[]); const gDoc = new Map<string, any>(gDocs.map((d: any) => [d.run_ref, d]));
  const eqRates: EqRate[] = erates.map((r: any) => ({ item_id: r.item_id, unit: r.unit, rate: num(r.rate), min_hours: num(r.min_hours), round_minutes: num(r.round_minutes), overtime_after_hours: r.overtime_after_hours === null ? null : num(r.overtime_after_hours), overtime_rate: r.overtime_rate === null ? null : num(r.overtime_rate), gst_pct: num(r.gst_pct), valid_from: r.valid_from }));
  // rented items: what this month's rent comes to for the days no bill covers yet (2026-11-rentals-vendor.sql), like meals
  const rbook = await loadRentalBook(sb, { since: monthStart });
  const rentRunning = (vid: string, pid: string, periods: { from: string; to: string }[], upto = today): number => {
    const mine = rbook.rentals.filter((r) => r.vendor_id === vid && r.project_id === pid); if (!mine.length) return 0;
    return uncovered(monthStart, upto, periods.filter((p) => p.to >= monthStart && p.from <= today)).reduce((t, [from, to]) => t + mine.reduce((s, r) => s + rentFor(r, r.items, r.rates, r.terms, from, to).total, 0), 0);
  };
  const runningFor = (vid: string, pid: string, kind: string, periods: { from: string; to: string }[]): number => {
    const ranges = uncovered(monthStart, today, periods.filter((p) => p.to >= monthStart && p.from <= today)); let total = 0;
    ranges.forEach(([from, to]) => {
      { const t = chargeFor(elogs.filter((l: any) => l.project_id === pid && l.vendor_id === vid) as EqLog[], eqRates, new Set(eitems.filter((i: any) => i.vendor_id === vid).map((i: any) => i.id)), from, to); total += t.amount + t.gst; }
    });
    return total;
  };
  const gdue = (vid: string, billDate: string) => { const t = gterms.find((x: any) => x.vendor_id === vid); if (!t) return billDate; const [y, m, d] = billDate.split("-").map(Number); const first = d <= 15; const mm = first ? m : m + 1; const yy = mm > 12 ? y + 1 : y; const day = first ? t.due_day_first_half : t.due_day_second_half; return `${yy}-${String(mm > 12 ? 1 : mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`; };
  const sv = new Map<string, any[]>(); sbills.forEach((b) => { const k = `${b.vendor_id}|${b.project_id}|${b.kind}`; (sv.get(k) ?? sv.set(k, []).get(k)!).push(b); });
  const spaid = new Map<string, number>(); spayments.forEach((p) => { const k = `${p.vendor_id}|${p.project_id}|${p.kind}`; spaid.set(k, (spaid.get(k) ?? 0) + num(p.amount)); });
  // gas: one item per run, oldest first; payments go to the oldest invoiced run first
  new Set([...gRuns.map((r) => `${r.vendor_id}|${(r.live[0] as any).project_id}|gas`), ...[...spaid.keys()].filter((k) => k.endsWith("|gas"))]).forEach((k) => {
    const [vid, pid] = k.split("|"); const v = gvendors.find((x) => x.id === vid);
    const rs = gRuns.filter((r) => r.vendor_id === vid && (r.live[0] as any).project_id === pid).reverse();
    const items: DueItem[] = rs.map((r) => { const d = gDoc.get(r.ref); const exp = runCharge(r, gPrice).total; const inv = d?.invoice_amount != null ? num(d.invoice_amount) : null;
      return { month: r.date.slice(0, 7), label: `Run ${r.date}${r.challan ? ` · challan ${r.challan}` : ""}${inv != null ? ` · invoice ${d.invoice_no || ""}` : " · expected, invoice not attached"}`, total: inv ?? exp, paid: 0, dueOn: gdue(vid, d?.invoice_date ?? r.date), state: inv != null ? "billed" as const : "running" as const }; });
    { const day = new Map<string, number>(); rs.filter((r) => r.date.startsWith(thisMonth) && r.date <= today).forEach((r) => { const dd = gDoc.get(r.ref); day.set(r.date, (day.get(r.date) ?? 0) + (dd?.invoice_amount != null ? num(dd.invoice_amount) : runCharge(r, gPrice).total)); });
      const first = rs.map((r) => r.date).sort()[0]; const x = first ? restAvg(day, first, "of deliveries") : null; if (x) monthEnd.push({ pid, key: k.startsWith("gas:") ? k : `gas:${vid}:${pid}`, category: "gas", name: v?.name ?? "Vendor", ...x }); }
    const billed = items.filter((i) => i.state === "billed"), paidAll = spaid.get(k) ?? 0; allocate(billed, paidAll);
    const firstOpen = billed.find((i) => i.total - i.paid > 0.004), expected = items.filter((i) => i.state === "running");
    add(pid, { key: `gas:${vid}:${pid}`, category: "gas", name: v?.name ?? "Vendor", forWhat: `${rs.length} run${rs.length === 1 ? "" : "s"}${expected.length ? `, ${expected.length} without an invoice yet` : ""}`, total: billed.reduce((s, i) => s + i.total, 0), paid: paidAll, oldestDue: firstOpen?.dueOn ?? null, bank: bankOf("gas_vendor", vid), lines: billed.map((i) => ({ label: i.label, total: i.total, paid: i.paid })), items: [...billed, ...expected] });
  });
  // purchases on credit (2026-11-purchases-credit.sql): each bill "To pay" is owed to its vendor, due at the end of the bill's month; payments name the bills they pay
  {
    const [pbills, plines, pvend] = await Promise.all([
      soft<any>(() => sb.from("inventory_bills").select("id, project_id, vendor_id, bill_no, bill_date, bill_total").eq("status", "recorded").eq("pay_status", "to_pay").is("voided_at", null).gt("bill_total", 0).not("vendor_id", "is", null).order("bill_date")),
      soft<any>(() => sb.from("purchase_payment_bills").select("bill_id, amount, purchase_payments!inner(voided_at)").is("purchase_payments.voided_at", null)),
      soft<any>(() => sb.from("purchase_vendors").select("id, name")),
    ]);
    const paidOf = new Map<string, number>(); plines.forEach((l: any) => paidOf.set(l.bill_id, (paidOf.get(l.bill_id) ?? 0) + num(l.amount)));
    const groups = new Map<string, any[]>(); pbills.forEach((b: any) => { const k = `${b.vendor_id}|${b.project_id}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(b); });
    groups.forEach((bs, k) => {
      const [vid, pid] = k.split("|"); const v = pvend.find((x: any) => x.id === vid); const endOf = (d: string) => { const [y, m] = d.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
      const items: DueItem[] = bs.map((b: any) => ({ month: String(b.bill_date).slice(0, 7), label: `Bill ${b.bill_no || "–"} · ${span(b.bill_date, b.bill_date)}`, total: num(b.bill_total), paid: Math.min(num(b.bill_total), paidOf.get(b.id) ?? 0), dueOn: endOf(String(b.bill_date)), state: "billed" as const }));
      const firstOpen = items.find((i) => i.total - i.paid > 0.004);
      add(pid, { key: `purchases:${vid}:${pid}`, category: "purchases", name: v?.name ?? "Vendor", forWhat: `${items.length} bill${items.length === 1 ? "" : "s"} on credit`, total: items.reduce((s, i) => s + i.total, 0), paid: items.reduce((s, i) => s + i.paid, 0), oldestDue: firstOpen?.dueOn ?? null, bank: bankOf("purchase_vendor", vid), lines: items.map((i) => ({ label: i.label, total: i.total, paid: i.paid })), items });
    });
  }
  // hired equipment: approved site bills; payments go to the oldest bill first; what is logged and not billed yet is shown apart
  new Set([...[...sv.keys()].filter((k) => k.endsWith("|equipment")), ...[...spaid.keys()].filter((k) => k.endsWith("|equipment")), ...elogs.map((l: any) => `${l.vendor_id}|${l.project_id}|equipment`), ...rbook.rentals.map((r) => `${r.vendor_id}|${r.project_id}|equipment`)]).forEach((k) => { const [vid, pid, kind] = k.split("|"); const v = gvendors.find((x) => x.id === vid); const mine = sv.get(k) ?? []; const ap = mine.filter((b) => b.status === "approved");
    mine.filter((b) => b.status !== "approved").forEach((b) => notIncluded.push({ label: `${pname.get(pid) ?? "—"} · ${v?.name ?? "Vendor"} · Bill ${b.bill_no || "(no number)"}, ${span(b.period_from, b.period_to)} (received, not approved yet)`, amount: num(b.bill_amount) }));
    const items: DueItem[] = ap.map((b) => ({ month: String(b.period_from).slice(0, 7), label: `Bill ${b.bill_no || "–"} · ${span(b.period_from, b.period_to)}`, total: num(b.approved_amount ?? b.bill_amount), paid: 0, dueOn: kind === "gas" ? gdue(vid, b.bill_date) : b.bill_date, state: "billed" as const }));
    const paidAll = spaid.get(k) ?? 0; allocate(items, paidAll);
    const periods = mine.map((b) => ({ from: b.period_from, to: b.period_to })); const hours = runningFor(vid, pid, kind, periods); const rent = kind === "equipment" ? rentRunning(vid, pid, periods) : 0; const running = hours + rent;
    if (hours > 0.004) items.push({ month: thisMonth, label: kind === "gas" ? "Delivered this month, not billed yet" : "Hours logged this month, not billed yet", total: Math.round(hours * 100) / 100, paid: 0, dueOn: null, state: "running" });
    if (kind === "equipment") {   // hours: the average a day this month (from the first day logged, for a vendor with no bills before this month)
      const logs = elogs.filter((l: any) => l.project_id === pid && l.vendor_id === vid) as EqLog[]; const its = new Set(eitems.filter((i: any) => i.vendor_id === vid).map((i: any) => i.id)); const day = new Map<string, number>();
      if (logs.length) for (let d = monthStart; d <= today; d = addDays(d, 1)) { const t = chargeFor(logs, eqRates, its, d, d); if (t.amount + t.gst > 0) day.set(d, t.amount + t.gst); }
      const firstLog = [...day.keys()].sort()[0]; const older = mine.some((b) => String(b.period_from) < monthStart);
      const x = firstLog ? restAvg(day, older ? monthStart : firstLog, "of hours logged") : null; if (x) monthEnd.push({ pid, key: `${kind}:${vid}:${pid}`, category: "equipment", name: v?.name ?? "Vendor", ...x });
    }
    if (kind === "equipment" && today < monthEndDay) { const more = rentRunning(vid, pid, periods, monthEndDay) - rent; if (more > 0.5) monthEnd.push({ pid, key: `${kind}:${vid}:${pid}`, category: "equipment", name: v?.name ?? "Vendor", amount: Math.round(more), note: `rented items still on site, ${dshort(addDays(today, 1))}–${dshort(monthEndDay)}` }); }
    if (rent > 0.004) items.push({ month: thisMonth, label: "Rent this month, not billed yet", total: Math.round(rent * 100) / 100, paid: 0, dueOn: null, state: "running" });
    const billed = items.filter((i) => i.state !== "running"), firstOpen = billed.find((i) => i.total - i.paid > 0.004);
    add(pid, { key: `${kind}:${vid}:${pid}`, category: kind === "gas" ? "gas" : "equipment", name: v?.name ?? "Vendor", forWhat: ap.length ? `${ap.length} approved bill${ap.length === 1 ? "" : "s"}` : running > 0.004 ? "Not billed yet" : "Paid ahead of any approved bill", total: billed.reduce((s, i) => s + i.total, 0), paid: paidAll, oldestDue: firstOpen?.dueOn ?? null, bank: bankOf(kind === "gas" ? "gas_vendor" : "equipment_vendor", vid), lines: billed.map((i) => ({ label: i.label, total: i.total, paid: i.paid })), items }); });

  // Salaries: one row per person for the months not yet fully paid. A payroll that is still a draft is included but marked draft (its amounts can change until it is approved).
  // A salary on hold is not due, so it is listed as not included.
  const runOf = new Map(pruns.map((r) => [r.id, r])); const paidOn = new Map<string, number>(); ppays.forEach((p) => paidOn.set(p.line_id, (paidOn.get(p.line_id) ?? 0) + num(p.amount)));
  const person = new Map<string, { pid: string; sn: any; mode: string; total: number; paid: number; months: string[]; draft: boolean; items: DueItem[] }>();
  plines.filter((l) => runOf.has(l.run_id) && num(l.net) > 0).forEach((l) => {
    const run = runOf.get(l.run_id)!, ym = String(run.pay_month).slice(0, 7), paid = paidOn.get(l.id) ?? 0, net = num(l.net); if (paid >= net) return;
    if (l.held) { notIncluded.push({ label: `${pname.get(l.project_id) ?? "—"} · ${l.snapshot?.name ?? "Employee"}: salary ${monthName(ym)} is on hold`, amount: net - paid }); return; }
    const k = `${l.employee_id}:${l.project_id}`; const e = person.get(k) ?? { pid: l.project_id, sn: l.snapshot ?? {}, mode: l.pay_mode, total: 0, paid: 0, months: [] as string[], draft: false, items: [] as DueItem[] }; e.total += net; e.paid += paid; e.months.push(ym); if (run.status !== "approved") e.draft = true; e.items.push({ month: ym, label: `Salary ${monthName(ym)}`, total: net, paid, dueOn: creditWindow(ym).to, state: run.status === "approved" ? "billed" : "draft" }); person.set(k, e);
  });
  person.forEach((e, k) => { const ms = e.months.sort(), sn = e.sn; const via = e.mode === "bank" ? bankFor(k.split(":")[0], sn, linkPool as any) : null; const acct = via && via.via ? via : null;
    const bank: Bank | null = e.mode === "upi" ? (sn.upi_id ? { upi: sn.upi_id } : null) : e.mode === "bank" ? (acct ? (acct.account ? { holder: acct.holder, bank: acct.bank, branch: acct.branch, accountNo: acct.account, ifsc: acct.ifsc } : null) : sn.account_no ? { bank: sn.bank_name, accountNo: sn.account_no, ifsc: sn.ifsc } : null) : null;
    add(e.pid, { key: `salary:${k}`, category: "salary", name: sn.name ?? "Employee", forWhat: `Salary ${ms.map((m) => monthName(m).replace(/ \d{4}$/, "")).join(", ")}${sn.designation ? ` · ${sn.designation}` : ""}${acct ? ` · paid into ${acct.via}'s account` : ""}`, total: e.total, paid: e.paid, oldestDue: creditWindow(ms[0]).to, draft: e.draft, items: e.items, bank, mode: e.mode === "cash" ? "cash" : e.mode === "upi" ? "upi" : "bank" }); });

  // PF, ESI and Professional Tax for approved payroll months, against what has been remitted.
  const KIND = { pf: "Provident fund (EPFO)", esi: "ESI (ESIC)", pt: "Professional tax" } as const;
  const stat = new Map<string, { total: number; paid: number; months: string[]; oldest: string | null; items: DueItem[] }>();
  const ptco = await soft<{ project_id: string; pay_month: string; amount: number }>(() => sb.from("payroll_pt_company").select("project_id, pay_month, amount"));   // PT the company pays itself (2026-12-pt-company.sql)
  const ptCompanyOf = (pid: string, ym: string) => ptco.filter((x) => x.project_id === pid && String(x.pay_month).slice(0, 7) === ym).reduce((s, x) => s + num(x.amount), 0);
  pruns.filter((r) => r.status === "approved").forEach((run) => { const ym = String(run.pay_month).slice(0, 7); const t = statutoryTotals(plines.filter((l) => l.run_id === run.id), ptCompanyOf(run.project_id, ym), ym);
    (["pf", "esi", "pt"] as const).forEach((k) => { const total = t[k]; if (total <= 0) return; const paid = spays.filter((s) => s.project_id === run.project_id && String(s.pay_month).slice(0, 7) === ym && s.kind === k).reduce((s, x) => s + num(x.amount), 0);
      if (paid >= total) return; const key = `${run.project_id}:${k}`; const e = stat.get(key) ?? { total: 0, paid: 0, months: [], oldest: null, items: [] as DueItem[] }; e.total += total; e.paid += Math.min(paid, total); e.months.push(ym); const due = statDue(ym, k); e.items.push({ month: ym, label: `${KIND[k]} ${monthName(ym)}`, total, paid: Math.min(paid, total), dueOn: due, state: "billed" }); if (!e.oldest || due < e.oldest) e.oldest = due; stat.set(key, e); }); });
  stat.forEach((e, key) => { const [pid, k] = key.split(":") as [string, keyof typeof KIND]; add(pid, { key: `statutory:${key}`, category: "statutory", name: KIND[k], forWhat: `${e.months.sort().map((m) => monthName(m).replace(/ \d{4}$/, "")).join(", ")}: pay on the government portal`, total: e.total, paid: e.paid, oldestDue: e.oldest, mode: "portal", items: e.items }); });

  // Mobilisation: travel a person paid for and is to be reimbursed directly (not with salary), until marked reimbursed (2026-12-mobilisation.sql)
  const mlines = await soft<{ id: string; mobilisation_id: string; kind: string; description: string; amount: number; paid_by: string | null; settle: string | null; reimbursed_on: string | null }>(() => sb.from("mobilisation_lines").select("id, mobilisation_id, kind, description, amount, paid_by, settle, reimbursed_on").eq("settle", "direct").is("reimbursed_on", null));
  if (mlines.length) {
    const mj = await soft<{ id: string; project_id: string; travel_on: string; voided_at: string | null; from_place: string; to_place: string }>(() => sb.from("mobilisations").select("id, project_id, travel_on, voided_at, from_place, to_place").is("voided_at", null));
    const who = [...new Set(mlines.map((l) => l.paid_by).filter(Boolean))] as string[];
    const names = who.length ? await soft<{ id: string; full_name: string }>(() => sb.from("employees").select("id, full_name").in("id", who)) : [];
    const owed = new Map<string, { pid: string; emp: string; items: DueItem[]; total: number }>();
    mlines.forEach((l) => { const j = mj.find((x) => x.id === l.mobilisation_id); if (!j || !l.paid_by) return; const k = `${j.project_id}:${l.paid_by}`; const e = owed.get(k) ?? { pid: j.project_id, emp: l.paid_by, items: [], total: 0 };
      e.items.push({ month: String(j.travel_on).slice(0, 7), label: `Travel ${[j.from_place, j.to_place].filter(Boolean).join(" → ") || ""} (${l.kind === "local" ? "local fare" : l.kind}${l.description ? `, ${l.description}` : ""})`.replace("Travel  (", "Travel ("), total: num(l.amount), paid: 0, dueOn: j.travel_on, state: "billed" }); e.total += num(l.amount); owed.set(k, e); });
    owed.forEach((e, k) => add(e.pid, { key: `mobilisation:${k}`, category: "mobilisation", name: names.find((n) => n.id === e.emp)?.full_name ?? "Employee", forWhat: "Travel they paid for: reimburse, then mark it in Expenses → Mobilisation", total: e.total, paid: 0, oldestDue: e.items.map((i) => i.dueOn!).sort()[0] ?? null, mode: "upi", items: e.items }));
  }

  const out = projects.filter((p) => by.has(p.id)).map((p) => ({ id: p.id, name: p.name, payees: by.get(p.id)! }));
  return { projects: out, notIncluded, monthEnd };
}
