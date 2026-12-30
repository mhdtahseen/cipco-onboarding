// Statutory bonus, paid in advance month by month (docs/BONUS.md). Pure: works out who is due a bonus for which wage month, and how much.
//
// The user's rules (30 Dec 2026, with the client's HR):
//   * eligible once a person has 30 paid days with us in the accounting year (April to March), counted up to the month being settled; from then the bonus
//     is due for every month of the year they were paid in, the earlier ones included (someone at 13 days in November is settled in December for both)
//   * the bonus is 8.33% of the basic earned in the month (no DA in our structure; a daily wage is all basic), with no ₹7,000 / minimum-wage cap
//   * not for anyone whose basic for a full month is over ₹21,000, or who was dismissed for theft or fraud, violence, sabotage (wilful damage) or sexual harassment
// Paid days are the payroll's: a joining month paid as arrears in the next run ("Arrears 27 Oct to 31 Oct (5 days)") counts for the month it was earned in.
export const BONUS_RATE = 8.33;
export const BONUS_WAGE_CEILING = 21000;
/** Dismissal causes that take the bonus away (the bonus law's list): src/lib/termination.ts CAUSES */
export const BONUS_DISQUALIFY = ["theft_fraud", "violence", "damage", "harassment"];
export const BONUS_MIN_DAYS = 30;
/** From this wage month the bonus is paid with the salary, as an earning on the payroll line (user's decision, 30 Dec 2026). Wage months before it
 *  (October and November 2026) stay a separate payout, added and recorded on the Statutory bonus card. */
export const BONUS_IN_SALARY_FROM = "2026-12";
/** What the payroll needs to know about a person to put their bonus on the line: paid days and anything that bars them, from the approved payroll before
 *  this run, and the earlier wage months (from BONUS_IN_SALARY_FROM) whose bonus is still to be paid (they had not reached 30 days then). */
export type BonusInput = { priorDays: number; barred: string | null; catchUp: { wage_month: string; basic: number; paid_days: number }[] };
/** A bonus paid with the salary, as recorded on the line (snapshot.bonus) */
export type SalaryBonus = { wage_month: string; basic: number; paid_days: number; amount: number };
export type BPast = BLine & { snapshot?: { bonus?: SalaryBonus[] | null } | null };

export type BLine = { employee_id: string; pay_month: string; kind: "salaried" | "daily"; paid_days: number; days_in_month: number; items: { kind: string; label: string; amount: number }[] };
export type BPerson = { id: string; full_name: string; emp_no: string | null; designation: string | null; exit_cause?: string | null; exit_type?: string | null };
export type BRecord = { employee_id: string; wage_month: string };
export type BMonth = { employee_id: string; wage_month: string; paid_days: number; basic: number };
export type BProposal = BMonth & { amount: number; name: string; emp_no: string | null; designation: string | null };
export type BExcluded = { employee_id: string; name: string; reason: string };

const r2 = (x: number) => Math.round(x * 100) / 100;
const ym = (d: string) => d.slice(0, 7);
const prevMonth = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; };
/** "2026-11" → "2026-04": the first month of its accounting year */
export const fyStart = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return `${mo >= 4 ? y : y - 1}-04`; };
export const bonusOf = (basic: number, rate = BONUS_RATE) => Math.round((basic * rate) / 100);
/** Is a full month's basic over the ceiling, judged from the basic earned in a part month? The slip's basic is in whole rupees, so scaling it up can land a
 *  few paise over (basic ₹21,000 for 23 of 31 days is ₹15,581 on the slip, ₹21,000.48 scaled up): the half rupee of rounding is given back before the test. */
export const overBonusCeiling = (basic: number, paidDays: number, daysInMonth: number) => paidDays > 0 && ((basic - 0.5) * daysInMonth) / paidDays > BONUS_WAGE_CEILING;

const BASIC = /^(Basic salary|Basic pay|Dearness allowance|Daily wages)/, ALLOW = /^(House rent allowance|Special allowance|Advance bonus|Leave wages|Holiday wages)/;   // the contract format's Basic + DA is its basic
const ARREARS = /^Arrears .*\((\d+(?:\.\d+)?) days?\)/;
/** A line's basic and paid days, split between its own month and the month before (the joining arrears) */
export function splitLine(l: BLine): BMonth[] {
  const es = l.items.filter((i) => i.kind === "earning");
  const basic = es.filter((i) => BASIC.test(i.label)).reduce((s, i) => s + Number(i.amount), 0);
  const allow = es.filter((i) => ALLOW.test(i.label)).reduce((s, i) => s + Number(i.amount), 0);
  const share = l.kind === "daily" || basic + allow <= 0 ? 1 : basic / (basic + allow);   // the arrears carry the same split as the month's pay
  const arr = es.filter((i) => ARREARS.test(i.label));
  const arrDays = arr.reduce((s, i) => s + Number(ARREARS.exec(i.label)![1]), 0), arrBasic = arr.reduce((s, i) => s + Number(i.amount), 0) * share;
  const m = ym(l.pay_month); const out: BMonth[] = [{ employee_id: l.employee_id, wage_month: m, paid_days: Number(l.paid_days) || 0, basic: r2(basic) }];
  if (arr.length) out.push({ employee_id: l.employee_id, wage_month: prevMonth(m), paid_days: arrDays, basic: Math.round(arrBasic) });   // whole rupees, as the slip's own basic
  return out;
}

