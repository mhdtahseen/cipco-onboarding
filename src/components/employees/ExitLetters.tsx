"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { openViewer } from "@/lib/viewer";
import { ADMIN_LETTERS, EXIT_LETTER, ITEMS, LEAVE_ENC, leaveEncRow, draftLetter, letterBlock, rupees, settlementNet, type DiscArgs, type Exit, type ExitItem, type ExitLetterKind, type NoticeArgs, type SettlementRow } from "@/lib/offboarding";
import { CAUSES, causeOf, countLabel, isMisconduct, noticePay, type Discipline } from "@/lib/termination";
import type { Employee } from "@/lib/types";
import { supabase } from "@/lib/supabase/client";
import { fetchPayroll, bonusFor, otFor, owedFrom } from "@/lib/payrollData";
import { addMonth, cfgOn, expectedLine, finalRunOf, monthEnd, type Adjustment } from "@/lib/payroll";
import { calcSalary, DEFAULT_CFG } from "@/lib/salary";
import { istToday, rateFor, type MealRate } from "@/lib/attendance";
import { sharesOf, type JLine } from "@/lib/mobilisation";

type Slip = { line_id: string; pay_month: string; project: string | null; net: number; held: boolean };
const EX_GRATIA = "Ex-gratia payment";
const NOTICE_WAIVED = "Salary in lieu of the one month's notice not served";
const NOTICE_PARA = "The one month's notice required under your appointment letter was not served. As an exception, the management has decided not to recover salary in lieu of notice from you";
const KINDS: ExitLetterKind[] = ["relieving", "experience", "recommendation", "settlement", "absconding_notice"];
const plusDays = (iso: string, n: number) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv-SE"); };
const monthName = (iso: string) => new Date(iso.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });

/** Write and issue an exit letter: pick the kind, the wording is drafted from the employee and the exit, edit anything, preview, issue.
 *  Operations follow the rules (checklist finished, not absconded…); an Admin can override them after confirming. */
