"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { MEALS, type Vendor } from "@/lib/attendance";

// Attendance → Daily sheet: machine operators we house or feed (2026-12-machines-operators.sql, docs/HIRED_MACHINES.md). They are the vendor's men, not
// employees: marked here in their own table (operator_days), so payroll, PF / ESI and the compliance pack never see them. Their meals are billed to the
// food vendor at the same price as everyone's (Meals, the vendor statement and Payments due add them in).
type Row = { stint_id: string; operator_id: string; name: string; machine: string; food: boolean; room: boolean };
type Day = { operator_id: string; status: "present" | "absent"; breakfast_vendor_id: string | null; lunch_vendor_id: string | null; dinner_vendor_id: string | null };
const covers = (from: string, to: string | null, d: string) => from <= d && (to === null || to >= d);

export default function OperatorDays({ projectId, date, vendors, canWrite }: { projectId: string; date: string; vendors: Vendor[]; canWrite: boolean }) {
  const [rows, setRows] = useState<Row[]>([]); const [days, setDays] = useState<Record<string, Day>>({}); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  useEffect(() => { let live = true; (async () => {
    const sb = supabase(); setErr("");
    const h = await sb.from("equipment_hires").select("id, on_hire, off_hire, voided_at").eq("project_id", projectId); if (h.error || !live) { setRows([]); return; }   // not set up yet: nothing to show
    const hires = ((h.data || []) as { id: string; on_hire: string; off_hire: string | null; voided_at: string | null }[]).filter((x) => !x.voided_at && covers(x.on_hire, x.off_hire, date));
    if (!hires.length) { setRows([]); setDays({}); return; }
    const s = await sb.from("equipment_operator_stints").select("id, hire_id, operator_id, item_id, from_date, to_date, food, room_id").in("hire_id", hires.map((x) => x.id)); if (s.error || !live) { setRows([]); return; }
    const stints = ((s.data || []) as { id: string; operator_id: string; item_id: string | null; from_date: string; to_date: string | null; food: boolean; room_id: string | null }[]).filter((x) => (x.food || x.room_id) && covers(x.from_date, x.to_date, date));
    if (!stints.length) { setRows([]); setDays({}); return; }
    const [o, i, d] = await Promise.all([sb.from("equipment_operators").select("id, name").in("id", stints.map((x) => x.operator_id)), sb.from("equipment_items").select("id, name, identifier").in("id", stints.map((x) => x.item_id).filter(Boolean) as string[]),
      sb.from("operator_days").select("operator_id, status, breakfast_vendor_id, lunch_vendor_id, dinner_vendor_id").eq("project_id", projectId).eq("work_date", date)]);
    if (!live) return; const on = (o.data || []) as { id: string; name: string }[], it = (i.data || []) as { id: string; name: string; identifier: string }[];
    setRows(stints.map((x) => { const m = it.find((q) => q.id === x.item_id); return { stint_id: x.id, operator_id: x.operator_id, name: on.find((q) => q.id === x.operator_id)?.name ?? "Operator", machine: m ? `${m.name}${m.identifier ? ` · ${m.identifier}` : ""}` : "", food: x.food, room: !!x.room_id }; }));
    setDays(Object.fromEntries(((d.data || []) as Day[]).map((x) => [x.operator_id, x])));
  })(); return () => { live = false; }; }, [projectId, date]);
  if (!rows.length) return null;
  async function save(r: Row, patch: Partial<Day>) {
    const cur = days[r.operator_id] ?? { operator_id: r.operator_id, status: "present", breakfast_vendor_id: null, lunch_vendor_id: null, dinner_vendor_id: null };
    const next = { ...cur, ...patch }; if (next.status === "absent") { next.breakfast_vendor_id = null; next.lunch_vendor_id = null; next.dinner_vendor_id = null; }
    setBusy(r.operator_id); setErr("");
    const { error } = await supabase().from("operator_days").upsert({ stint_id: r.stint_id, operator_id: r.operator_id, project_id: projectId, work_date: date, status: next.status, breakfast_vendor_id: next.breakfast_vendor_id, lunch_vendor_id: next.lunch_vendor_id, dinner_vendor_id: next.dinner_vendor_id }, { onConflict: "operator_id,work_date" });
    setBusy(""); if (error) { setErr(error.message); return; } setDays({ ...days, [r.operator_id]: next });
  }
  const active = vendors.filter((v) => v.active);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 space-y-2" data-operators>
      <div className="flex flex-wrap items-baseline gap-2"><b className="text-sm">Machine operators</b><span className="text-xs text-slate-500">not on payroll · the vendor's men we house or feed</span></div>
      {err && <p className="warn !text-sm" role="alert">{err}</p>}
      <ul className="divide-y divide-slate-100">{rows.map((r) => { const d = days[r.operator_id]; const st = d?.status; return (
        <li key={r.operator_id} className="py-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-sm">{r.name}</span><span className="text-xs text-slate-400">{[r.machine, r.room && "room", r.food && "food"].filter(Boolean).join(" · ")}</span>
            <div className="ml-auto inline-flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label={`${r.name}: present or absent`}>{(["present", "absent"] as const).map((k) => <button key={k} type="button" disabled={!canWrite || busy === r.operator_id} aria-pressed={st === k}
              className={`px-3 min-h-9 text-sm rounded-md ${st === k ? (k === "present" ? "bg-green-50 text-green-800 font-semibold" : "bg-rose-50 text-rose-800 font-semibold") : "text-slate-600"}`} onClick={() => save(r, { status: k })}>{k === "present" ? "Present" : "Absent"}</button>)}</div></div>
          {r.food && st !== "absent" && <div className="grid grid-cols-3 gap-2">{MEALS.map((m) => { const cur = (d?.[m.col as keyof Day] as string | null) ?? ""; return (
            <label key={m.key} className="text-xs text-slate-500">{m.label}<select className="inp mt-0.5" disabled={!canWrite || busy === r.operator_id} value={cur} onChange={(e) => save(r, { [m.col]: e.target.value || null } as Partial<Day>)}><option value="">No meal</option>{active.concat(vendors.filter((v) => !v.active && v.id === cur)).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>); })}</div>}
        </li>); })}</ul>
    </div>
  );
}
