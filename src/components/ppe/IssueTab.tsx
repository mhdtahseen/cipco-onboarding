"use client";
import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { REASON, REPLACES, daysBetween, flagOf, kitFor, type PpeIssue } from "@/lib/ppe";
import { dm, type Ppe } from "./usePpe";

// Hand out PPE to one person (phone first): pick the person, then items. "Joining kit" fills their role's kit. For a replacement of an exchange item
// it asks whether the old one came back; if not, it is recorded as lost against them. Before saving it warns when an item is reissued early.
type Line = { item_id: string; qty: string; size: string; reason: PpeIssue["reason"]; old_returned: "" | "yes" | "no" };

export default function IssueTab({ P, projectId }: { P: Ppe; projectId: string }) {
  const today = istToday();
  const [who, setWho] = useState(""); const [q, setQ] = useState(""); const [lines, setLines] = useState<Line[]>([]); const [date, setDate] = useState(today);
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const person = P.personMap.get(who);
  const onDuty = P.people.filter((p) => !p.duty_to || p.duty_to >= today);
  const shown = onDuty.filter((p) => !q.trim() || `${p.full_name} ${p.emp_no ?? ""} ${p.designation ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const mine = useMemo(() => P.issues.filter((i) => i.employee_id === who && !i.voided_at), [P.issues, who]);
  const hadKit = mine.length > 0;
  const lastOf = (itemId: string) => mine.filter((i) => i.item_id === itemId).sort((a, b) => b.issued_on.localeCompare(a.issued_on))[0];
  const stockOf = (itemId: string) => P.stock.find((s) => s.item_id === itemId)?.ok ?? 0;
  const set = (n: number, p: Partial<Line>) => setLines(lines.map((l, i) => (i === n ? { ...l, ...p } : l)));
  function addKit() {
    if (!person || !P.policy) return;
    const k = kitFor(person.designation, P.kits, P.policy); setLines(k.map((x) => ({ item_id: x.item_id, qty: String(x.qty), size: "", reason: "kit", old_returned: "" })));
  }
  const add = (item_id: string) => setLines([...lines, { item_id, qty: "1", size: "", reason: lastOf(item_id) ? "worn" : "kit", old_returned: "" }]);
  const warn = (l: Line) => { const it = P.itemMap.get(l.item_id); const last = lastOf(l.item_id); if (!it || !last || l.reason === "kit" || !P.policy) return null;
    const d = daysBetween(last.issued_on, date); const f = flagOf(d, it.life_days, P.policy.early_pct); return f ? { f, text: `last given ${dm(last.issued_on)}, ${d} day${d === 1 ? "" : "s"} ago (norm ${it.life_days})` } : null; };

  async function save() {
    setErr(""); setOk(""); if (!person || !lines.length) return;
    for (const l of lines) { const it = P.itemMap.get(l.item_id)!; if (!(Number(l.qty) > 0)) { setErr(`How many ${it.label}?`); return; }
      if (it.sized && !l.size.trim()) { setErr(`Size of the ${it.label}?`); return; } if (it.exchange && (l.reason === "worn" || l.reason === "damaged") && !l.old_returned) { setErr(`Did the old ${it.label} come back?`); return; } }
    const reds = lines.map(warn).filter((w) => w?.f === "red"); if (reds.length && !confirm(`Reissued early:\n${lines.map((l) => { const w = warn(l); return w ? `· ${P.itemMap.get(l.item_id)!.label}: ${w.text}` : ""; }).filter(Boolean).join("\n")}\n\nGive it anyway? The Admins are told.`)) return;
    setBusy(true);
    const payload = lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), size: l.size.trim(), reason: l.old_returned === "no" && (l.reason === "worn" || l.reason === "damaged") ? "lost" : l.reason, old_returned: l.old_returned ? l.old_returned === "yes" : null }));
    const { error } = await supabase().rpc("ppe_issue", { p_project: projectId, p_employee: who, p_lines: payload, p_date: date, p_note: note.trim() }); setBusy(false);
    if (error) { setErr(error.message); return; } setOk(`Given to ${person.full_name} ✓`); setLines([]); setNote(""); P.load();
  }
  async function voidIt(i: PpeIssue) { const r = prompt("Void this entry (given by mistake)? Reason:"); if (!r?.trim()) return; const { error } = await supabase().rpc("ppe_issue_void", { p_issue: i.id, p_reason: r.trim() }); if (error) setErr(error.message); else P.load(); }

  if (!P.canIssue) return <p className="card text-sm text-slate-600">You cannot hand out PPE at this project. An Admin chooses who can (PPE → Settings).</p>;
  const todays = P.issues.filter((i) => !i.voided_at && i.issued_on === today);
  return (
    <div className="space-y-4" data-ppe-issue>
      <div className="card space-y-3">
        {!person ? <>
          <input className="inp" placeholder="Search a name, number or designation" value={q} onChange={(e) => setQ(e.target.value)} />
          <ul className="divide-y divide-slate-100 max-h-[55vh] overflow-y-auto text-sm">{shown.map((p) => <li key={p.employee_id}><button type="button" className="w-full text-left py-2.5 px-1 hover:bg-slate-50" onClick={() => { setWho(p.employee_id); setLines([]); setErr(""); setOk(""); }}>
            <b>{p.full_name}</b> <span className="text-xs text-slate-500">{[p.emp_no, p.designation].filter(Boolean).join(" · ")}</span></button></li>)}
            {!shown.length && <li className="py-3 text-slate-500">Nobody found on this project.</li>}</ul>
        </> : <>
          <div className="flex flex-wrap items-center gap-2"><div className="flex-1 min-w-0"><b>{person.full_name}</b> <span className="text-xs text-slate-500">{[person.emp_no, person.designation].filter(Boolean).join(" · ")}</span></div>
            <button type="button" className="text-sm underline text-slate-500" onClick={() => { setWho(""); setLines([]); }}>change</button></div>
          {!hadKit && <button type="button" className="btn btn-primary w-full justify-center" onClick={addKit}>Joining kit for a {person.designation || "worker"}</button>}
          <div className="flex flex-wrap gap-1.5">{P.items.filter((i) => i.active).map((i) => <button key={i.item_id} type="button" className="chip" onClick={() => add(i.item_id)}>+ {i.label}</button>)}</div>
          {lines.map((l, n) => { const it = P.itemMap.get(l.item_id)!; const w = warn(l); const st = P.stock.find((s) => s.item_id === l.item_id)?.ok ?? 0; return (
            <div key={n} className="rounded-xl border border-slate-200 p-2.5 space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-2"><b className="flex-1 min-w-0">{it.label}</b><span className={`text-xs ${st < Number(l.qty) ? "text-rose-700 font-semibold" : "text-slate-500"}`}>{st} in stock</span>
                <button type="button" className="text-xs underline text-red-700" onClick={() => setLines(lines.filter((_, j) => j !== n))}>remove</button></div>
              <div className="flex flex-wrap gap-2 items-center">
                <input className="inp !w-20" inputMode="decimal" aria-label="How many" value={l.qty} onChange={(e) => set(n, { qty: e.target.value })} />
                <select className="inp !w-auto" value={l.reason} onChange={(e) => set(n, { reason: e.target.value as Line["reason"], old_returned: "" })}>{(Object.keys(REASON) as PpeIssue["reason"][]).map((r) => <option key={r} value={r}>{REASON[r]}</option>)}</select>
                {it.sized && <input className="inp !w-24" placeholder="Size" value={l.size} onChange={(e) => set(n, { size: e.target.value })} />}
                {it.exchange && (l.reason === "worn" || l.reason === "damaged") && <select className="inp !w-auto" value={l.old_returned} onChange={(e) => set(n, { old_returned: e.target.value as Line["old_returned"] })}><option value="">Old one back?</option><option value="yes">Old one returned</option><option value="no">Old one NOT returned (lost)</option></select>}
              </div>
              {w && <p className={`text-xs ${w.f === "red" ? "text-rose-700 font-semibold" : "text-amber-700"}`}>{w.f === "red" ? "Early: " : "Before the norm: "}{w.text}</p>}
            </div>); })}
          {lines.length > 0 && <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-slate-500">Date<input type="date" className="inp mt-1 !w-auto" max={today} value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label className="text-xs text-slate-500 flex-1 min-w-[10rem]">Note (optional)<input className="inp mt-1" value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Give"}</button></div>}
          {mine.length > 0 && <div className="text-xs text-slate-500">Holds / had: {[...new Set(mine.map((i) => i.item_id))].map((id) => { const l = lastOf(id)!; return `${P.itemMap.get(id)?.label ?? "?"} (${dm(l.issued_on)})`; }).join(" · ")}</div>}
        </>}
        {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
        {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
      </div>
      {todays.length > 0 && <div className="card space-y-1 text-sm"><h3 className="font-semibold">Given today</h3>
        <ul className="divide-y divide-slate-100">{todays.map((i) => <li key={i.id} className="py-1.5 flex flex-wrap gap-x-3 items-center">
          <span className="flex-1 min-w-0">{P.personMap.get(i.employee_id)?.full_name ?? "Someone"}: {i.qty} × {P.itemMap.get(i.item_id)?.label}{i.size ? ` (${i.size})` : ""} · {REASON[i.reason]}{REPLACES(i.reason) && i.old_returned === false ? " · old not returned" : ""}</span>
          <span className="text-xs text-slate-500">by {i.issued_by ? P.names[i.issued_by] ?? "someone" : "?"}</span>
          <button type="button" className="text-xs underline text-red-700" onClick={() => voidIt(i)}>void</button></li>)}</ul></div>}
    </div>
  );
}
