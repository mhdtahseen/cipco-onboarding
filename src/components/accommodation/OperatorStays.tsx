"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

// Accommodation → Overview: machine operators we give a room to (2026-12-machines-operators.sql, docs/HIRED_MACHINES.md). Room rent is per room, so they
// add no cost here; this only shows who is staying where. Set on Site supplies → Equipment → Hires → the operator → "What we give him".
type Row = { id: string; name: string; room: string; machine: string; from: string };
export default function OperatorStays({ projectId, today }: { projectId: string; today: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { let live = true; (async () => {
    const sb = supabase(); const h = await sb.from("equipment_hires").select("id, voided_at, off_hire").eq("project_id", projectId); if (h.error || !live) { setRows([]); return; }
    const ids = ((h.data || []) as { id: string; voided_at: string | null; off_hire: string | null }[]).filter((x) => !x.voided_at && (!x.off_hire || x.off_hire >= today)).map((x) => x.id); if (!ids.length) { setRows([]); return; }
    const s = await sb.from("equipment_operator_stints").select("id, operator_id, item_id, room_id, from_date, to_date").in("hire_id", ids).not("room_id", "is", null); if (s.error || !live) { setRows([]); return; }
    const st = ((s.data || []) as { id: string; operator_id: string; item_id: string | null; room_id: string; from_date: string; to_date: string | null }[]).filter((x) => x.from_date <= today && (!x.to_date || x.to_date >= today)); if (!st.length) { setRows([]); return; }
    const [o, r, i] = await Promise.all([sb.from("equipment_operators").select("id, name").in("id", st.map((x) => x.operator_id)), sb.from("accommodation_rooms").select("id, name").in("id", st.map((x) => x.room_id)), sb.from("equipment_items").select("id, name").in("id", st.map((x) => x.item_id).filter(Boolean) as string[])]);
    if (!live) return; const nm = (d: unknown, id: string | null) => ((d || []) as { id: string; name: string }[]).find((x) => x.id === id)?.name ?? "";
    setRows(st.map((x) => ({ id: x.id, name: nm(o.data, x.operator_id) || "Operator", room: nm(r.data, x.room_id), machine: nm(i.data, x.item_id), from: x.from_date })));
  })(); return () => { live = false; }; }, [projectId, today]);
  if (!rows.length) return null;
  const d = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return <div className="card !p-3 text-sm space-y-1"><b>Machine operators staying</b> <span className="text-xs text-slate-500">(the vendor's men; room rent is per room, so nothing is added)</span>
    <ul className="space-y-0.5">{rows.map((r) => <li key={r.id}>{r.name}{r.machine ? ` (${r.machine})` : ""} · <b>{r.room}</b> · since {d(r.from)}</li>)}</ul></div>;
}
