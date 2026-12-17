"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { cost, monthNorm, reissues, REASON } from "@/lib/ppe";
import { dm, inr, q1, type Ppe } from "./usePpe";

// The PPE cost analysis for a site over a period: money (bought, given out, in stock, missing), per item (bought / given / returned / missing, cost per head
// against the norm), the people who took the most, early reissues, who handed them out, and the last six months. Bought = bills received into PPE stock.
type Move = { item_id: string; kind: string; moved_on: string; qty: number; unit_cost: number };
const ymAdd = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
const mEnd = (ym: string) => { const [y, m] = ym.split("-").map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`; };
const mName = (ym: string) => new Date(ym + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });

export default function DashboardTab({ P, projectId }: { P: Ppe; projectId: string }) {
  const now = istToday().slice(0, 7);
  const [span, setSpan] = useState<"1" | "3" | "6">("1"); const [end, setEnd] = useState(now); const [moves, setMoves] = useState<Move[]>([]);
  const from = `${ymAdd(end, -(Number(span) - 1))}-01`, to = mEnd(end); const trendFrom = `${ymAdd(now, -5)}-01`;
  useEffect(() => { let on = true; supabase().rpc("ppe_moves", { p_project: projectId, p_from: from < trendFrom ? from : trendFrom, p_to: mEnd(now) }).then(({ data }) => {
    if (on) setMoves(((data || []) as Move[]).map((x) => ({ ...x, qty: Number(x.qty), unit_cost: Number(x.unit_cost) }))); }); return () => { on = false; }; }, [projectId, from, now, trendFrom]);
  const live = useMemo(() => P.issues.filter((i) => !i.voided_at), [P.issues]);
  const inP = (d: string) => d >= from && d <= to;
  const issued = live.filter((i) => inP(i.issued_on)); const mv = moves.filter((m) => inP(m.moved_on));
  const months = Number(span);
  const heads = P.people.filter((p) => (p.join_date ?? "") <= to && (!p.duty_to || p.duty_to >= from)).length || 1;
  const bought = mv.filter((m) => m.kind === "received").reduce((t, m) => t + m.qty * m.unit_cost, 0);
  const given = issued.reduce((t, i) => t + cost(i), 0);
  const missing = mv.filter((m) => (m.kind === "count" && m.qty < 0) || m.kind === "lost" || m.kind === "written_off").reduce((t, m) => t + Math.abs(m.qty) * m.unit_cost, 0);
  const lostByPeople = issued.filter((i) => i.reason === "lost" || i.lost_on).reduce((t, i) => t + cost(i), 0);
  const stockVal = P.stock.reduce((t, s) => t + s.ok * s.unit_cost, 0);
  const perItem = P.items.map((it) => { const g = issued.filter((i) => i.item_id === it.item_id); const b = mv.filter((m) => m.item_id === it.item_id && m.kind === "received");
    const gq = g.reduce((t, i) => t + i.qty, 0), gc = g.reduce((t, i) => t + cost(i), 0); const uc = P.stock.find((s) => s.item_id === it.item_id)?.unit_cost || it.default_cost;
    const normHead = monthNorm(it.life_days) * uc; const head = gc / heads / months;
    return { it, bq: b.reduce((t, m) => t + m.qty, 0), bc: b.reduce((t, m) => t + m.qty * m.unit_cost, 0), gq, gc, rq: mv.filter((m) => m.item_id === it.item_id && m.kind === "returned").reduce((t, m) => t + m.qty, 0),
      miss: mv.filter((m) => m.item_id === it.item_id && ((m.kind === "count" && m.qty < 0) || m.kind === "lost")).reduce((t, m) => t + Math.abs(m.qty), 0), head, normHead }; }).filter((x) => x.bq || x.gq || x.rq || x.miss);
  const top = [...new Set(issued.map((i) => i.employee_id))].map((id) => { const g = issued.filter((i) => i.employee_id === id && i.reason !== "kit"); return { id, n: g.reduce((t, i) => t + i.qty, 0), c: g.reduce((t, i) => t + cost(i), 0), what: [...new Set(g.map((i) => P.itemMap.get(i.item_id)?.label))].join(", ") }; })
    .filter((x) => x.n > 0).sort((a, b) => b.c - a.c).slice(0, 10);
  const re = reissues(live, P.itemMap, P.policy?.early_pct ?? 0.5).filter((x) => inP(x.issue.issued_on) && x.flag);
  const issuers = [...new Set(issued.map((i) => i.issued_by ?? ""))].map((u) => { const g = issued.filter((i) => (i.issued_by ?? "") === u); return { u, n: g.length, c: g.reduce((t, i) => t + cost(i), 0), early: re.filter((x) => (x.issue.issued_by ?? "") === u).length }; }).sort((a, b) => b.c - a.c);
  const trend = Array.from({ length: 6 }, (_, k) => ymAdd(now, k - 5)).map((ym) => ({ ym, b: moves.filter((m) => m.kind === "received" && m.moved_on.slice(0, 7) === ym).reduce((t, m) => t + m.qty * m.unit_cost, 0), g: live.filter((i) => i.issued_on.slice(0, 7) === ym).reduce((t, i) => t + cost(i), 0) }));
  const tmax = Math.max(1, ...trend.flatMap((t) => [t.b, t.g]));
  const name = (id: string) => P.personMap.get(id)?.full_name ?? "Someone";

  return (
    <div className="space-y-4" data-ppe-dashboard>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select className="inp !w-auto" value={span} onChange={(e) => setSpan(e.target.value as "1" | "3" | "6")}><option value="1">Month</option><option value="3">3 months</option><option value="6">6 months</option></select>
        <span>ending</span><input type="month" className="inp !w-auto" max={now} value={end} onChange={(e) => setEnd(e.target.value || now)} />
        <span className="text-xs text-slate-500">{dm(from)} – {dm(to)} · {heads} people on site</span></div>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        {[["Bought", bought, ""], ["Given out", given, ""], ["Lost by people", lostByPeople, lostByPeople ? "text-rose-700" : ""], ["Missing from store", missing, missing ? "text-rose-700" : ""], ["In stock now", stockVal, ""]].map(([l, v, c]) => (
          <div key={l as string} className="card !py-3"><div className="lbl">{l as string}</div><div className={`text-xl font-semibold tabular-nums ${c}`}>{inr(v as number)}</div></div>))}
      </div>
      <ul className="sm:hidden space-y-2" data-ppe-items-cards>{perItem.map((x) => <li key={x.it.item_id} className="card !py-3 text-sm space-y-1">
        <div className="flex gap-2"><b className="flex-1 min-w-0">{x.it.label}</b><span className={`tabular-nums text-xs ${x.head > x.normHead * 1.25 ? "text-rose-700 font-semibold" : "text-slate-600"}`}>{inr(x.head)}/head/month (norm {inr(x.normHead)})</span></div>
        <div className="grid grid-cols-2 gap-x-3 text-xs text-slate-600"><span>Bought {q1(x.bq)} · {inr(x.bc)}</span><span>Given {q1(x.gq)} · {inr(x.gc)}</span><span>Returned {q1(x.rq)}</span><span className={x.miss ? "text-rose-700 font-semibold" : ""}>Missing {q1(x.miss)}</span></div></li>)}
        {!perItem.length && <li className="card text-sm text-slate-500">No PPE moved in this period.</li>}</ul>
      <div className="card !p-0 overflow-x-auto hidden sm:block"><table className="w-full text-sm min-w-[44rem]"><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr>
        <th className="text-left p-2.5">Item</th><th className="text-right">Bought</th><th className="text-right">Given out</th><th className="text-right">Returned</th><th className="text-right">Missing</th><th className="text-right pr-3">Per head / month (norm)</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{perItem.map((x) => <tr key={x.it.item_id}><td className="p-2.5 font-medium">{x.it.label}</td>
          <td className="text-right tabular-nums">{q1(x.bq)} · {inr(x.bc)}</td><td className="text-right tabular-nums">{q1(x.gq)} · {inr(x.gc)}</td><td className="text-right tabular-nums">{q1(x.rq)}</td>
          <td className={`text-right tabular-nums ${x.miss ? "text-rose-700 font-semibold" : ""}`}>{q1(x.miss)}</td>
          <td className={`text-right tabular-nums pr-3 ${x.head > x.normHead * 1.25 ? "text-rose-700 font-semibold" : ""}`}>{inr(x.head)} ({inr(x.normHead)})</td></tr>)}
          {!perItem.length && <tr><td colSpan={6} className="p-3 text-slate-500">No PPE moved in this period.</td></tr>}</tbody></table></div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card space-y-1 text-sm"><h3 className="font-semibold">Took the most (replacements and extras)</h3>
          {!top.length ? <p className="text-slate-500">Nobody yet.</p> : top.map((x) => <div key={x.id} className="flex gap-2"><span className="flex-1 min-w-0"><b>{name(x.id)}</b> <span className="text-xs text-slate-500">{x.what}</span></span><span className="tabular-nums">{q1(x.n)} · {inr(x.c)}</span></div>)}</div>
        <div className="card space-y-1 text-sm"><h3 className="font-semibold">Reissued before the norm</h3>
          {!re.length ? <p className="text-slate-500">None.</p> : re.slice(0, 15).map((x) => <div key={x.issue.id} className={x.flag === "red" ? "text-rose-700" : "text-amber-800"}>{dm(x.issue.issued_on)} · <b>{name(x.issue.employee_id)}</b>: {P.itemMap.get(x.issue.item_id)?.label} after {x.days} day{x.days === 1 ? "" : "s"} (norm {P.itemMap.get(x.issue.item_id)?.life_days}) · {REASON[x.issue.reason]}</div>)}</div>
        <div className="card space-y-1 text-sm"><h3 className="font-semibold">Handed out by</h3>
          {issuers.map((x) => <div key={x.u} className="flex gap-2"><span className="flex-1">{x.u ? P.names[x.u] ?? "someone" : "?"}</span><span className="tabular-nums">{x.n} given · {inr(x.c)}{x.early ? <span className="text-rose-700"> · {x.early} early</span> : null}</span></div>)}
          {!issuers.length && <p className="text-slate-500">Nothing given in this period.</p>}</div>
        <div className="card space-y-1.5 text-sm"><h3 className="font-semibold">Last 6 months</h3>
          {trend.map((t) => <div key={t.ym} className="grid grid-cols-[4.5rem_1fr] gap-2 items-center"><span className="text-xs text-slate-500">{mName(t.ym)}</span>
            <div className="space-y-0.5"><div className="h-2 rounded bg-sky-400" style={{ width: `${(t.b / tmax) * 100}%` }} title={`Bought ${inr(t.b)}`} /><div className="h-2 rounded bg-violet-500" style={{ width: `${(t.g / tmax) * 100}%` }} title={`Given out ${inr(t.g)}`} />
              <div className="text-[10px] text-slate-500">bought {inr(t.b)} · given {inr(t.g)}</div></div></div>)}
          <p className="text-[11px] text-slate-500"><span className="inline-block w-2 h-2 rounded bg-sky-400" /> bought · <span className="inline-block w-2 h-2 rounded bg-violet-500" /> given out</p></div>
      </div>
    </div>
  );
}
