"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useRole } from "@/lib/roles";
import { REASON, cost, flagOf, lasted, type PpeIssue, type PpeItem } from "@/lib/ppe";
import { dm, inr } from "./usePpe";

// One person's PPE (2026-12-ppe.sql), on the PPE page and the employee's PPE tab: what they hold, everything given with how long it lasted
// (red / amber when replaced before the norm), what was lost or not returned and its cost. Whoever hands out PPE at that project can take a
// returnable item back or mark it lost; an Admin can recover the cost through this month's payroll (a deduction) or undo that.
export default function PersonPpe({ employeeId, onChange }: { employeeId: string; onChange?: () => void }) {
  const { admin, money } = useRole();   // money: amounts are hidden from site roles
  const [issues, setIssues] = useState<PpeIssue[] | null>(null); const [items, setItems] = useState<Map<string, PpeItem>>(new Map()); const [early, setEarly] = useState(0.5);
  const [can, setCan] = useState<Record<string, boolean>>({}); const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [missing, setMissing] = useState(false);
  const load = useCallback(async () => {
    const sb = supabase();
    const [is, it, po] = await Promise.all([sb.from("ppe_issues").select("*").eq("employee_id", employeeId).is("voided_at", null).order("issued_on", { ascending: false }),
      sb.from("ppe_items").select("*"), sb.from("ppe_policy").select("early_pct").eq("id", 1).maybeSingle()]);
    if (it.error) { setMissing(true); setIssues([]); return; }
    const list = ((is.data || []) as PpeIssue[]).map((x) => ({ ...x, qty: Number(x.qty), unit_cost: Number(x.unit_cost) })); setIssues(list);
    setItems(new Map(((it.data || []) as PpeItem[]).map((x) => [x.item_id, { ...x, life_days: Number(x.life_days) }]))); setEarly(Number(po.data?.early_pct ?? 0.5));
    const pids = [...new Set(list.map((x) => x.project_id))]; const c: Record<string, boolean> = {};
    await Promise.all(pids.map(async (p) => { const { data } = await sb.rpc("ppe_can_issue", { p_project: p }); c[p] = !!data; })); setCan(c);
  }, [employeeId]);
  useEffect(() => { load(); }, [load]);
  const life = useMemo(() => lasted(issues ?? []), [issues]);
  const done = () => { load(); onChange?.(); };
  async function ret(i: PpeIssue, cond: "ok" | "damaged" | null) { setBusy(i.id); const { error } = await supabase().rpc("ppe_return", { p_issue: i.id, p_condition: cond, p_date: null }); setBusy(""); if (error) setErr(error.message); else done(); }
  async function lost(i: PpeIssue, on: boolean) { const n = on ? prompt("Mark it lost / not returned. What happened?") : null; if (on && !n?.trim()) return; setBusy(i.id); const { error } = await supabase().rpc("ppe_mark_lost", { p_issue: i.id, p_note: on ? n!.trim() : null }); setBusy(""); if (error) setErr(error.message); else done(); }
  async function recover(i: PpeIssue, undo = false) {
    let amt: number | null = null;
    if (!undo) { const a = prompt(`Recover the cost of ${items.get(i.item_id)?.label} through this month's payroll (a deduction).\nA deduction for loss needs prior notice to the employee and stays within the legal limits.\n\nAmount (₹):`, String(Math.round(cost(i)))); if (a === null) return; amt = Number(a.replace(/[^\d.]/g, "")); if (!(amt > 0)) return; }
    else if (!confirm("Undo the recovery (the payroll deduction is removed)?")) return;
    setBusy(i.id); const { error } = await supabase().rpc("ppe_recover", { p_issue: i.id, p_amount: amt, p_note: "" }); setBusy(""); if (error) setErr(error.message); else done();
  }

  if (missing) return <p className="text-sm text-slate-500">PPE needs the 2026-12-ppe.sql migration.</p>;
  if (!issues) return <p className="text-sm text-slate-500">Loading…</p>;
  if (!issues.length) return <p className="text-sm text-slate-500">No PPE given yet.</p>;
  const held = issues.filter((i) => !life.has(i.id) && !i.returned_on);
  const total = issues.reduce((t, i) => t + cost(i), 0); const lostCost = issues.filter((i) => i.lost_on || (i.reason === "lost")).reduce((t, i) => t + cost(i), 0); const lostN = issues.filter((i) => i.lost_on || i.reason === "lost").reduce((t, i) => t + i.qty, 0);
  return (
    <div className="space-y-3 text-sm" data-person-ppe>
      <div className="grid gap-2 sm:grid-cols-3">
        <div><div className="lbl">Holds now</div>{held.length ? held.map((i) => items.get(i.item_id)?.label).join(", ") : "—"}</div>
        {money ? <><div><div className="lbl">PPE cost so far</div><b>{inr(total)}</b></div>
        <div><div className="lbl">Lost / not returned</div><b className={lostCost ? "text-rose-700" : ""}>{inr(lostCost)}</b></div></>
          : <div><div className="lbl">Lost / not returned</div><b className={lostN ? "text-rose-700" : ""}>{lostN}</b></div>}
      </div>
      <ul className="divide-y divide-slate-100">{issues.map((i) => { const it = items.get(i.item_id); const l = life.get(i.id); const f = l && it ? flagOf(l.days, it.life_days, early) : null; const mayAct = can[i.project_id]; const holds = !l && !i.returned_on; return (
        <li key={i.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="w-20 text-slate-600">{dm(i.issued_on)}</span>
          <span className="flex-1 min-w-0"><b>{i.qty} × {it?.label ?? "?"}</b>{i.size ? ` (${i.size})` : ""} · {REASON[i.reason]}{i.old_returned === false && i.reason !== "kit" ? " · old one not returned" : ""}{money ? ` · ${inr(cost(i))}` : ""}
            {l && <span className={`ml-1 ${f === "red" ? "text-rose-700 font-semibold" : f === "amber" ? "text-amber-700" : "text-slate-500"}`}>· lasted {l.days} day{l.days === 1 ? "" : "s"} (norm {it?.life_days})</span>}
            {holds && <span className="ml-1 text-emerald-700">· in use</span>}
            {i.returned_on && <span className="ml-1 text-slate-500">· returned {dm(i.returned_on)}{i.returned_condition === "damaged" ? " (damaged)" : ""}</span>}
            {i.lost_on && <span className="ml-1 text-rose-700">· lost</span>}
            {i.recovery_adj_id && <span className="ml-1 text-violet-700">· recovered in payroll</span>}</span>
          {mayAct && holds && it?.returnable && !i.lost_on && <span className="flex gap-1"><button type="button" className="btn btn-sm" disabled={busy === i.id} onClick={() => ret(i, "ok")}>Returned</button><button type="button" className="btn btn-sm" disabled={busy === i.id} onClick={() => ret(i, "damaged")}>Returned damaged</button></span>}
          {mayAct && i.returned_on && <button type="button" className="text-xs underline text-slate-500" disabled={busy === i.id} onClick={() => ret(i, null)}>undo return</button>}
          {mayAct && holds && !i.lost_on && <button type="button" className="text-xs underline text-red-700" disabled={busy === i.id} onClick={() => lost(i, true)}>lost</button>}
          {mayAct && i.lost_on && !i.recovery_adj_id && <button type="button" className="text-xs underline text-slate-500" disabled={busy === i.id} onClick={() => lost(i, false)}>not lost</button>}
          {admin && (i.lost_on || (holds && it?.returnable)) && !i.recovery_adj_id && !i.returned_on && <button type="button" className="text-xs underline text-violet-700" disabled={busy === i.id} onClick={() => recover(i)}>recover cost</button>}
          {admin && i.recovery_adj_id && <button type="button" className="text-xs underline text-slate-500" disabled={busy === i.id} onClick={() => recover(i, true)}>undo recovery</button>}
        </li>); })}</ul>
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
