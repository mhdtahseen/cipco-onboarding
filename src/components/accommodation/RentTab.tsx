"use client";
import { Fragment, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { uploadBill } from "@/lib/billUpload";
import { RENT_GRACE_DAY, addMonths, chargeOf, isDayRoom, daysInMonth, lastDay, monthLabel, monthOf, rentByDays, rentFor, type Landlord, type Room } from "@/lib/accommodation";
import { dayLabel, inr, live, pill, rentRows, stayRows, type Acc, type RentRow } from "./shared";
import DayRooms from "./DayRooms";

type Bank = { holder: string; bank: string; branch: string; account_no: string; ifsc: string; upi: string };
type Adj = { roomId: string; mode: "full" | "days" | "custom" | "none"; from: string; to: string; amount: string; reason: string; atEnd: boolean };
// one line of a payment: a room and the month it pays for (a month paid at its end also pays next month's rent, on the same day)
type PayLine = { key: string; room: Room; ym: string; left: number; next: boolean; stay?: { id: string; label: string } };
const lineKey = (roomId: string, ym: string) => `${roomId}|${ym}`;

const copy = async (t: string, done: () => void) => { try { await navigator.clipboard.writeText(t); done(); } catch { /* clipboard unavailable */ } };

// The landlord's bank details, right where the money is sent from, with a copy button for each part.
function BankInfo({ landlord }: { landlord: Landlord }) {
  const [b, setB] = useState<Bank | null | undefined>(undefined); const [c, setC] = useState("");
  useEffect(() => { let on = true; (async () => { const { data } = await supabase().from("payee_bank").select("holder, bank, branch, account_no, ifsc, upi").eq("kind", "landlord").eq("ref_id", landlord.id).maybeSingle(); if (on) setB((data as Bank | null) ?? null); })(); return () => { on = false; }; }, [landlord.id]);
  if (b === undefined) return <div className="text-xs text-slate-400">Loading bank details…</div>;
  if (!b || !(b.account_no || b.upi)) return <div className="text-sm text-amber-800 bg-amber-50 rounded-xl px-3 py-2">No bank details for {landlord.name} yet. Add them under Landlords &amp; rooms, then pay.</div>;
  const item = (k: string, label: string, v: string) => v ? <div key={k} className="flex items-center gap-2 text-sm"><span className="w-20 text-xs text-slate-400">{label}</span><span className="flex-1 min-w-0 break-all tabular-nums">{v}</span><button className="text-xs text-blue-700 underline" onClick={() => copy(v, () => { setC(k); setTimeout(() => setC(""), 1500); })}>{c === k ? "Copied ✓" : "Copy"}</button></div> : null;
  return <div className="rounded-xl bg-slate-50 p-3 space-y-1">{item("h", "Account name", b.holder || landlord.name)}{item("b", "Bank", [b.bank, b.branch].filter(Boolean).join(" · "))}{item("a", "Account no.", b.account_no)}{item("i", "IFSC", b.ifsc)}{item("u", "UPI", b.upi)}</div>;
}

// Rent for a month, by landlord: what is charged, what has been paid and what is still to pay, one Pay button per landlord, and a way to say that a month was charged in part or not at all.
export default function RentTab({ a, openFor }: { a: Acc; openFor?: string }) {
  const [month, setMonth] = useState(a.thisMonth); const [payFor, setPayFor] = useState<string | null>(openFor ?? null); const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [pf, setPf] = useState({ paid_on: a.today, reference: "", note: "" }); const [bill, setBill] = useState<File | null>(null); const [busy, setBusy] = useState(false);
  const [adj, setAdj] = useState<Adj | null>(null); const [open, setOpen] = useState<Set<string>>(new Set());
  const rows = rentRows(a, month); const totals0 = rows.reduce((t, o) => ({ charge: t.charge + o.charge, paid: t.paid + o.paid, left: t.left + o.left }), { charge: 0, paid: 0, left: 0 });
  const groupsKeys = [...a.landlords.map((l) => l.id), "none"]; const rowsOf = (key: string) => rows.filter((o) => (key === "none" ? !o.room.landlord_id : o.room.landlord_id === key) && (o.charge > 0 || o.adj));
  const sb = () => supabase(); useEffect(() => { setAdj(null); }, [month]);
  const next = addMonths(month, 1);
  // what a landlord is paid for this month: each room's rent still to pay, and for a room whose month is paid at its end, next month's rent with it
  const nextWith = (key: string) => rowsOf(key).filter((o) => o.adj?.due_on && o.charge > 0).flatMap((o) => rentRows(a, next, [o.room])).filter((n) => n.left > 0);
  // and the other way round: last month's part month that the landlord agreed to take with this month's rent, while it is still unpaid
  const prev = addMonths(month, -1);
  const prevRows = rentRows(a, prev).filter((o) => o.adj?.due_on && o.charge > 0 && o.left > 0);
  const prevWith = (key: string) => prevRows.filter((o) => (key === "none" ? !o.room.landlord_id : o.room.landlord_id === key));
  const carriedLeft = prevRows.reduce((s, o) => s + o.left, 0);
  // day rooms: their stays, and the ones not paid yet (paid with the landlord's other rent, each due on its last day)
  const roomsOf = (key: string) => a.rooms.filter((r) => (key === "none" ? !r.landlord_id : r.landlord_id === key));
  const dayRoomsOf = (key: string) => roomsOf(key).filter((r) => isDayRoom(r) && (!r.vacated_on || r.vacated_on >= `${month}-01` || a.stays.some((s) => s.room_id === r.id)));
  const staysOf = (key: string) => stayRows(a, roomsOf(key));
  const allStays = stayRows(a); const monthStays = allStays.filter((x) => !x.open && x.month === month);
  const totals = monthStays.reduce((t, x) => ({ charge: t.charge + x.charge, paid: t.paid + Math.min(x.paid, x.charge), left: t.left + x.left }), totals0);   // with the day-room stays that end this month
  const payLines = (key: string): PayLine[] => [...staysOf(key).filter((x) => !x.open && x.left > 0.004).map((x) => ({ key: `stay|${x.stay.id}`, room: x.room, ym: x.month, left: x.left, next: false, stay: { id: x.stay.id, label: `${dayLabel(x.stay.from_date)}–${dayLabel(x.stay.to_date!)} · ${x.stay.rooms} × ${x.days} days` } })),
    ...prevWith(key).map((o) => ({ key: lineKey(o.room.id, prev), room: o.room, ym: prev, left: o.left, next: true })),
    ...rowsOf(key).filter((o) => o.left > 0).map((o) => ({ key: lineKey(o.room.id, month), room: o.room, ym: month, left: o.left, next: false })),
    ...nextWith(key).map((n) => ({ key: lineKey(n.room.id, next), room: n.room, ym: next, left: n.left, next: true }))];
  const startPay = (key: string) => { setPayFor(key); setPf({ paid_on: a.today, reference: "", note: "" }); setBill(null); setAmounts(Object.fromEntries(payLines(key).map((p) => [p.key, String(p.left)]))); setAdj(null); };
  useEffect(() => { if (openFor) startPay(openFor); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [openFor]);

  async function recordPay() {
    const lines = Object.entries(amounts).map(([k, v]) => { if (k.startsWith("stay|")) { const st = a.stays.find((x) => x.id === k.slice(5)); return { room_id: st?.room_id ?? "", ym: (st?.to_date ?? month).slice(0, 7), amount: parseFloat(v), stay_id: st?.id ?? null }; } const [room_id, ym] = k.split("|"); return { room_id, ym: ym || month, amount: parseFloat(v), stay_id: null as string | null }; }).filter((l) => l.amount > 0 && l.room_id); if (!lines.length) { a.fail("Enter an amount for at least one room."); return; } setBusy(true);
    let bill_path: string | undefined; if (bill) { const u = await uploadBill(bill, a.pid); if ("error" in u) { a.fail(u.error); setBusy(false); return; } bill_path = u.path; }
    const batch = crypto.randomUUID(); const { error } = await sb().from("accommodation_payments").insert(lines.map((l) => ({ batch_id: batch, room_id: l.room_id, for_month: `${l.ym}-01`, ...(l.stay_id ? { stay_id: l.stay_id } : {}), amount: l.amount, paid_on: pf.paid_on, reference: pf.reference.trim(), note: pf.note.trim(), ...(bill_path ? { bill_path } : {}) }))); setBusy(false);
    if (error) { a.fail(error.message); return; } a.note(`One payment of ₹${inr(lines.reduce((s, l) => s + l.amount, 0))} recorded for ${new Set(lines.map((l) => l.room_id)).size} room${new Set(lines.map((l) => l.room_id)).size > 1 ? "s" : ""} and posted to the project's Accommodation expenses ✓`); setPayFor(null); setAmounts({}); await a.reload();
  }
  const startAdjust = (o: RentRow) => { const full = rentFor(a.rents, o.room.id, month); setAdj({ roomId: o.room.id, mode: !o.adj ? "full" : o.adj.amount === 0 ? "none" : o.adj.amount === full ? "full" : "custom", from: "1", to: String(daysInMonth(month)), amount: o.adj ? String(o.adj.amount) : String(full), reason: o.adj?.reason ?? "", atEnd: !!o.adj?.due_on }); setPayFor(null); };
  async function saveAdjust(o: RentRow) {
    if (!adj) return; const full = rentFor(a.rents, o.room.id, month); const fromD = parseInt(adj.from) || 1, toD = parseInt(adj.to) || daysInMonth(month);
    const amount = adj.mode === "full" ? full : adj.mode === "none" ? 0 : adj.mode === "days" ? rentByDays(full, month, fromD, toD) : parseFloat(adj.amount);
    if (!(amount >= 0)) { a.fail("Enter the amount charged."); return; }
    const atEnd = adj.atEnd && adj.mode !== "none", plain = adj.mode === "full" && !atEnd;
    const reason = adj.reason.trim() || [adj.mode === "none" ? "Not charged" : adj.mode === "days" ? `Charged for days ${fromD}–${toD}` : "", atEnd ? `paid on ${dayLabel(lastDay(month))} with ${monthLabel(next)} rent` : ""].filter(Boolean).join(", ");
    const ok = plain && !o.adj ? true : await a.run(plain ? sb().from("accommodation_adjustments").delete().eq("room_id", o.room.id).eq("for_month", `${month}-01`) : sb().from("accommodation_adjustments").upsert({ room_id: o.room.id, for_month: `${month}-01`, amount, reason, due_on: atEnd ? lastDay(month) : null }, { onConflict: "room_id,for_month" }),
      (plain ? `${o.room.name}: full rent for ${monthLabel(month)} ✓` : `${o.room.name}: ${monthLabel(month)} is charged ₹${inr(amount)} ✓`) + (atEnd ? ` Due ${dayLabel(lastDay(month))}, with ${monthLabel(next)} rent.` : ""));
    if (ok) { setAdj(null); if (o.paid > amount && amount >= 0) a.note(`${o.room.name}: ₹${inr(o.paid)} was already paid for ${monthLabel(month)}, which is more than the ₹${inr(amount)} now charged. Check the payments.`); }
  }
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const statement = (key: string, rooms: Room[]) => {
    if (!rooms.length) return null; const first = rooms.reduce((m, r) => (monthOf(r.rented_from) < m ? monthOf(r.rented_from) : m), a.thisMonth); const months: string[] = []; for (let m = first; m <= addMonths(a.thisMonth, 1) && months.length < 120; m = addMonths(m, 1)) months.push(m);
    let run = 0; const lines = months.map((m) => { const due = rooms.reduce((s, r) => s + chargeOf(r, a.rents, a.adjs, m), 0) + stayRows(a, rooms).filter((x) => !x.open && x.month === m).reduce((s, x) => s + x.charge, 0); const paid = a.pays.filter((x) => live(x) && rooms.some((r) => r.id === x.room_id) && x.for_month && monthOf(x.for_month) === m).reduce((s, x) => s + x.amount, 0); run += due - paid; const notes = rooms.map((r) => a.adjs.find((x) => x.room_id === r.id && monthOf(x.for_month) === m)).filter(Boolean).map((x) => `${rooms.find((r) => r.id === x!.room_id)?.name}: ${x!.reason || `₹${inr(x!.amount)}`}`).concat(stayRows(a, rooms).filter((x) => !x.open && x.month === m).map((x) => `${x.room.name}: ${dayLabel(x.stay.from_date)}–${dayLabel(x.stay.to_date!)}, ${x.stay.rooms} × ${x.days} days`)); return { m, due, paid, run, notes, advance: m > a.thisMonth }; }).filter((l) => l.due || l.paid);
    return <div className="rounded-xl border border-slate-200 p-3 space-y-1"><div className="text-sm font-medium">Statement</div><div className="overflow-x-auto"><table className="w-full text-sm min-w-[28rem]"><thead className="text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="text-left py-1">Month</th><th className="text-right">Rent charged</th><th className="text-right">Paid</th><th className="text-right">Balance</th><th className="text-left pl-3">Note</th></tr></thead>
      <tbody className="divide-y divide-slate-100">{lines.map((l) => <tr key={l.m} className={l.advance ? "text-slate-400" : ""}><td className="py-1.5">{monthLabel(l.m)}{l.advance && <span className="text-[11px]"> (advance)</span>}</td><td className="text-right tabular-nums">₹{inr(l.due)}</td><td className="text-right tabular-nums">₹{inr(l.paid)}</td><td className={`text-right tabular-nums ${l.run > 0 && !l.advance ? "text-rose-700 font-medium" : ""}`}>{l.run > 0 ? `₹${inr(l.run)} owed` : l.run < 0 ? `₹${inr(-l.run)} ahead` : "Clear"}</td><td className="pl-3 text-xs text-slate-500">{l.notes.join("; ")}</td></tr>)}</tbody></table></div>
      <p className="text-[11px] text-slate-400">Rent is due on the 1st of each month and late after the {RENT_GRACE_DAY}th. The balance after a month is what is owed once that month's rent and payments are counted. Mostly verbal arrangements: a month can be charged in part or not at all (see Adjust).</p></div>;
  };

  return (
    <div className="space-y-4">
      <section className="card space-y-3"><div className="flex flex-wrap items-center gap-2"><h2 className="font-medium">Rent for</h2>
        <button className="btn btn-sm" onClick={() => setMonth(addMonths(month, -1))} aria-label="Previous month">‹</button><input type="month" className="inp !w-40" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" /><button className="btn btn-sm" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month">›</button>
        {month !== a.thisMonth && <button className="text-xs text-blue-700 underline" onClick={() => setMonth(a.thisMonth)}>this month</button>}
        <div className="sm:ml-auto grid grid-cols-2 sm:grid-cols-3 gap-2 text-center text-sm w-full sm:w-auto">{[["Charged", totals.charge, ""], ["Paid", totals.paid, ""], ["Still to pay", totals.left + carriedLeft, totals.left + carriedLeft > 0 ? "text-amber-800" : "text-emerald-700"]].map(([l, v, t]) => <div key={l as string} className="rounded-xl bg-slate-50 px-3 py-1.5"><div className="text-[11px] text-slate-400">{l}</div><div className={`font-medium tabular-nums ${t}`}>₹{inr(v as number)}</div></div>)}</div></div>
        {carriedLeft > 0 && <p className="text-xs text-sky-800" data-carried>Still to pay includes ₹{inr(carriedLeft)} for part of {monthLabel(prev)} ({prevRows.map((o) => `${o.room.name} ₹${inr(o.left)}`).join(", ")}), paid with {monthLabel(month)} rent.</p>}
        <p className="text-xs text-slate-400">Rent is paid a month in advance: due on the 1st, late after the 5th. Pay a landlord once for all their rooms. If a room was charged only part of a month, or nothing, use <b>Adjust</b> on its row. A room taken mid-month can be paid at the month end, together with next month's rent, if the landlord agrees (Adjust, or when adding the room).</p></section>

      {groupsKeys.map((key) => { const rr = rowsOf(key); const dr = dayRoomsOf(key); if (!rr.length && !dr.length) return null; const l = a.landlords.find((x) => x.id === key); const name = l?.name ?? "No landlord set"; const withPrev = prevWith(key); const prevLeft = withPrev.reduce((s, o) => s + o.left, 0); const sr = staysOf(key); const stayLeft = sr.filter((x) => !x.open).reduce((s, x) => s + x.left, 0); const left = rr.reduce((s, o) => s + o.left, 0) + prevLeft + stayLeft; const withNext = nextWith(key); const nextLeft = withNext.reduce((s, n) => s + n.left, 0); const rooms = a.rooms.filter((r) => (key === "none" ? !r.landlord_id : r.landlord_id === key)); const paying = payFor === key; return (
        <section key={key} className="card space-y-3" data-landlord={name}>
          <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{name}</h3>{l && !a.hasBank[l.id] && <span className="text-[11px] text-amber-700">no bank details</span>}<span className="text-sm text-slate-500">{left > 0 ? <>₹{inr(left)} still to pay{stayLeft > 0 && <span className="text-violet-800"> (incl. ₹{inr(stayLeft)} for day-room stays)</span>}{prevLeft > 0 && <span className="text-sky-700"> (incl. ₹{inr(prevLeft)} for part of {monthLabel(prev)}: {withPrev.map((o) => o.room.name).join(", ")})</span>}</> : <span className="text-emerald-700">nothing to pay for {monthLabel(month)}</span>}{nextLeft > 0 && <> · <span className="text-sky-700">+ ₹{inr(nextLeft)} {monthLabel(next)} rent, paid with it on {dayLabel(withNext[0].dueOn)}</span></>}</span>
            <div className="sm:ml-auto flex gap-2"><button className="btn btn-sm" onClick={() => toggle(key)}>{open.has(key) ? "Hide statement" : "Statement"}</button>{l && <button className="btn btn-sm btn-primary" disabled={left + nextLeft <= 0} onClick={() => (paying ? setPayFor(null) : startPay(key))}>{paying ? "Close" : `Pay ${name.split(" ")[0]}`}</button>}</div></div>

          {rr.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm min-w-[34rem]"><thead className="text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="text-left py-1">Room</th><th className="text-right">Rent charged</th><th className="text-right">Paid</th><th className="text-right">Still to pay</th><th className="text-left pl-3">Status</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-100">{rr.map((o) => { const full = rentFor(a.rents, o.room.id, month); return (<Fragment key={o.room.id}>
              <tr key={o.room.id}><td className="py-2 font-medium">{o.room.name}<div className="text-xs font-normal text-slate-400">{o.room.room_type === "ac" ? "AC" : "Non-AC"}</div></td>
                <td className="text-right tabular-nums">₹{inr(o.charge)}{o.adj && <div className="text-[11px] text-sky-700" title={o.adj.reason}>adjusted from ₹{inr(full)}</div>}</td><td className="text-right tabular-nums">₹{inr(o.paid)}</td><td className="text-right tabular-nums">{o.left > 0 ? <b className="text-amber-800">₹{inr(o.left)}</b> : "—"}</td>
                <td className="pl-3"><span className={pill(o.status)}>{o.status}</span>{o.agreed && o.left > 0 && <span className="ml-1 text-[11px] text-slate-500">by {dayLabel(o.dueOn)}</span>}{o.adj?.reason && <div className="text-[11px] text-slate-400 max-w-40 truncate" title={o.adj.reason}>{o.adj.reason}</div>}</td>
                <td className="text-right pl-2 whitespace-nowrap"><button className="text-xs text-blue-700 underline" onClick={() => (adj?.roomId === o.room.id ? setAdj(null) : startAdjust(o))}>{adj?.roomId === o.room.id ? "Close" : "Adjust"}</button></td></tr>
              {adj?.roomId === o.room.id && <tr key={o.room.id + "a"} className="bg-sky-50/50"><td colSpan={6} className="p-3 space-y-2">
                <div className="text-sm font-medium">What was charged for {o.room.name} in {monthLabel(month)}?</div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">{([["full", `Full rent (₹${inr(full)})`], ["days", "Part of the month, by days"], ["custom", "Another amount"], ["none", "Nothing (not charged)"]] as const).map(([m, t]) => <label key={m} className="flex items-center gap-1.5"><input type="radio" name={`adj-${o.room.id}`} checked={adj.mode === m} onChange={() => setAdj({ ...adj, mode: m })} />{t}</label>)}</div>
                {adj.mode === "days" && <div className="flex flex-wrap items-end gap-2 text-sm"><div><label className="lbl">From day</label><input className="inp !w-20" type="number" min="1" max={daysInMonth(month)} value={adj.from} onChange={(e) => setAdj({ ...adj, from: e.target.value })} /></div><div><label className="lbl">To day</label><input className="inp !w-20" type="number" min="1" max={daysInMonth(month)} value={adj.to} onChange={(e) => setAdj({ ...adj, to: e.target.value })} /></div><div className="pb-2">= <b>₹{inr(rentByDays(full, month, parseInt(adj.from) || 1, parseInt(adj.to) || daysInMonth(month)))}</b> ({Math.max(0, (parseInt(adj.to) || daysInMonth(month)) - (parseInt(adj.from) || 1) + 1)} of {daysInMonth(month)} days)</div></div>}
                {adj.mode === "custom" && <div><label className="lbl">Amount charged (₹)</label><input className="inp !w-40" inputMode="decimal" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></div>}
                {adj.mode !== "none" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={adj.atEnd} onChange={(e) => setAdj({ ...adj, atEnd: e.target.checked })} /><span>Landlord agreed: paid at the month end, on {dayLabel(lastDay(month))}, together with {monthLabel(next)} rent<span className="block text-xs text-slate-500">Not late until then. Usually for a room taken mid-month; most rooms stay in advance on the 1st.</span></span></label>}
                {adj.mode !== "full" && <div><label className="lbl">Why (optional)</label><input className="inp" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="e.g. verbal agreement: room taken on the 27th, not charged for October" /></div>}
                <div className="flex gap-2"><button className="btn btn-primary" onClick={() => saveAdjust(o)}>{adj.mode === "full" && o.adj ? "Back to full rent" : "Save"}</button><button className="btn" onClick={() => setAdj(null)}>Cancel</button></div></td></tr>}</Fragment>); })}</tbody></table></div>}
          {dr.length > 0 && <DayRooms a={a} rooms={dr} rows={sr} month={month} />}

          {paying && l && <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 space-y-3" data-pay>
            <div className="text-sm font-medium">Pay {l.name} for {monthLabel(month)}</div><BankInfo landlord={l} />
            <div className="grid gap-1.5 sm:grid-cols-2">{payLines(key).map((p) => <label key={p.key} className="flex items-center gap-2 text-sm"><span className="flex-1 truncate">{p.room.name}{p.stay ? <span className="text-xs text-violet-700"> · stay {p.stay.label}</span> : p.next && <span className="text-xs text-sky-700"> · {monthLabel(p.ym)} rent</span>}</span><span className="text-xs text-slate-400">left ₹{inr(p.left)}</span><input className="inp !w-28" inputMode="decimal" aria-label={`Amount for ${p.room.name}, ${monthLabel(p.ym)}`} value={amounts[p.key] ?? ""} onChange={(e) => setAmounts({ ...amounts, [p.key]: e.target.value })} /></label>)}</div>
            <div className="flex flex-wrap items-end gap-2"><div><label className="lbl">Paid on</label><input className="inp !w-40" type="date" max={a.today} value={pf.paid_on} onChange={(e) => setPf({ ...pf, paid_on: e.target.value })} /></div><div><label className="lbl">Reference / UTR</label><input className="inp !w-44" value={pf.reference} onChange={(e) => setPf({ ...pf, reference: e.target.value })} placeholder="optional" /></div><div><label className="lbl">Note</label><input className="inp !w-44" value={pf.note} onChange={(e) => setPf({ ...pf, note: e.target.value })} placeholder="optional" /></div>
              <label className="text-xs text-slate-500 flex items-center gap-1">Receipt (optional)<input type="file" accept="image/*,application/pdf" className="max-w-[11rem] text-xs" onChange={(e) => setBill(e.target.files?.[0] ?? null)} /></label>
              <button className="btn btn-primary" disabled={busy} onClick={recordPay}>{busy ? "Saving…" : `Record payment (₹${inr(Object.values(amounts).reduce((s, v) => s + (parseFloat(v) || 0), 0))})`}</button></div>
            <p className="text-xs text-slate-500">One payment for all the rooms ticked here: it posts one Accommodation expense on the project. Most of this is paid by a single transfer, so there is rarely a bill: a receipt is optional.</p></div>}
          {open.has(key) && statement(key, rooms)}
        </section>); })}
      {!rows.some((o) => o.charge > 0 || o.adj) && !a.rooms.some(isDayRoom) && <p className="text-sm text-slate-400">No rent is charged for {monthLabel(month)}.</p>}
    </div>
  );
}
