"use client";
import { useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase/client";
import { addDays } from "@/lib/rentals";
import { rateOn, type EqRate } from "@/lib/equipment";
import {
  CYCLE_LABEL, DOC_ABOUT, DOC_LABEL, MACHINE_TYPES, NEEDS_DATE, consumption, docStates, hireOn, inCans, liveBuys, liveFills, monthlyFor, pricePerLitre, r2, stintOn, unitOn,
  type Cycle, type DocKind, type DocState, type Hire, type MLog, type Stint, type Terms, type Unit,
} from "@/lib/machines";
import { machineFile, uploadMachineFile, type useMachineData } from "./useMachineData";

// Site supplies → Machines (docs/HIRED_MACHINES.md).
//   Machines tab: what needs attention, one card per machine on hire (Start / Stop), and each machine's own page: Overview (operator, what we give him),
//   Hours, Documents (outside vendors), Diesel, Money (rate or monthly terms, what it cost, salary). "+ Add machine" is a three-step flow.
//   Diesel tab: cans bought at a pump, poured into machines.
type Item = { id: string; vendor_id: string; name: string; type: string; identifier: string; active: boolean };
export type MCtx = {
  pid: string; projectName: string; today: string; role: string | null; money: boolean; staff: boolean; admin: boolean; viewer: boolean; site: boolean; closed: boolean;
  data: ReturnType<typeof useMachineData>; vendors: { id: string; name: string; active: boolean }[]; items: Item[]; links: { project_id: string; vendor_id: string; outside?: boolean }[];
  logs: MLog[]; rates: EqRate[]; userId: string; who: (id: string | null) => string; reloadEq: () => void; note: (m: string) => void; setErr: (m: string) => void; eq: EqApi;
};
/** What the hour-logging side (useEquipment) gives these screens: Start / Stop, the log entries, rates. */
export type EqApi = {
  control: (i: Item) => ReactNode; statusLine: (i: Item) => ReactNode; issuesFor: (i: Item) => string[]; running: (itemId: string) => boolean;
  logItems: { key: string; itemId: string; date: string; stamp: string; node: ReactNode }[]; manualForm: ReactNode; addStretch: (itemId?: string) => void; canAdd: boolean;
  rateBox: (itemId: string) => ReactNode; hasRate: (itemId: string) => boolean; dayNote: (d: string) => string; toVerify: (ym: string) => number; toVerifyAll: number; canVerify: boolean;
  hoursIn: (ym: string) => number; costIn: (ym: string) => number; hoursText: (min: number) => string; billsToApprove: number;
};
const inr = (x: number) => x.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const dmy = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthStart = (iso: string) => iso.slice(0, 8) + "01";
const monthEndOf = (iso: string) => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const ymLabel = (ym: string) => new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const dec = (v: string) => v.replace(/[^\d.]/g, "");
const chip = (cls: string, text: string, key?: string) => <span key={key} className={`rounded-full px-2 py-0.5 text-xs ${cls}`}>{text}</span>;
const STATE_CLS: Record<DocState["state"], string> = { ok: "bg-green-50 text-green-800", expiring: "bg-amber-50 text-amber-800", expired: "bg-rose-50 text-rose-800", missing: "bg-rose-50 text-rose-800", waived: "bg-slate-100 text-slate-600" };
const stateText = (s: DocState) => s.state === "ok" ? `${DOC_LABEL[s.kind]} ✓` : s.state === "expiring" ? `${DOC_LABEL[s.kind]}: ${s.left === 0 ? "expires today" : `${s.left} d left`}` : s.state === "expired" ? `${DOC_LABEL[s.kind]} expired` : s.state === "missing" ? `${DOC_LABEL[s.kind]} missing` : `${DOC_LABEL[s.kind]}: allowed without`;

async function act(c: MCtx, fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string): Promise<boolean> {
  c.setErr(""); const { error } = await fn(); if (error) { c.setErr(error.message); return false; } c.note(ok); await c.data.reload(); return true;
}

// ---------- documents of one machine or operator ----------
function DocPanel({ c, owner, title, onClose }: { c: MCtx; owner: { item_id?: string; operator_id?: string }; title: string; onClose?: () => void }) {
  const states = docStates(owner, c.data.docs, c.data.waivers, c.today);
  const [up, setUp] = useState<{ kind: DocKind; no: string; until: string; file: File | null } | null>(null); const [busy, setBusy] = useState(false);
  const [wv, setWv] = useState<{ kind: DocKind | "all"; reason: string } | null>(null);
  const canUpload = c.role === "site_engineer" || c.staff;
  async function save() {
    if (!up?.file) { c.setErr("Choose the file or take a photo."); return; } if (NEEDS_DATE(up.kind) && !up.until) { c.setErr(`Enter the date the ${DOC_LABEL[up.kind]} is valid until.`); return; }
    setBusy(true); try {
      const path = await uploadMachineFile(c.pid, up.kind === "aadhaar" ? "aadhaar" : "doc", up.file);
      if (await act(c, () => supabase().from("equipment_docs").insert({ ...owner, kind: up.kind, doc_no: up.no.trim(), valid_until: up.until || null, file_path: path, file_name: up.file!.name }), `${DOC_LABEL[up.kind]} saved ✓`)) setUp(null);
    } catch (e) { c.setErr((e as Error).message); } setBusy(false);
  }
  const saveWaiver = async () => { if (!wv?.reason.trim()) { c.setErr("Say why it is allowed without."); return; } if (await act(c, () => supabase().from("equipment_doc_waivers").insert({ ...owner, kind: wv.kind, reason: wv.reason.trim() }), "Allowed ✓")) setWv(null); };
  const all = c.data.waivers.find((w) => !w.revoked_at && w.kind === "all" && (owner.item_id ? w.item_id === owner.item_id : w.operator_id === owner.operator_id));
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2"><b className="text-sm sm:mr-auto">{title}</b>{onClose && <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>}</div>
      {all && <p className="text-xs text-slate-600">Allowed without all documents by {c.who(all.waived_by)}: “{all.reason}”{c.admin && <> · <button type="button" className="tlink" onClick={() => act(c, () => supabase().from("equipment_doc_waivers").update({ revoked_at: new Date().toISOString() }).eq("id", all.id), "Withdrawn ✓")}>withdraw</button></>}</p>}
      <ul className="divide-y divide-slate-200">{states.map((s) => <li key={s.kind} className="py-2 space-y-1">
        <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-sm">{DOC_LABEL[s.kind]}</span><span className="text-xs text-slate-400">{DOC_ABOUT[s.kind]}</span>{chip(STATE_CLS[s.state], stateText(s))}</div>
        {s.doc && <div className="text-xs text-slate-600">{s.doc.doc_no && <>No. {s.doc.doc_no} · </>}{s.doc.valid_until && <>valid until {dmy(s.doc.valid_until)} · </>}<a className="underline text-[#1e4fa3]" href={machineFile(s.doc.file_path)} target="_blank" rel="noreferrer">open</a> · uploaded by {c.who(s.doc.uploaded_by)}</div>}
        {s.waiver && s.waiver.kind !== "all" && <div className="text-xs text-slate-600">Allowed without by {c.who(s.waiver.waived_by)}: “{s.waiver.reason}”{c.admin && <> · <button type="button" className="tlink" onClick={() => act(c, () => supabase().from("equipment_doc_waivers").update({ revoked_at: new Date().toISOString() }).eq("id", s.waiver!.id), "Withdrawn ✓")}>withdraw</button></>}</div>}
        <div className="flex flex-wrap gap-3">{canUpload && up?.kind !== s.kind && <button type="button" className="tlink" onClick={() => setUp({ kind: s.kind, no: s.doc?.doc_no ?? "", until: "", file: null })}>{s.doc ? "Upload a new copy" : "Upload"}</button>}
          {c.admin && !s.waiver && (s.state === "missing" || s.state === "expired") && <button type="button" className="tlink" onClick={() => setWv({ kind: s.kind, reason: "" })}>Allow without</button>}</div>
        {up?.kind === s.kind && <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] items-end">
          <label><span className="lbl">File or photo</span><input type="file" className="inp" accept="image/*,application/pdf" onChange={(e) => setUp({ ...up, file: e.target.files?.[0] ?? null })} /></label>
          <label><span className="lbl">Number (optional)</span><input className="inp" value={up.no} onChange={(e) => setUp({ ...up, no: e.target.value })} /></label>
          <label><span className="lbl">Valid until{NEEDS_DATE(s.kind) ? "" : " (optional)"}</span><input type="date" className="inp" value={up.until} onChange={(e) => setUp({ ...up, until: e.target.value })} /></label>
          <div className="flex gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn btn-sm" onClick={() => setUp(null)}>Cancel</button></div></div>}
        {wv?.kind === s.kind && <div className="flex flex-wrap gap-2 items-end"><label className="flex-1 min-w-56"><span className="lbl">Why is it allowed without the {DOC_LABEL[s.kind]}?</span><input className="inp" value={wv.reason} onChange={(e) => setWv({ ...wv, reason: e.target.value })} placeholder="e.g. electric manlift, no RC" /></label><button type="button" className="btn btn-primary btn-sm" onClick={saveWaiver}>Allow</button><button type="button" className="btn btn-sm" onClick={() => setWv(null)}>Cancel</button></div>}
      </li>)}</ul>
      {c.admin && !all && (wv?.kind === "all" ? <div className="flex flex-wrap gap-2 items-end"><label className="flex-1 min-w-56"><span className="lbl">Why is it allowed without any documents?</span><input className="inp" value={wv.reason} onChange={(e) => setWv({ ...wv, reason: e.target.value })} /></label><button type="button" className="btn btn-primary btn-sm" onClick={saveWaiver}>Allow</button><button type="button" className="btn btn-sm" onClick={() => setWv(null)}>Cancel</button></div>
        : <button type="button" className="tlink text-xs" onClick={() => setWv({ kind: "all", reason: "" })}>Allow without all documents (Admin)</button>)}
    </div>
  );
}

