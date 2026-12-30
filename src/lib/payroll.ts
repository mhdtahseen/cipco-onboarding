import { CONTRACT, CONTRACT_FACTOR, DEFAULT_CFG, ESI_CEILING, PF_WAGE_CEILING, calcSalary, isContract, ptSlab, type SalaryCfg } from "./salary";
import { PF_HIDDEN_MONTHS } from "./compliance";
import { BONUS_IN_SALARY_FROM, BONUS_MIN_DAYS, BONUS_RATE, BONUS_WAGE_CEILING, bonusOf, type BonusInput, type SalaryBonus } from "./bonus";

// Payroll: calendar-month pay, calculated on the last day of the month and credited between the 1st and 4th of the next month.
// Joined on or before the 20th: paid for the month. Joined after the 20th: paid in the next run (the full next month plus the days from joining
// to the previous month end). Leaving works the same way: last working day on or before the 20th, paid in that month's run; after the 20th (from
// LEAVER_RULE_FROM), not in that month's run but in the next one, which pays only their last month's days (their "final run"); the full and final
// settlement goes with it. All maths here is pure so it can be tested; the page only gathers the data and saves the result.
export const JOIN_CUTOFF_DAY = 20, CREDIT_FROM = 1, CREDIT_TO = 4;
const PF_EE = 0.12, PF_ER = 0.12, ADMIN_EDLI = 0.01, ESI_EE = 0.0075, ESI_ER = 0.0325;
/** ESI (docs/ESI.md). Who is covered follows the Code on Social Security, 2020 (user's decision, 29 Dec 2026): "wages" are the higher of basic pay (there
 *  is no DA here) and half of total pay, and a person is covered when those are ₹21,000 a month or less: with basic at or under half, up to ₹42,000 of
 *  salary; a daily-wage worker (no allowances: the whole wage counts) up to ₹21,000 a month. The 4% is charged on the month's full pay (ESI_BASE "gross",
 *  30 Dec 2026, as the labour consultant files it with ESIC); "code" would charge it on the Code's wages instead. The employee's 0.75% is rounded up per
 *  person, the employer's 3.25% once on the month's total wages (esiEmployer). The employee's 0.75% comes off pay from ESI_DEDUCT_FROM (December 2026,
 *  user's decision 30 Dec 2026), for everyone covered, daily wage included; for the months before (October and November 2026) the company bore it. */
export const ESI_WAGE_CEILING = 21000, ESI_RULE = "full-2026-12";
export const ESI_BASE = "gross" as "code" | "gross";
export const ESI_DEDUCT_FROM = "2026-12";
/** Who bears the employee's 0.75% in a pay month (YYYY-MM or YYYY-MM-DD): the employee from ESI_DEDUCT_FROM, the company before it */
export const esiBorneBy = (month: string) => (String(month).slice(0, 7) >= ESI_DEDUCT_FROM ? "Employee" : "Company") as "Employee" | "Company";
/** Wages the 4% is charged on: the month's full pay (basic + allowances, arrears and overtime); "code": the higher of basic and half of that */
export const esiWages = (basic: number, total: number) => (ESI_BASE === "gross" ? total : Math.max(basic, total / 2));
/** The employer's 3.25% on a month's total ESI wages, rounded up once, as ESIC works it out for the month's contribution */
export const esiEmployer = (wages: number) => (wages > 0 ? Math.ceil(wages * ESI_ER - 1e-9) : 0);
const esiCovered = (monthlyBasic: number, monthlyGross: number) => monthlyGross > 0 && Math.max(monthlyBasic, monthlyGross / 2) <= ESI_WAGE_CEILING;   // the test is always on the Code's wages

export type DayStatus = "present" | "half" | "absent" | "off" | "holiday" | null;   // holiday: a holiday with no work mark, filled in by payrollData (2026-12-holidays.sql)
export type PayEmp = { id: string; full_name: string; emp_no: string | null; phone?: string | null; designation: string | null; department: string | null; gender: string | null; join_date: string | null; left_on: string | null; week_off: string | null; salary: Partial<SalaryCfg> | null; pan: string | null; uan: string | null; bank_name: string | null; account_no: string | null; ifsc: string | null; upi_id: string | null; pay_mode: string | null;
  engagement?: string | null; visits?: Visit[]; visitPaid?: VisitPaid[] };   // on-call people (2026-12-on-call.sql): their visits to this project, and visit pay already handed over for this month
/** One stay of an on-call person on a site: from_date .. to_date are the working days (to_date null: still here) */
export type Visit = { id: string; from_date: string; to_date: string | null; arrived_on?: string | null; left_site_on?: string | null };
export type VisitPaid = { visit_id: string; amount: number; paid_on: string; from_date: string; to_date: string | null };
export const isOnCall = (e: Pick<PayEmp, "engagement">) => e.engagement === "on_call";
/** The working days of an on-call person's visits that fall between two dates (an open visit runs to `to`). */
export function visitDays(e: Pick<PayEmp, "visits">, from: string, to: string): string[] {
  const out = new Set<string>();
  for (const v of e.visits ?? []) { const a = v.from_date > from ? v.from_date : from, b = v.to_date && v.to_date < to ? v.to_date : to; if (a <= b) eachDay(a, b).forEach((d) => out.add(d)); }
  return [...out].sort();
}
export type Revision = { effective_from: string; salary: Partial<SalaryCfg> };
export type Adjustment = { id: string; kind: "earning" | "deduction" | "lop_waiver" | "off_lop" | "no_pay" | "rev_arrears"; label: string; amount: number; days: number | null; reason: string };
/** The difference a salary revision makes to a month that was already approved: what the month comes to under today's revisions minus what was paid for it. */
export type RevArrear = { ym: string; gross: number; pf: number; esi: number; erPF: number; erAdmin: number; erESI: number; oldGross: number; newGross: number; attChanged: boolean };
/** An approved payroll line from an earlier month, as saved. */
export type PastLine = { pay_month: string; kind: "salaried" | "daily"; pf_emp: number; pf_er: number; pf_admin: number; esi_emp: number; esi_er: number; items: Item[]; snapshot: Record<string, any> };
export type OwedAdvance = { id: string; instalment: number; owed: number; note?: string };
export type Item = { kind: "earning" | "deduction"; label: string; amount: number; advance_id?: string; note?: string };

