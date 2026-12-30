"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { creditWindow, expectedLine, fundsNeeded, monthEnd, monthName, statDue, type Adjustment, type Expected } from "@/lib/payroll";
import { fetchPayroll, bonusFor, otFor, owedFrom, type PayData } from "@/lib/payrollData";

// "Expected for <this month>": what this month's salaries will come to, at any time, with or without a payroll run, so the money can be kept ready.
// Always the current month and every active project (the share of one project is in the small print, or only that project when `only` is set).
// Worked out the way the payroll run does: days already marked count as marked; every other day up to the month end is taken as present (the weekly
// off stays off). People who joined after the 20th of last month are in it with their days from joining; this month's adjustments, advance recoveries
// and ticked revision arrears too. A project whose month is approved counts its approved figures. Used on Payroll → Payroll run and on Expenses → Due.
type Proj = { id: string; name: string };
type Row = { pid: string; e: PayData["emps"][number]; r: Expected };
const rs = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const dshort = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const span = (a: string, b: string) => `${Number(a.slice(8))}–${dshort(b)}`;

export type SalarySets = { sets: { p: Proj; d: PayData }[] | null; err: string };
/** Every active project's payroll data for this month (loads once per month; `enabled` false loads nothing). */
export function useExpectedSalary(today: string, enabled = true): SalarySets {
  const ym = today.slice(0, 7);
  const [sets, setSets] = useState<SalarySets["sets"]>(null); const [err, setErr] = useState("");
  useEffect(() => {
    if (!enabled) return; let alive = true; setSets(null); setErr("");
    (async () => {
      const { data, error } = await supabase().from("projects").select("id, name").eq("status", "active").order("name");
      if (error) { if (alive) { setErr(error.message); setSets([]); } return; }
      const got = await Promise.all(((data ?? []) as Proj[]).map(async (p) => ({ p, ...(await fetchPayroll(p.id, ym)) })));
      if (!alive) return; setSets(got.filter((g) => g.d).map((g) => ({ p: g.p, d: g.d! }))); setErr(got.filter((g) => g.err).map((g) => `${g.p.name}: ${g.err}`).join(" · "));
    })();
    return () => { alive = false; };
  }, [ym, enabled]);
  return { sets, err };
}
/** Per project: approved (its approved lines) or the forecast rows, and the funds they need. */
export function salaryView(sets: { p: Proj; d: PayData }[], ym: string, today: string) {
  return sets.map(({ p, d }) => {
    const approved = d.run?.status === "approved";
    const rows: Row[] = approved ? [] : d.emps.map((e) => ({ pid: p.id, e, r: expectedLine(e, ym, d.att[e.id] ?? {}, d.revs[e.id] ?? [], d.adjs.filter((a) => a.employee_id === e.id && !a.voided_at) as Adjustment[], owedFrom(d, e.id), d.revArr[e.id] ?? [], today, d.leave?.[e.id] ?? {}, otFor(d, e.id), bonusFor(d, e.id)) }));
    const lines = approved ? d.lines : rows.filter((x) => x.r.line).map((x) => x.r.line!);
    return { p, d, approved, rows, money: fundsNeeded(lines) };
  });
}