/** Small document chips for a machine or operator (outside hires only). */
export function DocChips({ c, owner }: { c: MCtx; owner: { item_id?: string; operator_id?: string } }) {
  const s = docStates(owner, c.data.docs, c.data.waivers, c.today); const bad = s.filter((x) => x.state !== "ok" && x.state !== "waived");
  if (!bad.length) return chip("bg-green-50 text-green-800", "Documents ✓");
  return <>{bad.map((x) => chip(STATE_CLS[x.state], stateText(x), x.kind))}</>;
}

// ---------- the Machines tab: what needs attention, one card per machine, and the machine's own page ----------
type Sec = "overview" | "hours" | "documents" | "diesel" | "money";
type Row = { h: Hire; u: Unit; item: Item | undefined; live: boolean };
const label = (i: Item | undefined) => (i ? `${i.name}${i.identifier ? ` · ${i.identifier}` : ""}` : "?");
export function MachinesHome({ c, go }: { c: MCtx; go: (t: "diesel" | "bills") => void }) {
  const d = c.data; const [open, setOpen] = useState<{ unit: string; sec: Sec } | null>(null); const [view, setView] = useState<"on" | "ended" | "hours">("on"); const [add, setAdd] = useState(false);
  const [logMonth, setLogMonth] = useState(c.today.slice(0, 7));
  const outside = (vid: string) => !!c.links.find((l) => l.project_id === c.pid && l.vendor_id === vid)?.outside;
  const vName = (id: string) => c.vendors.find((v) => v.id === id)?.name ?? "?";
  const rows: Row[] = d.units.map((u) => { const h = d.hires.find((x) => x.id === u.hire_id); return h && !h.voided_at ? { h, u, item: c.items.find((i) => i.id === u.item_id), live: hireOn(h, c.today) && unitOn(u, c.today) } : null; }).filter(Boolean) as Row[];
  const on = rows.filter((r) => r.live), ended = rows.filter((r) => !r.live).sort((a, b) => (b.u.to_date ?? b.h.off_hire ?? "").localeCompare(a.u.to_date ?? a.h.off_hire ?? ""));
  const cur = open ? rows.find((r) => r.u.id === open.unit) : undefined;
  // what needs doing, only what this person can act on
  type Att = { key: string; tone: "rose" | "amber" | "blue"; text: string; act: () => void };
  const att: Att[] = [];
  on.forEach((r) => { if (!r.item || !outside(r.h.vendor_id)) return; const iss = c.eq.issuesFor(r.item);
    if (iss.length) att.push({ key: "d" + r.u.id, tone: "rose", text: `${label(r.item)}: ${iss.join(" · ")}`, act: () => setOpen({ unit: r.u.id, sec: "documents" }) });
    const soon = [...docStates({ item_id: r.u.item_id }, d.docs, d.waivers, c.today), ...d.stints.filter((s) => s.hire_id === r.h.id && stintOn(s, c.today)).flatMap((s) => docStates({ operator_id: s.operator_id }, d.docs, d.waivers, c.today))].filter((x) => x.state === "expiring");
    if (soon.length) att.push({ key: "e" + r.u.id, tone: "amber", text: `${label(r.item)}: ${soon.map((x) => `${DOC_LABEL[x.kind]} ${x.left === 0 ? "expires today" : `expires in ${x.left} day${x.left === 1 ? "" : "s"}`}`).join(" · ")}`, act: () => setOpen({ unit: r.u.id, sec: "documents" }) }); });
  if (c.eq.canVerify && c.eq.toVerifyAll > 0) att.push({ key: "v", tone: "blue", text: `${c.eq.toVerifyAll} stretch${c.eq.toVerifyAll === 1 ? "" : "es"} of work to verify`, act: () => setView("hours") });
  if (c.staff) {
    const pend = liveBuys(d.buys).filter((p) => p.status === "pending").length; if (pend) att.push({ key: "p", tone: "blue", text: `${pend} diesel purchase${pend === 1 ? "" : "s"} to approve`, act: () => go("diesel") });
    if (c.eq.billsToApprove) att.push({ key: "b", tone: "blue", text: `${c.eq.billsToApprove} vendor bill${c.eq.billsToApprove === 1 ? "" : "s"} to approve`, act: () => go("bills") });
    on.forEach((r) => { if (!r.item) return; if (r.h.basis === "on_call" && !c.eq.hasRate(r.item.id)) att.push({ key: "r" + r.u.id, tone: "amber", text: `${label(r.item)}: no rate set`, act: () => setOpen({ unit: r.u.id, sec: "money" }) });
      if (r.h.basis === "monthly" && (d.terms.find((t) => t.hire_id === r.h.id)?.rent_month ?? null) === null) att.push({ key: "t" + r.u.id, tone: "amber", text: `${label(r.item)}: monthly rent not entered yet`, act: () => setOpen({ unit: r.u.id, sec: "money" }) }); });
  }
  const TONE = { rose: "text-rose-800", amber: "text-amber-800", blue: "text-blue-800" }, DOT = { rose: "bg-rose-500", amber: "bg-amber-500", blue: "bg-blue-500" };
  const card = (r: Row) => { const i = r.item; if (!i) return null; const iss = r.live && outside(r.h.vendor_id) ? c.eq.issuesFor(i) : []; const sel = open?.unit === r.u.id; const run = r.live && c.eq.running(i.id); return (
    <div key={r.u.id} className={`card !p-3 space-y-2 ${sel ? "!border-blue-500 ring-1 ring-blue-500" : run ? "!border-green-300 !bg-green-50/40" : ""} ${r.live ? "" : "opacity-80"}`}>
      <button type="button" className="block w-full text-left space-y-1" onClick={() => setOpen({ unit: r.u.id, sec: "overview" })} aria-label={`Open ${label(i)}`}>
        <div className="flex items-start gap-2"><span className="font-medium flex-1 min-w-0">{label(i)}</span><span className="text-slate-400 text-lg leading-5" aria-hidden>›</span></div>
        <div className="text-xs text-slate-500">{vName(r.h.vendor_id)} · {MACHINE_TYPES[i.type] ?? i.type}{r.live ? "" : ` · ${dmy(r.u.from_date)} – ${dmy(r.u.to_date ?? r.h.off_hire ?? c.today)}`}</div>
        <div className="flex flex-wrap gap-1">{chip(r.h.basis === "monthly" ? "bg-violet-50 text-violet-800" : "bg-blue-50 text-blue-800", r.h.basis === "monthly" ? "Monthly" : "On call")}{outside(r.h.vendor_id) && chip("bg-amber-50 text-amber-800", "Outside vendor")}{r.live && outside(r.h.vendor_id) && !iss.length && chip("bg-green-50 text-green-800", "Documents ✓")}</div>
      </button>
      {iss.length > 0 && <p className="text-xs text-rose-700">⚠ {iss.join(" · ")}</p>}
      {r.live && <>{c.eq.statusLine(i)}{c.eq.control(i)}</>}
    </div>); };
  const hours = c.eq.logItems.filter((x) => x.date.startsWith(logMonth)); const days = [...new Set(hours.map((x) => x.date))].sort().reverse();
  const seg = (k: typeof view, l: string) => <button key={k} type="button" aria-pressed={view === k} className={`px-3 min-h-9 text-sm rounded-md whitespace-nowrap ${view === k ? "bg-blue-50 text-blue-800 font-semibold" : "text-slate-600 hover:bg-slate-50"}`} onClick={() => { setView(k); setOpen(null); }}>{l}</button>;
  const list = view === "ended" ? ended : on;
  return (
    <div className="space-y-3">
      {d.missing && <p className="warn">{d.missing}</p>}
      {att.length > 0 && <div className={`rounded-2xl border border-slate-200 bg-white p-3 space-y-1 ${cur ? "max-lg:hidden" : ""}`} data-attention><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Needs attention</div>
        <ul>{att.map((a) => <li key={a.key}><button type="button" className={`w-full text-left flex items-start gap-2 py-1.5 text-sm ${TONE[a.tone]} hover:underline`} onClick={a.act}><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[a.tone]}`} aria-hidden /><span className="flex-1">{a.text}</span><span aria-hidden>›</span></button></li>)}</ul></div>}
      <div className={`flex flex-wrap items-center gap-2 ${cur ? "max-lg:hidden" : ""}`}><div role="group" aria-label="Show" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 sm:mr-auto">{seg("on", `On hire (${on.length})`)}{seg("hours", "All hours")}{ended.length > 0 && seg("ended", `Ended (${ended.length})`)}</div>
        {c.staff && !c.closed && !add && <button type="button" className="btn btn-primary btn-sm" onClick={() => { setAdd(true); setOpen(null); setView("on"); }}>+ Add machine</button>}</div>
      {add && <AddMachine c={c} outsideOf={outside} close={() => setAdd(false)} done={(unit, docs) => { setAdd(false); setOpen({ unit, sec: docs ? "documents" : "overview" }); }} />}

      {view === "hours" ? <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2"><label className="text-xs text-slate-500 flex items-center gap-2">Month<input type="month" className="inp !w-40" value={logMonth} onChange={(e) => e.target.value && setLogMonth(e.target.value)} /></label>
          <span className="text-xs text-slate-500">{c.eq.hoursText(c.eq.hoursIn(logMonth))} logged{c.money && c.eq.costIn(logMonth) > 0 ? <> · <b className="text-slate-700">₹{inr(c.eq.costIn(logMonth))}</b> with GST (on call)</> : null} · {c.eq.toVerify(logMonth)} to verify</span>
          {c.eq.canAdd && <button type="button" className="btn btn-sm sm:ml-auto" onClick={() => c.eq.addStretch()}>Add a stretch afterwards</button>}</div>
        {c.eq.manualForm}
        {!hours.length && <p className="text-sm text-slate-500">Nothing logged this month.</p>}
        {days.map((day) => <section key={day} className="card !p-3"><div className="text-sm font-medium mb-1">{new Date(day + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}{c.eq.dayNote(day) && <span className="ml-2 text-xs font-normal text-slate-500">{c.eq.dayNote(day)}</span>}</div>
          <div className="divide-y divide-slate-100">{hours.filter((x) => x.date === day).sort((a, b) => String(b.stamp).localeCompare(String(a.stamp))).map((x) => <div key={x.key}>{x.node}</div>)}</div></section>)}</div>
      : <div className={cur ? "lg:grid lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-4 lg:items-start" : ""}>
        <div className={`${cur ? "hidden lg:grid lg:grid-cols-1" : "grid sm:grid-cols-2 lg:grid-cols-3"} gap-3`}>
          {!list.length && !add && d.loaded && !d.missing && <p className="text-sm text-slate-500 sm:col-span-2 lg:col-span-3">{view === "ended" ? "No ended hires." : `No machine is on hire at ${c.projectName}.${c.staff ? " Use + Add machine." : " Operations adds machines."}`}</p>}
          {list.map(card)}</div>
        {cur && <MachinePage key={cur.u.id} c={c} row={cur} sec={open!.sec} setSec={(s) => setOpen({ unit: cur.u.id, sec: s })} outside={outside(cur.h.vendor_id)} vName={vName(cur.h.vendor_id)} close={() => setOpen(null)} go={go} reopen={(unit) => setOpen({ unit, sec: "overview" })} />}
      </div>}
    </div>
  );
}

// ---------- + Add machine: three short steps ----------
type AddF = { step: 1 | 2 | 3; vendor_id: string; vnew: string; vcontact: string; vphone: string; outside: boolean; basis: "on_call" | "monthly"; title: string; on_hire: string;
  item: string; iname: string; itype: string; ireg: string; unit: "hour" | "day"; rate: string; gst: string; op: string; oname: string; ophone: string; olic: string; oaad: string };
function AddMachine({ c, outsideOf, close, done }: { c: MCtx; outsideOf: (v: string) => boolean; close: () => void; done: (unit: string, docs: boolean) => void }) {
  const d = c.data; const [busy, setBusy] = useState(false);
  const [f, setF] = useState<AddF>({ step: 1, vendor_id: "", vnew: "", vcontact: "", vphone: "", outside: false, basis: "on_call", title: "", on_hire: c.today, item: "", iname: "", itype: "crane", ireg: "", unit: "hour", rate: "", gst: "18", op: "", oname: "", ophone: "", olic: "", oaad: "" });
  const busyItems = new Set(d.units.filter((u) => !u.to_date || u.to_date >= c.today).map((u) => u.item_id));
  const vItems = c.items.filter((i) => i.vendor_id === f.vendor_id && i.active && !busyItems.has(i.id)), vOps = d.operators.filter((o) => o.vendor_id === f.vendor_id);
  const newVendor = f.vendor_id === "new";
  function next() {
    c.setErr("");
    if (f.step === 1) { if (!f.vendor_id || (newVendor && !f.vnew.trim())) { c.setErr("Choose the vendor, or enter the new vendor's name."); return; } if (!f.on_hire) { c.setErr("Enter the on-hire date."); return; } setF({ ...f, step: 2 }); }
    else if (f.step === 2) { if (!f.item && !f.iname.trim()) { c.setErr("Choose the machine, or enter the new machine's name."); return; } setF({ ...f, step: 3 }); }
  }
  async function create() {
    setBusy(true); c.setErr(""); const sb = supabase();
    try {
      let vendor = f.vendor_id; if (newVendor) { const v = await sb.from("gas_vendors").insert({ name: f.vnew.trim(), contact: f.vcontact.trim(), phone: f.vphone.trim(), kind: "equipment" }).select().single(); if (v.error) throw v.error; vendor = v.data.id; }
      const h = await sb.from("equipment_hires").insert({ project_id: c.pid, vendor_id: vendor, basis: f.basis, title: f.title.trim(), on_hire: f.on_hire }).select().single(); if (h.error) throw h.error;
      const l = await sb.from("gas_project_vendors").update({ outside: f.outside }).eq("project_id", c.pid).eq("vendor_id", vendor); if (l.error) throw l.error;
      let item = f.item; if (!item) { const i = await sb.from("equipment_items").insert({ vendor_id: vendor, name: f.iname.trim(), type: f.itype, identifier: f.ireg.trim().toUpperCase() }).select().single(); if (i.error) throw i.error; item = i.data.id; }
      const u = await sb.from("equipment_hire_units").insert({ hire_id: h.data.id, item_id: item, from_date: f.on_hire }).select().single(); if (u.error) throw u.error;
      if (f.basis === "monthly") { const t = await sb.from("equipment_hire_terms").insert({ hire_id: h.data.id, rent_month: f.rate === "" ? null : Number(f.rate), gst_pct: Number(f.gst) || 0 }); if (t.error) throw t.error; }
      else if (f.rate !== "") { const r = await sb.from("equipment_rates").insert({ item_id: item, unit: f.unit, rate: Number(f.rate), gst_pct: Number(f.gst) || 0, valid_from: f.on_hire }); if (r.error) throw r.error; }
      let op = f.op; if (!op && f.oname.trim()) { const o = await sb.from("equipment_operators").insert({ vendor_id: vendor, name: f.oname.trim(), phone: f.ophone.trim(), licence_no: f.olic.trim().toUpperCase(), aadhaar_last4: f.oaad }).select().single(); if (o.error) throw o.error; op = o.data.id; }
      if (op) { const s = await sb.from("equipment_operator_stints").insert({ hire_id: h.data.id, operator_id: op, item_id: item, from_date: f.on_hire }); if (s.error) throw s.error; }
      c.note("Machine added ✓"); c.reloadEq(); await d.reload(); done(u.data.id, f.outside);
    } catch (e) { c.setErr((e as { message: string }).message); c.reloadEq(); await d.reload(); }
    setBusy(false);
  }
  const pick = <T extends string>(val: T, cur: T, title: string, sub: string, set: () => void) => <button key={val} type="button" aria-pressed={cur === val} onClick={set} className={`rounded-xl border px-3 py-2 text-left ${cur === val ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600" : "border-slate-200 bg-white hover:bg-slate-50"}`}><span className={`block text-sm font-semibold ${cur === val ? "text-blue-800" : ""}`}>{title}</span><span className="block text-xs text-slate-500">{sub}</span></button>;
  const STEPS = ["Vendor", "Machine", "Operator"];
  return (
    <div className="card !p-3 sm:!p-4 space-y-3" data-add-machine>
      <div className="flex flex-wrap items-center gap-2"><b className="sm:mr-auto">Add a machine</b><ol className="flex items-center gap-1 text-xs">{STEPS.map((s, i) => <li key={s} className={`flex items-center gap-1 rounded-full px-2 py-0.5 ${f.step === i + 1 ? "bg-blue-600 text-white" : f.step > i + 1 ? "bg-green-50 text-green-800" : "bg-slate-100 text-slate-500"}`}>{f.step > i + 1 ? "✓" : i + 1} {s}</li>)}</ol></div>
      {f.step === 1 && <>
        <div className="grid gap-2 sm:grid-cols-2">
          <label><span className="lbl">Vendor</span><select className="inp" value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value, outside: e.target.value === "new" ? f.outside : outsideOf(e.target.value), item: "", op: "" })}><option value="">Choose…</option>{c.vendors.filter((v) => v.active).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}<option value="new">+ A new vendor…</option></select></label>
          <label><span className="lbl">On hire from</span><input type="date" className="inp" value={f.on_hire} onChange={(e) => setF({ ...f, on_hire: e.target.value })} /></label>
          {newVendor && <><label><span className="lbl">Vendor's name</span><input className="inp" value={f.vnew} onChange={(e) => setF({ ...f, vnew: e.target.value })} /></label><div className="grid grid-cols-2 gap-2"><label><span className="lbl">Contact person</span><input className="inp" value={f.vcontact} onChange={(e) => setF({ ...f, vcontact: e.target.value })} /></label><label><span className="lbl">Phone</span><input className="inp" inputMode="tel" value={f.vphone} onChange={(e) => setF({ ...f, vphone: e.target.value })} /></label></div></>}
        </div>
        <div><span className="lbl">How is it hired?</span><div className="grid grid-cols-2 gap-2">{pick("on_call", f.basis, "On call", "Paid by the hour or the day", () => setF({ ...f, basis: "on_call", rate: "" }))}{pick("monthly", f.basis, "Monthly", "Fixed rent; diesel and operator may be ours", () => setF({ ...f, basis: "monthly", rate: "" }))}</div></div>
        <div><span className="lbl">Where is the vendor from?</span><div className="grid grid-cols-2 gap-2">{pick("in", f.outside ? "out" : "in", "Inside the plant", "No documents needed", () => setF({ ...f, outside: false }))}{pick("out", f.outside ? "out" : "in", "Outside the plant", "RC, insurance, Form 10, PUC, licence, Aadhaar", () => setF({ ...f, outside: true }))}</div></div>
        <label className="block"><span className="lbl">What is it for? (optional)</span><input className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. pipe rack erection" /></label></>}
      {f.step === 2 && <>
        <div className="grid gap-2 sm:grid-cols-2">
          {vItems.length > 0 && <label className="sm:col-span-2"><span className="lbl">Machine</span><select className="inp" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })}><option value="">A new machine…</option>{vItems.map((i) => <option key={i.id} value={i.id}>{label(i)}</option>)}</select></label>}
          {!f.item && <><label><span className="lbl">Machine's name</span><input className="inp" value={f.iname} onChange={(e) => setF({ ...f, iname: e.target.value })} placeholder="e.g. Farana 14T" /></label>
            <div className="grid grid-cols-2 gap-2"><label><span className="lbl">Type</span><select className="inp" value={f.itype} onChange={(e) => setF({ ...f, itype: e.target.value })}>{Object.entries(MACHINE_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label><span className="lbl">Registration no.</span><input className="inp" value={f.ireg} onChange={(e) => setF({ ...f, ireg: e.target.value })} placeholder="optional" /></label></div></>}
        </div>
        <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
          {f.basis === "on_call" && <label><span className="lbl">Paid per</span><select className="inp" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value as "hour" | "day" })}><option value="hour">Hour</option><option value="day">Day</option></select></label>}
          <label><span className="lbl">{f.basis === "monthly" ? "Rent per month (₹)" : "Rate (₹)"}</span><input className="inp" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: dec(e.target.value) })} placeholder="can be added later" /></label>
          <label><span className="lbl">GST %</span><input className="inp" inputMode="decimal" value={f.gst} onChange={(e) => setF({ ...f, gst: dec(e.target.value) })} /></label></div>
        <p className="text-xs text-slate-500">{f.basis === "monthly" ? "Included hours, overtime, Sundays and the breakdown clause are filled in on the machine's page, now or later." : "Minimum hours, rounding and overtime can be set on the machine's page."}</p></>}
      {f.step === 3 && <>
        <div className="grid gap-2 sm:grid-cols-2">
          {vOps.length > 0 && <label className="sm:col-span-2"><span className="lbl">Operator</span><select className="inp" value={f.op} onChange={(e) => setF({ ...f, op: e.target.value })}><option value="">A new operator, or none yet…</option>{vOps.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
          {!f.op && <><label><span className="lbl">Operator's name (optional)</span><input className="inp" value={f.oname} onChange={(e) => setF({ ...f, oname: e.target.value })} /></label><label><span className="lbl">Phone</span><input className="inp" inputMode="tel" value={f.ophone} onChange={(e) => setF({ ...f, ophone: e.target.value })} /></label>
            <label><span className="lbl">Licence no.</span><input className="inp" value={f.olic} onChange={(e) => setF({ ...f, olic: e.target.value })} /></label><label><span className="lbl">Aadhaar, last 4 digits</span><input className="inp" inputMode="numeric" maxLength={4} value={f.oaad} onChange={(e) => setF({ ...f, oaad: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></label></>}
        </div>
        <p className="text-xs text-slate-500">{f.outside ? "After saving you land on the machine's Documents, to upload the papers." : "The operator can be added or changed later on the machine's page."}</p></>}
      <div className="form-actions flex flex-wrap gap-2">
        {f.step < 3 ? <button type="button" className="btn btn-primary" onClick={next}>Next</button> : <button type="button" className="btn btn-primary" disabled={busy} onClick={create}>{busy ? "Saving…" : "Add machine"}</button>}
        {f.step > 1 ? <button type="button" className="btn" onClick={() => setF({ ...f, step: (f.step - 1) as 1 | 2 })}>Back</button> : null}<button type="button" className="btn" onClick={close}>Cancel</button></div>
    </div>
  );
}

// ---------- one machine's page ----------
type Act = { kind: "machine" | "operator"; old: string | null; date: string; pick: string; name: string; type: string; reg: string; phone: string; lic: string; aad: string; note: string }
  | { kind: "back" | "left" | "end"; id: string; date: string };
function MachinePage({ c, row, sec, setSec, outside, vName, close, go, reopen }: { c: MCtx; row: Row; sec: Sec; setSec: (s: Sec) => void; outside: boolean; vName: string; close: () => void; go: (t: "diesel" | "bills") => void; reopen: (unit: string) => void }) {
  const d = c.data, h = row.h, u = row.u, i = row.item; const day = row.live ? c.today : (u.to_date ?? h.off_hire ?? c.today);
  const units = d.units.filter((x) => x.hire_id === h.id), stints = d.stints.filter((s) => s.hire_id === h.id && (!s.item_id || s.item_id === u.item_id || units.length === 1));
  const curStints = stints.filter((s) => stintOn(s, day)), pastStints = stints.filter((s) => !stintOn(s, day)), pastUnits = units.filter((x) => x.id !== u.id);
  const [menu, setMenu] = useState(false); const [act, setAct] = useState<Act | null>(null); const [busy, setBusy] = useState(false); const [ym, setYm] = useState(c.today.slice(0, 7));
  const canSite = (c.role === "site_engineer" || c.staff) && !c.closed && row.live;
  const opName = (id: string) => d.operators.find((o) => o.id === id)?.name ?? "?";
  const secs: [Sec, string][] = [["overview", "Overview"], ["hours", "Hours"], ...(outside ? ([["documents", "Documents"]] as [Sec, string][]) : []), ["diesel", "Diesel"], ...(c.money ? ([["money", "Money"]] as [Sec, string][]) : [])];
  const blank = (kind: "machine" | "operator", old: string | null): Act => ({ kind, old, date: c.today, pick: "", name: "", type: i?.type ?? "crane", reg: "", phone: "", lic: "", aad: "", note: "" });
  const clampEnd = (date: string, from: string) => (addDays(date, -1) < from ? from : addDays(date, -1));
  async function save() {
    if (!act) return; if (!act.date) { c.setErr("Enter the date."); return; } setBusy(true); c.setErr(""); const sb = supabase();
    try {
      if (act.kind === "machine") {
        let item = act.pick; if (!item) { if (!act.name.trim()) throw new Error("Choose the machine, or enter the new machine's name."); const n = await sb.from("equipment_items").insert({ vendor_id: h.vendor_id, name: act.name.trim(), type: act.type, identifier: act.reg.trim().toUpperCase() }).select().single(); if (n.error) throw n.error; item = n.data.id; }
        const e = await sb.from("equipment_hire_units").update({ to_date: clampEnd(act.date, u.from_date), note: act.note.trim() }).eq("id", u.id); if (e.error) throw e.error;
        const nu = await sb.from("equipment_hire_units").insert({ hire_id: h.id, item_id: item, from_date: act.date }).select().single(); if (nu.error) throw nu.error;
        for (const s of curStints.filter((s) => s.item_id === u.item_id)) await sb.from("equipment_operator_stints").update({ item_id: item }).eq("id", s.id);   // the operator moves to the new machine
        c.note("Machine changed ✓"); c.reloadEq(); await d.reload(); setAct(null); reopen(nu.data.id);
      } else if (act.kind === "operator") {
        let op = act.pick; if (!op) { if (!act.name.trim()) throw new Error("Choose the operator, or enter the new operator's name."); const o = await sb.from("equipment_operators").insert({ vendor_id: h.vendor_id, name: act.name.trim(), phone: act.phone.trim(), licence_no: act.lic.trim().toUpperCase(), aadhaar_last4: act.aad }).select().single(); if (o.error) throw o.error; op = o.data.id; }
        const prev = stints.find((s) => s.id === act.old);
        if (prev) { const e = await sb.from("equipment_operator_stints").update({ to_date: clampEnd(act.date, prev.from_date), note: act.note.trim() }).eq("id", prev.id); if (e.error) throw e.error; }
        const s = await sb.from("equipment_operator_stints").insert({ hire_id: h.id, operator_id: op, item_id: u.item_id, from_date: act.date, food: prev?.food ?? false, room_id: prev?.room_id ?? null, pay_by_us: prev?.pay_by_us ?? false }); if (s.error) throw s.error;
        c.note(prev ? "Operator changed ✓" : "Operator added ✓"); await d.reload(); setAct(null);
      } else if (act.kind === "left") { const e = await sb.from("equipment_operator_stints").update({ to_date: act.date }).eq("id", act.id); if (e.error) throw e.error; c.note("Operator ended ✓"); await d.reload(); setAct(null);
      } else if (act.kind === "back") { const e = await sb.from("equipment_hire_units").update({ to_date: act.date }).eq("id", act.id); if (e.error) throw e.error; c.note("Machine taken off the hire ✓"); c.reloadEq(); await d.reload(); setAct(null);
      } else { const e = await sb.from("equipment_hires").update({ off_hire: act.date }).eq("id", h.id); if (e.error) throw e.error;
        await sb.from("equipment_hire_units").update({ to_date: act.date }).eq("hire_id", h.id).is("to_date", null); await sb.from("equipment_operator_stints").update({ to_date: act.date }).eq("hire_id", h.id).is("to_date", null);
        c.note("Hire ended ✓"); c.reloadEq(); await d.reload(); setAct(null); }
    } catch (e) { c.setErr((e as { message: string }).message); c.reloadEq(); await d.reload(); }
    setBusy(false);
  }
  const freeItems = c.items.filter((x) => x.vendor_id === h.vendor_id && x.active && !d.units.some((q) => q.item_id === x.id && (!q.to_date || q.to_date >= c.today)));
  const freeOps = d.operators.filter((o) => o.vendor_id === h.vendor_id && !curStints.some((s) => s.operator_id === o.id));
  const TITLE: Record<Act["kind"], string> = { machine: "The vendor changed the machine", operator: act && "old" in act && act.old ? "The vendor changed the operator" : "Add an operator", back: "This machine went back", left: "This operator left", end: "End this hire" };
  const actForm = act && <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3 space-y-2">
    <b className="text-sm">{TITLE[act.kind]}</b>
    {act.kind === "machine" || act.kind === "operator" ? <div className="grid gap-2 sm:grid-cols-2">
      <label><span className="lbl">{act.old ? "New one from" : "From"}</span><input type="date" className="inp" max={c.today} min={h.on_hire} value={act.date} onChange={(e) => setAct({ ...act, date: e.target.value })} /></label>
      {(act.kind === "machine" ? freeItems.length : freeOps.length) > 0 && <label><span className="lbl">{act.kind === "machine" ? "Machine" : "Operator"}</span><select className="inp" value={act.pick} onChange={(e) => setAct({ ...act, pick: e.target.value })}><option value="">A new {act.kind}…</option>{(act.kind === "machine" ? freeItems.map((x) => [x.id, label(x)]) : freeOps.map((o) => [o.id, o.name])).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></label>}
      {!act.pick && (act.kind === "machine" ? <><label><span className="lbl">New machine's name</span><input className="inp" value={act.name} onChange={(e) => setAct({ ...act, name: e.target.value })} /></label><label><span className="lbl">Registration no.</span><input className="inp" value={act.reg} onChange={(e) => setAct({ ...act, reg: e.target.value })} /></label></>
        : <><label><span className="lbl">Name</span><input className="inp" value={act.name} onChange={(e) => setAct({ ...act, name: e.target.value })} /></label><label><span className="lbl">Phone</span><input className="inp" inputMode="tel" value={act.phone} onChange={(e) => setAct({ ...act, phone: e.target.value })} /></label><label><span className="lbl">Licence no.</span><input className="inp" value={act.lic} onChange={(e) => setAct({ ...act, lic: e.target.value })} /></label><label><span className="lbl">Aadhaar, last 4 digits</span><input className="inp" inputMode="numeric" maxLength={4} value={act.aad} onChange={(e) => setAct({ ...act, aad: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></label></>)}
      {act.old && <label className="sm:col-span-2"><span className="lbl">Why (optional)</span><input className="inp" value={act.note} onChange={(e) => setAct({ ...act, note: e.target.value })} placeholder={act.kind === "machine" ? "e.g. hydraulic leak" : "e.g. went home"} /></label>}
    </div> : <label className="block sm:max-w-xs"><span className="lbl">{act.kind === "end" ? "Off hire on (last day)" : "Last day on site"}</span><input type="date" className="inp" min={h.on_hire} max={c.today} value={act.date} onChange={(e) => setAct({ ...act, date: e.target.value })} /></label>}
    <p className="text-xs text-slate-600">{act.kind === "machine" ? `The hire and its ${h.basis === "monthly" ? "rent" : "terms"} carry on. ${outside ? "The new machine's documents will be asked for." : ""}` : act.kind === "operator" ? (outside ? "His licence and Aadhaar will be asked for." : "") : act.kind === "end" ? "The machine and operator end on the same day. Hours after it are refused." : ""}</p>
    <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn btn-sm" onClick={() => setAct(null)}>Cancel</button></div></div>;
  const from = ym + "-01", to = monthEndOf(from); const myLogs = i ? c.eq.logItems.filter((x) => x.itemId === i.id && x.date.startsWith(ym)) : [];
  const use = i ? consumption(d.fills, c.logs, i.id, from, to) : null; const myFills = liveFills(d.fills).filter((f) => f.item_id === u.item_id && f.work_date >= from && f.work_date <= to);
  const monthPick = <label className="text-xs text-slate-500 flex items-center gap-2">Month<input type="month" className="inp !w-40" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /></label>;
  const menuItem = (text: string, fn: () => void, danger = false) => <button type="button" role="menuitem" className={`block w-full text-left px-3 py-2.5 text-sm hover:bg-slate-50 ${danger ? "text-rose-700" : ""}`} onClick={() => { setMenu(false); fn(); }}>{text}</button>;
  return (
    <section className="card !p-3 sm:!p-4 space-y-3 min-w-0" data-machine-page>
      <div className="flex items-start gap-2">
        <button type="button" className="btn btn-sm shrink-0" onClick={close} aria-label="Back to the machines"><span aria-hidden>←</span><span className="hidden sm:inline"> Machines</span></button>
        <div className="flex-1 min-w-0"><h2 className="font-semibold leading-tight">{label(i)}</h2>
          <div className="text-xs text-slate-500">{vName}{h.title ? ` · ${h.title}` : ""} · on hire {dmy(u.from_date)}{row.live ? "" : ` – ${dmy(u.to_date ?? h.off_hire ?? c.today)}`}</div>
          <div className="flex flex-wrap gap-1 mt-1">{chip(h.basis === "monthly" ? "bg-violet-50 text-violet-800" : "bg-blue-50 text-blue-800", h.basis === "monthly" ? "Monthly" : "On call")}{chip(outside ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600", outside ? "Outside vendor" : "Inside the plant")}{!row.live && chip("bg-slate-100 text-slate-600", "Ended")}</div></div>
        {canSite && <div className="relative shrink-0"><button type="button" className="btn btn-sm" aria-haspopup="menu" aria-expanded={menu} aria-label="More actions" onClick={() => setMenu(!menu)}>⋯</button>
          {menu && <><div className="fixed inset-0 z-10" onClick={() => setMenu(false)} /><div role="menu" className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-slate-200 bg-white shadow-lg py-1">
            {menuItem("Vendor changed the machine", () => setAct(blank("machine", u.id)))}
            {curStints.length > 0 ? menuItem("Vendor changed the operator", () => setAct(blank("operator", curStints[0].id))) : null}
            {menuItem("Add an operator", () => setAct(blank("operator", null)))}
            {units.filter((x) => unitOn(x, c.today)).length > 1 ? menuItem("This machine went back", () => setAct({ kind: "back", id: u.id, date: c.today })) : null}
            {c.staff ? menuItem("End this hire", () => setAct({ kind: "end", id: h.id, date: c.today }), true) : null}</div></>}</div>}
      </div>
      {row.live && i && <div className="sm:max-w-sm space-y-1.5">{c.eq.statusLine(i)}{c.eq.control(i)}</div>}
      {actForm}
      <div role="tablist" className="flex gap-1 overflow-x-auto tabs-scroll border-b border-slate-200">{secs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={sec === k} className={`tab whitespace-nowrap ${sec === k ? "tab-on" : ""}`} onClick={() => setSec(k)}>{l}</button>)}</div>

      {sec === "overview" && <div className="space-y-3">
        <div className="space-y-2"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Operator{curStints.length === 1 ? "" : "s"}</div>
          {!curStints.length && <p className={`text-sm ${outside ? "text-amber-700" : "text-slate-500"}`}>No operator recorded.{canSite ? " Add one from the ⋯ menu." : ""}</p>}
          {curStints.map((s) => <OperatorRow key={s.id} c={c} s={s} outside={outside} canSite={canSite} opName={opName(s.operator_id)} onDocs={() => setSec("documents")} change={() => setAct(blank("operator", s.id))} end={() => setAct({ kind: "left", id: s.id, date: c.today })} />)}</div>
        {(pastUnits.length > 0 || pastStints.length > 0) && <div className="text-xs text-slate-500 space-y-0.5"><div className="font-semibold uppercase tracking-wide">Earlier on this hire</div>
          {pastUnits.map((x) => <div key={x.id}>Machine: {label(c.items.find((q) => q.id === x.item_id))} · {dmy(x.from_date)}{x.to_date ? ` – ${dmy(x.to_date)}` : " – now"}{x.note ? ` · ${x.note}` : ""}</div>)}
          {pastStints.map((s) => <div key={s.id}>Operator: {opName(s.operator_id)} · {dmy(s.from_date)}{s.to_date ? ` – ${dmy(s.to_date)}` : ""}{s.note ? ` · ${s.note}` : ""}</div>)}</div>}
        {h.note && <p className="text-xs text-slate-400">{h.note}</p>}
      </div>}

      {sec === "hours" && <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">{monthPick}{use && <span className="text-xs text-slate-500">{inr(use.hours)} h worked</span>}{c.eq.canAdd && i && <button type="button" className="btn btn-sm sm:ml-auto" onClick={() => c.eq.addStretch(i.id)}>Add a stretch afterwards</button>}</div>
        {c.eq.manualForm}
        {!myLogs.length ? <p className="text-sm text-slate-500">Nothing logged in {ymLabel(ym)}.</p> : <div className="divide-y divide-slate-100">{myLogs.map((x) => <div key={x.key}><div className="text-xs text-slate-400 pt-2">{new Date(x.date + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</div>{x.node}</div>)}</div>}
      </div>}

      {sec === "documents" && outside && <div className="space-y-3">
        <DocPanel c={c} owner={{ item_id: u.item_id }} title={label(i)} />
        {curStints.map((s) => <DocPanel key={s.id} c={c} owner={{ operator_id: s.operator_id }} title={`${opName(s.operator_id)} (operator)`} />)}
        {!curStints.length && <p className="text-sm text-amber-700">No operator recorded: his licence and Aadhaar are needed too.{canSite ? " Add him from the ⋯ menu." : ""}</p>}
      </div>}

      {sec === "diesel" && <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">{monthPick}{!c.viewer && row.live && <button type="button" className="btn btn-sm sm:ml-auto" onClick={() => go("diesel")}>Record diesel →</button>}</div>
        {use && use.litres > 0 && <div className="grid grid-cols-3 gap-2 text-sm tabular-nums"><div><div className="text-xs text-slate-400">Poured in</div><b>{inr(use.litres)} L</b></div><div><div className="text-xs text-slate-400">{use.meterHours !== null ? "Hours on the meter" : "Hours logged"}</div><b>{inr(use.meterHours ?? use.hours)} h</b></div><div><div className="text-xs text-slate-400">Litres per hour</div><b>{use.perHour !== null ? inr(use.perHour) : "—"}</b></div></div>}
        {!myFills.length ? <p className="text-sm text-slate-500">No diesel poured into this machine in {ymLabel(ym)}.{h.basis === "on_call" ? " On call, the diesel is usually the vendor's." : ""}</p>
          : <ul className="divide-y divide-slate-100 text-sm">{myFills.map((f) => <li key={f.id} className="py-1.5 flex flex-wrap gap-x-3"><span className="tabular-nums">{new Date(f.filled_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}</span><b className="tabular-nums">{inr(Number(f.litres))} L</b>{f.hmr !== null && <span className="text-slate-500 tabular-nums">meter {f.hmr}</span>}<span className="text-xs text-slate-400">by {c.who(f.entered_by)}</span></li>)}</ul>}
      </div>}

      {sec === "money" && c.money && <div className="space-y-3">
        {h.basis === "monthly" ? <TermsBox c={c} h={h} /> : i && c.eq.rateBox(i.id)}
        <CostBox c={c} h={h} />
        {curStints.concat(pastStints).filter((s) => s.pay_by_us).map((s) => <SalaryBox key={s.id} c={c} s={s} name={opName(s.operator_id)} paid={d.payments.filter((p) => p.stint_id === s.id && !p.voided_at)} />)}
        <button type="button" className="tlink text-sm" onClick={() => go("bills")}>{vName}'s bills and payments →</button>
      </div>}
    </section>
  );
}

function OperatorRow({ c, s, outside, canSite, opName, onDocs, change, end }: { c: MCtx; s: Stint; outside: boolean; canSite: boolean; opName: string; onDocs: () => void; change: () => void; end: () => void }) {
  const op = c.data.operators.find((o) => o.id === s.operator_id); const pay = c.data.pay.find((p) => p.stint_id === s.id);
  const room = c.data.rooms.find((r) => r.id === s.room_id); const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ food: !!s.food, room: s.room_id ?? "", pay: !!s.pay_by_us, basis: pay?.basis ?? "month", amount: pay ? String(pay.amount) : "" });
  async function save() {
    const sb = supabase(); c.setErr("");
    const patch: Record<string, unknown> = { food: f.food }; if (c.staff) { patch.room_id = f.room || null; patch.pay_by_us = f.pay; }
    const r = await sb.from("equipment_operator_stints").update(patch).eq("id", s.id); if (r.error) { c.setErr(r.error.message); return; }
    if (c.staff && f.pay && f.amount !== "") { const p = await sb.from("equipment_operator_pay").upsert({ stint_id: s.id, basis: f.basis, amount: Number(f.amount) }); if (p.error) { c.setErr(p.error.message); return; } }
    setEdit(false); c.note("Saved ✓"); await c.data.reload();
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-sm">{opName}</span><span className="text-xs text-slate-400">{[op?.phone, op?.licence_no && `DL ${op.licence_no}`, op?.aadhaar_last4 && `Aadhaar ••••${op.aadhaar_last4}`, `since ${dmy(s.from_date)}`].filter(Boolean).join(" · ")}</span>
        {outside && <DocChips c={c} owner={{ operator_id: s.operator_id }} />}
        {s.pay_by_us && chip("bg-blue-50 text-blue-800", c.money && pay ? `We pay ₹${inr(pay.amount)}/${pay.basis}` : "We pay his salary")}{s.room_id && chip("bg-blue-50 text-blue-800", `Room${room ? `: ${room.name}` : ""}`)}{s.food && chip("bg-blue-50 text-blue-800", "Food")}</div>
      <div className="flex flex-wrap gap-2">{outside && <button type="button" className="btn btn-sm" onClick={onDocs}>Documents</button>}
        {canSite && <><button type="button" className="btn btn-sm" onClick={() => setEdit(!edit)}>What we give him</button><button type="button" className="btn btn-sm" onClick={change}>Change operator</button><button type="button" className="btn btn-sm" onClick={end}>He left</button></>}</div>
      {edit && <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.food} onChange={(e) => setF({ ...f, food: e.target.checked })} />We give him food (his meals are marked on Attendance and billed to the food vendor)</label>
        {c.staff ? <label className="block"><span className="lbl">Room (optional)</span><select className="inp sm:!w-64" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })}><option value="">No room from us</option>{c.data.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          : <p className="text-xs text-slate-500">A room is given by Operations or the Admin.</p>}
        {c.staff && <><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.pay} onChange={(e) => setF({ ...f, pay: e.target.checked })} />We pay his salary on this hire</label>
          {f.pay && <div className="flex flex-wrap gap-2 items-end"><label><span className="lbl">Salary (₹)</span><input className="inp !w-32" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: dec(e.target.value) })} /></label><label><span className="lbl">Per</span><select className="inp !w-28" value={f.basis} onChange={(e) => setF({ ...f, basis: e.target.value as "month" | "day" })}><option value="month">Month</option><option value="day">Day</option></select></label></div>}</>}
        <p className="text-xs text-slate-500">With food or a room he shows on the Attendance page under “Machine operators (not on payroll)”. He never goes on Payroll, PF / ESI or the compliance pack.</p>
        <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" onClick={save}>Save</button><button type="button" className="btn btn-sm" onClick={() => setEdit(false)}>Cancel</button></div></div>}
    </div>
  );
}

function SalaryBox({ c, s, name, paid }: { c: MCtx; s: Stint; name: string; paid: ReturnType<typeof useMachineData>["payments"] }) {
  const [f, setF] = useState<{ paid_on: string; from: string; to: string; amount: string; reference: string; file: File | null } | null>(null); const [busy, setBusy] = useState(false);
  const pay = c.data.pay.find((p) => p.stint_id === s.id);
  async function save() {
    if (!f) return; const amount = Number(f.amount); if (!(amount > 0)) { c.setErr("Enter the amount paid."); return; } setBusy(true);
    try { const proof = f.file ? await uploadMachineFile(c.pid, "proof", f.file) : null;
      if (await act(c, () => supabase().from("equipment_operator_payments").insert({ stint_id: s.id, project_id: c.pid, paid_on: f.paid_on, period_from: f.from || null, period_to: f.to || null, amount, reference: f.reference.trim(), proof_path: proof }), "Salary payment recorded ✓")) setF(null);
    } catch (e) { c.setErr((e as Error).message); } setBusy(false);
  }
  return (
    <div className="rounded-xl border border-slate-200 p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2"><b className="sm:mr-auto">{name}: salary paid by us</b>{pay ? <span className="text-xs text-slate-500">₹{inr(pay.amount)} per {pay.basis}</span> : <span className="text-xs text-amber-700">amount not set</span>}
        {c.staff && !f && <button type="button" className="btn btn-sm" onClick={() => setF({ paid_on: c.today, from: monthStart(c.today), to: c.today, amount: pay?.basis === "month" ? String(pay.amount) : "", reference: "", file: null })}>Record a payment</button>}</div>
      {f && <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6 items-end">
        <label><span className="lbl">Paid on</span><input type="date" className="inp" max={c.today} value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></label>
        <label><span className="lbl">For from</span><input type="date" className="inp" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label><span className="lbl">to</span><input type="date" className="inp" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label><span className="lbl">Amount (₹)</span><input className="inp" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: dec(e.target.value) })} /></label>
        <label><span className="lbl">Reference</span><input className="inp" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder="UPI / cash" /></label>
        <label><span className="lbl">Proof (optional)</span><input type="file" className="inp" accept="image/*,application/pdf" onChange={(e) => setF({ ...f, file: e.target.files?.[0] ?? null })} /></label>
        <div className="form-actions flex flex-wrap gap-2 sm:col-span-3 lg:col-span-6"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save payment"}</button><button type="button" className="btn btn-sm" onClick={() => setF(null)}>Cancel</button></div></div>}
      {paid.length > 0 && <ul className="text-xs space-y-0.5">{paid.map((p) => <li key={p.id} className="flex flex-wrap gap-2"><span className="tabular-nums">{dmy(p.paid_on)}</span><b className="tabular-nums">₹{inr(p.amount)}</b>{p.period_from && <span className="text-slate-500">for {dmy(p.period_from)}–{p.period_to ? dmy(p.period_to) : ""}</span>}{p.reference && <span className="text-slate-500">{p.reference}</span>}{p.proof_path && <a className="underline text-[#1e4fa3]" href={machineFile(p.proof_path)} target="_blank" rel="noreferrer">proof</a>}
        {c.staff && <button type="button" className="tlink tlink-danger" onClick={() => { if (confirm("Void this payment? Its expense comes off.")) act(c, () => supabase().from("equipment_operator_payments").update({ voided_at: new Date().toISOString() }).eq("id", p.id), "Voided ✓"); }}>void</button>}</li>)}</ul>}
    </div>
  );
}

function TermsBox({ c, h }: { c: MCtx; h: Hire }) {
  const t = c.data.terms.find((x) => x.hire_id === h.id) ?? null; const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [file, setFile] = useState<File | null>(null);
  const s = (v: number | null) => (v === null ? "" : String(v));
  const [f, setF] = useState(() => ({ rent: s(t?.rent_month ?? null), gst: String(t?.gst_pct ?? 18), cycle: (t?.cycle ?? "month_end") as Cycle, hours: s(t?.hours_day ?? null), ot: s(t?.ot_rate ?? null), sundays: t?.sundays ?? "", sun: s(t?.sunday_rate ?? null), down: s(t?.breakdown_free_hours ?? null), text: t?.terms_text ?? "" }));
  const nul = (v: string) => (v === "" ? null : Number(v));
  async function save() {
    setBusy(true); try {
      const q = file ? await uploadMachineFile(c.pid, "quotation", file) : undefined;
      const row: Record<string, unknown> = { hire_id: h.id, rent_month: nul(f.rent), gst_pct: Number(f.gst) || 0, cycle: f.cycle, hours_day: nul(f.hours), ot_rate: nul(f.ot), sundays: f.sundays || null, sunday_rate: nul(f.sun), breakdown_free_hours: nul(f.down), terms_text: f.text.trim(), updated_at: new Date().toISOString() };
      if (q) { row.quotation_path = q; row.quotation_name = file!.name; }
      if (await act(c, () => supabase().from("equipment_hire_terms").upsert(row), "Terms saved ✓")) { setOpen(false); setFile(null); }
    } catch (e) { c.setErr((e as Error).message); } setBusy(false);
  }
  const filled = t && [t.rent_month !== null && `₹${inr(t.rent_month)}/month + ${t.gst_pct}% GST`, t.hours_day && `${t.hours_day} h a day included`, t.ot_rate !== null && `overtime ₹${inr(t.ot_rate)}/h`, t.sundays === "included" && "Sundays included", t.sundays === "extra" && `Sundays extra${t.sunday_rate !== null ? ` ₹${inr(t.sunday_rate)}` : ""}`, t.breakdown_free_hours !== null && `breakdown over ${t.breakdown_free_hours} h a month deducted`].filter(Boolean).join(" · ");
  return (
    <div className="rounded-xl border border-violet-200 bg-violet-50/30 p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2"><b className="sm:mr-auto">Monthly terms</b>{t?.quotation_path && <a className="tlink text-xs" href={machineFile(t.quotation_path)} target="_blank" rel="noreferrer">quotation</a>}{c.staff && !open && <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>{filled ? "Edit terms" : "Fill in terms"}</button>}</div>
      {!open && <p className="text-xs text-slate-600">{filled || "Nothing entered yet. Only what is filled in is checked."}{t && <> · {CYCLE_LABEL[t.cycle]}</>}{t?.terms_text && <><br />{t.terms_text}</>}</p>}
      {open && <>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <label><span className="lbl">Rent per month (₹, before GST)</span><input className="inp" inputMode="decimal" value={f.rent} onChange={(e) => setF({ ...f, rent: dec(e.target.value) })} /></label>
          <label><span className="lbl">GST %</span><input className="inp" inputMode="decimal" value={f.gst} onChange={(e) => setF({ ...f, gst: dec(e.target.value) })} /></label>
          <label className="sm:col-span-2 lg:col-span-1"><span className="lbl">Billed</span><select className="inp" value={f.cycle} onChange={(e) => setF({ ...f, cycle: e.target.value as Cycle })}>{Object.entries(CYCLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label><span className="lbl">Included hours a day</span><input className="inp" inputMode="decimal" value={f.hours} onChange={(e) => setF({ ...f, hours: dec(e.target.value) })} placeholder="e.g. 10" /></label>
          <label><span className="lbl">Overtime ₹ per hour</span><input className="inp" inputMode="decimal" value={f.ot} onChange={(e) => setF({ ...f, ot: dec(e.target.value) })} /></label>
          <label><span className="lbl">Sundays</span><select className="inp" value={f.sundays} onChange={(e) => setF({ ...f, sundays: e.target.value as "" })}><option value="">Not said</option><option value="included">Included in the rent</option><option value="extra">Paid extra per Sunday worked</option></select></label>
          {f.sundays === "extra" && <label><span className="lbl">₹ per Sunday worked</span><input className="inp" inputMode="decimal" value={f.sun} onChange={(e) => setF({ ...f, sun: dec(e.target.value) })} /></label>}
          <label><span className="lbl">Breakdown allowed (h a month)</span><input className="inp" inputMode="decimal" value={f.down} onChange={(e) => setF({ ...f, down: dec(e.target.value) })} placeholder="e.g. 24" /></label>
          <label className="sm:col-span-3 lg:col-span-2"><span className="lbl">Quotation (optional)</span><input type="file" className="inp" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        </div>
        <label className="block"><span className="lbl">Other terms (as written on the quotation)</span><textarea className="inp min-h-20" value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></label>
        <p className="text-xs text-slate-500">Leave anything blank to fill in later. Breakdown past the allowance comes off the rent as days (hours ÷ included hours a day, or ÷ 24 when not entered). Breakdown is the “Machine broke down” tick on the hour log.</p>
        <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save terms"}</button><button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>Cancel</button></div></>}
    </div>
  );
}

/** What the hire cost this month or last: rent (monthly) or the hours at the rate (on call), diesel poured into its machines, the operator's salary paid. */
function CostBox({ c, h }: { c: MCtx; h: Hire }) {
  const months = [c.today.slice(0, 7), monthStart(addDays(monthStart(c.today), -1)).slice(0, 7)]; const [ym, setYm] = useState(months[0]);
  const x = useMemo(() => {
    const from = ym + "-01", to = ym === c.today.slice(0, 7) ? c.today : monthEndOf(from);
    const t = c.data.terms.find((q) => q.hire_id === h.id) ?? null; const logs = c.logs.filter((l) => l.hire_id === h.id);
    let machine = 0, gst = 0, hours = 0; const notes: string[] = [];
    if (h.basis === "monthly") { const m = monthlyFor(h, t, c.logs, from, to); machine = m.base; gst = m.gst; hours = m.workHours; notes.push(...m.notes); }
    else logs.forEach((l) => { if (l.voided_at || !l.end_at || l.work_date < from || l.work_date > to || l.breakdown) return; const hrs = (Date.parse(l.end_at) - Date.parse(l.start_at)) / 3600000; hours += hrs; const r = rateOn(c.rates, l.item_id, l.work_date); if (r) { const a = r.unit === "hour" ? hrs * r.rate : 0; machine += a; gst += a * r.gst_pct / 100; } });
    const items = new Set(c.data.units.filter((u) => u.hire_id === h.id).map((u) => u.item_id));
    const litres = liveFills(c.data.fills).filter((f) => f.hire_id === h.id && f.work_date >= from && f.work_date <= to).reduce((s, f) => s + Number(f.litres), 0);
    const ppl = pricePerLitre(c.data.buys, from, to); const diesel = ppl ? litres * ppl : 0; if (litres && !ppl) notes.push("No diesel purchase to price the litres");
    const sids = new Set(c.data.stints.filter((s) => s.hire_id === h.id).map((s) => s.id));
    const operator = c.data.payments.filter((p) => sids.has(p.stint_id) && !p.voided_at && p.paid_on >= from && p.paid_on <= to).reduce((s, p) => s + p.amount, 0);
    const total = machine + gst + diesel + operator;
    // break-even against the same type of machine on call (the latest hourly rate of any machine of that type)
    const type = c.items.find((i) => items.has(i.id))?.type; const hourly = c.rates.filter((r) => r.unit === "hour" && c.items.find((i) => i.id === r.item_id)?.type === type && !items.has(r.item_id)).sort((a, b) => b.valid_from.localeCompare(a.valid_from))[0];
    return { machine: r2(machine), gst: r2(gst), litres: r2(litres), diesel: r2(diesel), operator: r2(operator), total: r2(total), hours: r2(hours), perHour: hours > 0 ? r2(total / hours) : null, hourly, notes };
  }, [c, h, ym]);
  if (!x.total && !x.hours) return <p className="text-xs text-slate-400">No cost recorded in {ymLabel(ym)} yet.</p>;
  return (
    <div className="rounded-xl border border-slate-200 p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2"><b className="sm:mr-auto">What it cost</b><select className="inp !w-auto !py-1 text-sm" value={ym} onChange={(e) => setYm(e.target.value)}>{months.map((m) => <option key={m} value={m}>{ymLabel(m)}</option>)}</select></div>
      <div className="grid gap-x-4 gap-y-1 grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 tabular-nums">
        <div><div className="text-xs text-slate-400">{h.basis === "monthly" ? "Rent ± hours" : "Hours at the rate"}</div>₹{inr(x.machine)}</div><div><div className="text-xs text-slate-400">GST</div>₹{inr(x.gst)}</div>
        <div><div className="text-xs text-slate-400">Diesel ({inr(x.litres)} L)</div>₹{inr(x.diesel)}</div><div><div className="text-xs text-slate-400">Operator salary</div>₹{inr(x.operator)}</div>
        <div><div className="text-xs text-slate-400">Total</div><b>₹{inr(x.total)}</b></div><div><div className="text-xs text-slate-400">Per working hour</div>{x.perHour !== null ? <b>₹{inr(x.perHour)}</b> : "—"} <span className="text-xs text-slate-400">({inr(x.hours)} h)</span></div>
      </div>
      {h.basis === "monthly" && x.hourly && x.hours > 0 && <p className="text-xs text-slate-600">On call at ₹{inr(x.hourly.rate)}/h (the latest hourly rate for this type of machine), these {inr(x.hours)} hours would have cost about ₹{inr(r2(x.hours * x.hourly.rate * (1 + x.hourly.gst_pct / 100)))} with GST, before diesel and operator. Monthly pays off above about {Math.ceil((x.machine + x.diesel + x.operator) / x.hourly.rate)} hours a month.</p>}
      {x.notes.length > 0 && <p className="text-xs text-amber-700">{x.notes.join(" · ")}</p>}
      <p className="text-xs text-slate-400">Diesel is priced at the month's average pump price; ferrying is under Diesel. The vendor's bills are checked under Bills & payments.</p>
    </div>
  );
}

// ---------- the Diesel tab ----------
export function DieselView({ c, machines }: { c: MCtx; machines: { id: string; label: string }[] }) {
  const d = c.data; const [ym, setYm] = useState(c.today.slice(0, 7)); const [busy, setBusy] = useState(false);
  const [buy, setBuy] = useState<{ on: string; pump: string; litres: string; amount: string; tr: string; trNote: string; note: string; file: File | null } | null>(null);
  const [fill, setFill] = useState<{ item: string; at: string; litres: string; hmr: string; note: string } | null>(null);
  const canEnter = !c.viewer && !c.closed;
  const from = ym + "-01", to = monthEndOf(from);
  const buys = liveBuys(d.buys).filter((p) => p.bought_on >= from && p.bought_on <= to), fills = liveFills(d.fills).filter((f) => f.work_date >= from && f.work_date <= to);
  const voidedB = d.buys.filter((p) => p.voided_at && p.bought_on >= from && p.bought_on <= to);
  const sum = <T,>(xs: T[], f: (x: T) => number) => r2(xs.reduce((s, x) => s + f(x), 0));
  async function saveBuy() {
    if (!buy) return; const litres = Number(buy.litres), amount = Number(buy.amount); if (!(litres > 0) || !(amount > 0)) { c.setErr("Enter the litres and the amount on the pump bill."); return; }
    setBusy(true); try { const bill = buy.file ? await uploadMachineFile(c.pid, "diesel", buy.file) : null;
      if (await act(c, () => supabase().from("diesel_purchases").insert({ project_id: c.pid, bought_on: buy.on, pump: buy.pump.trim(), litres, amount, transport_amount: Number(buy.tr) || 0, transport_note: buy.trNote.trim(), note: buy.note.trim(), bill_path: bill }), c.staff ? "Diesel purchase recorded and posted to Expenses ✓" : "Diesel purchase sent to Operations for approval ✓")) setBuy(null);
    } catch (e) { c.setErr((e as Error).message); } setBusy(false);
  }
  async function saveFill() {
    if (!fill) return; const litres = Number(fill.litres); if (!fill.item || !(litres > 0)) { c.setErr("Choose the machine and enter the litres."); return; }
    setBusy(true); if (await act(c, () => supabase().from("diesel_fills").insert({ project_id: c.pid, item_id: fill.item, filled_at: new Date(`${fill.at}:00+05:30`).toISOString(), litres, hmr: fill.hmr === "" ? null : Number(fill.hmr), note: fill.note.trim() }), "Fill recorded ✓")) setFill(null); setBusy(false);
  }
  const nowLocal = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 16);
  const iLabel = (id: string) => { const i = c.items.find((x) => x.id === id); return i ? `${i.name}${i.identifier ? ` · ${i.identifier}` : ""}` : "?"; };
  const perMachine = [...new Set(fills.map((f) => f.item_id))].map((id) => ({ id, ...consumption(d.fills, c.logs, id, from, to) }));
  return (
    <div className="space-y-3">
      {d.missing && <p className="warn">{d.missing}</p>}
      <div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
        <div className="card !p-3"><div className="text-xs text-slate-500">In the cans at site</div><div className="text-xl font-semibold tabular-nums">{inr(inCans(d.buys, d.fills))} L</div></div>
        <div className="card !p-3"><div className="text-xs text-slate-500">Bought in {ymLabel(ym)}</div><div className="font-semibold tabular-nums">{inr(sum(buys, (p) => Number(p.litres)))} L{c.money && <> · ₹{inr(sum(buys, (p) => Number(p.amount)))}</>}</div></div>
        <div className="card !p-3"><div className="text-xs text-slate-500">Ferrying the cans</div><div className="font-semibold tabular-nums">₹{inr(sum(buys, (p) => Number(p.transport_amount)))}</div></div>
        <div className="card !p-3"><div className="text-xs text-slate-500">Poured into machines</div><div className="font-semibold tabular-nums">{inr(sum(fills, (f) => Number(f.litres)))} L</div></div>
      </div>
      <div className="flex flex-wrap items-center gap-2"><label className="text-xs text-slate-500 flex items-center gap-2">Month<input type="month" className="inp !w-40" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /></label>
        {canEnter && !buy && !fill && <div className="flex flex-wrap gap-2 sm:ml-auto"><button type="button" className="btn btn-sm" onClick={() => setBuy({ on: c.today, pump: d.buys[0]?.pump ?? "", litres: "", amount: "", tr: "", trNote: "", note: "", file: null })}>Bought diesel</button><button type="button" className="btn btn-primary btn-sm" disabled={!machines.length} onClick={() => setFill({ item: machines[0]?.id ?? "", at: nowLocal(), litres: "", hmr: "", note: "" })}>Filled a machine</button></div>}</div>
      {buy && <div className="card !p-3 space-y-2"><b className="text-sm">Diesel bought at a pump</b>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <label><span className="lbl">Date</span><input type="date" className="inp" max={c.today} value={buy.on} onChange={(e) => setBuy({ ...buy, on: e.target.value })} /></label>
          <label><span className="lbl">Pump</span><input className="inp" value={buy.pump} onChange={(e) => setBuy({ ...buy, pump: e.target.value })} placeholder="e.g. HP, Bhachau" /></label>
          <label><span className="lbl">Litres</span><input className="inp" inputMode="decimal" value={buy.litres} onChange={(e) => setBuy({ ...buy, litres: dec(e.target.value) })} /></label>
          <label><span className="lbl">Amount on the bill (₹)</span><input className="inp" inputMode="decimal" value={buy.amount} onChange={(e) => setBuy({ ...buy, amount: dec(e.target.value) })} /></label>
          <label><span className="lbl">Pump bill photo</span><input type="file" className="inp" accept="image/*,application/pdf" onChange={(e) => setBuy({ ...buy, file: e.target.files?.[0] ?? null })} /></label>
          <label><span className="lbl">Ferrying the cans (₹, if any)</span><input className="inp" inputMode="decimal" value={buy.tr} onChange={(e) => setBuy({ ...buy, tr: dec(e.target.value) })} placeholder="0" /></label>
          <label><span className="lbl">How it came</span><input className="inp" value={buy.trNote} onChange={(e) => setBuy({ ...buy, trNote: e.target.value })} placeholder="e.g. auto, 2 trips" /></label>
          <label><span className="lbl">Note</span><input className="inp" value={buy.note} onChange={(e) => setBuy({ ...buy, note: e.target.value })} /></label>
        </div>
        {buy.litres && buy.amount && <p className="text-xs text-slate-500">₹{inr(r2(Number(buy.amount) / Number(buy.litres)))} a litre{!c.staff && " · Operations approves it before it goes to Expenses"}</p>}
        <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={saveBuy}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn btn-sm" onClick={() => setBuy(null)}>Cancel</button></div></div>}
      {fill && <div className="card !p-3 space-y-2"><b className="text-sm">Diesel poured into a machine</b>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <label className="sm:col-span-2 lg:col-span-1"><span className="lbl">Machine</span><select className="inp" value={fill.item} onChange={(e) => setFill({ ...fill, item: e.target.value })}>{machines.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
          <label><span className="lbl">When</span><input type="datetime-local" className="inp" value={fill.at} max={nowLocal()} onChange={(e) => setFill({ ...fill, at: e.target.value })} /></label>
          <label><span className="lbl">Litres</span><input className="inp" inputMode="decimal" value={fill.litres} onChange={(e) => setFill({ ...fill, litres: dec(e.target.value) })} /></label>
          <label><span className="lbl">Hour meter (optional)</span><input className="inp" inputMode="decimal" value={fill.hmr} onChange={(e) => setFill({ ...fill, hmr: dec(e.target.value) })} /></label>
          <label><span className="lbl">Note</span><input className="inp" value={fill.note} onChange={(e) => setFill({ ...fill, note: e.target.value })} /></label>
        </div>
        {Number(fill.litres) > inCans(d.buys, d.fills) && <p className="text-xs text-amber-700">That is more than the cans should hold ({inr(inCans(d.buys, d.fills))} L). Record the purchase first if it is missing.</p>}
        <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={saveFill}>{busy ? "Saving…" : "Save"}</button><button type="button" className="btn btn-sm" onClick={() => setFill(null)}>Cancel</button></div></div>}

      {perMachine.length > 0 && <div className="card !p-3 space-y-1"><b className="text-sm">Per machine, {ymLabel(ym)}</b>
        <ul className="text-sm divide-y divide-slate-100">{perMachine.map((m) => <li key={m.id} className="py-1.5 flex flex-wrap gap-x-3"><span className="font-medium sm:mr-auto">{iLabel(m.id)}</span><span className="tabular-nums">{inr(m.litres)} L</span><span className="tabular-nums text-slate-500">{inr(m.meterHours ?? m.hours)} h {m.meterHours !== null ? "on the meter" : "logged"}</span><b className="tabular-nums">{m.perHour !== null ? `${inr(m.perHour)} L/h` : "—"}</b></li>)}</ul>
        <p className="text-xs text-slate-400">A sudden rise in litres per hour is worth a look: a leak, idling, or diesel going missing.</p></div>}

      <div className="card !p-3 space-y-1"><b className="text-sm">Purchases</b>
        {!buys.length && !voidedB.length && <p className="text-sm text-slate-500">None in {ymLabel(ym)}.</p>}
        <ul className="divide-y divide-slate-100">{[...buys, ...voidedB].map((p) => { const own = !!p.entered_by && p.entered_by === c.userId; return <li key={p.id} className={`py-2 space-y-1 ${p.voided_at ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm"><span className="tabular-nums">{dmy(p.bought_on)}</span><b className="tabular-nums">{inr(Number(p.litres))} L</b>{c.money || own ? <span className="tabular-nums">₹{inr(Number(p.amount))}</span> : null}{Number(p.transport_amount) > 0 && <span className="text-slate-500 tabular-nums">+ ferrying ₹{inr(Number(p.transport_amount))}{p.transport_note ? ` (${p.transport_note})` : ""}</span>}{p.pump && <span className="text-slate-500">{p.pump}</span>}</div>
          <div className="flex flex-wrap items-center gap-2 text-xs">{p.voided_at ? chip("bg-slate-100 text-slate-600", "void") : p.status === "approved" ? chip("bg-green-50 text-green-800", "approved · in Expenses") : chip("bg-amber-50 text-amber-800", "to approve")}<span className="text-slate-400">by {c.who(p.entered_by)}{p.note ? ` · ${p.note}` : ""}</span>
            {p.bill_path && <a className="tlink" href={machineFile(p.bill_path)} target="_blank" rel="noreferrer">bill</a>}
            {!p.voided_at && c.staff && p.status === "pending" && <button type="button" className="tlink" onClick={() => act(c, () => supabase().from("diesel_purchases").update({ status: "approved" }).eq("id", p.id), "Approved and posted to Expenses ✓")}>Approve</button>}
            {!p.voided_at && (c.staff || (own && p.status === "pending")) && <button type="button" className="tlink tlink-danger" onClick={() => { if (confirm("Void this purchase?" + (p.status === "approved" ? " Its expenses come off." : ""))) act(c, () => supabase().from("diesel_purchases").update({ voided_at: new Date().toISOString() }).eq("id", p.id), "Voided ✓"); }}>Void</button>}</div>
        </li>; })}</ul></div>

      <div className="card !p-3 space-y-1"><b className="text-sm">Fills</b>
        {!fills.length && <p className="text-sm text-slate-500">None in {ymLabel(ym)}.</p>}
        <ul className="divide-y divide-slate-100">{fills.map((f) => { const may = c.role === "site_engineer" || c.staff || (f.entered_by === c.userId && Date.now() - Date.parse(f.created_at) < 86400000); return <li key={f.id} className="py-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
          <span className="tabular-nums">{new Date(f.filled_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}</span><span className="font-medium">{iLabel(f.item_id)}</span><b className="tabular-nums">{inr(Number(f.litres))} L</b>{f.hmr !== null && <span className="text-slate-500 tabular-nums">meter {f.hmr}</span>}<span className="text-xs text-slate-400">by {c.who(f.entered_by)}{f.note ? ` · ${f.note}` : ""}</span>
          {may && !c.viewer && <button type="button" className="tlink tlink-danger text-xs" onClick={() => { if (confirm("Void this fill?")) act(c, () => supabase().from("diesel_fills").update({ voided_at: new Date().toISOString() }).eq("id", f.id), "Voided ✓"); }}>Void</button>}</li>; })}</ul></div>
    </div>
  );
}

/** Machines that can take diesel today: on a hire on this project today. */
export const fillableMachines = (c: Pick<MCtx, "data" | "items" | "today">) =>
  c.data.units.filter((u) => unitOn(u, c.today) && c.data.hires.some((h) => h.id === u.hire_id && hireOn(h, c.today))).map((u) => { const i = c.items.find((x) => x.id === u.item_id); return { id: u.item_id, label: i ? `${i.name}${i.identifier ? ` · ${i.identifier}` : ""}` : "?" }; });
export type { Terms };
