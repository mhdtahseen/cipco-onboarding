"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { dayRate, monthLabel, rentFor, type Room } from "@/lib/accommodation";
import { dayLabel, inr, pill, type Acc, type StayRow } from "./shared";

// A landlord's day rooms on the Rent tab (2026-11-accommodation-day-rooms.sql): check in when you arrive, check out when you leave, or enter a past stay.
// A stay costs the monthly rent ÷ 30 a day × rooms, every day from the first to the last. It is due on its last day and paid with the landlord's other rent.
type Form = { kind: "in" | "past" | "edit" | "out"; room: string; stay?: string; from: string; to: string; rooms: string; note: string };
const fmtDays = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export default function DayRooms({ a, rooms, rows, month }: { a: Acc; rooms: Room[]; rows: StayRow[]; month: string }) {
  const [f, setF] = useState<Form | null>(null); const sb = () => supabase();
  // this month's stays, any stay still open, and any earlier stay not paid yet
  const shown = rows.filter((x) => x.open || x.month === month || x.left > 0.004);
  const rate = (r: Room) => dayRate(rentFor(a.rents, r.id, month));
  async function save() {
    if (!f) return; const n = parseInt(f.rooms) || 0;
    if (!f.from) return a.fail("Choose the first day."); if (n < 1) return a.fail("How many rooms?");
    if ((f.kind === "past" || f.kind === "out") && !f.to) return a.fail("Choose the last day."); if (f.to && f.to < f.from) return a.fail("The last day is before the first.");
    if (f.to && f.to > a.today) return a.fail("The last day cannot be in the future. Check out on the day you leave.");
    const room = rooms.find((r) => r.id === f.room);
    const ok = f.kind === "out" ? await a.run(sb().from("accommodation_stays").update({ to_date: f.to }).eq("id", f.stay!), `${room?.name}: checked out ✓ Due on ${dayLabel(f.to)}.`)
      : f.kind === "edit" ? await a.run(sb().from("accommodation_stays").update({ from_date: f.from, to_date: f.to || null, rooms: n, note: f.note.trim() }).eq("id", f.stay!), "Stay changed ✓")
      : await a.run(sb().from("accommodation_stays").insert({ room_id: f.room, from_date: f.from, to_date: f.kind === "past" ? f.to : null, rooms: n, note: f.note.trim() }), f.kind === "in" ? `${room?.name}: checked in ✓` : "Stay added ✓");
    if (ok) setF(null);
  }
  const remove = (x: StayRow) => confirm(`Remove the stay ${dayLabel(x.stay.from_date)}${x.stay.to_date ? `–${dayLabel(x.stay.to_date)}` : ""} (${x.stay.rooms} room${x.stay.rooms === 1 ? "" : "s"})?`) && a.run(sb().from("accommodation_stays").delete().eq("id", x.stay.id), "Stay removed ✓");
  const preview = (() => { if (!f || f.kind === "in") return null; const r = rooms.find((x) => x.id === f.room); const n = parseInt(f.rooms) || 0; if (!r || !f.from || !f.to || f.to < f.from || n < 1) return null;
    const days = Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86400000) + 1; return `${n} room${n === 1 ? "" : "s"} × ${fmtDays(days)} × ₹${inr(rate(r))} = ₹${inr(Math.round(rate(r) * days * n * 100) / 100)}`; })();

  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-3 space-y-2" data-day-rooms>
      <div className="text-sm font-medium text-violet-900">Rooms by the day</div>
      {rooms.map((r) => { const open = rows.find((x) => x.room.id === r.id && x.open); return (
        <div key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <b>{r.name}</b><span className="text-xs text-slate-500">₹{inr(rate(r))} a day (₹{inr(rentFor(a.rents, r.id, month))} a month ÷ 30)</span>
          {open ? <><span className="rounded-full bg-violet-100 text-violet-900 px-2 py-0.5 text-xs">in use since {dayLabel(open.stay.from_date)} · {open.stay.rooms} room{open.stay.rooms === 1 ? "" : "s"} · {fmtDays(open.days)} so far · ₹{inr(open.charge)}</span>
            <button className="btn btn-sm btn-primary" onClick={() => setF({ kind: "out", room: r.id, stay: open.stay.id, from: open.stay.from_date, to: a.today, rooms: String(open.stay.rooms), note: open.stay.note })}>Check out</button></>
            : <><button className="btn btn-sm btn-primary" onClick={() => setF({ kind: "in", room: r.id, from: a.today, to: "", rooms: "1", note: "" })}>Check in</button><button className="text-xs text-blue-700 underline" onClick={() => setF({ kind: "past", room: r.id, from: "", to: "", rooms: "1", note: "" })}>Add a past stay</button></>}
        </div>); })}

      {f && <div className="rounded-lg bg-white border border-slate-200 p-2 space-y-2">
        <div className="text-sm font-medium">{f.kind === "in" ? "Check in" : f.kind === "out" ? "Check out" : f.kind === "edit" ? "Change the stay" : "A past stay"} · {rooms.find((r) => r.id === f.room)?.name}</div>
        <div className="flex flex-wrap items-end gap-2">
          {f.kind !== "out" && <div><label className="lbl">{f.kind === "in" ? "Arrived on" : "First day"}</label><input className="inp !w-40" type="date" max={a.today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>}
          {f.kind !== "in" && <div><label className="lbl">{f.kind === "out" ? "Last day (leaving)" : "Last day"}</label><input className="inp !w-40" type="date" min={f.from} max={a.today} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>}
          {f.kind !== "out" && <div><label className="lbl">Rooms</label><input className="inp !w-20" type="number" min="1" max="50" value={f.rooms} onChange={(e) => setF({ ...f, rooms: e.target.value })} /></div>}
          {f.kind !== "out" && <div className="min-w-40 flex-1"><label className="lbl">Note <span className="font-normal text-slate-400">(optional)</span></label><input className="inp" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="e.g. inspection visit" /></div>}
          <button className="btn btn-primary" onClick={save}>{f.kind === "in" ? "Check in" : f.kind === "out" ? "Check out" : "Save"}</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div>
        {preview && <p className="text-xs text-slate-600">{preview}{f.kind !== "edit" ? `, due on ${dayLabel(f.to)}` : ""}.</p>}
        <p className="text-[11px] text-slate-400">Every day counts, the first and the last: arriving on the 1st and leaving on the 7th is 7 days.</p></div>}

      {shown.length > 0 && <div className="overflow-x-auto"><table className="w-full text-sm min-w-[30rem]"><thead className="text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="text-left py-1">Stay</th><th className="text-right">Rooms × days</th><th className="text-right">Amount</th><th className="text-right">Paid</th><th className="text-left pl-3">Status</th><th /></tr></thead>
        <tbody className="divide-y divide-violet-100">{shown.map((x) => { const st = x.open ? "In use" : x.left <= 0.004 ? "Paid" : x.late ? "Overdue" : x.paid > 0 ? "Part paid" : "Due"; return (
          <tr key={x.stay.id}><td className="py-1.5">{dayLabel(x.stay.from_date)}{x.stay.to_date ? ` – ${dayLabel(x.stay.to_date)}` : " – now"}<div className="text-[11px] text-slate-400">{x.room.name}{x.month !== month && !x.open ? ` · ${monthLabel(x.month)}` : ""}{x.stay.note ? ` · ${x.stay.note}` : ""}</div></td>
            <td className="text-right tabular-nums">{x.stay.rooms} × {x.days}</td><td className="text-right tabular-nums">₹{inr(x.charge)}{x.open && <div className="text-[11px] text-slate-400">so far</div>}</td><td className="text-right tabular-nums">₹{inr(x.paid)}</td>
            <td className="pl-3"><span className={pill(st === "In use" ? "Due" : st)}>{st}</span>{!x.open && x.left > 0.004 && x.dueOn && <span className="ml-1 text-[11px] text-slate-500">{x.late ? "since" : "by"} {dayLabel(x.dueOn)}</span>}</td>
            <td className="text-right whitespace-nowrap pl-2">{x.paid <= 0.004 && <><button className="text-xs text-blue-700 underline" onClick={() => setF({ kind: "edit", room: x.room.id, stay: x.stay.id, from: x.stay.from_date, to: x.stay.to_date ?? "", rooms: String(x.stay.rooms), note: x.stay.note })}>Change</button> <button className="text-xs text-red-700 underline ml-1" onClick={() => remove(x)}>Remove</button></>}</td></tr>); })}</tbody></table></div>}
      {!shown.length && !f && <p className="text-xs text-slate-500">No stays in {monthLabel(month)}.</p>}
    </div>
  );
}