export default function ExpectedCard({ today, focus, only = false, where = "payroll", data }: { today: string; focus?: string; only?: boolean; where?: "payroll" | "due" | "inline"; data?: SalarySets }) {
  const ym = today.slice(0, 7);
  const own = useExpectedSalary(today, !data); const { sets, err } = data ?? own; const [open, setOpen] = useState(where === "inline");
  const view = useMemo(() => salaryView((sets ?? []).filter((s) => !only || !focus || s.p.id === focus), ym, today), [sets, only, focus, ym, today]);

  if (!sets) return <div className="rounded-2xl border border-slate-200/80 bg-white p-3" data-expected-card><div className="text-xs text-slate-500">Expected for {monthName(ym)}</div><div className="skeleton h-7 w-40 mt-1" /></div>;
  if (!view.length) return err && where === "payroll" ? <p className="text-xs text-slate-400">Expected salaries for {monthName(ym)} couldn't be worked out: {err}</p> : null;

  const counted = view.flatMap((v) => v.rows.filter((x) => x.r.line));
  const money = fundsNeeded(view.flatMap((v) => (v.approved ? v.d.lines : counted.filter((x) => x.pid === v.p.id).map((x) => x.r.line!))));
  if (where === "due" && money.total <= 0) return null;   // nothing to forecast (or payroll not readable here)
  const assumed = counted.reduce((s, x) => s + x.r.assumedAhead + x.r.assumedGap, 0);
  const approvedSum = view.filter((v) => v.approved).reduce((s, v) => s + v.money.total, 0);
  const allApproved = view.every((v) => v.approved);
  const share = !only && focus && view.length > 1 ? view.find((v) => v.p.id === focus) : undefined;
  const win = creditWindow(ym); const pf = statDue(ym, "pf"), esi = statDue(ym, "esi");
  const left = view.flatMap((v) => v.rows.filter((x) => x.r.treatment === "in_run" && !x.r.line && !x.r.withheld));
  const next = view.flatMap((v) => v.rows.filter((x) => x.r.treatment === "next_run"));
  const pname = (id: string) => view.find((v) => v.p.id === id)?.p.name ?? "";
  const many = view.length > 1;

  return (
    <section className="rounded-2xl border border-blue-200 bg-blue-50/60 p-3 space-y-1.5" data-expected-card>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <div className="text-sm text-blue-900">{where === "inline" ? "By person: salaries with PF, ESI and PT" : allApproved ? `${monthName(ym)} salaries · approved` : where === "due" ? `${monthName(ym)} salaries (expected)` : `Expected for ${monthName(ym)} · keep ready`}</div>
        <div className="text-2xl font-semibold tabular-nums text-blue-950 sm:ml-auto" data-expected-total>{rs(money.total)}</div>
      </div>
      <div className="text-xs text-slate-700 tabular-nums">Salaries {rs(money.net)} ({span(win.from, win.to)}) · PF/ESI {rs(money.pf + money.esi)} ({pf === esi ? dshort(pf) : `${dshort(pf)} / ${dshort(esi)}`}) · PT {rs(money.pt)} ({dshort(statDue(ym, "pt"))})</div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
        <span>{only ? pname(focus ?? "") || "This project" : many ? `All ${view.length} projects` : view[0].p.name}{share ? ` · ${share.p.name} ${rs(share.money.total)}` : ""}</span>
        {assumed > 0 && <span className="text-amber-800">assumes {assumed} unmarked day{assumed === 1 ? "" : "s"} present until {dshort(monthEnd(ym))}</span>}
        {approvedSum > 0 && !allApproved && <span className="text-emerald-800">approved: {rs(approvedSum)}</span>}
        {where === "due" && <span>not in the totals above</span>}
        <button className="ml-auto text-blue-700 underline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "Details ▸"}</button>
      </div>
      {open && <div className="space-y-2 pt-1">
        <div className="rounded-xl bg-white border border-slate-200/80 overflow-x-auto"><table className="w-full text-sm min-w-[40rem]"><thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr>
          <th className="text-left p-2">Employee</th>{many && <th className="text-left">Project</th>}<th className="text-right">Days marked / assumed</th><th className="text-right">Gross</th><th className="text-right">Net</th><th className="text-right pr-3">Funds</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {counted.map((x) => { const l = x.r.line!; const flags = x.r.flags.filter((t) => !/^\d+ LOP days$|nothing to pay/.test(t)); return (
              <tr key={x.pid + x.e.id}><td className="p-2"><div className="font-medium">{x.e.full_name}</div><div className="text-xs text-slate-400">{x.e.emp_no ?? ""}{l.kind === "daily" ? " · daily" : ""}{flags.length > 0 && <span className="text-amber-700"> ⚑ {flags.join(" · ")}</span>}</div></td>
                {many && <td className="text-slate-600">{pname(x.pid)}</td>}
                <td className="text-right tabular-nums">{x.r.marked} / <span className={x.r.assumedAhead + x.r.assumedGap ? "text-blue-700" : ""}>{x.r.assumedAhead + x.r.assumedGap}</span></td>
                <td className="text-right tabular-nums">{rs(l.gross)}</td><td className="text-right tabular-nums">{rs(l.net)}</td><td className="text-right tabular-nums pr-3 font-medium">{rs(fundsNeeded([l]).total)}</td></tr>); })}
            {view.filter((v) => v.approved).flatMap((v) => v.d.lines.map((l) => <tr key={l.id} className="text-slate-500"><td className="p-2">{(l.snapshot?.name as string) ?? ""}<div className="text-xs">approved</div></td>{many && <td>{v.p.name}</td>}<td className="text-right">—</td><td className="text-right tabular-nums">{rs(l.gross)}</td><td className="text-right tabular-nums">{rs(l.net)}</td><td className="text-right tabular-nums pr-3">{rs(fundsNeeded([l]).total)}</td></tr>))}
          </tbody></table>
          {!counted.length && !view.some((v) => v.approved && v.d.lines.length) && <p className="p-4 text-center text-sm text-slate-500">Nobody to pay for {monthName(ym)}.</p>}</div>
        <p className="text-[11px] text-slate-500">Blue = days taken as present. Funds = net pay + PF and ESI (both shares) + Professional Tax; fines and advance recoveries stay with the company. Gross {rs(money.gross)} · cost to company {rs(money.ctc)}. It changes as attendance is marked: absences marked later lower it.</p>
        {left.length > 0 && <p className="text-[11px] text-rose-800">Not counted (no salary set): {left.map((x) => x.e.full_name).join(", ")}.</p>}
        {next.length > 0 && <p className="text-[11px] text-slate-500">Joined or left after the 20th, so paid next month: {next.map((x) => { const lv = !!x.e.left_on && x.e.left_on.slice(0, 7) === ym; return `${x.e.full_name} (${lv ? "left" : "joined"} ${dshort(lv ? x.e.left_on! : x.e.join_date!)})`; }).join(", ")}.</p>}
        {err && <p className="text-[11px] text-amber-800">{err}</p>}
      </div>}
    </section>
  );
}
