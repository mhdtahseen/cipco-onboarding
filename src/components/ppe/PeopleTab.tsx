"use client";
import { useMemo, useState } from "react";
import { istToday } from "@/lib/attendance";
import { useRole } from "@/lib/roles";
import { cost, personMonths, reissues } from "@/lib/ppe";
import PersonPpe from "./PersonPpe";
import { inr, type Ppe } from "./usePpe";

// Everyone who got PPE at this site: this month's items against the norm, early reissues, losses and the cost; open one to see the history.
export default function PeopleTab({ P }: { P: Ppe }) {
  const { money } = useRole();   // amounts are hidden from site roles
  const ym = istToday().slice(0, 7); const [open, setOpen] = useState<string | null>(null); const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const live = P.issues.filter((i) => !i.voided_at); const pm = personMonths(live, P.itemMap, ym); const re = reissues(live, P.itemMap, P.policy?.early_pct ?? 0.5);
    const ids = [...new Set(live.map((i) => i.employee_id))];
    return ids.map((id) => { const mine = live.filter((i) => i.employee_id === id);
      return { id, name: P.personMap.get(id)?.full_name ?? "Someone (left the project)", designation: P.personMap.get(id)?.designation ?? "",
        month: pm.filter((x) => x.employee_id === id), over: pm.filter((x) => x.employee_id === id && x.over).length,
        red: re.filter((x) => x.issue.employee_id === id && x.flag === "red").length, amber: re.filter((x) => x.issue.employee_id === id && x.flag === "amber").length,
        lost: mine.filter((i) => i.lost_on || i.reason === "lost").reduce((t, i) => t + cost(i), 0), total: mine.reduce((t, i) => t + cost(i), 0) }; })
      .sort((a, b) => b.red - a.red || b.over - a.over || b.total - a.total);
  }, [P.issues, P.itemMap, P.personMap, P.policy, ym]);
  const shown = rows.filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));
  if (!rows.length) return <p className="card text-sm text-slate-500">No PPE given at this site yet.</p>;
  return (
    <div className="card !p-0 overflow-hidden" data-ppe-people>
      <div className="p-3 border-b border-slate-100"><input className="inp" placeholder="Search a name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <ul className="divide-y divide-slate-100 text-sm">{shown.map((r) => (
        <li key={r.id}>
          <button type="button" className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex flex-wrap items-center gap-x-3 gap-y-1" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
            <span className="flex-1 min-w-0"><b>{r.name}</b> <span className="text-xs text-slate-500">{r.designation}</span>
              {r.month.length > 0 && <span className="block text-xs text-slate-600">This month: {r.month.map((x) => `${P.itemMap.get(x.item_id)?.label} ${x.qty}${x.over ? ` (norm ${x.norm})` : ""}`).join(" · ")}</span>}</span>
            {r.red > 0 && <span className="rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-xs">{r.red} early</span>}
            {r.amber > 0 && <span className="rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-xs">{r.amber} before norm</span>}
            {r.over > 0 && <span className="rounded-full bg-rose-50 text-rose-700 px-2 py-0.5 text-xs">above norm</span>}
            {r.lost > 0 && <span className="text-xs text-rose-700">{money ? `lost ${inr(r.lost)}` : "lost items"}</span>}
            {money && <span className="text-xs text-slate-600 tabular-nums">{inr(r.total)}</span>}<span className="text-slate-400">{open === r.id ? "▾" : "▸"}</span>
          </button>
          {open === r.id && <div className="px-4 pb-3"><PersonPpe employeeId={r.id} onChange={P.load} /></div>}
        </li>))}</ul>
    </div>
  );
}
