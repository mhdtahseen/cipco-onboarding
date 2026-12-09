"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { todayISO } from "@/lib/format";
import { MAX_UPLOAD, prepareUpload } from "@/lib/compress";
import { DIRECTION, DIRECTION_SHORT, KIND, KIND_SHORT, owedDirect, sharesOf, type Direction, type JLine, type Journey, type LineKind } from "@/lib/mobilisation";
import type { ExpProject } from "@/lib/expensesData";

// Expenses → Mobilisation (Admin and Operations): travel to and from site. Each journey is one project expense under "Mobilisation" (posted by the database);
// a person who paid is reimbursed with their next salary (added to payroll automatically) or paid directly (shown in Due until marked reimbursed).
type Emp = { id: string; full_name: string; emp_no: string | null; project_id: string | null };
type Draft = { key: number; kind: LineKind; description: string; amount: string; forWho: string; paidBy: string; settle: "salary" | "direct"; bill: File | null };
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
const dmy = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
let seq = 0; const newLine = (): Draft => ({ key: ++seq, kind: "ticket", description: "", amount: "", forWho: "", paidBy: "", settle: "salary", bill: null });

export type MobilisationStart = { direction?: Direction; employee?: string; date?: string; project?: string } | null;

export default function MobilisationView({ projects, project, start, onChanged }: { projects: ExpProject[]; project: string; start: MobilisationStart; onChanged: () => void }) {
  const today = todayISO();
  const [js, setJs] = useState<Journey[]>([]); const [lines, setLines] = useState<JLine[]>([]); const [ppl, setPpl] = useState<{ mobilisation_id: string; employee_id: string }[]>([]); const [emps, setEmps] = useState<Emp[]>([]);
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [showVoid, setShowVoid] = useState(false);
  const [form, setForm] = useState<{ project_id: string; direction: Direction; from_place: string; to_place: string; travel_on: string; note: string; people: string[]; lines: Draft[]; q: string } | null>(null);
  const [addTo, setAddTo] = useState<{ id: string; line: Draft } | null>(null);
  const name = (id: string | null) => emps.find((e) => e.id === id)?.full_name ?? "—"; const pName = (id: string) => projects.find((p) => p.id === id)?.name ?? "—";
  const note = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 5000); };

  const load = useCallback(async () => {
    const sb = supabase();
    const [a, b, c, d] = await Promise.all([sb.from("mobilisations").select("*").order("travel_on", { ascending: false }), sb.from("mobilisation_lines").select("*").order("created_at"), sb.from("mobilisation_people").select("*"),
      sb.from("employees").select("id, full_name, emp_no, project_id").eq("stage", "onboarded").order("full_name")]);
    if (a.error) { setErr(/mobilisation/.test(a.error.message) ? "Mobilisation is not set up in the database yet (2026-12-mobilisation.sql)." : a.error.message); setLoading(false); return; }
    setJs((a.data || []) as Journey[]); setLines(((b.data || []) as JLine[]).map((l) => ({ ...l, amount: Number(l.amount) }))); setPpl((c.data || []) as typeof ppl); setEmps((d.data || []) as Emp[]); setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  // opened from an employee's record ("Add their journey to site / home")
  useEffect(() => { if (!start || form) return; setForm({ project_id: start.project || project || "", direction: start.direction ?? "to_site", from_place: "", to_place: "", travel_on: start.date || today, note: "", people: start.employee ? [start.employee] : [], lines: [newLine()], q: "" }); }, [start]);   // eslint-disable-line react-hooks/exhaustive-deps

  const shown = js.filter((j) => (!project || j.project_id === project) && (showVoid || !j.voided_at));
  const linesOf = (id: string) => lines.filter((l) => l.mobilisation_id === id); const peopleOf = (id: string) => ppl.filter((p) => p.mobilisation_id === id).map((p) => p.employee_id);
  const totals = useMemo(() => { const live = shown.filter((j) => !j.voided_at); const ls = lines.filter((l) => live.some((j) => j.id === l.mobilisation_id)); return { spent: ls.reduce((s, l) => s + l.amount, 0), owed: ls.reduce((s, l) => s + owedDirect(l), 0) }; }, [shown, lines]);

  async function upload(pid: string, f: File): Promise<string | null> {
    const file = await prepareUpload(f); if (file.size > MAX_UPLOAD) { setErr("A bill is larger than 5 MB. Send a smaller photo or a compressed PDF."); return null; }
    const fd = new FormData(); fd.set("file", file); fd.set("employeeId", `proj-${pid}`); fd.set("docType", "expense");
    const r = await fetch("/api/docs/upload", { method: "POST", body: fd }); if (!r.ok) { setErr(await r.text()); return null; } return (await r.json()).path;
  }
  const lineRow = async (pid: string, jid: string, d: Draft) => ({ mobilisation_id: jid, kind: d.kind, description: d.description.trim(), amount: Math.round(Number(d.amount) * 100) / 100, employee_id: d.forWho || null, paid_by: d.paidBy || null, settle: d.paidBy ? d.settle : null, bill_path: d.bill ? await upload(pid, d.bill) : null });
  const badLine = (d: Draft) => !(Number(d.amount) > 0) ? "Enter each line's amount." : "";

  async function save() {
    if (!form) return; setErr("");
    if (!form.project_id) return setErr("Choose the project."); if (!form.people.length) return setErr("Add the people who travelled."); if (!form.travel_on) return setErr("Enter the travel date.");
    const live = form.lines.filter((d) => d.amount.trim() || d.description.trim()); if (!live.length) return setErr("Add at least one cost.");
    const bad = live.map(badLine).find(Boolean); if (bad) return setErr(bad);
    setBusy(true); const sb = supabase();
    const { data: j, error } = await sb.from("mobilisations").insert({ project_id: form.project_id, direction: form.direction, from_place: form.from_place.trim(), to_place: form.to_place.trim(), travel_on: form.travel_on, note: form.note.trim() }).select("id").single();
    if (error || !j) { setBusy(false); return setErr(error?.message ?? "Could not save."); }
    const p = await sb.from("mobilisation_people").insert(form.people.map((e) => ({ mobilisation_id: j.id, employee_id: e })));
    if (p.error) { setBusy(false); return setErr(p.error.message); }
    const rows = []; for (const d of live) { const r = await lineRow(form.project_id, j.id, d); if (d.bill && !r.bill_path) { setBusy(false); return; } rows.push(r); }
    const l = await sb.from("mobilisation_lines").insert(rows); setBusy(false);
    if (l.error) { setErr(`The journey is saved, but not its costs: ${l.error.message}`); await load(); return; }
    setForm(null); note("Journey saved ✓ Posted to Spent under Mobilisation."); onChanged(); load();
  }
  async function addLine() {
    if (!addTo) return; const j = js.find((x) => x.id === addTo.id)!; const bad = badLine(addTo.line); if (bad) return setErr(bad);
    setBusy(true); setErr(""); const r = await lineRow(j.project_id, j.id, addTo.line); if (addTo.line.bill && !r.bill_path) { setBusy(false); return; }
    const { error } = await supabase().from("mobilisation_lines").insert(r); setBusy(false); if (error) return setErr(error.message);
    setAddTo(null); note("Cost added ✓"); onChanged(); load();
  }
  async function removeLine(l: JLine) { if (!confirm(`Remove this cost (${KIND_SHORT[l.kind]}, ${inr(l.amount)})?${l.adjustment_id ? " Its salary addition is taken out too." : ""}`)) return; const { error } = await supabase().from("mobilisation_lines").delete().eq("id", l.id); if (error) return setErr(error.message); onChanged(); load(); }
  async function reimbursed(l: JLine) {
    const on = prompt(`Reimbursed ${name(l.paid_by)} ${inr(l.amount)} on (YYYY-MM-DD)`, today); if (!on) return; if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return setErr("Use the date as YYYY-MM-DD.");
    const mode = (prompt("Paid by: cash, upi or bank", "upi") || "").trim().toLowerCase(); const ref = (prompt("Reference (UTR, optional)", "") || "").trim();
    const { error } = await supabase().from("mobilisation_lines").update({ reimbursed_on: on, reimbursed_mode: mode || null, reimbursed_ref: ref }).eq("id", l.id); if (error) return setErr(error.message); note("Marked reimbursed ✓"); load();
  }
  async function voidJourney(j: Journey) {
    const why = prompt("Why void this journey? (its expense and any salary additions are removed)"); if (!why?.trim()) return;
    const { error } = await supabase().from("mobilisations").update({ voided_at: new Date().toISOString(), void_reason: why.trim() }).eq("id", j.id); if (error) return setErr(error.message); note("Journey voided."); onChanged(); load();
  }

  // one cost line in the form (new journey, or added to one): what, how much, for whom, who paid
  const lineEditor = (d: Draft, people: string[], set: (d: Draft) => void, remove?: () => void) => (
    <div key={d.key} className="grid gap-2 rounded-xl border border-slate-200 p-2.5 sm:grid-cols-[10rem_minmax(0,1fr)_7rem]">
      <select className="inp" aria-label="Cost" value={d.kind} onChange={(e) => set({ ...d, kind: e.target.value as LineKind })}>{(Object.keys(KIND) as LineKind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select>
      <input className="inp" placeholder="Details (e.g. 3 × sleeper, Patna–Gandhidham)" value={d.description} onChange={(e) => set({ ...d, description: e.target.value })} />
      <input className="inp text-right" inputMode="decimal" placeholder="₹" aria-label="Amount" value={d.amount} onChange={(e) => set({ ...d, amount: e.target.value.replace(/[^\d.]/g, "") })} />
      <div className="sm:col-span-3 flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-1.5">For<select className="inp !w-auto !py-1" value={d.forWho} onChange={(e) => set({ ...d, forWho: e.target.value })}><option value="">{people.length > 1 ? `the group (split ${people.length} ways)` : "them"}</option>{people.length > 1 && people.map((p) => <option key={p} value={p}>{name(p)} only</option>)}</select></label>
        <label className="flex items-center gap-1.5">Paid by<select className="inp !w-auto !py-1" value={d.paidBy} onChange={(e) => set({ ...d, paidBy: e.target.value })}><option value="">the company</option>{people.map((p) => <option key={p} value={p}>{name(p)} (to reimburse)</option>)}</select></label>
        {d.paidBy && <label className="flex items-center gap-1.5">Reimburse<select className="inp !w-auto !py-1" value={d.settle} onChange={(e) => set({ ...d, settle: e.target.value as "salary" | "direct" })}><option value="salary">with their next salary</option><option value="direct">directly (shown in Due)</option></select></label>}
        <label className="text-xs text-blue-700 underline cursor-pointer">{d.bill ? `✓ ${d.bill.name.slice(0, 24)}` : "Attach bill / ticket"}<input type="file" className="hidden" accept="image/*,.pdf" onChange={(e) => set({ ...d, bill: e.target.files?.[0] ?? null })} /></label>
        {remove && <button type="button" className="ml-auto text-xs text-red-700 underline" onClick={remove}>remove</button>}
      </div>
    </div>);

  if (loading) return <div className="card"><div className="skeleton h-24 w-full" /></div>;
  const pool = form ? emps.filter((e) => (!form.project_id || e.project_id === form.project_id || form.people.includes(e.id)) && (!form.q.trim() || e.full_name.toLowerCase().includes(form.q.trim().toLowerCase()))) : [];
  return (
    <div className="space-y-3" data-mobilisation>
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-slate-500 flex-1 min-w-[16rem]">Travel to and from site: tickets, auto and cab fares, food on the journey. Not the local pickups and drops (that is Transport). Each journey is posted to Spent under <b>Mobilisation</b>.</p>
        <span className="text-sm">Spent <b className="tabular-nums">{inr(totals.spent)}</b>{totals.owed > 0 && <> · <span className="text-amber-800">to reimburse {inr(totals.owed)}</span></>}</span>
        {!form && <button className="btn btn-primary" onClick={() => setForm({ project_id: project, direction: "to_site", from_place: "", to_place: "", travel_on: today, note: "", people: [], lines: [newLine()], q: "" })}>+ Add journey</button>}
      </div>
      {err && <p className="warn" role="alert">{err}</p>}{msg && <p className="text-sm text-green-700">{msg}</p>}

      {form && <section className="card space-y-3" data-journey-form>
        <h3 className="font-semibold">New journey</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div><label className="lbl">Project</label><select className="inp" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}><option value="">Choose…</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          <div><label className="lbl">Journey</label><select className="inp" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value as Direction })}>{(Object.keys(DIRECTION) as Direction[]).map((k) => <option key={k} value={k}>{DIRECTION[k]}</option>)}</select></div>
          <div><label className="lbl">Travelled on (first day)</label><input type="date" className="inp" value={form.travel_on} onChange={(e) => setForm({ ...form, travel_on: e.target.value })} /></div>
          <div><label className="lbl">From</label><input className="inp" placeholder="e.g. Patna" value={form.from_place} onChange={(e) => setForm({ ...form, from_place: e.target.value })} /></div>
          <div><label className="lbl">To</label><input className="inp" placeholder="e.g. Mundra site" value={form.to_place} onChange={(e) => setForm({ ...form, to_place: e.target.value })} /></div>
          <div><label className="lbl">Note (optional)</label><input className="inp" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
        </div>
        <div className="space-y-1.5"><div className="flex flex-wrap items-center gap-2"><span className="lbl !mb-0">People who travelled ({form.people.length})</span><input className="inp !w-48 !py-1" placeholder="Search" value={form.q} onChange={(e) => setForm({ ...form, q: e.target.value })} /></div>
          <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">{pool.map((e) => { const on = form.people.includes(e.id); return <button key={e.id} type="button" aria-pressed={on} className={`chip ${on ? "chip-on" : ""}`} onClick={() => setForm({ ...form, people: on ? form.people.filter((x) => x !== e.id) : [...form.people, e.id], lines: on ? form.lines.map((d) => ({ ...d, forWho: d.forWho === e.id ? "" : d.forWho, paidBy: d.paidBy === e.id ? "" : d.paidBy })) : form.lines })}>{e.full_name}</button>; })}
            {!pool.length && <span className="text-sm text-slate-400">{form.project_id ? "Nobody onboarded on this project matches." : "Choose the project first."}</span>}</div></div>
        <div className="space-y-2"><div className="lbl !mb-0">Costs</div>
          {form.lines.map((d) => lineEditor(d, form.people, (n) => setForm({ ...form, lines: form.lines.map((x) => (x.key === d.key ? n : x)) }), form.lines.length > 1 ? () => setForm({ ...form, lines: form.lines.filter((x) => x.key !== d.key) }) : undefined))}
          <button type="button" className="btn btn-sm" onClick={() => setForm({ ...form, lines: [...form.lines, newLine()] })}>+ Add a cost</button></div>
        <div className="flex flex-wrap items-center gap-2"><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save journey"}</button><button className="btn" onClick={() => { setForm(null); setErr(""); }}>Cancel</button>
          <span className="text-sm text-slate-600">Total {inr(form.lines.reduce((s, d) => s + (Number(d.amount) || 0), 0))}</span></div>
      </section>}

      {shown.map((j) => { const ls = linesOf(j.id), people = peopleOf(j.id), total = ls.reduce((s, l) => s + l.amount, 0), share = sharesOf(people, ls); return (
        <section key={j.id} className={`card space-y-2 ${j.voided_at ? "opacity-60" : ""}`} data-journey>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{DIRECTION_SHORT[j.direction]}{j.from_place || j.to_place ? `: ${[j.from_place, j.to_place].filter(Boolean).join(" → ")}` : ""}</h3>
            <span className="text-sm text-slate-500">{dmy(j.travel_on)} · {pName(j.project_id)}</span>{j.voided_at && <span className="text-xs rounded-full bg-slate-100 px-2 py-0.5">voided: {j.void_reason}</span>}
            <span className="ml-auto font-semibold tabular-nums">{inr(total)}</span>
          </div>
          <div className="flex flex-wrap gap-1.5 text-sm">{people.map((p) => <span key={p} className="rounded-full bg-slate-100 px-2 py-0.5">{name(p)} <span className="text-slate-500 tabular-nums">{inr(share[p] ?? 0)}</span></span>)}</div>
          <ul className="divide-y divide-slate-100 text-sm">{ls.map((l) => <li key={l.id} className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="w-24 text-slate-600">{KIND_SHORT[l.kind]}</span><span className="flex-1 min-w-[8rem]">{l.description || "—"}{l.employee_id && people.length > 1 && <span className="text-xs text-slate-500"> · for {name(l.employee_id)}</span>}</span>
            <span className="text-xs text-slate-500">{!l.paid_by ? "company paid" : l.settle === "salary" ? `${name(l.paid_by)} paid · with salary` : l.reimbursed_on ? `${name(l.paid_by)} paid · reimbursed ${dmy(l.reimbursed_on)}` : <span className="text-amber-800">{name(l.paid_by)} paid · to reimburse</span>}</span>
            {l.bill_path && <a className="text-xs text-blue-700 underline" href={`/api/docs/view?path=${encodeURIComponent(l.bill_path)}`} target="_blank" rel="noreferrer">bill</a>}
            <span className="w-20 text-right tabular-nums">{inr(l.amount)}</span>
            {!j.voided_at && <span className="flex gap-2">{owedDirect(l) > 0 && <button className="text-xs text-blue-700 underline" onClick={() => reimbursed(l)}>Mark reimbursed</button>}<button className="text-xs text-red-700 underline" onClick={() => removeLine(l)}>remove</button></span>}</li>)}</ul>
          {!j.voided_at && (addTo?.id === j.id ? <div className="space-y-2">{lineEditor(addTo.line, people, (n) => setAddTo({ id: j.id, line: n }))}<div className="flex gap-2"><button className="btn btn-sm btn-primary" disabled={busy} onClick={addLine}>Add cost</button><button className="btn btn-sm" onClick={() => setAddTo(null)}>Cancel</button></div></div>
            : <div className="flex flex-wrap gap-3"><button className="text-sm text-blue-700 underline" onClick={() => setAddTo({ id: j.id, line: newLine() })}>+ Add a cost</button><button className="text-sm text-red-700 underline ml-auto" onClick={() => voidJourney(j)}>Void journey</button></div>)}
        </section>); })}
      {!shown.length && !form && <p className="card text-sm text-slate-500">No journeys recorded{project ? " for this project" : ""} yet.</p>}
      {js.some((j) => j.voided_at) && <label className="flex items-center gap-2 text-sm text-slate-500"><input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} />Show voided journeys</label>}
    </div>
  );
}
