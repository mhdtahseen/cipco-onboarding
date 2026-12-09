"use client";
import { Fragment, useMemo, useState } from "react";
import { CATEGORY_LABEL, type Category } from "@/lib/paymentsDueLabels";
import type { PaymentsDue } from "@/lib/paymentsDueData";
import ExpectedCard, { salaryView, type SalarySets } from "@/components/payroll/ExpectedCard";

// "Expected for <this month>": everything that will need paying for this month, at any time in the month, so the money can be kept ready.
// Per payee: bills already billed and unpaid (any month), plus this month not billed yet: what is recorded so far and the rest of the month
// (meals and per-trip transport at the last 7 days' average, a monthly vehicle, rented items to the month end, next month's rent due on the 1st;
// worked out by the Payments due loader), plus this month's salaries, PF, ESI and PT from the salary forecast (a project whose month is
// approved uses its approved payroll instead). Gas deliveries and equipment hours come in bursts, so they go on at their average a day since the 1st.
export type MERow = { key: string; pid: string; project: string; name: string; billed: number; month: number; notes: string[] };
export type MECat = { category: Category; rows: MERow[]; billed: number; month: number; total: number };
export type MonthEnd = { ym: string; cats: MECat[]; billed: number; month: number; total: number; salaryLoading: boolean; salaryErr: string };
const ORDER: Category[] = ["salary", "statutory", "food", "transport", "accommodation", "purchases", "gas", "equipment", "mobilisation"];
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const split = (billed: number, month: number) => [billed >= 0.5 && `unpaid bills ${inr(billed)}`, month >= 0.5 && `this month ${inr(month)}`].filter(Boolean).join(" · ");
const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

export function monthEndOf(d: PaymentsDue | null, salary: SalarySets, project: string, today: string): MonthEnd | null {
  if (!d) return null; const ym = today.slice(0, 7);
  const sal = salaryView(salary.sets ?? [], ym, today); const approvedNow = new Set(sal.filter((v) => v.approved).map((v) => v.p.id));
  const rows = new Map<string, MERow & { category: Category }>(); const pname = new Map<string, string>();
  d.projects.forEach((p) => pname.set(p.id, p.name)); sal.forEach((v) => pname.set(v.p.id, v.p.name));
  const rowOf = (pid: string, key: string, category: Category, name: string) => { const k = `${pid}|${key}`; return rows.get(k) ?? rows.set(k, { key: k, pid, project: pname.get(pid) ?? "", name, billed: 0, month: 0, notes: [], category }).get(k)!; };
  d.projects.filter((p) => !project || p.id === project).forEach((p) => p.payees.forEach((x) => {
    // this month's payroll (a draft, or approved): taken from the forecast unless the month is approved here, so it isn't counted twice
    const items = (x.items ?? []).filter((i) => !((x.category === "salary" || x.category === "statutory") && i.month >= ym && !(salary.sets && approvedNow.has(p.id))));
    const billed = items.filter((i) => i.state !== "running").reduce((s, i) => s + Math.max(0, i.total - i.paid), 0), soFar = items.filter((i) => i.state === "running").reduce((s, i) => s + i.total, 0);
    if (billed < 0.5 && soFar < 0.5) return;
    const r = rowOf(p.id, x.key, x.category, x.name); r.billed += billed; r.month += soFar; if (soFar >= 0.5) r.notes.push(`${inr(soFar)} recorded so far this month`);
  }));
  (d.monthEnd ?? []).filter((l) => !project || l.pid === project).forEach((l) => { const r = rowOf(l.pid, l.key, l.category, l.name); r.month += l.amount; r.notes.push(`+ ${inr(l.amount)}: ${l.note}`); });
  sal.filter((v) => !approvedNow.has(v.p.id) && (!project || v.p.id === project)).forEach((v) => {
    const assumed = v.rows.reduce((s, x) => s + x.r.assumedAhead + x.r.assumedGap, 0), people = v.rows.filter((x) => x.r.line).length; if (!people) return;
    const s = rowOf(v.p.id, "salary:forecast", "salary", `${monthName(ym)} salaries (expected)`); s.month += v.money.net; s.notes.push(`${people} ${people === 1 ? "person" : "people"}, net pay${assumed ? `; ${assumed} unmarked day${assumed === 1 ? "" : "s"} taken as present` : ""}`);
    const st = v.money.pf + v.money.esi + v.money.pt; if (st >= 0.5) { const t = rowOf(v.p.id, "statutory:forecast", "statutory", `PF, ESI and PT for ${monthName(ym)} (expected)`); t.month += st; t.notes.push(`PF ${inr(v.money.pf)} · ESI ${inr(v.money.esi)} (both shares) · PT ${inr(v.money.pt)}`); }
  });
  const cats = ORDER.map((c) => { const rs = [...rows.values()].filter((r) => r.category === c && r.billed + r.month >= 0.5).sort((a, b) => b.billed + b.month - (a.billed + a.month)); return { category: c, rows: rs, billed: rs.reduce((s, r) => s + r.billed, 0), month: rs.reduce((s, r) => s + r.month, 0), total: rs.reduce((s, r) => s + r.billed + r.month, 0) }; }).filter((c) => c.rows.length);
  return { ym, cats, billed: cats.reduce((s, c) => s + c.billed, 0), month: cats.reduce((s, c) => s + c.month, 0), total: cats.reduce((s, c) => s + c.total, 0), salaryLoading: !salary.sets, salaryErr: salary.err };
}