// ── dates (all plain "YYYY-MM-DD" strings, no time zones) ──
const p2 = (n: number) => String(n).padStart(2, "0");
export const ymOf = (iso: string) => iso.slice(0, 7);
export const daysIn = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
export const monthStart = (ym: string) => `${ym}-01`; export const monthEnd = (ym: string) => `${ym}-${p2(daysIn(ym))}`;
export const addMonth = (ym: string, n: number) => { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`; };
export const cutoffOf = (ym: string) => `${ym}-${p2(JOIN_CUTOFF_DAY)}`;
export const eachDay = (from: string, to: string) => { const out: string[] = []; let d = new Date(from + "T00:00:00"); const end = new Date(to + "T00:00:00"); while (d <= end && out.length < 400) { out.push(`${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`); d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1); } return out; };
const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const dowOf = (iso: string) => DOW[new Date(iso + "T00:00:00").getDay()];
const fmtShort = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
export const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
/** The window the salary credit falls in for a pay month: the 1st to the 4th of the next month. */
export const creditWindow = (ym: string) => { const n = addMonth(ym, 1); return { from: `${n}-${p2(CREDIT_FROM)}`, to: `${n}-${p2(CREDIT_TO)}` }; };

export type Treatment = "in_run" | "next_run" | "not_joined" | "left" | "no_joining_date" | "off_site";   // off_site: on call, with no working day in the month
/** Exits with a last working day from this date follow the after-the-20th rule (earlier ones were paid in their exit month's run already). */
export const LEAVER_RULE_FROM = "2026-12-01";
/** Left after the 20th: their last month's days are paid in the next month's run. */
export const leavesLate = (left: string | null | undefined) => !!left && left >= LEAVER_RULE_FROM && Number(left.slice(8, 10)) > JOIN_CUTOFF_DAY;
/** The run that pays someone's last working days (and goes with the full and final settlement): the month they leave in, or the next one after the 20th. */
export const finalRunOf = (left: string) => (leavesLate(left) ? addMonth(ymOf(left), 1) : ymOf(left));
/** In the run for `ym` only for the days of the month before (left after the 20th of it) */
const finalOnly = (e: Pick<PayEmp, "left_on">, ym: string) => !!e.left_on && e.left_on < monthStart(ym);
/** Is this person in the run for `ym`? */
export function treatment(e: Pick<PayEmp, "join_date" | "left_on"> & Pick<Partial<PayEmp>, "engagement" | "visits">, ym: string): Treatment {
  // on call: in the run of every month they worked in, whatever the day they came or went (the 20th rule is not for them)
  if (isOnCall(e)) return visitDays(e, monthStart(ym), monthEnd(ym)).length ? "in_run" : "off_site";
  if (!e.join_date) return "no_joining_date";
  if (e.left_on && e.left_on < monthStart(ym)) return finalRunOf(e.left_on) === ym && e.join_date <= e.left_on ? "in_run" : "left";
  if (e.join_date > monthEnd(ym)) return "not_joined";
  if (e.join_date > cutoffOf(ym)) return "next_run";
  if (e.left_on && ymOf(e.left_on) === ym && leavesLate(e.left_on)) return "next_run";
  return "in_run";
}
/** Days from joining to the previous month end that this run pays as arrears (joined after the 20th of the previous month). */
export function arrearsWindow(e: Pick<PayEmp, "join_date" | "left_on"> & Pick<Partial<PayEmp>, "engagement">, ym: string): { from: string; to: string } | null {
  if (!e.join_date || isOnCall(e)) return null; const prev = addMonth(ym, -1);
  if (e.join_date <= cutoffOf(prev) || e.join_date > monthEnd(prev)) return null;
  const to = e.left_on && e.left_on < monthEnd(prev) ? e.left_on : monthEnd(prev); return to < e.join_date ? null : { from: e.join_date, to };
}

// ── attendance over a window ──
/** cover: how much of an absent or half day leave pays (0.5 or 1; 2026-12-leave.sql, worked out by the database); leave: their total */
export type Counts = { days: number; present: number; half: number; absent: number; off: number; holiday: number; leave: number; unmarked: string[]; status: Record<string, DayStatus>; cover: Record<string, number> };
/** Leave per day for one person: the part of the day leave covers (leave_days) */
export type LeaveCover = Record<string, number>;
/** Overtime (2026-12-overtime.sql): the Admin's settings, the project's holidays, the weekly offs the Admin decided to pay as OT, approved extended hours */
export type OtPolicy = { holiday_pay: boolean; multiplier: number; day_divisor: number; hour_divisor: number };
export type OtInput = { policy: OtPolicy; holidays: Set<string>; offdayOt: Set<string>; hours: Record<string, number> };
export type OtRow = { date: string; kind: "holiday" | "offday" | "hours"; qty: number; rate: number; amount: number };
export const OT_DEFAULT: OtPolicy = { holiday_pay: true, multiplier: 2, day_divisor: 30, hour_divisor: 8 };
export function countWindow(from: string, to: string, att: Record<string, DayStatus>, weekOff: string | null, leave: LeaveCover = {}, only: Set<string> | null = null): Counts {
  const c: Counts = { days: 0, present: 0, half: 0, absent: 0, off: 0, holiday: 0, leave: 0, unmarked: [], status: {}, cover: {} };
  for (const d of eachDay(from, to)) {
    if (only && !only.has(d)) continue;   // on call: only the working days of their visits count at all
    const st: DayStatus = att[d] ?? (weekOff && dowOf(d) === weekOff ? "off" : null); c.days++; c.status[d] = st;
    if (st === "present") c.present++; else if (st === "half") c.half++; else if (st === "absent") c.absent++; else if (st === "off") c.off++; else if (st === "holiday") c.holiday++; else c.unmarked.push(d);
    const cv = (st === "absent" || st === "half") ? Math.min(Number(leave[d] || 0), st === "absent" ? 1 : 0.5) : 0; if (cv > 0) { c.cover[d] = cv; c.leave += cv; }
  }
  return c;
}

const R = Math.round;
export const cfgOn = (e: Pick<PayEmp, "salary">, revs: Revision[], date: string): Partial<SalaryCfg> | null => {
  const sorted = [...revs].sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  const hit = [...sorted].reverse().find((r) => r.effective_from <= date) ?? sorted[0];
  return hit ? hit.salary : e.salary;
};

type Part = { label: string; from: string; to: string; n: number; paid: number; lop: number; gross: number; basic: number; hra: number; special: number; pf: number; erPF: number; erAdmin: number; esi: number; erESI: number; rateOrGross: number;
  c?: { gross: number; wage: number; da: number } };   // the part of it earned on the contract-labour format (docs/PAY_STRUCTURE.md): its gross, Basic + DA, and the DA in that
/** One wage month's worth of pay for a window of days, split wherever the salary changed inside it. */
function wagePart(e: PayEmp, revs: Revision[], ym: string, from: string, to: string, counts: Counts, label: string, offAsLop = false, only: Set<string> | null = null): { part: Part; kind: "salaried" | "daily"; cfg: SalaryCfg; perDay: number; blockers: string[] } | { blockers: string[] } {
  const n = daysIn(ym); const segs: { cfg: Partial<SalaryCfg> | null; dates: string[] }[] = [];
  for (const d of eachDay(from, to)) { if (only && !only.has(d)) continue; const c = cfgOn(e, revs, d); const last = segs[segs.length - 1]; if (last && JSON.stringify(last.cfg) === JSON.stringify(c)) last.dates.push(d); else segs.push({ cfg: c, dates: [d] }); }
  let gross = 0, basic = 0, hra = 0, paid = 0, lop = 0, cG = 0, cW = 0, cDa = 0, kind: "salaried" | "daily" = "salaried"; let cfgLast: SalaryCfg = DEFAULT_CFG, perDay = 0, calcLast: ReturnType<typeof calcSalary> = null;
  for (const s of segs) {
    const cfg = { ...DEFAULT_CFG, ...(s.cfg || {}) } as SalaryCfg; const calc = calcSalary(cfg, e.gender); if (!calc) return { blockers: [`${e.full_name}: no salary set`] };
    cfgLast = cfg; calcLast = calc; kind = cfg.basis === "daily" ? "daily" : "salaried";
    if (kind === "daily") { const rate = Number(cfg.amount); let w = 0; for (const d of s.dates) { const st = counts.status[d]; w += st === "present" || st === "holiday" ? 1 : st === "half" ? 0.5 + (counts.cover[d] || 0) : st === "absent" ? counts.cover[d] || 0 : 0; } paid += w; gross += rate * w; perDay = rate;
      if (isContract(cfg)) { const wg = rate / CONTRACT_FACTOR; basic += wg * w; cG += rate * w; cW += wg * w; cDa += Math.min(CONTRACT.VDA_DAY, wg) * w; } else basic += rate * w; }   // contract format: Basic + DA = the day's wage ÷ 1.15894
    else { const m = calc.monthly; let pd = 0, lp = 0; for (const d of s.dates) { const st = counts.status[d]; if (st === "present" || st === "holiday" || (st === "off" && !offAsLop)) pd += 1;   // offAsLop: this person's off days (a marked Off and the weekly off) are unpaid this month, chosen on the payroll run
           else if (st === "half") { const cv = counts.cover[d] || 0; pd += 0.5 + cv; lp += 0.5 - cv; } else if (st === "absent") { const cv = counts.cover[d] || 0; pd += cv; lp += 1 - cv; } else lp += 1; } paid += pd; lop += lp; const ratio = pd / n; gross += m.gross * ratio; basic += m.basic * ratio; hra += m.hra * ratio; perDay = m.gross / n;
           if (m.c) { cG += m.gross * ratio; cW += m.basic * ratio; cDa += m.c.da * ratio; } }
  }
  const G = R(gross), B = R(basic), H = R(hra), S = G - B - H; const cfg = cfgLast; const wage = cfg.pf_cap ? Math.min(B, PF_WAGE_CEILING) : B;
  const daily = kind === "daily";   // daily-wage workers: no PF (and no employer PF / EDLI); the company pays their ESI; Professional Tax applies to everyone, on the month's earnings
  const pf = cfg.pf_applicable && !daily ? R(wage * PF_EE) : 0; const eligible = !!calcLast && esiCovered(calcLast.monthly.basic, calcLast.monthly.gross); const esiBase = esiWages(B, G); const esi = eligible ? Math.ceil(esiBase * ESI_EE - 1e-9) : 0;   // a daily wage is all basic, so its ESI wages are the whole wage
  const erPF = cfg.employer_in_ctc && cfg.pf_applicable && !daily ? R(wage * PF_ER) : 0, erAdmin = cfg.employer_in_ctc && cfg.pf_applicable && !daily ? R(wage * ADMIN_EDLI) : 0, erESI = eligible ? Math.ceil(esiBase * ESI_ER - 1e-9) : 0;   // the employer's 3.25% is due for every covered person, whatever the salary structure
  return { part: { label, from, to, n, paid, lop, gross: G, basic: B, hra: H, special: S, pf, erPF, erAdmin, esi, erESI, rateOrGross: kind === "daily" ? Number(cfg.amount) : calcLast!.monthly.gross, ...(cG > 0 ? { c: { gross: Math.min(G, R(cG)), wage: Math.min(B, R(cW)), da: Math.min(R(cDa), R(cW)) } } : {}) }, kind, cfg, perDay, blockers: [] };
}

// The wage items of a saved line (not bonuses, waivers or revision arrears): what was paid for the days themselves.
const WAGE_ITEM = /^(Basic salary|House rent allowance|Special allowance|Daily wages|Arrears )/;
const r2 = (n: number) => Math.round(n * 100) / 100;
/**
 * Revision arrears for one person: for each approved month in `months`, the month worked out again with today's live revisions over the same
 * days (and the same "off days as LOP" choice), minus what was paid for it, counting revision arrears already paid for that month in later runs.
 * `lines` are the person's approved lines (any months, so arrears already paid elsewhere are found). Months that come to no difference are left out.
 */
export function revisionArrears(e: PayEmp, att: Record<string, DayStatus>, revs: Revision[], lines: PastLine[], months: Set<string>, leave: LeaveCover = {}): RevArrear[] {
  const paidFor = (ym: string) => lines.flatMap((l) => ((l.snapshot?.rev_arrears ?? []) as RevArrear[]).filter((a) => a.ym === ym));
  const sumOf = (xs: RevArrear[], k: keyof RevArrear) => xs.reduce((s, x) => s + Number(x[k] || 0), 0);
  const out: RevArrear[] = [];
  if (isOnCall(e)) return out;   // an on-call person's months are their visit days: revision arrears are not worked out for them (pay the difference as an adjustment)
  for (const l of lines) {
    const ym = l.pay_month.slice(0, 7); const s = l.snapshot ?? {}; const w = s.window as { from: string; to: string } | undefined;
    if (!months.has(ym) || !w?.from) continue;
    const c = countWindow(w.from, w.to, att, e.week_off, leave); const main = wagePart(e, revs, ymOf(w.from), w.from, w.to, c, "", !!s.off_as_lop); if (!("part" in main)) continue;   // the window's own month (a final run pays the month before)
    const nw = { gross: main.part.gross, pf: main.part.pf, esi: main.part.esi, erPF: main.part.erPF, erAdmin: main.part.erAdmin, erESI: main.part.erESI };
    const sc = s.counts ?? {}; let attChanged = c.present !== sc.present || c.half !== sc.half || c.absent !== sc.absent || c.off !== sc.off;
    if (s.arrears?.from) {   // the joining-month days this run paid as arrears
      const c2 = countWindow(s.arrears.from, s.arrears.to, att, e.week_off, leave); const a2 = wagePart(e, revs, ymOf(s.arrears.from), s.arrears.from, s.arrears.to, c2, "");
      if ("part" in a2) { nw.gross += a2.part.gross; nw.pf += a2.part.pf; nw.esi += a2.part.esi; nw.erPF += a2.part.erPF; nw.erAdmin += a2.part.erAdmin; nw.erESI += a2.part.erESI; }
      attChanged ||= c2.present !== s.arrears.present || c2.half !== s.arrears.half || c2.absent !== s.arrears.absent;
    }
    const own = (s.rev_arrears ?? []) as RevArrear[], settled = paidFor(ym);   // own: arrears for other months paid in this line; settled: arrears for this month paid in any line
    const oldGross = l.items.filter((i) => i.kind === "earning" && WAGE_ITEM.test(i.label)).reduce((t, i) => t + Number(i.amount), 0) + sumOf(settled, "gross");
    const old = { pf: Number(l.pf_emp) - sumOf(own, "pf") + sumOf(settled, "pf"), esi: Number(l.esi_emp) - sumOf(own, "esi") + sumOf(settled, "esi"), erPF: Number(l.pf_er) - sumOf(own, "erPF") + sumOf(settled, "erPF"), erAdmin: Number(l.pf_admin) - sumOf(own, "erAdmin") + sumOf(settled, "erAdmin"), erESI: Number(l.esi_er) - sumOf(own, "erESI") + sumOf(settled, "erESI") };
    const a: RevArrear = { ym, gross: r2(nw.gross - oldGross), pf: r2(nw.pf - old.pf), esi: r2(nw.esi - old.esi), erPF: r2(nw.erPF - old.erPF), erAdmin: r2(nw.erAdmin - old.erAdmin), erESI: r2(nw.erESI - old.erESI), oldGross: r2(oldGross), newGross: r2(nw.gross), attChanged };
    if ([a.gross, a.pf, a.esi, a.erPF, a.erAdmin, a.erESI].some((x) => Math.abs(x) >= 1)) out.push(a);
  }
  return out.sort((x, y) => x.ym.localeCompare(y.ym));
}

export type LineResult = {
  treatment: Treatment; blockers: string[]; warnings: string[]; flags: string[];
  withheld?: boolean;   // someone leaving this month whom the payroll chose not to pay (e.g. absconded): no line, nothing paid
  line?: { kind: "salaried" | "daily"; days_in_month: number; paid_days: number; lop_days: number; gross: number; deductions: number; net: number; pf_emp: number; pf_er: number; pf_admin: number; esi_emp: number; esi_er: number; pt: number; er_total: number; pay_mode: string; items: Item[]; snapshot: Record<string, any> };
};

/** Work out one person's pay for the month `ym` from their attendance, salary and adjustments. */
export function computeLine(e: PayEmp, ym: string, att: Record<string, DayStatus>, revs: Revision[], adjs: Adjustment[], advances: OwedAdvance[], revArr: RevArrear[] = [], leave: LeaveCover = {}, leaveBalance: number | null = null, ot: OtInput | null = null, bonus: BonusInput | null = null): LineResult {
  const tr = treatment(e, ym); const out: LineResult = { treatment: tr, blockers: [], warnings: [], flags: [] };
  if (tr === "no_joining_date") { out.blockers.push(`${e.full_name}: no joining date`); return out; }
  if (tr !== "in_run") return out;
  const oc = isOnCall(e);
  if (!oc && e.left_on && e.left_on <= monthEnd(ym) && adjs.some((a) => a.kind === "no_pay")) { out.withheld = true; return out; }   // chosen on the run, only for someone leaving this month
  // wm: the month whose days this run pays: this month, or for someone who left after the 20th of last month, last month (their final run)
  const final = !oc && finalOnly(e, ym), wm = final ? ymOf(e.left_on!) : ym;
  // on call: only the working days of their visits in the month. A weekly off or a holiday inside a visit is unpaid; a day they worked is paid as a
  // normal day (the Admin can make it overtime). No leave.
  const ocDays = oc ? visitDays(e, monthStart(ym), monthEnd(ym)) : null; const only = ocDays ? new Set(ocDays) : null;
  if (oc) { att = { ...att }; for (const d of ocDays!) if (att[d] === "holiday") att[d] = "off"; leave = {}; leaveBalance = null; }
  const from = oc ? ocDays![0] : e.join_date! > monthStart(wm) ? e.join_date! : monthStart(wm); const to = oc ? ocDays![ocDays!.length - 1] : e.left_on && e.left_on < monthEnd(wm) ? e.left_on : monthEnd(wm);
  const counts = countWindow(from, to, att, e.week_off, leave, only);
  const offLop = oc || adjs.some((a) => a.kind === "off_lop");   // chosen for this person on the run: salaried off days count as LOP this month (always, for someone on call)
  const cur = wagePart(e, revs, wm, from, to, counts, "Wages", offLop, only);
  if (!("part" in cur)) { out.blockers.push(...cur.blockers); return out; }
  const aw = arrearsWindow(e, wm); let arr: ReturnType<typeof wagePart> | null = null; let aCounts: Counts | null = null;
  if (aw) { aCounts = countWindow(aw.from, aw.to, att, e.week_off, leave); arr = wagePart(e, revs, addMonth(wm, -1), aw.from, aw.to, aCounts, "Arrears"); if (!("part" in arr)) { out.blockers.push(...arr.blockers); return out; } }
  if (counts.unmarked.length) out.blockers.push(`${e.full_name}: ${counts.unmarked.length} day${counts.unmarked.length > 1 ? "s" : ""} not marked${final ? ` in ${monthName(wm)}` : ""} (${counts.unmarked.slice(0, 4).map(fmtShort).join(", ")}${counts.unmarked.length > 4 ? "…" : ""})`);
  if (aCounts?.unmarked.length) out.blockers.push(`${e.full_name}: ${aCounts.unmarked.length} day${aCounts.unmarked.length > 1 ? "s" : ""} not marked in ${monthName(addMonth(wm, -1))} (${aCounts.unmarked.slice(0, 4).map(fmtShort).join(", ")})`);
  const mode = e.pay_mode || "bank";
  if (mode === "bank" && !(e.account_no && e.ifsc)) out.warnings.push(`${e.full_name}: bank account or IFSC missing`);
  if (mode === "upi" && !e.upi_id) out.warnings.push(`${e.full_name}: UPI ID missing`);
  const { part, kind, cfg, perDay } = cur; const items: Item[] = [];
  // the earnings. On the contract-labour format (docs/PAY_STRUCTURE.md) the same pay is shown in the client's rows: Basic, DA, advance bonus, leave and
  // holiday wages, each a fixed share of what was earned (the holiday wages take the rounding); anything earned on the usual structure keeps its own rows.
  const cs = part.c, stdG = part.gross - (cs?.gross ?? 0), stdB = part.basic - (cs?.wage ?? 0); let cBonus = 0;
  if (kind === "daily") { if (!cs) items.push({ kind: "earning", label: `Daily wages (₹${R(part.rateOrGross).toLocaleString("en-IN")} × ${part.paid} days)`, amount: part.gross }); else if (stdG > 0) items.push({ kind: "earning", label: "Daily wages", amount: stdG }); }
  else if (!cs || stdG > 0) { items.push({ kind: "earning", label: "Basic salary", amount: stdB }); if (part.hra) items.push({ kind: "earning", label: "House rent allowance", amount: part.hra }); const sp = stdG - stdB - part.hra; if (sp) items.push({ kind: "earning", label: "Special allowance", amount: sp }); }
  if (cs) { const extra = cs.gross - cs.wage, leaveW = Math.min(extra, R((cs.wage * CONTRACT.LEAVE_PCT) / 100)); cBonus = Math.min(extra - leaveW, R((cs.wage * CONTRACT.BONUS_PCT) / 100));
    items.push({ kind: "earning", label: kind === "daily" ? `Daily wages: basic pay (₹${R(part.rateOrGross).toLocaleString("en-IN")} a day in all × ${part.paid} days)` : stdG > 0 ? "Basic pay" : "Basic salary", amount: cs.wage - cs.da });
    if (cs.da) items.push({ kind: "earning", label: "Dearness allowance", amount: cs.da });
    if (cBonus) items.push({ kind: "earning", label: `Advance bonus (${CONTRACT.BONUS_PCT}% of Basic + DA)`, amount: cBonus });
    if (leaveW) items.push({ kind: "earning", label: "Leave wages", amount: leaveW });
    if (extra - leaveW - cBonus) items.push({ kind: "earning", label: "Holiday wages", amount: extra - leaveW - cBonus }); }
  let earnings = part.gross, pf = part.pf, esi = part.esi, erPF = part.erPF, erAdmin = part.erAdmin, erESI = part.erESI;
  let esiW = part.esi || part.erESI ? esiWages(part.basic, part.gross) : 0;   // the month's wages the 4% is on, recorded on the line (snapshot.esi_wages)
  if (arr && "part" in arr) { const a = arr.part; items.push({ kind: "earning", label: `Arrears ${fmtShort(a.from)} to ${fmtShort(a.to)} (${a.paid} days)`, amount: a.gross }); earnings += a.gross; pf += a.pf; esi += a.esi; erPF += a.erPF; erAdmin += a.erAdmin; erESI += a.erESI; if (a.esi || a.erESI) esiW += esiWages(a.basic, a.gross); }
  // salary revision arrears for months already approved: only when ticked for this person on the run
  const revPaid = adjs.some((a) => a.kind === "rev_arrears") ? revArr : []; let revDed = 0;
  for (const a of revPaid) {
    const m = monthName(a.ym);
    if (a.gross > 0) { items.push({ kind: "earning", label: `Salary arrears (revision), ${m}`, amount: a.gross }); earnings += a.gross; }
    else if (a.gross < 0) { items.push({ kind: "deduction", label: `Salary over-paid (revision), ${m}`, amount: -a.gross }); revDed += -a.gross; }
    pf += a.pf; esi += a.esi; erPF += a.erPF; erAdmin += a.erAdmin; erESI += a.erESI; if (a.esi || a.erESI) esiW += a.gross;
  }
  // a revision that took PF / ESI off an earlier month: what was deducted then comes back to the person (never a negative deduction)
  if (pf < 0) { if (kind !== "daily") { items.push({ kind: "earning", label: "PF deducted earlier, refunded (revision)", amount: -pf }); earnings += -pf; } pf = 0; }
  if (esi < 0) { if (kind !== "daily") { items.push({ kind: "earning", label: "ESI deducted earlier, refunded (revision)", amount: -esi }); earnings += -esi; } esi = 0; }
  // overtime: a holiday or a weekly off (decided as OT) worked is paid up to multiplier × the day in total, extended hours at multiplier × the hour.
  // A day = monthly gross ÷ day_divisor (salaried) or the daily rate; an hour = the day ÷ hour_divisor. Not PF wages; ESI is due on it.
  const otRows: OtRow[] = [];
  if (ot) {
    const pol = ot.policy; const dayRate = (d: string) => { const c = { ...DEFAULT_CFG, ...(cfgOn(e, revs, d) || {}) } as SalaryCfg; if (c.basis === "daily") return Number(c.amount) || 0; return (calcSalary(c, e.gender)?.monthly.gross ?? 0) / pol.day_divisor; };
    const days = { ...(aCounts?.status ?? {}), ...counts.status };
    for (const [d, st] of Object.entries(days).sort()) {
      if (st !== "present" && st !== "half") continue; const part = st === "half" ? 0.5 : 1; const rate = dayRate(d); const extra = Math.max(0, pol.multiplier - 1);
      const wo = !!e.week_off && dowOf(d) === e.week_off;
      if (oc) { if (ot.offdayOt.has(d)) otRows.push({ date: d, kind: wo ? "offday" : "holiday", qty: part, rate, amount: R(rate * extra * part) }); }   // on call: overtime only on the days the Admin decided
      else if (wo && ot.offdayOt.has(d)) otRows.push({ date: d, kind: "offday", qty: part, rate, amount: R(rate * extra * part) });
      else if (!wo && pol.holiday_pay && ot.holidays.has(d)) otRows.push({ date: d, kind: "holiday", qty: part, rate, amount: R(rate * extra * part) });
      const h = st === "present" ? Number(ot.hours[d] || 0) : 0;
      if (h > 0) { const hr = rate / pol.hour_divisor; otRows.push({ date: d, kind: "hours", qty: h, rate: Math.round(hr * 100) / 100, amount: R(hr * pol.multiplier * h) }); }
    }
    const dd = (iso: string) => fmtShort(iso); const grp = (k: OtRow["kind"]) => otRows.filter((x) => x.kind === k);
    const add = (label: string, rows: OtRow[]) => { const amt = rows.reduce((t, x) => t + x.amount, 0); if (amt > 0) { items.push({ kind: "earning", label, amount: amt }); earnings += amt; } };
    const hd = grp("holiday"), od = grp("offday"), hh = grp("hours"); const qty = (rs: OtRow[]) => rs.reduce((t, x) => t + x.qty, 0);
    add(`Overtime: holiday worked (${hd.map((x) => dd(x.date) + (x.qty < 1 ? " ½" : "")).join(", ")})`, hd);
    add(`Overtime: weekly off worked (${od.map((x) => dd(x.date) + (x.qty < 1 ? " ½" : "")).join(", ")})`, od);
    add(`Overtime: extended hours (${qty(hh)} h)`, hh);
    const otPay = otRows.reduce((t, x) => t + x.amount, 0);
    if (otPay > 0 && (esi > 0 || erESI > 0)) { const extra = esiWages(part.basic, part.gross + otPay) - esiWages(part.basic, part.gross);
      if (extra > 0) { esi += Math.ceil(extra * ESI_EE - 1e-9); erESI += Math.ceil(extra * ESI_ER - 1e-9); esiW += extra; } }
  }
  // Statutory bonus, paid with the salary from BONUS_IN_SALARY_FROM (docs/BONUS.md): 8.33% of the basic earned, for each wage month this run pays (its own
  // month, a joining month paid as arrears) and any earlier month still owed, once the person has 30 paid days in the accounting year. Not for a full
  // month's basic over the ceiling, or anyone barred. On top of the pay; ESIC counts a bonus paid monthly as wages, so it is in the ESI wages of a covered person.
  const bonusPaid: SalaryBonus[] = []; const aPart = arr && "part" in arr ? arr.part : null;
  // on the contract-labour format the bonus is one of the rows of the pay itself: recorded for Form C, nothing added on top
  if (aPart?.c) { const ab = R((aPart.c.wage * CONTRACT.BONUS_PCT) / 100); if (ab > 0) bonusPaid.push({ wage_month: aPart.from.slice(0, 7), basic: aPart.c.wage, paid_days: aPart.paid, amount: ab }); }
  if (cBonus > 0) bonusPaid.push({ wage_month: wm, basic: cs!.wage, paid_days: part.paid, amount: cBonus });
  if (bonus && !bonus.barred) {
    const due = [...(aPart && !aPart.c ? [{ wage_month: aPart.from.slice(0, 7), basic: aPart.basic, paid_days: aPart.paid }] : []), ...(cs ? [] : [{ wage_month: wm, basic: part.basic, paid_days: part.paid }])];
    const days = bonus.priorDays + part.paid + (aPart?.paid ?? 0), full = !cs && part.paid > 0 ? (part.basic * part.n) / part.paid : 0;   // the ceiling is on the usual structure's basic
    if (days >= BONUS_MIN_DAYS && full <= BONUS_WAGE_CEILING) { let onTop = 0;
      for (const x of [...bonus.catchUp, ...due].sort((a, b) => a.wage_month.localeCompare(b.wage_month))) {
        if (x.wage_month < BONUS_IN_SALARY_FROM || x.basic <= 0 || bonusPaid.some((b) => b.wage_month === x.wage_month)) continue;
        const amount = bonusOf(x.basic); if (amount <= 0) continue;
        bonusPaid.push({ wage_month: x.wage_month, basic: R(x.basic), paid_days: x.paid_days, amount }); onTop += amount;
        items.push({ kind: "earning", label: `Statutory bonus (advance), ${monthName(x.wage_month)}: ${BONUS_RATE}% of basic ₹${R(x.basic).toLocaleString("en-IN")}`, amount }); earnings += amount;
      }
      if (esi > 0 || erESI > 0) esiW += onTop;
    }
  }
  bonusPaid.sort((a, b) => a.wage_month.localeCompare(b.wage_month));
  // the shares on the person's whole month (pay, arrears, overtime and bonus), each rounded up once
  if ((esi > 0 || erESI > 0) && esiW > 0) { esi = Math.ceil(esiW * ESI_EE - 1e-9); erESI = Math.ceil(esiW * ESI_ER - 1e-9); }
  erPF = Math.max(0, erPF); erAdmin = Math.max(0, erAdmin); erESI = Math.max(0, erESI);
  // Professional Tax is on the month's earnings (Maharashtra slab, ₹300 in February; an override on the salary is a fixed monthly amount)
  const monthGross = part.gross; let pt = cfg.pt_monthly != null && ("" + cfg.pt_monthly) !== "" ? Number(cfg.pt_monthly) : ptSlab(monthGross, e.gender); if (monthGross <= 0) pt = 0; if (pt === 200 && wm.endsWith("-02") && !(cfg.pt_monthly != null && ("" + cfg.pt_monthly) !== "")) pt = 300;
  let additions = 0, otherDed = revDed, waived = 0;
  for (const a of adjs) {
    if (a.kind === "off_lop" || a.kind === "no_pay" || a.kind === "rev_arrears") continue;   // markers, not money (no_pay only counts for someone leaving this month, above)
    if (a.kind === "earning") { items.push({ kind: "earning", label: a.label, amount: a.amount, note: a.reason }); additions += a.amount; }
    else if (a.kind === "lop_waiver") { const amt = R(perDay * (a.days || 0)); items.push({ kind: "earning", label: `${a.label || "LOP waived"} (${a.days} day${(a.days || 0) === 1 ? "" : "s"})`, amount: amt, note: a.reason }); additions += amt; waived += Number(a.days) || 0; }
    else { items.push({ kind: "deduction", label: a.label, amount: a.amount, note: a.reason }); otherDed += a.amount; }
  }
  const esiDed = esi > 0 && esiBorneBy(ym) === "Employee" ? esi : 0;   // from December 2026 the employee's 0.75% comes off pay; before it the company bore it
  if (pf) items.push({ kind: "deduction", label: "Provident fund (employee)", amount: pf }); if (esiDed) items.push({ kind: "deduction", label: "ESI (employee)", amount: esiDed }); if (pt) items.push({ kind: "deduction", label: "Professional tax", amount: pt });
  let available = earnings + additions - pf - esiDed - pt - otherDed, recovery = 0;
  // their final run: the whole advance still owed is recovered, as in the full and final settlement. On call: whenever no visit carries on past this month.
  const leaving = oc ? !(e.visits ?? []).some((v) => !v.to_date || v.to_date > monthEnd(ym)) : !!e.left_on && finalRunOf(e.left_on) === ym;
  for (const adv of advances) { const amt = Math.max(0, Math.min(leaving ? adv.owed : adv.instalment, adv.owed, available)); if (amt > 0) { items.push({ kind: "deduction", label: `Advance recovery${adv.note ? ` (${adv.note})` : ""}`, amount: amt, advance_id: adv.id }); available -= amt; recovery += amt; } }
  // pay already handed over at the end of a visit (visit_pay): this run pays only what is left
  let visitPaid = 0;
  for (const vp of e.visitPaid ?? []) {
    items.push({ kind: "deduction", label: `Paid at the end of the visit (${fmtShort(vp.from_date)}${vp.to_date && vp.to_date !== vp.from_date ? ` to ${fmtShort(vp.to_date)}` : ""}) on ${fmtShort(vp.paid_on)}`, amount: vp.amount }); visitPaid += vp.amount; available -= vp.amount;
  }
  if (available < 0 && visitPaid > 0) out.warnings.push(`${e.full_name}: ₹${R(-available).toLocaleString("en-IN")} more was paid at the end of the visit than this month comes to. Recover it, or correct the attendance.`);
  const gross = earnings + additions, deductions = pf + esiDed + pt + otherDed + recovery + visitPaid, net = gross - deductions;
  const worked = counts.present + counts.half * 0.5;
  if (oc) out.flags.push(`on call: ${ocDays!.length} visit day${ocDays!.length === 1 ? "" : "s"}, ${worked} worked${visitPaid ? ", paid at the end of the visit" : ""}`);
  else if (kind === "salaried" && offLop && counts.off > 0) out.flags.push(`${counts.off} off day${counts.off === 1 ? "" : "s"} counted as LOP`); if (kind === "salaried" && part.lop >= 10) out.flags.push(`${part.lop} LOP days`); if (kind === "daily" && worked < 10 && counts.days >= 20) out.flags.push(`only ${worked} days worked`);
  if (arr) out.flags.push("arrears (joined after the 20th last month)"); if (!oc && e.join_date! >= monthStart(ym)) out.flags.push("joined this month"); if (final) out.flags.push(`final pay: left ${fmtShort(e.left_on!)}, after the 20th`); else if (!oc && e.left_on && e.left_on <= monthEnd(ym)) out.flags.push("leaves this month");
  if (new Set(revs.map((r) => r.effective_from).filter((d) => d > monthStart(ym) && d <= monthEnd(ym))).size) out.flags.push("salary revised this month"); if (net <= 0) out.flags.push("nothing to pay"); if (recovery) out.flags.push("advance recovery");
  if (revPaid.length) out.flags.push(`revision arrears for ${revPaid.map((a) => monthName(a.ym)).join(", ")}`);
  // a waived LOP day is paid, so the day counts shown on the slip follow it (never below zero LOP)
  const waivedDays = kind === "salaried" ? Math.min(waived, part.lop) : 0;
  if (kind === "salaried" && waived > part.lop) out.warnings.push(`${e.full_name}: ${waived} LOP days waived but only ${part.lop} were lost, so the waiver pays for ${waived - part.lop} extra`);
  out.line = { kind, days_in_month: part.n, paid_days: part.paid + waivedDays, lop_days: part.lop - waivedDays, gross, deductions, net, pf_emp: pf, pf_er: erPF, pf_admin: erAdmin, esi_emp: esi, esi_er: erESI, pt, er_total: erPF + erAdmin + erESI + (esiDed ? 0 : esi), pay_mode: mode, items,
    snapshot: { ...(bonusPaid.length ? { bonus: bonusPaid } : {}), ...(cs ? { structure: "contract" } : {}), esi_rule: ESI_RULE, esi_wages: esi || erESI ? Math.max(0, Math.round(esiW * 100) / 100) : 0, name: e.full_name, emp_no: e.emp_no, designation: e.designation, department: e.department, join_date: e.join_date, left_on: e.left_on, pan: e.pan, uan: e.uan, bank_name: e.bank_name, account_no: e.account_no, ifsc: e.ifsc, upi_id: e.upi_id, pay_mode: mode, off_as_lop: kind === "salaried" && offLop, window: { from, to }, on_call: oc ? { days: ocDays, visit_paid: visitPaid } : null, final_for: final ? wm : null, ot: otRows, counts: { days: counts.days, present: counts.present, half: counts.half, absent: counts.absent, off: counts.off, holiday: counts.holiday, leave: counts.leave }, leave_balance: leaveBalance, arrears: aw && aCounts ? { ...aw, days: aCounts.days, present: aCounts.present, half: aCounts.half, absent: aCounts.absent } : null, rate: kind === "daily" ? part.rateOrGross : null, monthly_gross: kind === "salaried" ? part.rateOrGross : null, month: ym, rev_arrears: revPaid } };
  return out;
}

// ── expected salary (a forecast before the month is run) ──
export type Expected = LineResult & { marked: number; assumedAhead: number; assumedGap: number; window: { from: string; to: string } | null };
/**
 * The month's pay as it would come out if everyone is present on every day not marked yet, up to the month end (or their last day).
 * Days already marked keep their status; the weekly off stays off. Includes the joining-month arrears of someone who joined after the 20th of last month,
 * this month's adjustments, advance recoveries and revision arrears ticked on the run, exactly as computeLine does.
 * assumedAhead: days after `today` taken as present; assumedGap: days up to today that nobody marked, also taken as present.
 */
export function expectedLine(e: PayEmp, ym: string, att: Record<string, DayStatus>, revs: Revision[], adjs: Adjustment[], advances: OwedAdvance[], revArr: RevArrear[], today: string, leave: LeaveCover = {}, ot: OtInput | null = null, bonus: BonusInput | null = null): Expected {
  const tr = treatment(e, ym);
  if (isOnCall(e)) {   // on call: present on every working day of a visit not marked yet (an open visit is taken to the month end); weekly offs and holidays stay unpaid
    const days = tr === "in_run" ? visitDays(e, monthStart(ym), monthEnd(ym)) : []; const filled: Record<string, DayStatus> = { ...att }; let marked = 0, ahead = 0, gap = 0;
    for (const d of days) { if (att[d]) { marked++; continue; } if (e.week_off && dowOf(d) === e.week_off) continue; filled[d] = "present"; if (d > today) ahead++; else gap++; }
    return { ...computeLine(e, ym, filled, revs, adjs, advances, revArr, leave, null, ot, bonus), marked, assumedAhead: ahead, assumedGap: gap, window: days.length ? { from: days[0], to: days[days.length - 1] } : null };
  }
  const wm = tr === "in_run" && finalOnly(e, ym) ? ymOf(e.left_on!) : ym; const aw = tr === "in_run" ? arrearsWindow(e, wm) : null;
  const from0 = e.join_date && e.join_date > monthStart(wm) ? e.join_date : monthStart(wm); const from = aw ? aw.from : from0;
  const to = e.left_on && e.left_on < monthEnd(wm) ? e.left_on : monthEnd(wm);
  const filled: Record<string, DayStatus> = { ...att }; let marked = 0, ahead = 0, gap = 0;
  if (tr === "in_run" && e.join_date) for (const d of eachDay(from, to)) {
    if (d < e.join_date) continue;
    if (att[d]) { marked++; continue; }
    if (e.week_off && dowOf(d) === e.week_off) continue;   // the weekly off stays off
    filled[d] = "present"; if (d > today) ahead++; else gap++;
  }
  const r = computeLine(e, ym, filled, revs, adjs, advances, revArr, leave, null, ot, bonus);
  return { ...r, marked, assumedAhead: ahead, assumedGap: gap, window: tr === "in_run" ? { from, to } : null };
}
/** What a set of lines needs in cash: net pay to transfer, PF and ESI to deposit (both shares; a daily-wage worker's ESI is all the company's), Professional Tax. */
export function fundsNeeded(lines: { net: number; gross: number; pf_emp: number; pf_er: number; pf_admin: number; esi_emp: number; esi_er: number; pt: number; er_total: number }[]) {
  const t = { net: 0, gross: 0, pf: 0, esi: 0, pt: 0, er: 0 };
  for (const l of lines) { t.net += Number(l.net); t.gross += Number(l.gross); t.pf += Number(l.pf_emp) + Number(l.pf_er) + Number(l.pf_admin); t.esi += Number(l.esi_emp) + Number(l.esi_er); t.pt += Number(l.pt); t.er += Number(l.er_total); }
  return { ...t, total: t.net + t.pf + t.esi + t.pt, ctc: t.gross + t.er };
}

// ── statutory ──
export type StatLine = { pf_emp: number; pf_er: number; pf_admin: number; esi_emp: number; esi_er: number; pt: number; gross?: number; items?: { kind: string; label: string; amount: number }[] | null;
  kind?: string; paid_days?: number; days_in_month?: number; snapshot?: Record<string, unknown> | null; pay_month?: string | null };
/** ESI on a stored payroll line (docs/ESI.md): whether the person is covered, the month's ESI wages, the employee's share (rounded up) and the employer's
 *  3.25% to the paisa (the month's total is rounded once: esiEmployer). A line run under the rule (snapshot.esi_rule) carries its wages. A line approved
 *  before it (October and November 2026) is worked out again from what it stored: the monthly rate in its snapshot, and the month's basic, allowances,
 *  arrears and overtime in its items, so the missed months follow the rule without the payroll being edited. In a month whose PF the compliance pack leaves
 *  out (PF_HIDDEN_MONTHS, pay_month given), the pay is taken as the pack shows it: lowered by that PF, as the consultant filed it. */
export type EsiOfLine = { covered: boolean; wages: number; emp: number; er: number; total: number };
export function esiOfLine(l: StatLine): EsiOfLine {
  const none = { covered: false, wages: 0, emp: 0, er: 0, total: 0 };
  const snap = (l.snapshot || {}) as Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
  const r2 = (x: number) => Math.round(x * 100) / 100;
  if (snap.esi_rule) { const emp = Number(l.esi_emp) || 0, er = Number(l.esi_er) || 0; if (!emp && !er) return none; const wages = Number(snap.esi_wages) || 0; const er2 = wages ? r2(wages * ESI_ER) : er; return { covered: true, wages, emp, er: er2, total: r2(emp + er2) }; }
  const es = (l.items || []).filter((i) => i.kind === "earning"); const sum = (re: RegExp) => es.filter((i) => re.test(i.label)).reduce((t, i) => t + (Number(i.amount) || 0), 0);
  const daily = l.kind === "daily" || es.some((i) => /^Daily wages/.test(i.label));
  let wageTotal = es.length ? sum(/^(Basic salary|House rent allowance|Special allowance|Daily wages|Arrears )/) : Number(l.gross) || 0; const ot = sum(/^Overtime/);
  let basic = daily ? sum(/^Daily wages/) || wageTotal : sum(/^Basic salary/);
  // the monthly rate the test is on
  let mBasic = 0, mGross = 0;
  if (daily) { mGross = (Number(snap.rate) || 0) * 26; mBasic = mGross; if (!mGross) { mGross = wageTotal; mBasic = wageTotal; } }
  else { mGross = Number(snap.monthly_gross) || 0; const paid = Number(l.paid_days) || 0, dim = Number(l.days_in_month) || 0; mBasic = paid > 0 && dim > 0 ? basic * dim / paid : basic; }
  if (!esiCovered(mBasic, mGross)) return none;
  const pm = l.pay_month ? `${String(l.pay_month).slice(0, 7)}-01` : ""; const pf = Number(l.pf_emp) || 0;
  if (pm && pf > 0 && PF_HIDDEN_MONTHS.includes(pm)) { const cut = Math.min(pf, wageTotal), fromAllow = Math.min(cut, Math.max(0, wageTotal - basic)); wageTotal -= cut; basic -= cut - fromAllow; }   // as hidePf: allowances first, then basic
  const wages = r2(esiWages(basic, wageTotal + ot));
  const emp = Math.ceil(wages * ESI_EE - 1e-9), er = r2(wages * ESI_ER);
  return { covered: true, wages, emp, er, total: r2(emp + er) };
}
/** A month's PF, ESI and PT from its approved lines. ESI: the employees' shares added up, the employer's 3.25% on the month's total ESI wages rounded once.
 *  payMonth (when the lines do not carry it) lets ESI take a PF_HIDDEN_MONTHS month as the pack shows it. */
export const statutoryTotals = (lines: StatLine[], ptCompany = 0, payMonth?: string) => { const t = { pf: 0, esi: 0, pt: 0, ptEmp: 0, ptEr: 0, pfEmp: 0, pfEr: 0, pfAdmin: 0, esiEmp: 0, esiEr: 0, esiWages: 0 }; lines.forEach((l) => { t.pfEmp += Number(l.pf_emp); t.pfEr += Number(l.pf_er); t.pfAdmin += Number(l.pf_admin); const es = esiOfLine(payMonth && !l.pay_month ? { ...l, pay_month: payMonth } : l); t.esiEmp += es.emp; t.esiWages += es.wages; t.ptEmp += Number(l.pt); }); t.esiWages = Math.round(t.esiWages * 100) / 100; t.esiEr = esiEmployer(t.esiWages); t.ptEr = Number(ptCompany) || 0; t.pt = t.ptEmp + t.ptEr; t.pf = t.pfEmp + t.pfEr + t.pfAdmin; t.esi = t.esiEmp + t.esiEr; return t; };
/** Statutory due dates for a payroll month: PF and ESI by the 15th of the next month; Professional Tax by the last day of the payroll month. */
export const statDue = (ym: string, kind: "pf" | "esi" | "pt") => (kind === "pt" ? monthEnd(ym) : `${addMonth(ym, 1)}-15`);
