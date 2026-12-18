"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { istToday } from "@/lib/attendance";
import { useRole } from "@/lib/roles";
import type { SupplyProject } from "./useGas";
import { chargeFor, dayCharge, hoursText, minutesOf, rateOn, type EqLog, type EqRate } from "@/lib/equipment";
import PayeeBank from "@/components/PayeeBank";
import type { Computed, Stretch } from "@/components/SiteBills";
import { paidByBill } from "@/lib/siteBillsPaid";
import { useMachineData, uploadMachineFile, machineFile } from "./useMachineData";
import { DieselView, MachinesHome, fillableMachines, type EqApi, type MCtx } from "./MachinesView";
import { MACHINE_TYPES, hireOn, machineIssues, monthlyFor, unitOn } from "@/lib/machines";

type Vendor = { id: string; name: string; contact: string; phone: string; gstin: string; active: boolean; kind?: string };
type Item = { id: string; vendor_id: string; name: string; type: string; identifier: string; active: boolean };
type Log = EqLog & { id: string; project_id: string; vendor_id: string; site_bill_id?: string | null; hire_id?: string | null; docs_warning?: string | null; hmr_start?: number | null; hmr_end?: number | null; hmr_start_path?: string | null; hmr_end_path?: string | null; breakdown: boolean; note: string; entered_by: string | null; entered_role: string | null; verified_by: string | null; created_at: string };
const TYPE: Record<string, string> = MACHINE_TYPES;
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const dmy = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const tm = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const istDate = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString();