export default function MonthEndPanel({ me, salary, project, today }: { me: MonthEnd; salary: SalarySets; project: string; today: string }) {
  const [open, setOpen] = useState<Set<Category>>(new Set()); const [all, setAll] = useState(false);
  const flip = (c: Category) => setOpen((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); return n; });
  const many = useMemo(() => new Set(me.cats.flatMap((c) => c.rows.map((r) => r.pid))).size > 1, [me]);
  return (
    <section className="rounded-2xl border border-blue-200 bg-blue-50/50 p-3 space-y-2" data-month-end>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="font-medium text-blue-950">Expected for {monthName(me.ym)}</h2>
        <span className="text-xs text-slate-600">everything to pay for this month: unpaid bills, plus this month to the month end</span>
        <div className="sm:ml-auto text-2xl font-semibold tabular-nums text-blue-950" data-month-end-total>{inr(me.total)}</div>
      </div>
      {me.salaryLoading && <p className="text-xs text-slate-500">Working out salaries…</p>}
      {!me.salaryLoading && me.salaryErr && <p className="text-xs text-amber-800">Salaries couldn't be forecast for every project: {me.salaryErr}</p>}
      <div className="rounded-xl bg-white border border-slate-200/80 overflow-x-auto"><table className="w-full text-sm">
        <thead className="text-[11px] uppercase tracking-wide text-slate-400"><tr><th className="text-left p-2">What</th><th className="text-right hidden sm:table-cell">Unpaid bills</th><th className="text-right hidden sm:table-cell">This month, expected</th><th className="text-right pr-3">To keep ready</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{me.cats.map((c) => { const isOpen = all || open.has(c.category); return (<Fragment key={c.category}>
          <tr className="cursor-pointer hover:bg-slate-50" onClick={() => flip(c.category)}><td className="p-2 font-medium"><span className="text-slate-400 mr-1">{isOpen ? "▾" : "▸"}</span>{CATEGORY_LABEL[c.category]} <span className="text-xs font-normal text-slate-400">{c.rows.length}</span><div className="sm:hidden text-[11px] font-normal text-slate-500 pl-4">{split(c.billed, c.month)}</div></td>
            <td className="text-right tabular-nums hidden sm:table-cell">{c.billed >= 0.5 ? inr(c.billed) : <span className="text-slate-300">–</span>}</td><td className="text-right tabular-nums hidden sm:table-cell">{c.month >= 0.5 ? inr(c.month) : <span className="text-slate-300">–</span>}</td><td className="text-right tabular-nums pr-3 font-semibold">{inr(c.total)}</td></tr>
          {isOpen && c.rows.map((r) => <tr key={r.key} className="bg-slate-50/60 text-[13px]"><td className="py-1.5 pl-7 pr-2"><div>{r.name}{many && <span className="text-xs text-slate-400"> · {r.project}</span>}</div>{r.notes.map((n, i) => <div key={i} className="text-[11px] text-slate-500">{n}</div>)}<div className="sm:hidden text-[11px] text-slate-500">{split(r.billed, r.month)}</div></td>
            <td className="text-right tabular-nums align-top pt-1.5 hidden sm:table-cell">{r.billed >= 0.5 ? inr(r.billed) : ""}</td><td className="text-right tabular-nums align-top pt-1.5 hidden sm:table-cell">{r.month >= 0.5 ? inr(r.month) : ""}</td><td className="text-right tabular-nums pr-3 align-top pt-1.5">{inr(r.billed + r.month)}</td></tr>)}
          {isOpen && c.category === "salary" && salary.sets && <tr className="bg-slate-50/60"><td colSpan={4} className="p-2 max-w-0 sm:max-w-none overflow-x-auto"><ExpectedCard today={today} focus={project || undefined} only={!!project} where="inline" data={salary} /></td></tr>}
        </Fragment>); })}
          <tr className="font-semibold"><td className="p-2">Total<div className="sm:hidden text-[11px] font-normal text-slate-500">{split(me.billed, me.month)}</div></td><td className="text-right tabular-nums hidden sm:table-cell">{inr(me.billed)}</td><td className="text-right tabular-nums hidden sm:table-cell">{inr(me.month)}</td><td className="text-right tabular-nums pr-3">{inr(me.total)}</td></tr></tbody></table>
        {!me.cats.length && <p className="p-4 text-center text-sm text-slate-500">Nothing expected for {monthName(me.ym)}.</p>}</div>
      <div className="flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500"><span>Unpaid bills: everything billed and not paid yet, of any month (including overdue). This month: what is recorded so far and not billed, plus the rest of the month: meals and per-trip transport at the last 7 days' average a day, monthly vehicles, rented items to the month end, gas and equipment hours at their average a day since the 1st, next month's room rent due on the 1st, and this month's salaries with PF, ESI and PT (unmarked days taken as present). Bills received but not approved are not in it (see "Not in these totals").</span>
        <button className="ml-auto text-blue-700 underline" onClick={() => setAll(!all)}>{all ? "Collapse all" : "Expand all"}</button></div>
    </section>
  );
}
