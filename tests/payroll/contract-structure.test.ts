// The contract-labour pay format (docs/PAY_STRUCTURE.md; user's decision 30 Dec 2026, uncapped): the same gross shown in the client's rows. Basic + DA =
// gross ÷ 1.15894; DA is the notified VDA (₹72.50 a day, ₹1,885 a month); advance bonus 8.33%, leave wages 5% and holiday wages (8 days a year) of
// Basic + DA; gratuity 4.81% in the CTC; ESI when Basic + DA is ₹21,000 or less. The figures are the client's own worked table (gross ₹16,106) and the
// ₹35,000 example agreed with the user. On the payroll line the rows are fixed shares of what was earned, and the bonus is one of them (nothing on top).
// Run with `npx tsx tests/payroll/contract-structure.test.ts`, or `npm test`.
import { CONTRACT_FACTOR, annexureRows, calcSalary, contractSplit } from "../../src/lib/salary";
import { computeLine, eachDay, type DayStatus, type PayEmp } from "../../src/lib/payroll";
import { bonusInput, splitLine, type BonusInput } from "../../src/lib/bonus";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

ok(Math.abs(CONTRACT_FACTOR - 1.158941) < 1e-6, "gross = Basic + DA × 1.158941 (1 + 8.33% + 5% + 8 ÷ 312)");
ok(eq(contractSplit(16106), { wage: 13897, basic: 12012, da: 1885, bonus: 1158, leave: 695, holiday: 356 }), "the client's table: ₹16,106 = Basic ₹12,012 + DA ₹1,885 + bonus ₹1,158 + leave ₹695 + holiday ₹356");
ok(eq(contractSplit(35000), { wage: 30200, basic: 28315, da: 1885, bonus: 2516, leave: 1510, holiday: 774 }), "₹35,000 = Basic ₹28,315 + DA ₹1,885 + bonus ₹2,516 + leave ₹1,510 + holiday ₹774");
{ let bad = 0; for (let g = 1; g <= 120000; g += 37) { const c = contractSplit(g); if (c.basic + c.da + c.bonus + c.leave + c.holiday !== g || Math.min(c.basic, c.da, c.bonus, c.leave, c.holiday) < 0) bad++; } ok(bad === 0, "the rows always add up to the gross, none negative"); }