// Hired equipment (cranes, manlifts, trucks) on a project: the Supervisor taps Start and Stop (or adds a stretch afterwards), the Site Engineer verifies the hours,
// and Operations / Admin compare them with the vendor's bill. A booking is not needed: a machine called at short notice is simply logged.
// Supervisors and Site Engineers never see a rate; the rates are in tables only Operations and Admin can read.
export function useEquipment(project: SupplyProject | undefined, go: (t: "diesel" | "bills") => void = () => {}) {
  const pid = project?.id ?? ""; const closed = project?.status === "closed";   // a closed project keeps its history and bills, but no new work is logged on it
  const { role, money, see: admin, userId } = useRole(); const today = istToday(); const viewer = role === "viewer"; const canVerify = role === "site_engineer" || (money && !viewer);
  const [vendors, setVendors] = useState<Vendor[]>([]); const [items, setItems] = useState<Item[]>([]); const [links, setLinks] = useState<{ project_id: string; vendor_id: string; outside?: boolean }[]>([]);
  const [logs, setLogs] = useState<Log[]>([]); const [rates, setRates] = useState<(EqRate & { id: string })[]>([]); const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true); const [err, setErr] = useState(""); const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [now, setNow] = useState(Date.now());
  const note = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 5000); };
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);

  async function load() {
    if (!role) return; const sb = supabase();
    const [v, i, l] = await Promise.all([sb.from("gas_vendors").select("*").order("name"), sb.from("equipment_items").select("*").order("name"), sb.from("gas_project_vendors").select("*")]);
    const x = v.error || i.error || l.error; if (x) { setErr(x.message + (/equipment_|kind|schema cache|does not exist/i.test(x.message) ? ": the 2026-11-consumables.sql migration has not been run yet." : "")); setLoading(false); return; }
    setVendors(((v.data || []) as Vendor[]).filter((q) => q.kind === "equipment" || q.kind === "rental"));   // machine and rental vendors (2026-12-rental-vendors.sql) setItems((i.data || []) as Item[]); setLinks((l.data || []) as { project_id: string; vendor_id: string; outside?: boolean }[]);
    const { data: pf } = await sb.from("user_profiles").select("user_id, full_name"); setNames(Object.fromEntries(((pf || []) as { user_id: string; full_name: string }[]).map((r) => [r.user_id, r.full_name])));
    if (money) { const { data } = await sb.from("equipment_rates").select("*").order("valid_from", { ascending: false }); setRates(((data || []) as any[]).map((q) => ({ ...q, rate: Number(q.rate), min_hours: Number(q.min_hours), overtime_after_hours: q.overtime_after_hours === null ? null : Number(q.overtime_after_hours), overtime_rate: q.overtime_rate === null ? null : Number(q.overtime_rate), gst_pct: Number(q.gst_pct) }))); }
    setErr(""); setLoading(false);
  }
  useEffect(() => { load(); }, [role]);
  const md = useMachineData(pid, money, !!role); const hiresOn = !md.missing && md.loaded;   // before 2026-12-machines-hire.sql: the old way (every machine of a linked vendor)
  // Operations / Admin: the equipment bills and payments, to show which bill each stretch is on and whether it is paid
  type SB = { id: string; vendor_id: string; bill_no: string; no_bill?: boolean; bill_date: string; status: string; approved_amount: number | null; voided_at: string | null };
  const [sbills, setSbills] = useState<SB[]>([]); const [spaid, setSpaid] = useState<Map<string, number>>(new Map());
  async function loadLogs() {
    if (!pid) return; const sb = supabase(); const all: Log[] = [];
    if (money && !viewer) void (async () => {
      const [b, p] = await Promise.all([sb.from("site_bills").select("id, vendor_id, bill_no, no_bill, bill_date, status, approved_amount, voided_at").eq("project_id", pid).eq("kind", "equipment"), sb.from("site_payments").select("vendor_id, site_bill_id, amount, voided_at").eq("project_id", pid).eq("kind", "equipment")]);
      if (b.error || p.error) return; const bl = (b.data || []) as SB[]; setSbills(bl); setSpaid(paidByBill(bl, (p.data || []) as { vendor_id: string; site_bill_id?: string | null; amount: number; voided_at: string | null }[]));
    })();
    for (let from = 0; from < 5000; from += 1000) { const { data, error } = await sb.from("equipment_logs").select("*").eq("project_id", pid).order("start_at", { ascending: false }).range(from, from + 999); if (error) { setErr(error.message); return; } all.push(...((data || []) as Log[])); if (!data || data.length < 1000) break; }
    setLogs(all);
  }
  useEffect(() => { loadLogs(); }, [pid]);

  const who = (id: string | null) => (id && names[id]) || (id === userId ? "you" : "someone");
  const linkedVendors = useMemo(() => { const ids = new Set(links.filter((l) => l.project_id === pid).map((l) => l.vendor_id)); return vendors.filter((v) => ids.has(v.id)); }, [vendors, links, pid]);
  const liveHires = useMemo(() => md.hires.filter((h) => hireOn(h, today)), [md.hires, today]);
  const unitToday = (itemId: string) => md.units.find((u) => u.item_id === itemId && unitOn(u, today) && liveHires.some((h) => h.id === u.hire_id));
  const projItems = useMemo(() => !hiresOn ? items.filter((i) => linkedVendors.some((v) => v.id === i.vendor_id) && (i.active || logs.some((l) => l.item_id === i.id && !l.end_at && !l.voided_at)))
    : items.filter((i) => unitToday(i.id) || logs.some((l) => l.item_id === i.id && !l.end_at && !l.voided_at)), [items, linkedVendors, logs, hiresOn, md.units, liveHires]);   // eslint-disable-line react-hooks/exhaustive-deps
  /** machines that may have a stretch added afterwards: any machine ever on a hire here */
  const formItems = useMemo(() => !hiresOn ? projItems : items.filter((i) => md.units.some((u) => u.item_id === i.id)), [hiresOn, projItems, items, md.units]);
  const hireOf = (id: string | null | undefined) => md.hires.find((h) => h.id === id);
  const monthlyLog = (l: Log) => hireOf(l.hire_id)?.basis === "monthly";
  const outsideOf = (vendorId: string) => !!links.find((l) => l.project_id === pid && l.vendor_id === vendorId)?.outside;
  const issuesFor = (i: Item) => { const u = unitToday(i.id); const h = hireOf(u?.hire_id) ?? null; return machineIssues({ outside: outsideOf(i.vendor_id), itemId: i.id, day: today, hire: h, stints: md.stints, operators: md.operators, docs: md.docs, waivers: md.waivers }); };
  const item = (id: string) => items.find((i) => i.id === id); const iLabel = (id: string) => { const i = item(id); return i ? `${i.name}${i.identifier ? ` · ${i.identifier}` : ""}` : "?"; }; const vName = (id: string) => vendors.find((v) => v.id === id)?.name ?? "?";
  const running = (itemId: string) => logs.find((l) => l.item_id === itemId && !l.end_at && !l.voided_at);
  const dayMinutes = (itemId: string, date: string) => logs.filter((l) => l.item_id === itemId && l.work_date === date && !l.voided_at).reduce((s, l) => s + minutesOf(l, now), 0);

  // Start: on a monthly machine the hour meter is asked for (optional, with a photo); on an outside machine with documents missing the site sees what is missing first
  const [sp, setSp] = useState<{ item: Item; log: Log | null; issues: string[]; hmr: string; file: File | null } | null>(null);
  const needsPanel = (i: Item) => hiresOn && (hireOf(unitToday(i.id)?.hire_id)?.basis === "monthly" || issuesFor(i).length > 0);
  async function confirmPanel() {
    if (!sp) return; setBusy(true); setErr(""); let path: string | null = null;
    try { if (sp.file) path = await uploadMachineFile(pid, "meter", sp.file); } catch (e) { setErr((e as Error).message); setBusy(false); return; }
    const hmr = sp.hmr === "" ? null : Number(sp.hmr);
    if (sp.log) { const { error } = await supabase().from("equipment_logs").update({ end_at: new Date().toISOString(), hmr_end: hmr, hmr_end_path: path }).eq("id", sp.log.id); setBusy(false); if (error) { setErr(error.message); return; } note(`${sp.item.name} stopped ✓`); }
    else { setBusy(false); setSp(null); await start(sp.item, { hmr_start: hmr, hmr_start_path: path }); md.reload(); return; }
    setSp(null); loadLogs();
  }
  async function start(i: Item, extra: Record<string, unknown> = {}) { setErr(""); setBusy(true); const { error } = await supabase().from("equipment_logs").insert({ project_id: pid, item_id: i.id, start_at: new Date().toISOString(), ...extra }); setBusy(false); if (error) { setErr(/one_running|duplicate key/i.test(error.message) ? `${i.name} is already running.` : error.message); loadLogs(); return; } note(`${i.name} started ✓`); loadLogs(); }
  async function stop(l: Log) { setErr(""); setBusy(true); const { error } = await supabase().from("equipment_logs").update({ end_at: new Date().toISOString() }).eq("id", l.id); setBusy(false); if (error) { setErr(error.message); return; } note(`${iLabel(l.item_id)} stopped ✓`); loadLogs(); }
  async function verify(l: Log) { const { error } = await supabase().from("equipment_logs").update({ verified_at: new Date().toISOString() }).eq("id", l.id); if (error) { setErr(error.message); return; } note("Verified ✓"); loadLogs(); }
  async function voidLog(l: Log) { if (!confirm(`Void this entry for ${iLabel(l.item_id)} (${tm(l.start_at)}${l.end_at ? `–${tm(l.end_at)}` : ""})? It stays in the list, marked void.`)) return; const { error } = await supabase().from("equipment_logs").update({ voided_at: new Date().toISOString() }).eq("id", l.id); if (error) { setErr(error.message); return; } note("Voided ✓"); loadLogs(); }

  // a stretch entered afterwards, or a correction of one
  // two ways to enter it: start and stop times, or the start and the total time (the stop is worked out). vendorAsk is only for comparing, never saved.
  const [mf, setMf] = useState<{ id: string | null; item_id: string; date: string; from: string; to: string; breakdown: boolean; note: string; mode: "times" | "total"; h: string; m: string; vendorAsk: string } | null>(null);
  const openManual = (l?: Log, itemId?: string) => { setErr(""); setMf(l ? { id: l.id, item_id: l.item_id, date: l.work_date, from: hhmm(l.start_at), to: l.end_at ? hhmm(l.end_at) : "", breakdown: l.breakdown, note: l.note, mode: "times", h: "", m: "", vendorAsk: "" } : { id: null, item_id: itemId ?? formItems[0]?.id ?? "", date: today, from: "09:00", to: "12:00", breakdown: false, note: "", mode: "times", h: "", m: "", vendorAsk: "" }); };
  /** The form's stretch as start and end instants, from either way of entering it; null while incomplete. */
  const mfSpan = (f: NonNullable<typeof mf>): { start_at: string; end_at: string } | null => {
    if (!f.from) return null; const start_at = at(f.date, f.from);
    if (f.mode === "times") { if (!f.to) return null; return { start_at, end_at: at(f.date, f.to) }; }
    const mins = (parseInt(f.h || "0", 10) || 0) * 60 + (parseInt(f.m || "0", 10) || 0); if (mins <= 0) return null;
    return { start_at, end_at: new Date(Date.parse(start_at) + mins * 60000).toISOString() };
  };
  async function saveManual() {
    if (!mf) return; const span = mfSpan(mf);
    if (!mf.item_id || !span) { setErr(mf.mode === "total" ? "Choose the machine, the start time and the total time." : "Choose the machine and enter the start and end times."); return; }
    const { start_at, end_at } = span; if (end_at <= start_at) { setErr("The end time must be after the start time (to cover midnight, enter the total time instead)."); return; }
    if (Date.parse(end_at) - Date.parse(start_at) > 24 * 3600000) { setErr("One entry cannot be longer than 24 hours."); return; }
    if (Date.parse(end_at) > Date.now() + 5 * 60000) { setErr(`That would end at ${tm(end_at)}${istDate(end_at) !== mf.date ? ` on ${dmy(istDate(end_at))}` : ""}, which is still to come.`); return; } setBusy(true); setErr("");
    const sb = supabase(); const { error } = mf.id ? await sb.from("equipment_logs").update({ start_at, end_at, breakdown: mf.breakdown, note: mf.note.trim() }).eq("id", mf.id) : await sb.from("equipment_logs").insert({ project_id: pid, item_id: mf.item_id, start_at, end_at, breakdown: mf.breakdown, note: mf.note.trim() });
    setBusy(false); if (error) { setErr(error.message); return; } setMf(null); note(mf.id ? "Entry corrected (verification cleared) ✓" : "Entry saved ✓"); loadLogs();
  }

  // setup (Operations / Admin)
  const [vf, setVf] = useState({ name: "", contact: "", phone: "", gstin: "", kind: "equipment" });
  const [rf, setRf] = useState({ item_id: "", unit: "hour", rate: "", min_hours: "", round_minutes: "0", ot_after: "", ot_rate: "", gst_pct: "18", valid_from: today });
  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string, after: () => void) => { setErr(""); const { error } = await fn(); if (error) { setErr(error.message); return; } note(ok); after(); };
  const addVendor = () => vf.name.trim() ? run(() => supabase().from("gas_vendors").insert({ name: vf.name.trim(), contact: vf.contact.trim(), phone: vf.phone.trim(), gstin: vf.gstin.trim().toUpperCase(), kind: vf.kind }), "Vendor added ✓", () => { setVf({ kind: "equipment", name: "", contact: "", phone: "", gstin: "" }); load(); }) : setErr("Enter the vendor's name.");
  const addRate = () => { const r = parseFloat(rf.rate); return rf.item_id && r >= 0 && rf.rate !== "" ? run(() => supabase().from("equipment_rates").insert({ item_id: rf.item_id, unit: rf.unit, rate: r, min_hours: parseFloat(rf.min_hours) || 0, round_minutes: parseInt(rf.round_minutes, 10) || 0, overtime_after_hours: rf.ot_after === "" ? null : parseFloat(rf.ot_after), overtime_rate: rf.ot_rate === "" ? null : parseFloat(rf.ot_rate), gst_pct: parseFloat(rf.gst_pct) || 0, valid_from: rf.valid_from }), "Rate saved: it applies to work from that date ✓", () => { setRf({ ...rf, rate: "" }); load(); }) : setErr("Choose the equipment and enter the rate."); };
  const toggleLink = (vendor_id: string, on: boolean) => run(() => on ? supabase().from("gas_project_vendors").insert({ project_id: pid, vendor_id }) : supabase().from("gas_project_vendors").delete().eq("project_id", pid).eq("vendor_id", vendor_id), "Saved ✓", load);
  const setActive = (table: "gas_vendors" | "equipment_items", id: string, active: boolean) => run(() => supabase().from(table).update({ active }).eq("id", id), "Saved ✓", load);
  const rateText = (itemId: string) => { const r = rateOn(rates, itemId, today); if (!r) return <span className="text-amber-700">no rate yet</span>; return <>₹{inr(r.rate)} per {r.unit}{r.min_hours > 0 ? ` · min ${r.min_hours} h` : ""}{r.round_minutes > 0 ? ` · rounded up to ${r.round_minutes} min` : ""}{r.overtime_after_hours !== null ? ` · overtime after ${r.overtime_after_hours} h at ₹${inr(r.overtime_rate ?? r.rate)}` : ""} + {r.gst_pct}% GST</>; };

  // for the bills tab: what a vendor's logged hours come to for the dates a bill covers
  const compute = (vendorId: string, from: string, to: string): Computed => {
    const mine = items.filter((i) => i.vendor_id === vendorId); const ids = new Set(mine.map((i) => i.id)); const t = chargeFor(logs, rates, ids, from, to); const lines: string[] = [];
    mine.forEach((i) => { const one = chargeFor(logs, rates, new Set([i.id]), from, to); if (one.days || one.running) lines.push(`${iLabel(i.id)}: ${one.days} day${one.days === 1 ? "" : "s"}, ${one.hours.toFixed(2)} billable hours → ₹${inr(one.amount)} + GST ₹${inr(one.gst)}`); });
    const warn = [t.unpriced ? `${t.unpriced} day${t.unpriced === 1 ? "" : "s"} of work have no rate set, so they are not counted` : "", t.unverifiedMinutes ? `${hoursText(t.unverifiedMinutes)} of the hours are not verified yet` : "", t.running ? `${t.running} machine${t.running === 1 ? " is" : "s are"} still running` : ""].filter(Boolean).join(" · ");
    const m = monthlyCompute(vendorId, from, to);
    return { amount: Math.round((t.amount + t.gst + m.amount) * 100) / 100, lines: [...lines, ...m.lines], warn: [warn, m.warn].filter(Boolean).join(" · ") };
  };
  /** monthly hires of a vendor: the rent for the days a bill covers, ± overtime, Sundays and breakdown (with GST) */
  const monthlyCompute = (vendorId: string, from: string, to: string): Computed => {
    let amount = 0; const lines: string[] = [], warn: string[] = [];
    md.hires.filter((h) => h.vendor_id === vendorId && h.basis === "monthly").forEach((h) => { const m = monthlyFor(h, md.terms.find((x) => x.hire_id === h.id) ?? null, logs, from, to); if (!m.days) return; amount += m.total;
      lines.push(`${h.title || "Monthly hire"}: ${m.days} day${m.days === 1 ? "" : "s"} on hire → rent ₹${inr(m.rent)}${m.ot ? ` + overtime ${m.otHours} h ₹${inr(m.ot)}` : ""}${m.sundayPay ? ` + ${m.sundaysWorked} Sunday${m.sundaysWorked === 1 ? "" : "s"} ₹${inr(m.sundayPay)}` : ""}${m.deduction ? ` − breakdown ${m.downHours} h ₹${inr(m.deduction)}` : ""} + GST ₹${inr(m.gst)}`); warn.push(...m.notes); });
    return { amount: Math.round(amount * 100) / 100, lines, warn: warn.join(" · ") };
  };

  // what each stretch costs, with GST: the day's charge for that machine (minimum hours, rounding and overtime apply to the whole day), shared over that
  // day's stretches by their minutes. null: running, void, or no rate for that day.
  const cost = useMemo(() => {
    const m = new Map<string, number | null>(); if (!money) return m; const day = new Map<string, Log[]>();
    logs.forEach((l) => { if (l.voided_at || !l.end_at || monthlyLog(l)) return; const k = `${l.item_id}|${l.work_date}`; day.set(k, [...(day.get(k) ?? []), l]); });
    day.forEach((ls, k) => { const [itemId, d] = k.split("|"); const r = rateOn(rates, itemId, d); const mins = ls.map((l) => minutesOf(l)); const tot = mins.reduce((s, x) => s + x, 0);
      ls.forEach((l, i) => m.set(l.id, !r || tot === 0 ? null : Math.round(dayCharge(r, tot).amount * (mins[i] / tot) * (1 + r.gst_pct / 100) * 100) / 100)); });
    return m;
  }, [logs, rates, money, md.hires]);   // eslint-disable-line react-hooks/exhaustive-deps
  const stretches: Stretch[] = logs.filter((l) => !l.voided_at && l.end_at && !monthlyLog(l)).map((l) => ({ id: l.id, vendor_id: l.vendor_id, date: l.work_date, label: `${iLabel(l.item_id)} · ${tm(l.start_at)}–${tm(l.end_at!)} (${hoursText(minutesOf(l))})`, amount: cost.get(l.id) ?? null, bill_id: l.site_bill_id ?? null }));
  const billBadge = (l: Log) => { if (!money || viewer || l.voided_at || !l.end_at) return null; const b = l.site_bill_id ? sbills.find((x) => x.id === l.site_bill_id && !x.voided_at) : null;
    if (!b) return <span className="rounded-full bg-amber-50 text-amber-800 px-2 py-0.5">not billed</span>;
    const name = b.no_bill ? "statement" : b.bill_no ? `bill ${b.bill_no}` : "bill"; const paid = (spaid.get(b.id) ?? 0) >= (b.approved_amount ?? 0) - 0.5;
    return <span className={`rounded-full px-2 py-0.5 ${b.status !== "approved" ? "bg-blue-50 text-blue-800" : paid ? "bg-green-50 text-green-800" : "bg-blue-50 text-blue-800"}`}>{b.status !== "approved" ? `on ${name}, to approve` : paid ? `paid · ${name}` : `on ${name}, to pay`}</span>; };
  const proj = project;
    const entry = (l: Log) => { const min = minutesOf(l, now); const own = l.entered_by === userId; const may = canVerify || (own && role === "supervisor"); return (
    <div className={`py-2.5 space-y-1 ${l.voided_at ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"><span className={`font-medium ${l.voided_at ? "line-through" : ""}`}>{iLabel(l.item_id)}</span><span className="text-sm tabular-nums">{tm(l.start_at)} – {l.end_at ? tm(l.end_at) : <b className="text-green-700">running</b>}</span><span className="text-sm tabular-nums text-slate-500">{hoursText(min)}</span>{money && !viewer && cost.get(l.id) != null && !l.voided_at && <b className="text-sm tabular-nums">₹{inr(cost.get(l.id)!)}</b>}{money && !viewer && !l.voided_at && l.end_at && cost.get(l.id) === null && !monthlyLog(l) && <span className="text-xs text-amber-700">no rate</span>}</div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">{l.breakdown && <span className="rounded-full bg-rose-50 text-rose-800 px-2 py-0.5">breakdown</span>}{billBadge(l)}{l.voided_at ? <span className="rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">void</span> : l.verified_at ? <span className="rounded-full bg-green-50 text-green-800 px-2 py-0.5">verified by {who(l.verified_by)}</span> : l.end_at ? <span className="rounded-full bg-amber-50 text-amber-800 px-2 py-0.5">not verified</span> : null}{monthlyLog(l) && <span className="rounded-full bg-violet-50 text-violet-800 px-2 py-0.5">monthly hire</span>}{l.docs_warning && <span className="rounded-full bg-rose-50 text-rose-800 px-2 py-0.5" title="Missing or expired when it was started">started without: {l.docs_warning}</span>}{(l.hmr_start != null || l.hmr_end != null) && <span className="text-slate-500 tabular-nums">meter {l.hmr_start ?? "?"}{l.hmr_start_path && <> <a className="underline" href={machineFile(l.hmr_start_path)} target="_blank" rel="noreferrer">photo</a></>} → {l.hmr_end ?? "?"}{l.hmr_end_path && <> <a className="underline" href={machineFile(l.hmr_end_path)} target="_blank" rel="noreferrer">photo</a></>}</span>}<span className="text-slate-400">by {who(l.entered_by)}{l.note ? ` · ${l.note}` : ""}</span></div>
      {!l.voided_at && (may || (l.end_at && canVerify)) && <div className="flex flex-wrap gap-2 pt-0.5">{l.end_at && !l.verified_at && canVerify && <button className="tlink" onClick={() => verify(l)}>Verify</button>}{l.end_at && may && <button className="tlink" onClick={() => openManual(l)}>Correct</button>}{may && <button className="tlink tlink-danger" onClick={() => voidLog(l)}>Void</button>}</div>}
    </div>); };

  // what the stretch comes to as per the rate (Operations / Admin): what it adds to that machine's day, so the minimum hours and overtime are right
  const mfCalc = (() => {
    if (!mf || !money || viewer) return null; const span = mfSpan(mf); if (!span || span.end_at <= span.start_at) return null;
    const r = rateOn(rates, mf.item_id, mf.date); const mins = Math.round((Date.parse(span.end_at) - Date.parse(span.start_at)) / 60000);
    if (!r) return { mins, rate: null as null, adds: 0, day: 0, others: 0, billable: 0 };
    const others = logs.filter((l) => l.item_id === mf.item_id && l.work_date === mf.date && !l.voided_at && l.end_at && l.id !== mf.id).reduce((t, l) => t + minutesOf(l), 0);
    const g = 1 + r.gst_pct / 100; const withIt = dayCharge(r, others + mins), without = dayCharge(r, others);
    return { mins, rate: r, adds: Math.round((withIt.amount - without.amount) * g * 100) / 100, day: Math.round(withIt.amount * g * 100) / 100, others, billable: withIt.hours };
  })();
  const manualForm = !mf ? null : <div className="card !p-3 space-y-3"><div className="flex flex-wrap items-center gap-2"><div className="font-medium sm:mr-auto">{mf.id ? "Correct an entry" : "Add a stretch of work"}</div>
        <div role="group" aria-label="Enter as" className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">{([["times", "Start and stop"], ["total", "Total time"]] as ["times" | "total", string][]).map(([k, l]) => <button key={k} type="button" aria-pressed={mf.mode === k} className={`px-3 py-1 text-sm rounded-md ${mf.mode === k ? "bg-blue-50 text-blue-800 font-semibold" : "text-slate-600 hover:bg-slate-50"}`}
          onClick={() => { if (k === mf.mode) return; if (k === "total") { const sp = mfSpan(mf); const mins = sp && sp.end_at > sp.start_at ? Math.round((Date.parse(sp.end_at) - Date.parse(sp.start_at)) / 60000) : 0; setMf({ ...mf, mode: k, h: mins ? String(Math.floor(mins / 60)) : "", m: mins ? String(mins % 60) : "" }); } else { const sp = mfSpan(mf); setMf({ ...mf, mode: k, to: sp && istDate(sp.end_at) === mf.date ? hhmm(sp.end_at) : mf.to }); } }}>{l}</button>)}</div></div>
        <div className="flex flex-wrap items-end gap-2"><div><label className="lbl">Machine</label><select className="inp !w-56" value={mf.item_id} disabled={!!mf.id} onChange={(e) => setMf({ ...mf, item_id: e.target.value })}>{formItems.map((i) => <option key={i.id} value={i.id}>{iLabel(i.id)}</option>)}</select></div>
          <div><label className="lbl">Date</label><input type="date" className="inp" max={today} value={mf.date} disabled={!!mf.id} onChange={(e) => setMf({ ...mf, date: e.target.value })} /></div>
          <div><label className="lbl">Started</label><input type="time" className="inp" value={mf.from} onChange={(e) => setMf({ ...mf, from: e.target.value })} /></div>
          {mf.mode === "times" ? <div><label className="lbl">Stopped</label><input type="time" className="inp" value={mf.to} onChange={(e) => setMf({ ...mf, to: e.target.value })} /></div>
            : <><div><label className="lbl">Hours</label><input className="inp !w-20" inputMode="numeric" placeholder="0" value={mf.h} onChange={(e) => setMf({ ...mf, h: e.target.value.replace(/\D/g, "").slice(0, 2) })} /></div>
              <div><label className="lbl">Minutes</label><input className="inp !w-20" inputMode="numeric" placeholder="0" value={mf.m} onChange={(e) => setMf({ ...mf, m: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></div>
              {(() => { const sp = mfSpan(mf); return sp ? <p className="text-xs text-slate-500 self-center">Stops at <b>{tm(sp.end_at)}</b>{istDate(sp.end_at) !== mf.date ? ` on ${dmy(istDate(sp.end_at))}` : ""}</p> : null; })()}</>}</div>
        {mfCalc && <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-sm">
          {mfCalc.rate === null ? <p className="text-amber-700">No rate is set for this machine on {dmy(mf.date)}. Add one under Machines & rates to see the amount.</p> : <>
            <p><b>{hoursText(mfCalc.mins)}</b> as per the rate (₹{inr(mfCalc.rate.rate)}/{mfCalc.rate.unit}{mfCalc.rate.min_hours > 0 ? `, min ${mfCalc.rate.min_hours} h a day` : ""}{mfCalc.rate.gst_pct ? `, + ${mfCalc.rate.gst_pct}% GST` : ""}) → <b className="tabular-nums">₹{inr(mfCalc.adds)}</b></p>
            {mfCalc.others > 0 && <p className="text-xs text-slate-500">With the {hoursText(mfCalc.others)} already logged that day, the day comes to ₹{inr(mfCalc.day)} ({mfCalc.billable.toFixed(2)} billable hours).</p>}
            <div className="flex flex-wrap items-center gap-2"><label className="text-xs text-slate-500">Vendor asks (₹)</label><input className="inp !w-32 !py-1" inputMode="decimal" value={mf.vendorAsk} onChange={(e) => setMf({ ...mf, vendorAsk: e.target.value.replace(/[^\d.]/g, "") })} placeholder="to compare" />
              {mf.vendorAsk !== "" && (() => { const v = parseFloat(mf.vendorAsk) || 0, d = Math.round((v - mfCalc.adds) * 100) / 100; return <span className={`text-sm font-medium ${Math.abs(d) < 1 ? "text-green-700" : "text-amber-700"}`}>{Math.abs(d) < 1 ? "Matches the rate" : `₹${inr(Math.abs(d))} ${d > 0 ? "more" : "less"} than the rate${mfCalc.rate.unit === "hour" && mfCalc.rate.rate > 0 ? ` (about ${hoursText(Math.round(Math.abs(d) / (1 + mfCalc.rate.gst_pct / 100) / mfCalc.rate.rate * 60))} ${d > 0 ? "extra" : "fewer"})` : ""}`}</span>; })()}</div>
            <p className="text-xs text-slate-400">The vendor's amount is only for comparing here; it is not saved. Record their bill under Bills & payments.</p></>}
        </div>}
        <div className="flex flex-wrap items-end gap-3"><div className="min-w-56 flex-1"><label className="lbl">Note (optional)</label><input className="inp" value={mf.note} onChange={(e) => setMf({ ...mf, note: e.target.value })} placeholder="e.g. lifting the boiler section" /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mf.breakdown} onChange={(e) => setMf({ ...mf, breakdown: e.target.checked })} />Machine broke down</label></div>
        <div className="flex gap-2 form-actions"><button className="btn btn-primary" disabled={busy} onClick={saveManual}>{busy ? "Saving…" : "Save"}</button><button className="btn" onClick={() => setMf(null)}>Cancel</button></div></div>;
  /** Running or not, and today's hours, for a machine's card */
  const statusLine = (i: Item) => { const r = running(i.id); return <>{r ? <div className="text-sm">Running since <b>{tm(r.start_at)}</b> · <b className="tabular-nums text-green-700">{hoursText(minutesOf(r, now))}</b></div> : <div className="text-sm text-slate-500">Not running</div>}<div className="text-xs text-slate-500">Today so far: <b className="text-slate-700">{hoursText(dayMinutes(i.id, today))}</b></div></>; };
  /** Start / Stop for one machine (with the document warning and the hour meter where they apply); nothing for the Viewer, a closed project or a machine not on hire today */
  const control = (i: Item) => { const r = running(i.id); if (!r && !unitToday(i.id)) return null; return viewer || (closed && !r) ? null : sp?.item.id === i.id ? <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-2">
              {sp.issues.length > 0 && <div className="text-sm text-rose-700"><b>Documents missing or expired:</b> {sp.issues.join(" · ")}. You can still start it; the Admin will be told.</div>}
              {hireOf(unitToday(i.id)?.hire_id)?.basis === "monthly" && <div className="grid grid-cols-2 gap-2"><label><span className="lbl">Hour meter {sp.log ? "now" : "at start"}</span><input className="inp" inputMode="decimal" value={sp.hmr} onChange={(e) => setSp({ ...sp, hmr: e.target.value.replace(/[^\d.]/g, "") })} placeholder="optional" /></label>
                <label><span className="lbl">Photo of the meter</span><input type="file" accept="image/*" capture="environment" data-scan="off" className="inp" onChange={(e) => setSp({ ...sp, file: e.target.files?.[0] ?? null })} /></label></div>}
              <div className="grid grid-cols-2 gap-2"><button className={`btn justify-center !min-h-12 !font-semibold ${sp.log ? "!bg-rose-600 !border-rose-600 text-white" : "btn-primary"}`} disabled={busy} onClick={confirmPanel}>{sp.log ? "■ Stop" : sp.issues.length ? "Start anyway" : "▶ Start"}</button><button className="btn justify-center" onClick={() => setSp(null)}>Cancel</button></div></div>
            : r ? <button className="btn w-full justify-center !min-h-14 !text-lg !font-semibold !bg-rose-600 !border-rose-600 text-white hover:!bg-rose-700" disabled={busy} onClick={() => (hiresOn && hireOf(r.hire_id)?.basis === "monthly" ? setSp({ item: i, log: r, issues: [], hmr: "", file: null }) : stop(r))}>■ Stop</button> : <button className="btn btn-primary w-full justify-center !min-h-14 !text-lg !font-semibold" disabled={busy || !i.active} onClick={() => (needsPanel(i) ? setSp({ item: i, log: null, issues: issuesFor(i), hmr: "", file: null }) : start(i))}>▶ Start</button>; };
  // the rate of an on-call machine, shown and changed on its own page (Operations / Admin)
  const [rateOpen, setRateOpen] = useState("");
  const rateBox = (itemId: string) => !money ? null : <div className="rounded-xl border border-slate-200 p-3 space-y-2 text-sm">
    <div className="flex flex-wrap items-center gap-2"><b className="sm:mr-auto">Rate</b><span>{rateText(itemId)}</span>{!viewer && rateOpen !== itemId && <button type="button" className="btn btn-sm" onClick={() => { setRf({ ...rf, item_id: itemId, rate: "" }); setRateOpen(itemId); }}>{rateOn(rates, itemId, today) ? "Change rate" : "Set rate"}</button>}</div>
    {rateOpen === itemId && <><div className="grid gap-2 grid-cols-2 sm:grid-cols-4">
      <label><span className="lbl">Billed per</span><select className="inp" value={rf.unit} onChange={(e) => setRf({ ...rf, unit: e.target.value })}><option value="hour">Hour</option><option value="day">Day</option></select></label>
      <label><span className="lbl">Rate (₹)</span><input className="inp" inputMode="decimal" value={rf.rate} onChange={(e) => setRf({ ...rf, rate: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <label><span className="lbl">GST %</span><input className="inp" inputMode="decimal" value={rf.gst_pct} onChange={(e) => setRf({ ...rf, gst_pct: e.target.value.replace(/[^\d.]/g, "") })} /></label>
      <label><span className="lbl">From</span><input type="date" className="inp" value={rf.valid_from} onChange={(e) => setRf({ ...rf, valid_from: e.target.value })} /></label>
      {rf.unit === "hour" && <><label><span className="lbl">Minimum hours a day</span><input className="inp" inputMode="decimal" value={rf.min_hours} onChange={(e) => setRf({ ...rf, min_hours: e.target.value.replace(/[^\d.]/g, "") })} placeholder="0" /></label><label><span className="lbl">Round up to (min)</span><select className="inp" value={rf.round_minutes} onChange={(e) => setRf({ ...rf, round_minutes: e.target.value })}><option value="0">Exact</option><option value="15">15</option><option value="30">30</option><option value="60">60</option></select></label></>}
      <label><span className="lbl">Overtime after (h a day)</span><input className="inp" inputMode="decimal" value={rf.ot_after} onChange={(e) => setRf({ ...rf, ot_after: e.target.value.replace(/[^\d.]/g, "") })} placeholder="none" /></label>
      <label><span className="lbl">Overtime rate (₹/h)</span><input className="inp" inputMode="decimal" value={rf.ot_rate} onChange={(e) => setRf({ ...rf, ot_rate: e.target.value.replace(/[^\d.]/g, "") })} /></label></div>
      <p className="text-xs text-slate-400">It applies to work from that date. Hourly: the day's time is rounded up, raised to the minimum, and hours past the overtime threshold use the overtime rate. Daily: one day's rate for any day with work.</p>
      <div className="form-actions flex flex-wrap gap-2"><button type="button" className="btn btn-primary btn-sm" onClick={async () => { await addRate(); setRateOpen(""); }}>Save rate</button><button type="button" className="btn btn-sm" onClick={() => setRateOpen("")}>Cancel</button></div></>}
  </div>;
  // vendors: their details, bank account and whether they are from outside this plant (under Bills & payments)
  const [vOpen, setVOpen] = useState(false);
  const vendorsNode = !money ? null : <div className="card !p-3 space-y-3">
    <div className="flex flex-wrap items-center gap-2"><b className="sm:mr-auto">Machine and rental vendors</b><button type="button" className="btn btn-sm" onClick={() => setVOpen(!vOpen)}>{vOpen ? "Hide" : `Show (${vendors.length})`}</button></div>
    {vOpen && <>
      {vendors.map((v) => { const linked = links.some((l) => l.project_id === pid && l.vendor_id === v.id); return <div key={v.id} className="border-t border-slate-100 pt-2 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2"><b>{v.name}</b>{!viewer ? <select className="inp !w-auto !py-0.5 text-xs" aria-label="Vendor type" value={v.kind ?? "equipment"} onChange={(e) => run(() => supabase().from("gas_vendors").update({ kind: e.target.value }).eq("id", v.id), "Saved ✓", load)}><option value="equipment">Machines (cranes, manlifts)</option><option value="rental">Rentals (rented items)</option></select> : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{v.kind === "rental" ? "Rentals" : "Machines"}</span>}<span className="text-xs text-slate-400">{[v.contact, v.phone, v.gstin].filter(Boolean).join(" · ")}</span>{!v.active && <span className="text-xs text-slate-400">(inactive)</span>}{!viewer && <button type="button" className="btn btn-sm sm:ml-auto" onClick={() => setActive("gas_vendors", v.id, !v.active)}>{v.active ? "Make inactive" : "Make active"}</button>}</div>
        {!viewer && <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={linked} onChange={(e) => toggleLink(v.id, e.target.checked)} />Works on {proj?.name ?? "this project"}</label>
          {linked && <label className="flex items-center gap-2"><input type="checkbox" checked={outsideOf(v.id)} onChange={(e) => run(() => supabase().from("gas_project_vendors").update({ outside: e.target.checked }).eq("project_id", pid).eq("vendor_id", v.id), "Saved ✓", load)} />From outside this plant (documents needed)</label>}</div>}
        {admin && <PayeeBank kind="equipment_vendor" refId={v.id} label="Vendor bank details" />}</div>; })}
      {!viewer && <div className="border-t border-slate-100 pt-2 flex flex-wrap items-end gap-2"><div><label className="lbl">New vendor</label><input className="inp !w-52" placeholder="Name" value={vf.name} onChange={(e) => setVf({ ...vf, name: e.target.value })} /></div><div><label className="lbl">Type</label><select className="inp !w-auto" value={vf.kind} onChange={(e) => setVf({ ...vf, kind: e.target.value })}><option value="equipment">Machines</option><option value="rental">Rentals</option></select></div><div><label className="lbl">Contact person</label><input className="inp !w-40" value={vf.contact} onChange={(e) => setVf({ ...vf, contact: e.target.value })} /></div><div><label className="lbl">Phone</label><input className="inp !w-36" value={vf.phone} onChange={(e) => setVf({ ...vf, phone: e.target.value })} /></div><div><label className="lbl">GSTIN</label><input className="inp !w-44" value={vf.gstin} onChange={(e) => setVf({ ...vf, gstin: e.target.value })} /></div><button type="button" className="btn btn-primary" onClick={addVendor}>Add vendor</button></div>}</>}
  </div>;
  const logItems = logs.map((l) => ({ key: l.id, itemId: l.item_id, date: l.work_date, stamp: l.start_at, kind: "equipment" as const, node: entry(l) }));
  const dayNote = (d: string) => !money ? "" : [...new Set(logs.filter((l) => l.work_date === d && !l.voided_at && l.end_at).map((l) => l.item_id))].map((id) => { const r = rateOn(rates, id, d); return r ? `₹${inr(dayCharge(r, dayMinutes(id, d)).amount)} before GST` : ""; }).filter(Boolean).join(" · ");
  const toVerify = (ym: string) => logs.filter((l) => l.work_date.startsWith(ym) && !l.voided_at && l.end_at && !l.verified_at).length;
  const hoursIn = (ym: string) => logs.filter((l) => l.work_date.startsWith(ym) && !l.voided_at).reduce((s, l) => s + minutesOf(l, now), 0);
  const costIn = (ym: string) => Math.round(stretches.filter((s) => s.date.startsWith(ym)).reduce((t, s) => t + (s.amount ?? 0), 0) * 100) / 100;
  const eqApi: EqApi = { control, statusLine, issuesFor, logItems, manualForm, addStretch: (itemId?: string) => openManual(undefined, itemId), canAdd: !viewer && !closed && formItems.length > 0, rateBox, hasRate: (id) => !!rateOn(rates, id, today),
    dayNote, toVerify, toVerifyAll: logs.filter((l) => !l.voided_at && l.end_at && !l.verified_at).length, canVerify, hoursIn, costIn, hoursText, billsToApprove: sbills.filter((b) => !b.voided_at && b.status !== "approved").length, running: (id) => !!running(id) };
  const machineVendors = vendors.filter((v) => v.kind !== "rental");   // + Add machine, hires: machine vendors only
  const mctx: MCtx = { pid, projectName: proj?.name ?? "this project", today, role, money, staff: role === "admin" || role === "staff", admin: role === "admin", viewer, site: role === "site_engineer" || role === "admin" || role === "staff", closed,
    data: md, vendors: machineVendors, items, links, logs, rates, userId, who, reloadEq: () => { load(); loadLogs(); }, note, setErr, eq: eqApi };
  const machinesNode = !pid ? null : <MachinesHome c={mctx} go={go} />;
  const dieselNode = !pid ? null : <DieselView c={mctx} machines={fillableMachines(mctx)} />;
  return { machinesNode, dieselNode, vendorsNode, monthlyCompute, stretches, reload: loadLogs, err, msg, loading, money, compute, billVendors: linkedVendors, allVendors: vendors.filter((v) => v.active),
    rentalVendors: linkedVendors.filter((v) => v.kind === "rental"), rentalAll: vendors.filter((v) => v.active && v.kind === "rental") };   // the rented-items screens: rental vendors only
}