/**
 * For the run of `runMonth` (YYYY-MM): a person's standing from their approved lines of earlier runs in the accounting year (any project): the paid days
 * so far, whether they are barred (dismissed for a listed cause, or a full month's basic over the ceiling), and the wage months from BONUS_IN_SALARY_FROM
 * that have no bonus yet: neither on a line (snapshot.bonus) nor as a separate bonus line (records).
 */
export function bonusInput(past: BPast[], person: BPerson | undefined, records: BRecord[], runMonth: string): BonusInput {
  const from = fyStart(runMonth); const mine = past.filter((l) => ym(l.pay_month) < runMonth && ym(l.pay_month) >= from);
  const by = new Map<string, BMonth>();
  for (const x of mine.flatMap(splitLine).filter((x) => x.wage_month >= from)) { const cur = by.get(x.wage_month); by.set(x.wage_month, cur ? { ...cur, paid_days: cur.paid_days + x.paid_days, basic: r2(cur.basic + x.basic) } : x); }
  const priorDays = r2([...by.values()].reduce((s, x) => s + x.paid_days, 0));
  let barred: string | null = null;
  if (person?.exit_type === "terminated" && person.exit_cause && BONUS_DISQUALIFY.includes(person.exit_cause)) barred = "Dismissed for misconduct that takes the bonus away";
  else if (mine.some((l) => { const own = splitLine(l)[0]; return overBonusCeiling(own.basic, own.paid_days, Number(l.days_in_month)); })) barred = `Basic over ₹${BONUS_WAGE_CEILING.toLocaleString("en-IN")} a month`;
  const paid = new Set(mine.flatMap((l) => (l.snapshot?.bonus || []).map((b) => b.wage_month)));
  const catchUp = [...by.values()].filter((x) => x.wage_month >= BONUS_IN_SALARY_FROM && x.basic > 0 && !paid.has(x.wage_month) && !records.some((r) => ym(r.wage_month) === x.wage_month))
    .sort((a, b) => a.wage_month.localeCompare(b.wage_month)).map((x) => ({ wage_month: x.wage_month, basic: x.basic, paid_days: r2(x.paid_days) }));
  return { priorDays, barred, catchUp };
}

/**
 * The bonus lines to add when settling up to `asOf` (YYYY-MM): for everyone with 30 paid days in the accounting year by then, each month of the year up to
 * `asOf` they were paid in and have no bonus line for yet. Lines from approved payroll only. Also who is left out and why.
 * Only wage months before BONUS_IN_SALARY_FROM: from then the bonus is on the payroll line, paid with the salary (computeLine in payroll.ts).
 */
export function proposeBonus(lines: BLine[], people: BPerson[], records: BRecord[], asOf: string): { add: BProposal[]; excluded: BExcluded[] } {
  const from = fyStart(asOf);
  const months = lines.flatMap(splitLine).filter((x) => x.wage_month >= from && x.wage_month <= asOf);
  const by = new Map<string, Map<string, BMonth>>();
  for (const x of months) { const p = by.get(x.employee_id) ?? new Map(); const cur = p.get(x.wage_month); p.set(x.wage_month, cur ? { ...cur, paid_days: cur.paid_days + x.paid_days, basic: r2(cur.basic + x.basic) } : x); by.set(x.employee_id, p); }
  const add: BProposal[] = [], excluded: BExcluded[] = [];
  for (const [id, ms] of by) {
    const e = people.find((p) => p.id === id); const name = e?.full_name ?? "Unknown";
    const days = [...ms.values()].reduce((s, x) => s + x.paid_days, 0);
    if (days < BONUS_MIN_DAYS) { excluded.push({ employee_id: id, name, reason: `${days} paid days this year so far (needs ${BONUS_MIN_DAYS})` }); continue; }
    if (e?.exit_type === "terminated" && e.exit_cause && BONUS_DISQUALIFY.includes(e.exit_cause)) { excluded.push({ employee_id: id, name, reason: "Dismissed for misconduct that takes the bonus away" }); continue; }
    // the wage ceiling on a full month's basic (a part month is scaled up to the whole month)
    if (lines.some((l) => { if (l.employee_id !== id) return false; const own = splitLine(l)[0]; return overBonusCeiling(own.basic, own.paid_days, Number(l.days_in_month)); })) { excluded.push({ employee_id: id, name, reason: `Basic over ₹${BONUS_WAGE_CEILING.toLocaleString("en-IN")} a month` }); continue; }
    for (const x of [...ms.values()].sort((a, b) => a.wage_month.localeCompare(b.wage_month))) {
      if (x.wage_month >= BONUS_IN_SALARY_FROM) continue;   // paid with the salary
      if (x.basic <= 0 || records.some((r) => r.employee_id === id && ym(r.wage_month) === x.wage_month)) continue;
      add.push({ ...x, paid_days: r2(x.paid_days), amount: bonusOf(x.basic), name, emp_no: e?.emp_no ?? null, designation: e?.designation ?? null });
    }
  }
  add.sort((a, b) => a.wage_month.localeCompare(b.wage_month) || String(a.emp_no ?? "").localeCompare(String(b.emp_no ?? ""), undefined, { numeric: true }) || a.name.localeCompare(b.name));
  excluded.sort((a, b) => a.name.localeCompare(b.name));
  return { add, excluded };
}