// the calculator: the table in the salary editor and the letter's annexure
const cfg = (o: Record<string, unknown>) => ({ basis: "gross", period: "month", structure: "contract", pf_applicable: false, employer_in_ctc: true, ...o });
let c = calcSalary(cfg({ amount: 16106, pf_applicable: true }) as never, "Male")!;
ok(c.monthly.gross === 16106 && c.monthly.basic === 13897 && c.monthly.c!.gratuity === 668 && c.monthly.erPF + c.monthly.erAdmin === 1807, "₹16,106: employer PF 13% of ₹13,897 = ₹1,807, gratuity ₹668");
ok(c.monthly.erESI === 524 && c.monthly.esi === 121 && c.monthly.ctc === 16106 + 1807 + 524 + 668, "covered by ESI (Basic + DA ₹13,897): 3.25% of the gross rounded up = ₹524 (the client's table rounds it down to ₹523); CTC ₹19,105");
ok(c.annual.c!.basic === 144144 && c.annual.c!.da === 22620 && c.annual.gross === 193272, "annual = monthly × 12 (Basic ₹1,44,144, DA ₹22,620, gross ₹1,93,272)");
c = calcSalary(cfg({ amount: 35000 }) as never, "Male")!;
ok(c.monthly.esi === 0 && c.monthly.erESI === 0 && c.monthly.pt === 200 && c.monthly.net === 34800 && c.monthly.c!.gratuity === 1453 && c.monthly.ctc === 36453, "₹35,000: Basic + DA ₹30,200 is over ₹21,000, no ESI; in-hand ₹34,800; gratuity ₹1,453; CTC ₹36,453");
ok(c.warnings.some((w) => /workmen's compensation/.test(w)) && !c.warnings.some((w) => /minimum wage/.test(w)), "it says ESI does not apply and to take workmen's compensation cover");
ok(calcSalary(cfg({ amount: 24338 }) as never, "Male")!.monthly.erESI > 0 && calcSalary(cfg({ amount: 24339 }) as never, "Male")!.monthly.erESI === 0, "ESI stops above ₹24,338 gross (Basic + DA ₹21,000)");
ok(calcSalary(cfg({ amount: 16000 }) as never, "Male")!.warnings.some((w) => /below the skilled minimum wage.*16,106/.test(w)), "₹16,000: warned that Basic + DA is below the minimum wage, and the gross needed");
{ const rows = annexureRows(c).map((r) => r.label);
  ok(eq(rows.slice(1, 7), ["Basic Pay", "Dearness Allowance", "Advance Bonus @ 8.33%", "Leave Wages", "Holiday Wages", "Gross Monthly Wages"]) && rows.includes("Gratuity") && rows[rows.length - 1] === "Total Cost to Company (CTC)", "the letter's annexure has the client's rows, in their order"); }
{ const h = calcSalary({ basis: "inhand", amount: 34800, period: "month", structure: "contract", pf_applicable: false } as never, "Male")!; ok(h.monthly.gross === 35000 && h.exact, "from a net in-hand of ₹34,800 it works back to ₹35,000 gross"); }
{ const d = calcSalary({ basis: "daily", amount: 620, structure: "contract", days_per_month: 26 } as never, "Male")!; ok(d.monthly.gross === 16120 && d.monthly.c!.wage === 13909 && d.monthly.c!.da === 1885 && d.monthly.esi === 121, "₹620 a day: Basic + DA ₹13,909 a month (above the minimum), DA ₹1,885, ESI deducted"); }
ok(calcSalary({ basis: "gross", amount: 35000, period: "month", basic_mode: "fixed", basic_value: 15000 } as never, "Male")!.monthly.c === undefined, "the usual structure is untouched");

// the payroll line
const emp = (salary: Record<string, unknown>, o: Record<string, unknown> = {}) => ({ id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday", salary, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank", ...o }) as unknown as PayEmp;
const SUN = (d: string) => new Date(d + "T00:00:00").getDay() === 0; const att = (from: string, to: string, over: Record<string, DayStatus> = {}) => { const a: Record<string, DayStatus> = {}; for (const d of eachDay(from, to)) a[d] = SUN(d) ? "off" : "present"; return { ...a, ...over }; };
const std: BonusInput = { priorDays: 60, barred: null, catchUp: [] };
const run = (e: PayEmp, m: string, a: Record<string, DayStatus>, b: BonusInput | null = std) => computeLine(e, m, a, [], [], [], [], {}, null, null, b).line!;
const earn = (l: { items: { kind: string; label: string; amount: number }[] }) => Object.fromEntries(l.items.filter((i) => i.kind === "earning").map((i) => [i.label.replace(/ \(.*/, ""), i.amount]));
const S = { basis: "gross", amount: 35000, period: "month", structure: "contract", pf_applicable: false }, OLD = { basis: "gross", amount: 35000, period: "month", basic_mode: "fixed", basic_value: 15000, pf_applicable: false };
const jan = run(emp(S), "2027-01", att("2027-01-01", "2027-01-31")), janOld = run(emp(OLD), "2027-01", att("2027-01-01", "2027-01-31"), null);
ok(eq(earn(jan), { "Basic salary": 28315, "Dearness allowance": 1885, "Advance bonus": 2516, "Leave wages": 1510, "Holiday wages": 774 }) && jan.gross === 35000, "a full month: the slip shows the five rows, ₹35,000 in all");
ok(jan.gross === janOld.gross && jan.pt === janOld.pt && jan.esi_emp === 0 && jan.esi_er === 0 && janOld.esi_emp > 0 && jan.net === 34800, "the same gross and PT as on the usual structure; no ESI (the usual structure had it); net ₹34,800");
ok(eq(jan.snapshot.bonus, [{ wage_month: "2027-01", basic: 30200, paid_days: 31, amount: 2516 }]) && jan.snapshot.structure === "contract" && !jan.items.some((i) => /^Statutory bonus/.test(i.label)), "the bonus is the row inside the pay: recorded for Form C, nothing added on top");
{ const part = run(emp(S), "2027-01", att("2027-01-01", "2027-01-31", { "2027-01-05": "absent", "2027-01-06": "absent" })); const e = earn(part), sum = Object.values(e).reduce((t, x) => t + x, 0);
  ok(part.gross === Math.round((35000 * 29) / 31) && sum === part.gross && e["Dearness allowance"] === Math.round((1885 * 29) / 31), "two days absent: every row scaled to 29 of 31 days, adding up to the pay"); }
{ const p = run(emp({ ...S, pf_applicable: true, pf_cap: true }), "2027-01", att("2027-01-01", "2027-01-31")); ok(p.pf_emp === 1800, "PF (when applicable) is on Basic + DA, capped at ₹15,000: ₹1,800"); }
{ const low = run(emp({ ...S, amount: 16106 }), "2027-01", att("2027-01-01", "2027-01-31")); ok(low.esi_emp === Math.ceil(16106 * 0.0075) && low.items.some((i) => i.label === "ESI (employee)"), "₹16,106: covered by ESI on the gross, the employee's share deducted"); }
// a daily wage
{ const d = run(emp({ basis: "daily", amount: 620, structure: "contract" }), "2027-01", att("2027-01-01", "2027-01-31")); const e = earn(d), days = d.paid_days;
  ok(d.gross === 620 * days && Object.values(e).reduce((t, x) => t + x, 0) === d.gross && e["Dearness allowance"] === Math.round(72.5 * days) && e["Daily wages: basic pay"] + e["Dearness allowance"] === Math.round((620 * days) / CONTRACT_FACTOR), "₹620 a day: the days' wages in the five rows; DA ₹72.50 a day; Basic + DA = wages ÷ 1.15894");
  ok(splitLine({ employee_id: "e", pay_month: "2027-01-01", kind: "daily", paid_days: days, days_in_month: 31, items: d.items })[0].basic === e["Daily wages: basic pay"] + e["Dearness allowance"], "for the bonus records its basic is Basic + DA"); }
// a December bonus still owed from the usual structure is caught up on top; the month's own bonus stays inside
{ const j = emp(OLD, { join_date: "2026-12-17" }); const dec = run(j, "2026-12", att("2026-12-17", "2026-12-31"), { priorDays: 0, barred: null, catchUp: [] });
  const st = bonusInput([{ employee_id: "e", pay_month: "2026-12-01", kind: "salaried", paid_days: dec.paid_days, days_in_month: 31, items: dec.items, snapshot: dec.snapshot as never }], undefined, [], "2027-01");
  const l = run(emp(S, { join_date: "2026-12-17" }), "2027-01", att("2027-01-01", "2027-01-31"), st); const top = l.items.filter((i) => /^Statutory bonus/.test(i.label));
  ok(top.length === 1 && /December 2026/.test(top[0].label) && l.gross === 35000 + top[0].amount && (l.snapshot.bonus as unknown[]).length === 2, "switching in January: December's bonus (not yet paid) comes on top once; January's is the row inside"); }
// the month after: nothing is owed again
{ const st = bonusInput([{ employee_id: "e", pay_month: "2027-01-01", kind: "salaried", paid_days: 31, days_in_month: 31, items: jan.items, snapshot: jan.snapshot as never }], undefined, [], "2027-02");
  const feb = run(emp(S), "2027-02", att("2027-02-01", "2027-02-28"), st); ok(st.catchUp.length === 0 && !feb.items.some((i) => /^Statutory bonus/.test(i.label)) && feb.gross === 35000, "February: nothing owed for January, nothing on top"); }

console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
