"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";

// The Admin's reminder: new joiners whose catch-up closed with days still not marked (they count as unpaid in payroll until someone fills them).
// Counted from the joining date to the last working day, as on the site (2026-12-catchup-reopen.sql). An Admin can reopen one or all for 1–3 days:
// only those people's blank days unlock again and the site's Supervisors and Site Engineers are told. On the Employees list (In process).
type Gap = { id: string; employee_id: string; name: string; project_id: string; project: string; from_date: string; to_date: string; closed: string; blank: number; first_blank: string | null };
const dmy = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export default function CatchupGaps() {
  const { admin } = useRole();
  const [list, setList] = useState<Gap[]>([]); const [days, setDays] = useState(2); const [busy, setBusy] = useState(""); const [msg, setMsg] = useState("");
  const load = useCallback(async () => { const { data, error } = await supabase().rpc("catchup_gaps"); if (!error) setList((data ?? []) as Gap[]); }, []);
  useEffect(() => { load(); }, [load]);
  const reopen = async (ids: string[], key: string) => {
    setBusy(key); setMsg("");
    const { data, error } = await supabase().rpc("catchup_reopen", { p_ids: ids, p_days: days });
    setBusy("");
    if (error) { setMsg(/catchup_reopen|schema cache/i.test(error.message) ? "Reopening needs the 2026-12-catchup-reopen.sql migration." : error.message); return; }
    const n = Number(data) || 0;
    setMsg(n ? `Reopened ${n === 1 ? "1 catch-up" : `${n} catch-ups`} for ${days} day${days === 1 ? "" : "s"}. The site's Supervisors and Site Engineers will be notified within a few minutes.` : "Nothing to reopen.");
    load();
  };
  if (!list.length) return msg ? <p className="text-sm text-emerald-800">{msg}</p> : null;
  return (
    <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 text-sm text-amber-900" data-catchup-gaps>
      <div className="flex flex-wrap items-center gap-2">
        <div className="font-medium flex-1 min-w-0">Catch-up closed with days not filled</div>
        {admin && <>
          <label className="text-xs flex items-center gap-1">Reopen for<select className="inp !w-auto !py-1 text-xs" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 2, 3].map((d) => <option key={d} value={d}>{d} day{d === 1 ? "" : "s"}</option>)}</select></label>
          {list.length > 1 && <button className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => reopen(list.map((g) => g.id), "all")}>{busy === "all" ? "Reopening…" : `Reopen all (${list.length})`}</button>}
        </>}
      </div>
      {list.map((g) => (
        <div key={g.id} className="flex flex-wrap items-start gap-2">
          <span className="flex-1 min-w-0">• {g.name} ({g.project}): {g.blank} day{g.blank === 1 ? "" : "s"} not marked{g.first_blank ? `, from ${dmy(g.first_blank)}` : ""} (catch-up {g.from_date === g.to_date ? dmy(g.to_date) : `${dmy(g.from_date)} – ${dmy(g.to_date)}`}). They count as unpaid in payroll.{" "}
            {g.first_blank && <a className="underline" href={`/attendance?p=${g.project_id}&d=${g.first_blank}`}>Open the day</a>} {admin ? "to mark them yourself." : ""}</span>
          {admin && <button className="btn btn-sm" disabled={!!busy} onClick={() => reopen([g.id], g.id)}>{busy === g.id ? "Reopening…" : "Reopen"}</button>}
        </div>))}
      {msg && <p className="text-xs">{msg}</p>}
    </section>
  );
}
