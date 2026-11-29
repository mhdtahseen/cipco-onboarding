"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { usePerms } from "@/lib/perms";
import { levelRank } from "@/lib/permissions";
import { DEFAULT_CFG, calcSalary, type SalaryCfg } from "@/lib/salary";
import { fmtDateLong } from "@/lib/format";
import { istToday } from "@/lib/attendance";
import SalaryEditor from "@/components/SalaryEditor";
import type { Employee } from "@/lib/types";

// Employee → Salary: the salary in force, revising it (type, date, reason, old → new), every revision with who made it (replaced ones kept,
// crossed out), and the person's one-off payroll items. Revising needs Edit on Payroll; taking back the latest revision needs Full.
// Everything goes through salary_revise / salary_revision_remove (2026-11-salary-revisions.sql), which also keep the employee record's salary in step.

type Kind = "initial" | "appraisal" | "promotion" | "correction" | "revision" | "other";
type Rev = { id: string; effective_from: string; salary: Partial<SalaryCfg>; monthly_ctc: number | null; note: string; kind?: Kind; reason?: string; created_by: string | null; created_at: string; superseded_at?: string | null; superseded_by_rev?: string | null };
type Adj = { id: string; pay_month: string; kind: string; label: string; amount: number; days: number | null; reason: string; project_id: string };
const KIND_LABEL: Record<Kind, string> = { initial: "Starting salary", appraisal: "Appraisal", promotion: "Promotion", correction: "Correction", revision: "Revision", other: "Other" };
const KIND_TONE: Record<Kind, string> = { initial: "bg-slate-100 text-slate-700", appraisal: "bg-emerald-50 text-emerald-800", promotion: "bg-blue-50 text-blue-800", correction: "bg-amber-50 text-amber-800", revision: "bg-slate-100 text-slate-700", other: "bg-slate-100 text-slate-700" };
const rs = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const when = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const monthOf = (iso: string) => new Date(iso.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** The figures that describe a salary: the daily rate, or CTC / gross / in-hand a month, and what comes off. */
function figures(s: Partial<SalaryCfg> | null | undefined, gender: string | null) {
  if (!s || !(Number(s.amount) > 0)) return null;
  const cfg = { ...DEFAULT_CFG, ...s } as SalaryCfg; const c = calcSalary(cfg, gender); if (!c) return null;
  const daily = cfg.basis === "daily";
  return { daily, cfg, c, key: daily ? Number(cfg.amount) : c.monthly.ctc, head: daily ? `${rs(Number(cfg.amount))} a day` : `${rs(c.monthly.ctc)} CTC a month`,
    sub: daily ? `≈ ${rs(c.monthly.gross)} a month at ${cfg.days_per_month ?? 26} days` : `${rs(c.monthly.gross)} gross · ${rs(c.monthly.net)} in hand`,
    pf: !daily && cfg.pf_applicable, esi: c.monthly.esi > 0, basis: daily ? "Daily wage" : cfg.basis === "ctc" ? "Fixed on CTC" : cfg.basis === "inhand" ? "Fixed on in-hand" : "Fixed on gross" };
}

export default function SalaryTab({ emp, onChange }: { emp: Employee; onChange: (e: Employee) => void }) {
  const p = usePerms(); const lvl = levelRank(p.open("payroll")); const canEdit = lvl >= 3, canFull = lvl >= 4;
  const [revs, setRevs] = useState<Rev[] | null>(null); const [adjs, setAdjs] = useState<Adj[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({}); const [projects, setProjects] = useState<Record<string, string>>({});
  const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  const today = istToday(); const g = emp.gender;

  const load = useCallback(async () => {
    const sb = supabase();
    const [h, a, u, pr] = await Promise.all([
      sb.from("salary_history").select("*").eq("employee_id", emp.id).order("effective_from", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("payroll_adjustments").select("id,pay_month,kind,label,amount,days,reason,project_id").eq("employee_id", emp.id).is("voided_at", null).order("pay_month", { ascending: false }).limit(200),
      sb.from("user_profiles").select("user_id, full_name"),
      sb.from("projects").select("id, name"),
    ]);
    if (h.error) setErr(h.error.message);
    setRevs((h.data || []) as Rev[]);
    setAdjs(a.error ? [] : ((a.data || []) as Adj[]).map((x) => ({ ...x, amount: Number(x.amount), days: x.days == null ? null : Number(x.days) })));   // no Payroll view: the list just stays empty
    setNames(Object.fromEntries(((u.data || []) as { user_id: string; full_name: string }[]).filter((x) => x.full_name).map((x) => [x.user_id, x.full_name])));
    setProjects(Object.fromEntries(((pr.data || []) as { id: string; name: string }[]).map((x) => [x.id, x.name])));
  }, [emp.id]);
  useEffect(() => { void load(); }, [load]);

  const live = useMemo(() => (revs ?? []).filter((r) => !r.superseded_at).sort((a, b) => a.effective_from.localeCompare(b.effective_from)), [revs]);
  const migrated = !revs?.length || "kind" in revs[0];
  const inForce = [...live].reverse().find((r) => r.effective_from <= today);
  const upcoming = live.filter((r) => r.effective_from > today);
  const curSal = inForce?.salary ?? (live.length ? null : emp.salary);
  const cur = figures(curSal, g);

  // ── revise ──
  const hasSalary = Number(emp.salary?.amount) > 0;
  const blank = () => ({ cfg: { ...(emp.salary ?? {}) } as Partial<SalaryCfg>, kind: (hasSalary ? "appraisal" : "initial") as Kind, from: hasSalary ? (emp.join_date && emp.join_date > today ? emp.join_date : today) : (emp.join_date ?? today), reason: "" });
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const next = form ? figures(form.cfg, g) : null; const before = form ? figures([...live].reverse().find((r) => r.effective_from < form.from)?.salary ?? (live.length ? null : emp.salary), g) : null;
  const replaces = form ? live.filter((r) => r.effective_from >= form.from) : [];
  const formErr = !form ? "" : !/^\d{4}-\d{2}-\d{2}$/.test(form.from) ? "Pick the date it applies from." : emp.join_date && form.from < emp.join_date ? `It can't start before the joining date (${fmtDateLong(emp.join_date)}).` : !next ? "Enter the salary amount." : (form.kind === "correction" || form.kind === "other") && !form.reason.trim() ? "Say what is being corrected or why." : "";
  async function save() {
    if (!form || formErr) return; setBusy(true); setErr("");
    const { error } = await supabase().rpc("salary_revise", { p_employee: emp.id, p_from: form.from, p_salary: { ...DEFAULT_CFG, ...form.cfg }, p_ctc: next?.c.monthly.ctc ?? null, p_kind: form.kind, p_reason: form.reason.trim() });
    if (error) { setBusy(false); setErr(/salary_revise|schema cache|could not find the function/i.test(error.message) ? "Saving a salary needs the 2026-11-salary-revisions.sql migration. Run it in Supabase, then try again." : error.message); return; }
    const { data } = await supabase().from("employees").select("*").eq("id", emp.id).single(); if (data) onChange(data as Employee);
    setBusy(false); setForm(null); setMsg("Salary saved ✓ Recalculate any draft payroll it affects."); setTimeout(() => setMsg(""), 6000); void load();
  }
  async function takeBack(r: Rev) {
    if (!confirm(`Take back the ${KIND_LABEL[r.kind ?? "revision"].toLowerCase()} from ${fmtDateLong(r.effective_from)}? It stays in the list as taken back, and the revisions it replaced apply again.`)) return;
    setBusy(true); setErr(""); const { error } = await supabase().rpc("salary_revision_remove", { p_rev: r.id });
    if (error) { setBusy(false); setErr(error.message); return; }
    const { data } = await supabase().from("employees").select("*").eq("id", emp.id).single(); if (data) onChange(data as Employee);
    setBusy(false); void load();
  }

  if (!revs) return <div className="card"><div className="skeleton h-24 w-full" /></div>;
  const latestLive = live[live.length - 1];
  const prevLive = (r: Rev) => [...live].reverse().find((x) => x.effective_from < r.effective_from);
  const pct = (a: number, b: number) => (a > 0 ? ((b - a) / a) * 100 : 0);
  const change = (from: ReturnType<typeof figures>, to: ReturnType<typeof figures>) => {
    if (!from || !to) return null; const d = to.key - from.key; const parts: string[] = [];
    if (Math.abs(d) >= 1) parts.push(`${d > 0 ? "+" : "−"}${rs(Math.abs(d))}${to.daily ? " a day" : ""} (${d > 0 ? "+" : "−"}${Math.abs(pct(from.key, to.key)).toFixed(1)}%)`);
    if (from.pf !== to.pf) parts.push(to.pf ? "PF on" : "PF off"); if (from.daily !== to.daily) parts.push(to.daily ? "now daily wage" : "now salaried");
    return parts.length ? parts.join(" · ") : "Same amount";
  };

  return (
    <div className="space-y-4">
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700">{msg}</p>}
      {!migrated && <p className="text-xs text-amber-700">Revision types, reasons and replaced revisions need the 2026-11-salary-revisions.sql migration. Until then the list shows what is recorded.</p>}

      <div className="card space-y-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1"><div className="lbl">Salary now</div>
            {cur ? <><div className="text-2xl font-semibold tabular-nums">{cur.head}</div><div className="text-sm text-slate-600">{cur.sub}</div></> : <div className="text-slate-500">No salary set yet.</div>}
          </div>
          {canEdit && !form && <button className="btn btn-primary" onClick={() => setForm(blank())}>{hasSalary ? "Revise salary" : "Set salary"}</button>}
        </div>
        {cur && <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="pill">{cur.basis}</span><span className={`pill ${cur.pf ? "" : "!bg-slate-100 !text-slate-500"}`}>{cur.pf ? "PF deducted" : "No PF"}</span><span className={`pill ${cur.esi ? "" : "!bg-slate-100 !text-slate-500"}`}>{cur.esi ? "ESI" : "No ESI"}</span>
          {inForce && <span className="text-slate-500 self-center">since {fmtDateLong(inForce.effective_from)}</span>}</div>}
        {upcoming.map((u) => { const f = figures(u.salary, g); return <p key={u.id} className="text-sm text-blue-800">Coming: {f?.head ?? "—"} from {fmtDateLong(u.effective_from)}{f && cur ? ` (${change(cur, f)})` : ""}</p>; })}
        {!canEdit && <p className="text-xs text-slate-500">Changing a salary needs Edit on Payroll.</p>}
      </div>

      {form && <div className="card space-y-4 border-blue-200 fade-in">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">{hasSalary ? "Revise salary" : "Set salary"}</h3><button className="btn btn-sm" onClick={() => setForm(null)}>Cancel</button></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label className="lbl" htmlFor="rev-kind">Type</label><select id="rev-kind" className="inp" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Kind })}>
            {(hasSalary ? ["appraisal", "promotion", "correction", "revision", "other"] : ["initial", "correction"]).map((k) => <option key={k} value={k}>{KIND_LABEL[k as Kind]}</option>)}</select>
            <p className="text-xs text-slate-400 mt-1">{form.kind === "correction" ? "Fixing a wrong salary or PF / ESI setting, not a raise." : form.kind === "appraisal" ? "A raise after a review." : form.kind === "promotion" ? "A new role or grade." : ""}</p></div>
          <div><label className="lbl" htmlFor="rev-from">Applies from</label><input id="rev-from" type="date" className="inp" min={emp.join_date ?? undefined} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
            <p className="text-xs text-slate-400 mt-1">{emp.join_date ? `Not before joining (${fmtDateLong(emp.join_date)}).` : ""} A date in a month already paid shows its arrears on the next payroll run, to pay if you choose.</p></div>
          <div><label className="lbl" htmlFor="rev-why">Reason {form.kind === "correction" || form.kind === "other" ? "" : <span className="font-normal text-slate-400">(optional)</span>}</label><input id="rev-why" className="inp" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder={form.kind === "correction" ? "e.g. PF is not applicable" : "e.g. Annual appraisal 2026"} /></div>
        </div>
        <SalaryEditor value={form.cfg} gender={g} onChange={(c) => setForm({ ...form, cfg: c })} />
        <div className="rounded-xl bg-slate-50 p-3 text-sm space-y-1">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr] items-center">
            <div><div className="text-xs text-slate-500">Before {fmtDateLong(form.from)}</div><div className="font-medium">{before?.head ?? "No salary"}</div>{before && <div className="text-xs text-slate-500">{before.sub} · {before.pf ? "PF" : "no PF"}</div>}</div>
            <div className="text-slate-400 text-center">→</div>
            <div><div className="text-xs text-slate-500">From {fmtDateLong(form.from)}</div><div className="font-medium">{next?.head ?? "—"}</div>{next && <div className="text-xs text-slate-500">{next.sub} · {next.pf ? "PF" : "no PF"}</div>}</div>
          </div>
          {before && next && <div className="font-medium">{change(before, next)}</div>}
          {replaces.length > 0 && <p className="text-amber-800">This replaces {replaces.map((r) => `the ${KIND_LABEL[r.kind ?? "revision"].toLowerCase()} from ${fmtDateLong(r.effective_from)}`).join(", ")}. They stay in the history, marked as replaced.</p>}
        </div>
        {formErr && <p className="text-sm text-amber-800">{formErr}</p>}
        <div className="flex gap-2"><button className="btn btn-primary" disabled={busy || !!formErr} onClick={save}>{busy ? "Saving…" : "Save salary"}</button></div>
      </div>}

      <div className="card space-y-2"><h3 className="font-semibold">Revisions</h3>
        {!revs.length ? <p className="text-sm text-slate-500">{hasSalary ? "Only the starting salary so far. Revisions you make appear here." : "Nothing yet."}</p> :
        <ul className="divide-y divide-slate-100">{revs.map((r) => { const f = figures(r.salary, g); const gone = !!r.superseded_at; const pv = gone ? null : prevLive(r); const k = (r.kind ?? (r.note === "Salary before the first revision" ? "initial" : "revision")) as Kind;
          const by = r.superseded_by_rev ? revs.find((x) => x.id === r.superseded_by_rev) : null;
          return <li key={r.id} className={`py-2.5 flex flex-wrap items-start gap-x-3 gap-y-1 text-sm ${gone ? "opacity-60" : ""}`}>
            <span className="w-full sm:w-24 shrink-0 tabular-nums text-slate-600">{when(r.effective_from)}</span>
            <span className="min-w-0 flex-1">
              <span className={`inline-block rounded-full px-2 py-0.5 text-xs mr-2 ${KIND_TONE[k]}`}>{KIND_LABEL[k]}</span>
              <span className={`font-medium ${gone ? "line-through" : ""}`}>{f?.head ?? "—"}</span>{f && <span className="text-xs text-slate-500"> · {f.sub} · {f.pf ? "PF" : "no PF"}</span>}
              {pv && f && <span className="block text-xs text-slate-600">{change(figures(pv.salary, g), f)}</span>}
              {(r.reason || (r.note && k !== "initial")) && <span className="block text-xs text-slate-600">{r.reason || r.note}</span>}
              <span className="block text-xs text-slate-400">{r.created_by && names[r.created_by] ? `${names[r.created_by]} · ` : ""}recorded {when(r.created_at)}{gone ? ` · ${by ? `replaced by the ${KIND_LABEL[by.kind ?? "revision"].toLowerCase()} from ${fmtDateLong(by.effective_from)}` : "taken back"} on ${when(r.superseded_at!)}` : ""}</span>
            </span>
            {canFull && !gone && r.id === latestLive?.id && (live.length > 1 || revs.some((x) => x.superseded_by_rev === r.id)) && <button className="text-xs text-red-700 underline" disabled={busy} onClick={() => takeBack(r)}>Take back</button>}
          </li>; })}</ul>}
      </div>

      <div className="card space-y-2"><div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">One-off payroll items</h3><Link className="text-xs text-blue-700 underline" href="/payroll">Open payroll</Link></div>
        <p className="text-xs text-slate-500">Bonuses, deductions, LOP waivers and the run's ticks for {emp.full_name}, added on the payroll runs. They change one month's pay, not the salary.</p>
        {adjs === null ? <div className="skeleton h-10 w-full" /> : !adjs.length ? <p className="text-sm text-slate-500">None.</p> :
        <ul className="divide-y divide-slate-100 text-sm">{adjs.map((a) => <li key={a.id} className="py-2 flex flex-wrap gap-x-3">
          <span className="w-20 shrink-0 text-slate-600">{monthOf(a.pay_month)}</span>
          <span className="flex-1 min-w-0">{a.kind === "deduction" ? "− " : a.kind === "earning" ? "+ " : ""}{a.label}{a.kind === "lop_waiver" ? ` (${a.days} day${a.days === 1 ? "" : "s"})` : a.kind === "earning" || a.kind === "deduction" ? ` ${rs(a.amount)}` : ""}
            {a.reason && <span className="text-xs text-slate-500"> · {a.reason}</span>}{projects[a.project_id] && <span className="text-xs text-slate-400"> · {projects[a.project_id]}</span>}</span>
        </li>)}</ul>}
      </div>
    </div>
  );
}
