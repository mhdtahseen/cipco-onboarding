"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import GatePasses from "./GatePasses";

// The office's view of the gate passes (2026-12-gate-pass.sql): one line per project with people still waiting for theirs, how many temporary
// passes have run out and how many the site has asked for help with; opening a project shows the same list the Supervisor works from.
type Sum = { project_id: string; project: string; pending: number; expired: number; help: number };
export default function GatePassOverview({ canEdit, office }: { canEdit: boolean; office: boolean }) {
  const [sums, setSums] = useState<Sum[]>([]); const [open, setOpen] = useState("");
  useEffect(() => { (async () => {
    const { data, error } = await supabase().rpc("gate_pass_summary"); if (error) return;   // not set up yet: nothing to show
    const s = ((data ?? []) as Sum[]).filter((x) => x.pending > 0); setSums(s);
    if (typeof location !== "undefined" && new URLSearchParams(location.search).get("gp") && s[0]) setOpen(s[0].project_id);
  })(); }, []);
  if (!sums.length) return null;
  return (
    <div className="space-y-2" data-gate-pass-overview>
      {sums.map((s) => (
        <div key={s.project_id} className="space-y-2">
          <button type="button" className={`w-full rounded-xl border px-3 py-2 text-left text-sm ${s.expired || s.help ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50"}`} aria-expanded={open === s.project_id} onClick={() => setOpen(open === s.project_id ? "" : s.project_id)}>
            <b>Gate passes · {s.project}:</b> {s.pending} pending{s.expired ? ` · ${s.expired} temporary pass${s.expired === 1 ? "" : "es"} run out` : ""}{s.help ? ` · ${s.help} need${s.help === 1 ? "s" : ""} the office` : ""}
            <span className="ml-2 text-blue-700 underline">{open === s.project_id ? "Hide" : "Open"}</span></button>
          {open === s.project_id && <GatePasses pid={s.project_id} projectName={s.project} canEdit={canEdit} office={office} />}
        </div>))}
    </div>
  );
}
