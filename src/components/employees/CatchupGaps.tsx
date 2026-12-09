"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

// The Admin's reminder: new joiners whose catch-up closed with days still not marked (they count as unpaid in payroll until someone fills them).
// On the Employees list (In process); it used to be on New joiners.
type Gap = { employee_id: string; name: string; project: string; from_date: string; to_date: string; closed: string; blank: number };
const dmy = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export default function CatchupGaps() {
  const [list, setList] = useState<Gap[]>([]);
  useEffect(() => { (async () => { const { data, error } = await supabase().rpc("catchup_gaps"); if (!error) setList((data ?? []) as Gap[]); })(); }, []);
  if (!list.length) return null;
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-1 text-sm text-amber-900" data-catchup-gaps>
      <div className="font-medium">Catch-up closed with days not filled</div>
      {list.map((g) => <div key={g.employee_id + g.closed}>• {g.name} ({g.project}): {g.blank} day{g.blank === 1 ? "" : "s"} between {dmy(g.from_date)} and {dmy(g.to_date)} not marked. They count as unpaid in payroll. <a className="underline" href={`/attendance?d=${g.from_date}`}>Open the day</a> and use “Let someone edit this day”, or mark them yourself.</div>)}
    </section>
  );
}
