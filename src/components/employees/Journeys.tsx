"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { DIRECTION_SHORT, sharesOf, type JLine, type Journey } from "@/lib/mobilisation";

// On the employee's Details: their journeys to and from site (Expenses → Mobilisation), what each cost for them, and buttons to add one. Admin and Operations.
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const dmy = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function Journeys({ emp }: { emp: { id: string; project_id?: string | null; join_date: string | null; arrived_on?: string | null; left_on?: string | null } }) {
  const { admin, staff } = useRole(); const [rows, setRows] = useState<{ j: Journey; mine: number }[] | null>(null);
  useEffect(() => { if (!admin && !staff) return; (async () => {
    const sb = supabase(); const { data: mp, error } = await sb.from("mobilisation_people").select("mobilisation_id").eq("employee_id", emp.id); if (error) { setRows([]); return; }
    const ids = (mp || []).map((x: { mobilisation_id: string }) => x.mobilisation_id); if (!ids.length) { setRows([]); return; }
    const [js, ls, pp] = await Promise.all([sb.from("mobilisations").select("*").in("id", ids).is("voided_at", null).order("travel_on", { ascending: false }), sb.from("mobilisation_lines").select("*").in("mobilisation_id", ids), sb.from("mobilisation_people").select("*").in("mobilisation_id", ids)]);
    setRows(((js.data || []) as Journey[]).map((j) => { const lines = ((ls.data || []) as JLine[]).filter((l) => l.mobilisation_id === j.id); const people = ((pp.data || []) as { mobilisation_id: string; employee_id: string }[]).filter((p) => p.mobilisation_id === j.id).map((p) => p.employee_id); return { j, mine: sharesOf(people, lines)[emp.id] ?? 0 }; }));
  })(); }, [emp.id, admin, staff]);
  if (!admin && !staff) return null;
  const link = (dir: "to_site" | "from_site", date: string | null | undefined) => `/expenses?tab=mobilisation&new=${dir}&employee=${emp.id}${emp.project_id ? `&project=${emp.project_id}` : ""}${date ? `&date=${date}` : ""}`;
  return (
    <div className="card space-y-2" data-journeys>
      <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">Travel to and from site</h3>
        <Link className="btn btn-sm" href={link("to_site", emp.arrived_on || emp.join_date)}>+ Journey to site</Link>{emp.left_on && <Link className="btn btn-sm" href={link("from_site", emp.left_on)}>+ Journey home</Link>}</div>
      {rows === null ? <div className="skeleton h-6 w-full" /> : rows.length ? <ul className="divide-y divide-slate-100 text-sm">{rows.map(({ j, mine }) => <li key={j.id} className="py-1.5 flex flex-wrap gap-x-3">
        <span className="font-medium">{DIRECTION_SHORT[j.direction]}</span><span className="text-slate-500">{[j.from_place, j.to_place].filter(Boolean).join(" → ") || "—"} · {dmy(j.travel_on)}</span><span className="ml-auto tabular-nums">{inr(mine)}</span></li>)}</ul>
        : <p className="text-sm text-slate-500">No journeys recorded. Tickets, fares and food on the way to site go in Expenses → Mobilisation.</p>}
    </div>
  );
}