export default function ExitLetters({ emp, exit, items, records = [], slips, advance, admin, loginOk = true, onIssued, initialKind = null }: { emp: Employee; exit: Exit | null; items: ExitItem[]; records?: Discipline[]; slips: Slip[]; advance: number; admin: boolean; loginOk?: boolean; onIssued: () => void; initialKind?: ExitLetterKind | null }) {
  const [kind, setKind] = useState<ExitLetterKind | null>(initialKind);
  const box = useRef<HTMLDivElement>(null); useEffect(() => { if (initialKind) setTimeout(() => box.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 300); }, [initialKind]);
  const [subject, setSubject] = useState(""); const [text, setText] = useState(""); const [rows, setRows] = useState<SettlementRow[]>([]); const [seal, setSeal] = useState(true);
  const [notice, setNotice] = useState<NoticeArgs>({ notice_no: 1, absent_since: "", report_by: "" });
  // warning / show cause / suspension: what the letter is drafted from, and recorded on their discipline record when issued (2026-12-termination.sql)
  const today = istToday(); const scs = records.filter((r) => r.kind === "show_cause" && !r.voided_at);
  const [disc, setDisc] = useState<DiscArgs>({ cause: "", incident_on: today, details: "", reply_by: plusDays(today, 2), from_on: today, show_cause_id: scs[0]?.id ?? "" });
  const setD = (p: Partial<DiscArgs>) => setDisc((x) => ({ ...x, ...p }));
  const kinds = admin ? [...KINDS, ...ADMIN_LETTERS] : KINDS;
  const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const [ok, setOk] = useState("");
  const settled = items.some((i) => i.item === "settlement");

  // Meals after the last working day, up to the day they left the site (2026-12-site-dates.sql): the company bears them unless "charge" is ticked
  type MealsAfter = { count: number; cost: number; days: string[]; unpriced: number };
  const [mealsAfter, setMealsAfter] = useState<MealsAfter | null>(null); const [chargeMeals, setChargeMeals] = useState(false);
  const mealsLabel = (x: MealsAfter) => `Less: meals after the last working day (${x.count} meal${x.count === 1 ? "" : "s"}, ${x.days.map((d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })).join(", ")})`;
  useEffect(() => { if (kind !== "settlement" || !exit?.last_day || !exit.left_site_on || exit.left_site_on <= exit.last_day) { setMealsAfter(null); return; } let live = true; (async () => {
    const sb = supabase(); const { data: att } = await sb.from("attendance").select("work_date, breakfast_vendor_id, lunch_vendor_id, dinner_vendor_id").eq("employee_id", emp.id).gt("work_date", exit.last_day).lte("work_date", exit.left_site_on!);
    const rows = (att || []) as { work_date: string; breakfast_vendor_id: string | null; lunch_vendor_id: string | null; dinner_vendor_id: string | null }[];
    const vids = [...new Set(rows.flatMap((r) => [r.breakfast_vendor_id, r.lunch_vendor_id, r.dinner_vendor_id]).filter(Boolean))] as string[];
    const { data: rt } = vids.length ? await sb.from("meal_rates").select("*").in("vendor_id", vids) : { data: [] };
    const rates = ((rt || []) as MealRate[]).map((r) => ({ ...r, price: Number(r.price) }));
    let count = 0, cost = 0, unpriced = 0; const days = new Set<string>();
    rows.forEach((r) => (["breakfast", "lunch", "dinner"] as const).forEach((meal) => { const v = r[`${meal}_vendor_id`]; if (!v) return; count++; days.add(r.work_date); const pr = rateFor(rates, v, meal, r.work_date); if (pr === null) unpriced++; else cost += pr; }));
    if (live) setMealsAfter(count ? { count, cost: Math.round(cost), days: [...days].sort(), unpriced } : null);
  })(); return () => { live = false; }; }, [kind, emp.id, exit?.last_day, exit?.left_site_on]);
  function toggleCharge(on: boolean) {
    setChargeMeals(on); if (!touched || !mealsAfter) return;   // untouched lines follow defaultRows; edited ones get the line added or taken out here
    setRows((rs) => (on ? [...rs.filter((r) => !r.label.startsWith("Less: meals after the last working day")), { label: mealsLabel(mealsAfter), amount: -mealsAfter.cost, tag: "adj" }] : rs.filter((r) => !r.label.startsWith("Less: meals after the last working day"))));
  }
  // Joining travel (Expenses → Mobilisation, to site): may be recovered when they leave within a month of joining. Off by default: the company bears it.
  const [joinTravel, setJoinTravel] = useState(0); const [chargeTravel, setChargeTravel] = useState(false);
  const travelLabel = "Less: joining travel (left within a month of joining)";
  const withinMonth = (() => { const j = emp.join_date, l = exit?.last_day; if (!j || !l) return false; const d = new Date(j + "T00:00:00"); d.setMonth(d.getMonth() + 1); return l < d.toISOString().slice(0, 10); })();
  useEffect(() => { if (kind !== "settlement" || !withinMonth) { setJoinTravel(0); return; } let live = true; (async () => {
    const sb = supabase(); const { data: mp, error } = await sb.from("mobilisation_people").select("mobilisation_id").eq("employee_id", emp.id); if (error || !mp?.length) return;
    const ids = mp.map((x: { mobilisation_id: string }) => x.mobilisation_id);
    const [js, ls, pp] = await Promise.all([sb.from("mobilisations").select("id").in("id", ids).eq("direction", "to_site").is("voided_at", null), sb.from("mobilisation_lines").select("*").in("mobilisation_id", ids), sb.from("mobilisation_people").select("*").in("mobilisation_id", ids)]);
    let sum = 0; ((js.data || []) as { id: string }[]).forEach((j) => { const people = ((pp.data || []) as { mobilisation_id: string; employee_id: string }[]).filter((p) => p.mobilisation_id === j.id).map((p) => p.employee_id); sum += sharesOf(people, ((ls.data || []) as JLine[]).filter((l) => l.mobilisation_id === j.id))[emp.id] ?? 0; });
    if (live) setJoinTravel(Math.round(sum));
  })(); return () => { live = false; }; }, [kind, emp.id, withinMonth]);   // eslint-disable-line react-hooks/exhaustive-deps
  function toggleTravel(on: boolean) {
    setChargeTravel(on); if (!touched || !joinTravel) return;
    setRows((rs) => (on ? [...rs.filter((r) => r.label !== travelLabel), { label: travelLabel, amount: -joinTravel, tag: "adj" }] : rs.filter((r) => r.label !== travelLabel)));
  }
  // Leave encashment: their leave balance on the last working day, paid at the monthly gross in force that day ÷ 30. Filled in for a resignation,
  // the end of a contract and a termination; not for someone who absconded or whose salary is forfeited. An Admin can add or remove it either way.
  const [leaveEnc, setLeaveEnc] = useState<{ days: number; gross: number } | null>(null);
  const encDefault = !!exit && exit.exit_type !== "absconded" && exit.pay_action !== "forfeit";
  const [payLeave, setPayLeave] = useState(encDefault); useEffect(() => { setPayLeave(encDefault); }, [encDefault]);
  const encLastDay = exit?.last_day ?? emp.left_on ?? null;
  useEffect(() => { if (kind !== "settlement" || !encLastDay) { setLeaveEnc(null); return; } let live = true; (async () => {
    const sb = supabase(); const [b, h] = await Promise.all([sb.rpc("leave_balances", { p_employees: [emp.id], p_on: encLastDay }), sb.from("salary_history").select("effective_from, salary, superseded_at").eq("employee_id", emp.id)]);
    if (!live) return; const r = ((b.error ? [] : b.data) || [])[0] as { balance: number; eligible: boolean } | undefined;
    if (!r || !r.eligible || Number(r.balance) <= 0) { setLeaveEnc(null); return; }
    const revs = ((h.data || []) as { effective_from: string; salary: any; superseded_at: string | null }[]).filter((x) => !x.superseded_at).map((x) => ({ effective_from: x.effective_from, salary: x.salary }));
    const cfg = cfgOn(emp as any, revs, encLastDay); const gross = calcSalary({ ...DEFAULT_CFG, ...(cfg || {}) }, emp.gender)?.monthly.gross ?? 0;
    setLeaveEnc(gross > 0 ? { days: Number(r.balance), gross } : null);
  })(); return () => { live = false; }; }, [kind, emp.id, encLastDay]);   // eslint-disable-line react-hooks/exhaustive-deps
  const encRow = (x: { days: number; gross: number }) => leaveEncRow(x.days, x.gross);
  function toggleLeave(on: boolean) {
    setPayLeave(on); if (!touched || !leaveEnc) return;
    const rest = rows.filter((r) => !r.label.startsWith(LEAVE_ENC)); const er = encRow(leaveEnc); const nx = on && er ? [...rest, er] : rest; setRows(nx); redraftNet(nx);
  }
  // PPE not returned or lost (2026-12-ppe.sql): its cost can be recovered here, the Admin's choice (unticked). Not for an item already recovered through payroll.
  const [ppe, setPpe] = useState<{ label: string; cost: number }[]>([]); const [chargePpe, setChargePpe] = useState(false);
  useEffect(() => { if (kind !== "settlement") { setPpe([]); return; } let live = true;
    supabase().rpc("ppe_held", { p_employee: emp.id }).then(({ data, error }) => { if (!live || error) return;
      setPpe(((data || []) as { label: string; qty: number; unit_cost: number; returnable: boolean; lost: boolean; recovered: boolean }[]).filter((x) => (x.returnable || x.lost) && !x.recovered).map((x) => ({ label: x.label, cost: Math.round(Number(x.qty) * Number(x.unit_cost)) }))); });
    return () => { live = false; }; }, [kind, emp.id]);
  const ppeLabel = (xs: { label: string }[]) => `Less: PPE not returned (${xs.map((x) => x.label.toLowerCase()).join(", ")})`;
  const ppeCost = ppe.reduce((t, x) => t + x.cost, 0);
  function togglePpe(on: boolean) {
    setChargePpe(on); if (!touched || !ppe.length) return;
    const rest = rows.filter((r) => !r.label.startsWith("Less: PPE not returned")); const nx = on && ppeCost > 0 ? [...rest, { label: ppeLabel(ppe), amount: -ppeCost, tag: "adj" }] : rest; setRows(nx); redraftNet(nx);
  }
  // What is still to be paid to them: every approved salary not paid in full (2026-12-exit-dues.sql), and for a month with no approved payroll yet
  // (usually the month they leave in) an estimate from their attendance and salary up to the last working day (Admin only: it reads payroll).
  // When that month's payroll is approved, the estimate gives way to the slip's exact net, as long as the letter has not been issued.
  type Due = { line_id?: string; pay_month: string; net: number; paid: number; held: boolean };
  const [dues, setDues] = useState<Due[] | null>(null); const [est, setEst] = useState<{ ym: string; wm: string; net: number; days: number; to: string; blank: number; ahead: number }[]>([]); const [estBusy, setEstBusy] = useState(false); const [touched, setTouched] = useState(false);
  const lastDay = exit?.last_day ?? emp.left_on ?? null; const m = lastDay?.slice(0, 7) ?? null;
  const fr = lastDay ? finalRunOf(lastDay) : null;   // the payroll that pays their last days: the next month's when they leave after the 20th
  useEffect(() => { if (kind !== "settlement") return; let live = true; (async () => {
    const { data, error } = await supabase().rpc("employee_slip_dues", { p_employee: emp.id });
    const ds: Due[] = error ? slips.filter((x) => x.pay_month.slice(0, 7) === m).map((x) => ({ line_id: x.line_id, pay_month: x.pay_month, net: Number(x.net), paid: 0, held: x.held })) : ((data || []) as Due[]).map((x) => ({ ...x, net: Number(x.net), paid: Number(x.paid) }));   // before the function exists: the last month's slip, as before
    if (live) setDues(ds);
    if (!admin || !m || !emp.project_id) return;
    const months = [...new Set([addMonth(m, -1), m, fr ?? m])].filter((ym) => !ds.some((x) => x.pay_month.slice(0, 7) === ym) && (!emp.join_date || emp.join_date.slice(0, 7) <= ym));
    if (!months.length) return; setEstBusy(true); const out: typeof est = [];
    for (const ym of months) {
      const { d } = await fetchPayroll(emp.project_id, ym); const e = d?.emps.find((x) => x.id === emp.id); if (!d || !e) continue;
      const r = expectedLine(e, ym, d.att[e.id] ?? {}, d.revs[e.id] ?? [], d.adjs.filter((a) => a.employee_id === e.id && !a.voided_at && !(a as { exit_id?: string | null }).exit_id) as Adjustment[], owedFrom(d, e.id), d.revArr[e.id] ?? [], istToday(), d.leave?.[e.id] ?? {}, otFor(d, e.id), bonusFor(d, e.id));
      if (!r.line) continue; const rec = r.line.items.filter((i: any) => i.advance_id).reduce((t: number, i) => t + Number(i.amount), 0);   // advance recovery: shown once, as the outstanding advance below
      const wm = ym !== m && lastDay && lastDay < `${ym}-01` ? m : ym;   // a final run pays the month before
      const to = lastDay && lastDay < monthEnd(wm) ? lastDay : monthEnd(wm);
      out.push({ ym, wm, net: Math.round(r.line.net + rec), days: r.line.paid_days, to, blank: r.assumedGap, ahead: r.assumedAhead });
    }
    if (live) { setEst(out); setEstBusy(false); }
  })(); return () => { live = false; }; }, [kind, emp.id, admin, m, fr]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the lines an earlier settlement letter put in the payroll (2026-12-fnf-payroll.sql). Once that month is approved they are part of its salary slip,
  // so they are not listed again: the salary line says it includes them.
  type InPay = { label: string; amount: number; kind: string; pay_month: string };
  const [inPay, setInPay] = useState<InPay[]>([]);
  useEffect(() => { if (kind !== "settlement" || !exit?.id || !admin) { setInPay([]); return; } let live = true;
    supabase().from("payroll_adjustments").select("label, amount, kind, pay_month").eq("exit_id", exit.id).is("voided_at", null)
      .then(({ data, error }) => { if (live && !error) setInPay(((data || []) as InPay[]).map((x) => ({ ...x, amount: Number(x.amount) }))); });
    return () => { live = false; }; }, [kind, exit?.id, admin]);
  const defaultRows = useMemo<SettlementRow[]>(() => {
    const out: SettlementRow[] = []; const ds: Due[] = dues ?? slips.filter((x) => x.pay_month.slice(0, 7) === m).map((x) => ({ line_id: x.line_id, pay_month: x.pay_month, net: Number(x.net), paid: 0, held: x.held }));
    const incl = (pm: string) => inPay.filter((a) => a.pay_month.slice(0, 7) === pm.slice(0, 7));
    ds.filter((x) => x.net - x.paid > 0.5).forEach((x) => { const inc = incl(x.pay_month); out.push({ label: `${fr && m && fr !== m && x.pay_month.slice(0, 7) === fr ? `Salary for ${monthName(m)}, paid with the ${monthName(fr)} payroll` : `Salary for ${monthName(x.pay_month)}`} (net, as per salary slip${inc.length ? `, including ${inc.map((a) => `${a.kind === "deduction" ? "less " : ""}${a.label.replace(/\s*\(.*$/, "")} ₹${Math.round(a.amount).toLocaleString("en-IN")}`).join(", ")}` : ""}${x.paid > 0 ? `, less ₹${Math.round(x.paid).toLocaleString("en-IN")} already paid` : ""}${x.held ? ", on hold" : ""})`, amount: Math.round(x.net - x.paid), ...(x.line_id ? { tag: `due:${x.line_id}` } : {}) }); });
    // exact when every day up to the last working day is marked in attendance (the payroll will come to the same figure); otherwise an estimate
    est.forEach((x) => out.push({ label: `Salary for ${monthName(x.wm)}, up to ${new Date(x.to + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })} (${x.days} paid days; ${x.blank || x.ahead ? `estimated, final figure from the ${monthName(x.ym)} payroll` : x.wm !== x.ym ? `as per attendance, paid with the ${monthName(x.ym)} payroll` : "as per attendance"})`, amount: x.net, tag: `est:${x.ym}` }));
    const fm = fr ?? m; if (!out.length && fm && !ds.some((x) => x.pay_month.slice(0, 7) === fm)) out.push({ label: `Salary for ${monthName(m!)} (up to the last working day${fm !== m ? `, paid with the ${monthName(fm)} payroll` : ""})`, amount: 0, tag: `est:${fm}` });
    if (exit?.exit_type === "terminated" && exit.term_notice === "pay_in_lieu") out.push({ label: "Notice pay: one month's salary in lieu of notice", amount: noticePay(emp), tag: "adj" });
    if (advance > 0) out.push({ label: "Less: advance outstanding", amount: -advance, tag: "advance" });
    // the exit checklist: items not returned / accommodation, with an amount to recover
    items.filter((i) => i.state === "no" && Number(i.amount) > 0).forEach((i) => out.push({ label: `Less: ${(ITEMS.find((x) => x.key === i.item)?.label ?? i.item).toLowerCase().replace(/^company items returned$/, "company items not returned").replace(/^accommodation vacated$/, "accommodation")}${i.note ? ` (${i.note})` : ""}`, amount: -Number(i.amount), tag: "adj" }));
    if (chargeMeals && mealsAfter && mealsAfter.cost > 0) out.push({ label: mealsLabel(mealsAfter), amount: -mealsAfter.cost, tag: "adj" });
    if (chargeTravel && joinTravel > 0) out.push({ label: travelLabel, amount: -joinTravel, tag: "adj" });
    const er = payLeave && leaveEnc ? encRow(leaveEnc) : null; if (er) out.push(er);
    if (chargePpe && ppeCost > 0) out.push({ label: ppeLabel(ppe), amount: -ppeCost, tag: "adj" });
    const approvedIn = new Set(ds.map((x) => x.pay_month.slice(0, 7)));
    const done = new Set(inPay.filter((a) => approvedIn.has(a.pay_month.slice(0, 7))).map((a) => a.label.trim()));
    return out.filter((r) => r.tag !== "adj" || !done.has(r.label.replace(/^\s*Less:\s*/i, "").trim()));
  }, [slips, dues, est, advance, m, fr, items, chargeMeals, mealsAfter, chargeTravel, joinTravel, inPay, payLeave, leaveEnc, chargePpe, ppe]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the worked-out lines replace the draft's until someone edits them
  useEffect(() => { if (kind !== "settlement" || touched || dues === null) return; setRows(defaultRows); const dft = draftLetter("settlement", emp, exit, { rows: defaultRows, notice, settled }); setText(dft.paragraphs.join("\n\n")); }, [defaultRows]);   // eslint-disable-line react-hooks/exhaustive-deps

  // a fresh draft whenever the kind (or, for a notice, its dates) changes
  useEffect(() => {
    if (!kind) return;
    const r = kind === "settlement" ? (rows.length ? rows : defaultRows) : undefined;
    const dft = draftLetter(kind, emp, exit, { rows: r, notice, settled, disc, records });
    setSubject(dft.subject); setText(dft.paragraphs.join("\n\n")); if (kind === "settlement" && !rows.length) setRows(defaultRows); setErr(""); setOk("");
  }, [kind, notice, disc, records, exit]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the settlement's closing sentence follows the total
  const net = settlementNet(rows);
  function redraftNet(rs: SettlementRow[] = rows) { if (kind !== "settlement") return; const dft = draftLetter("settlement", emp, exit, { rows: rs }); const paras = text.split(/\n\s*\n/); paras[paras.length - 1] = dft.paragraphs[dft.paragraphs.length - 1]; setText(paras.join("\n\n")); }
  // an ex-gratia payment: a one-time goodwill amount, at the company's discretion and not a statutory bonus, with the reason on the letter.
  // Paid like any other extra line: an earning on the last month's payroll (no PF, ESI or PT on it). One per settlement: adding again replaces it.
  const [xg, setXg] = useState<{ amount: string; reason: string } | null>(null);
  function addExGratia() {
    const amt = Math.round(Number((xg?.amount ?? "").replace(/[^\d.]/g, "")) || 0), why = (xg?.reason ?? "").trim().replace(/\s+/g, " ").replace(/[.\s]+$/, "");
    if (amt <= 0 || !why) return;
    const rs = [...rows.filter((r) => !r.label.startsWith(EX_GRATIA)), { label: `${EX_GRATIA} (one-time, at the company's discretion; not a statutory bonus): ${why}`, amount: amt, tag: "adj" }];
    setTouched(true); setRows(rs); redraftNet(rs); setXg(null);
  }

  // notice not served, recovery waived: a ₹0 line that records the clause and the waiver (₹0 lines are not put in the payroll),
  // with a sentence before the closing paragraph. One per settlement: adding again replaces it.
  const [nw, setNw] = useState<{ amount: string; reason: string } | null>(null);
  function addNoticeWaived() {
    const amt = Math.round(Number((nw?.amount ?? "").replace(/[^\d.]/g, "")) || 0), why = (nw?.reason ?? "").trim().replace(/\s+/g, " ").replace(/[.\s]+$/, "");
    const rs = [...rows.filter((r) => !r.label.startsWith(NOTICE_WAIVED)), { label: `${NOTICE_WAIVED} under the appointment letter${amt > 0 ? ` (${rupees(amt)})` : ""}: not recovered; waived by management as an exception${why ? ` ${why}` : ""}.`, amount: 0, tag: "adj" }];
    const paras = text.split(/\n\s*\n/).filter((p) => !p.startsWith(NOTICE_PARA)); const at = Math.max(0, paras.length - 1);
    paras.splice(at, 0, `${NOTICE_PARA}${why ? ` ${why}` : ""}, and your salary earned up to your last working day is paid in full.`);
    setTouched(true); setRows(rs); setText(paras.join("\n\n")); setNw(null);
  }

  const blankDays = est.reduce((t, x) => t + x.blank, 0);
  const block = kind ? letterBlock(kind, exit, items, loginOk, { records, today }) ?? (kind === "settlement" && blankDays ? `Attendance has ${blankDays} blank day${blankDays === 1 ? "" : "s"} up to the last working day, so the salary is only an estimate. Fill them in (Attendance) to settle the exact amount now, or wait for the payroll.` : null) : null;
  const body = (preview: boolean, override = false) => JSON.stringify({ employee_id: emp.id, kind, exit_id: exit?.id ?? null, subject, paragraphs: text.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean), rows: kind === "settlement" ? rows : undefined, disc: kind && ADMIN_LETTERS.includes(kind) ? disc : undefined, with_seal: seal, preview, override });
  async function preview() {
    setBusy("preview"); setErr("");
    const r = await fetch("/api/exit-letters", { method: "POST", headers: { "Content-Type": "application/json" }, body: body(true) });
    setBusy(""); if (!r.ok) { const j = await r.json().catch(() => ({})); setErr(j.error || "Could not make the preview."); return; }
    openViewer({ src: URL.createObjectURL(await r.blob()), kind: "pdf", name: "Letter preview.pdf" });
  }
  async function issue(override = false) {
    if (!override && kind === "settlement" && blankDays && !confirm(`${block}\n\nIssue it anyway with the estimate?`)) return;
    setBusy("issue"); setErr(""); setOk("");
    const r = await fetch("/api/exit-letters", { method: "POST", headers: { "Content-Type": "application/json" }, body: body(false, override) }); const j = await r.json().catch(() => ({}));
    setBusy("");
    if (r.status === 409 && j.needOverride) { if (confirm(`${j.error}\n\nIssue it anyway as an Admin override? The override is recorded on the letter.`)) issue(true); return; }
    if (!r.ok) { setErr(j.error || "Could not issue the letter."); return; }
    const added = /^added:(\d+):(\d{4}-\d{2})$/.exec(String(j.payroll || ""));
    setOk(`${EXIT_LETTER[kind!].label} issued · ${j.ref_no}${kind === "settlement" ? (added ? `. ${Number(added[1]) ? `${added[1]} line${added[1] === "1" ? "" : "s"} (ex-gratia, notice pay, recoveries) added to the ${monthName(added[2])} payroll. ` : ""}It is paid with that payroll: once their salary is paid in Payroll → Pay, the settlement is marked paid.` : "") : ""}`); if (j.warning) setErr(j.warning); openViewer({ src: `/api/letters/${j.id}/pdf` }); onIssued();
  }

  return (
    <div ref={box} className="card space-y-3 scroll-mt-20" data-exit-letters>
      <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold mr-auto">Exit letters</h3>{kind && <button type="button" className="text-sm text-slate-500 underline" onClick={() => setKind(null)}>Close</button>}</div>
      <div className="flex flex-wrap gap-2">
        {kinds.map((k) => { const why = letterBlock(k, exit, items, loginOk, { records, today }); return (
          <button key={k} type="button" className={`chip ${kind === k ? "chip-on" : ""} ${why && !admin ? "opacity-60" : ""}`} aria-pressed={kind === k} title={why ?? undefined} onClick={() => setKind(k)}>
            {EXIT_LETTER[k].label}{why ? <span aria-label="Not yet" className="text-amber-600">•</span> : null}</button>); })}
      </div>
      {!kind && <p className="text-xs text-slate-500">Relieving and experience letters can be issued once the exit checklist is finished. An amber dot means a rule is not met yet{admin ? "; as an Admin you can still issue it, after confirming" : ""}.</p>}
      {kind && <>
        {block && <p className={`text-sm rounded-xl px-3 py-2 ${admin ? "bg-amber-50 text-amber-900" : "bg-rose-50 text-rose-800"}`}>{block}{admin ? " You can still issue it as an Admin override." : " Only an Admin can override this."}</p>}
        {kind === "absconding_notice" && <div className="grid gap-2 sm:grid-cols-4">
          <label className="block text-xs text-slate-500">Notice<select className="inp mt-1" value={notice.notice_no} onChange={(e) => setNotice({ ...notice, notice_no: Number(e.target.value) as 1 | 2 })}><option value={1}>First notice</option><option value={2}>Final notice</option></select></label>
          <label className="block text-xs text-slate-500">Absent since<input type="date" className="inp mt-1" value={notice.absent_since} onChange={(e) => setNotice({ ...notice, absent_since: e.target.value })} /></label>
          <label className="block text-xs text-slate-500">Report for duty by<input type="date" className="inp mt-1" value={notice.report_by} onChange={(e) => setNotice({ ...notice, report_by: e.target.value })} /></label>
          {notice.notice_no === 2 && <label className="block text-xs text-slate-500">First notice was dated<input type="date" className="inp mt-1" value={notice.first_notice_on ?? ""} onChange={(e) => setNotice({ ...notice, first_notice_on: e.target.value })} /></label>}
        </div>}
        {(kind === "warning" || kind === "show_cause") && <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block text-xs text-slate-500 sm:col-span-1">Misconduct<select className="inp mt-1" value={disc.cause} onChange={(e) => setD({ cause: e.target.value })}><option value="">Choose…</option>{CAUSES.filter((c) => c.misconduct).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
            <label className="block text-xs text-slate-500">Incident date<input type="date" className="inp mt-1" max={today} value={disc.incident_on} onChange={(e) => setD({ incident_on: e.target.value })} /></label>
            {kind === "show_cause" && <label className="block text-xs text-slate-500">Reply due by<input type="date" className="inp mt-1" min={today} value={disc.reply_by} onChange={(e) => setD({ reply_by: e.target.value })} /></label>}
          </div>
          <label className="block text-xs text-slate-500">What happened (as it goes in the letter)<textarea className="inp mt-1 text-sm" rows={2} value={disc.details} placeholder={causeOf(disc.cause)?.hint ?? "you …"} onChange={(e) => setD({ details: e.target.value })} /></label>
          {disc.cause && <p className={`text-xs rounded-lg px-2.5 py-1.5 ${records.some((r) => r.cause === disc.cause && r.kind !== "suspension" && !r.voided_at) ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-600"}`}>{countLabel(records, disc.cause)}{records.some((r) => r.cause === disc.cause && r.kind !== "suspension" && !r.voided_at) ? " The letter says so." : ""}</p>}
          <p className="text-xs text-slate-500">Fill these first: the letter below is redrafted from them. Edit the letter text last.</p>
        </div>}
        {kind === "suspension" && <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-xs text-slate-500">Show cause notice<select className="inp mt-1" value={disc.show_cause_id} onChange={(e) => setD({ show_cause_id: e.target.value })}><option value="">None</option>{scs.map((r) => <option key={r.id} value={r.id}>{new Date(r.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {causeOf(r.cause)?.label ?? r.cause}</option>)}</select></label>
          <label className="block text-xs text-slate-500">Suspended from<input type="date" className="inp mt-1" value={disc.from_on} onChange={(e) => setD({ from_on: e.target.value })} /></label>
          <p className="sm:col-span-2 text-xs text-slate-500">Attendance and pay during the suspension (subsistence allowance) are not changed by this letter; adjust them in Payroll.</p>
        </div>}
        {kind === "termination" && exit?.exit_type === "terminated" && exit.term_cause && <p className="text-xs rounded-lg bg-slate-50 px-2.5 py-1.5 text-slate-600">
          {causeOf(exit.term_cause)?.label}{isMisconduct(exit.term_cause) ? ` · dismissal for misconduct · ${countLabel(records, exit.term_cause, exit.term_show_cause)}` : exit.term_notice === "served" ? " · one month's notice" : " · pay instead of notice (added to the settlement)"}{exit.term_instant ? " · with immediate effect" : ""}. Drafted from the exit; change it there (Edit).</p>}
        {kind === "settlement" && <div className="space-y-2">
          <div className="text-xs text-slate-500">Lines: a positive amount is payable to them, a negative one is recovered from them (advance, notice pay not served, unreturned items…).</div>
          {estBusy && <div className="text-xs text-slate-500">Working out the salary up to the last working day…</div>}
          {mealsAfter && <label className="flex flex-wrap items-center gap-2 text-sm rounded-lg border border-slate-200 px-2.5 py-1.5"><input type="checkbox" checked={chargeMeals} onChange={(e) => toggleCharge(e.target.checked)} />
            <span className="flex-1 min-w-0">Meals after the last working day: {mealsAfter.count} ({mealsAfter.days.map((d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })).join(", ")}) · ₹{mealsAfter.cost.toLocaleString("en-IN")}{mealsAfter.unpriced ? ` (+${mealsAfter.unpriced} with no price set)` : ""}. <span className="text-slate-500">{chargeMeals ? "Charged in this settlement." : "The company bears them. Tick to charge them in this settlement."}</span></span></label>}
          {ppeCost > 0 && <label className="flex flex-wrap items-center gap-2 text-sm rounded-lg border border-slate-200 px-2.5 py-1.5" data-ppe-recover><input type="checkbox" checked={chargePpe} disabled={!admin} onChange={(e) => togglePpe(e.target.checked)} />
            <span className="flex-1 min-w-0">PPE not returned or lost: {ppe.map((x) => `${x.label} ₹${x.cost.toLocaleString("en-IN")}`).join(", ")}. <span className="text-slate-500">{chargePpe ? "Recovered in this settlement." : "Not recovered."} {admin ? "Tick to recover it (a deduction for loss needs prior notice and stays within the legal limits)." : "Only an Admin can change this."}</span></span></label>}
          {leaveEnc && <label className="flex flex-wrap items-center gap-2 text-sm rounded-lg border border-slate-200 px-2.5 py-1.5" data-leave-enc><input type="checkbox" checked={payLeave} disabled={!admin} onChange={(e) => toggleLeave(e.target.checked)} />
            <span className="flex-1 min-w-0">Unused leave on the last working day: {encRow(leaveEnc)?.label.replace(`${LEAVE_ENC} `, "")} (monthly gross ÷ 30) = ₹{(encRow(leaveEnc)?.amount ?? 0).toLocaleString("en-IN")}. <span className="text-slate-500">{payLeave ? "Paid in this settlement." : encDefault ? "Not paid." : `Not filled in (${exit?.exit_type === "absconded" ? "absconded" : "salary forfeited"}).`} {admin ? "Tick or untick to decide." : "Only an Admin can change this."}</span></span></label>}
          {joinTravel > 0 && <label className="flex flex-wrap items-center gap-2 text-sm rounded-lg border border-slate-200 px-2.5 py-1.5"><input type="checkbox" checked={chargeTravel} onChange={(e) => toggleTravel(e.target.checked)} />
            <span className="flex-1 min-w-0">They are leaving within a month of joining. Their joining travel cost ₹{joinTravel.toLocaleString("en-IN")} (Expenses → Mobilisation). <span className="text-slate-500">{chargeTravel ? "Recovered in this settlement." : "The company bears it. Tick to recover it in this settlement."}</span></span></label>}
          {(() => { const ap = new Set((dues ?? []).map((x) => x.pay_month.slice(0, 7))); const open = inPay.filter((x) => !ap.has(x.pay_month.slice(0, 7))); return open.length > 0 && <div className="text-xs rounded-lg bg-slate-50 text-slate-600 px-2.5 py-1.5">Already in the {monthName(open[0].pay_month)} payroll from the letter issued earlier: {open.map((x) => `${x.kind === "deduction" ? "less " : ""}${x.label.replace(/\s*\(.*$/, "")} ₹${Math.round(x.amount).toLocaleString("en-IN")}`).join(", ")}. Issuing this letter replaces them with the lines below, so add the ex-gratia again if it should stay.</div>; })()}
          {est.length > 0 && <div className="text-xs rounded-lg bg-amber-50 text-amber-900 px-2.5 py-1.5">The salary up to the last working day is an estimate from attendance. Issue this after that month&apos;s payroll is approved to show the exact amount.</div>}
          {rows.map((r, i) => <div key={i} className="flex items-start gap-2" onChange={() => setTouched(true)}>
            <textarea className="inp flex-1 resize-none leading-snug" aria-label="Particulars" rows={Math.min(4, Math.max(1, Math.ceil(r.label.length / 60)))} value={r.label} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label: e.target.value.replace(/\s*\n\s*/g, " ") } : x)))} />
            <input className="inp !w-32 text-right" aria-label="Amount" inputMode="decimal" value={String(r.amount)} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: Number(e.target.value.replace(/[^\d.-]/g, "")) || 0 } : x)))} onBlur={() => redraftNet()} />
            <button type="button" className="text-xs text-red-700 underline" onClick={() => { setTouched(true); setRows(rows.filter((_, j) => j !== i)); }}>remove</button></div>)}
          <div className="flex flex-wrap items-center gap-3"><button type="button" className="btn btn-sm" onClick={() => { setTouched(true); setRows([...rows, { label: "", amount: 0 }]); }}>+ Add line</button>
            <button type="button" className="btn btn-sm" onClick={() => setXg(xg ? null : { amount: "", reason: "" })}>+ Ex-gratia payment</button>
            {exit?.exit_type !== "terminated" && <button type="button" className="btn btn-sm" onClick={() => setNw(nw ? null : { amount: String(noticePay(emp) || ""), reason: "" })}>+ Notice waived</button>}
            <span className="text-sm">Net: <b className={net < 0 ? "text-rose-700" : ""}>{net < 0 ? "(-) " : ""}{rupees(net)}</b> {net < 0 ? "recoverable from them" : "payable to them"}</span></div>
          {xg && <div className="rounded-lg border border-slate-200 p-2.5 space-y-2 text-sm">
            <div className="text-xs text-slate-500">A one-time goodwill payment at the company&apos;s discretion. It is not a statutory bonus and does not replace one they may be owed. On the letter as &quot;{EX_GRATIA} (one-time, at the company&apos;s discretion; not a statutory bonus): <i>reason</i>&quot;; paid on their last month&apos;s payroll with no PF, ESI or PT.</div>
            <div className="flex flex-wrap items-start gap-2">
              <input className="inp !w-32 text-right" aria-label="Ex-gratia amount" placeholder="Amount ₹" inputMode="decimal" value={xg.amount} onChange={(e) => setXg({ ...xg, amount: e.target.value })} />
              <input className="inp flex-1 min-w-[14rem]" aria-label="Reason" placeholder="Reason, e.g. in appreciation of their service at the site" maxLength={110} value={xg.reason} onChange={(e) => setXg({ ...xg, reason: e.target.value })} />
              <button type="button" className="btn btn-sm btn-primary" disabled={!(Number(xg.amount.replace(/[^\d.]/g, "")) > 0) || !xg.reason.trim()} onClick={addExGratia}>{rows.some((r) => r.label.startsWith(EX_GRATIA)) ? "Replace line" : "Add line"}</button>
              <button type="button" className="btn btn-sm" onClick={() => setXg(null)}>Cancel</button>
            </div></div>}
          {nw && <div className="rounded-lg border border-slate-200 p-2.5 space-y-2 text-sm" data-notice-waived>
            <div className="text-xs text-slate-500">They left without serving the one month&apos;s notice in their appointment letter, and the company is not recovering salary in lieu of it. Adds a ₹0 line &quot;{NOTICE_WAIVED} under the appointment letter (₹…): not recovered; waived by management as an exception&quot; and a sentence to the letter. Nothing changes in the payroll.</div>
            <div className="flex flex-wrap items-start gap-2">
              <input className="inp !w-32 text-right" aria-label="One month's salary" placeholder="One month ₹" inputMode="decimal" value={nw.amount} onChange={(e) => setNw({ ...nw, amount: e.target.value })} />
              <input className="inp flex-1 min-w-[14rem]" aria-label="Reason (optional)" placeholder="Optional, e.g. on medical grounds" maxLength={80} value={nw.reason} onChange={(e) => setNw({ ...nw, reason: e.target.value })} />
              <button type="button" className="btn btn-sm btn-primary" onClick={addNoticeWaived}>{rows.some((r) => r.label.startsWith(NOTICE_WAIVED)) ? "Replace line" : "Add line"}</button>
              <button type="button" className="btn btn-sm" onClick={() => setNw(null)}>Cancel</button>
            </div></div>}
        </div>}
        <label className="block text-xs text-slate-500">Subject<input className="inp mt-1" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="block text-xs text-slate-500">Letter text (a blank line starts a new paragraph; edit freely)<textarea className="inp mt-1 text-sm" rows={Math.min(16, Math.max(6, text.split("\n").length + 2))} value={text} onChange={(e) => setText(e.target.value)} /></label>
        {/\[[^\]]+\]/.test(text) && <p className="warn">Replace the text in [square brackets] before issuing.</p>}
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={seal} onChange={(e) => setSeal(e.target.checked)} /> Seal &amp; signature</label>
          <button type="button" className="btn" disabled={!!busy} onClick={preview}>{busy === "preview" ? "Preparing…" : "Preview (nothing saved)"}</button>
          <button type="button" className="btn btn-primary" disabled={!!busy || (!!block && !admin)} onClick={() => issue(false)}>{busy === "issue" ? "Issuing…" : `Issue ${EXIT_LETTER[kind].label.toLowerCase()}`}</button>
        </div>
      </>}
      {ok && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">{ok}</p>}
      {err && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2">{err}</p>}
    </div>
  );
}
