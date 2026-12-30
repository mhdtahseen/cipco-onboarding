// Statutory bonus (docs/BONUS.md): 8.33% of the basic earned each month, no cap, for everyone with 30 paid days in the accounting year by the month settled,
// every month they were paid in; a joining month paid as arrears in the next run counts for the month it was earned in. The figures are the live JSL
// payrolls of October and November 2026 (₹18,444 for 10 people, agreed with the user on 30 Dec 2026). From the wages of December 2026 the bonus is on the payroll line, paid with the salary (computeLine, bonusInput). Also the pack's bonus items.
// Run with `npx tsx tests/payroll/bonus.test.ts`, or `npm test`.
import { BONUS_IN_SALARY_FROM, bonusInput, bonusOf, overBonusCeiling, fyStart, proposeBonus, splitLine, type BLine, type BonusInput, type BPast, type BPerson } from "../../src/lib/bonus";
import { computeLine, eachDay, type DayStatus, type PayEmp } from "../../src/lib/payroll";
import { itemStates, type Facts } from "../../src/lib/compliance";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const sal = (id: string, month: string, paid: number, basic: number, hra: number, sp: number, arrears?: { amount: number; days: number }): BLine => ({ employee_id: id, pay_month: `${month}-01`, kind: "salaried", paid_days: paid, days_in_month: 30,
  items: [{ kind: "earning", label: "Basic salary", amount: basic }, { kind: "earning", label: "House rent allowance", amount: hra }, { kind: "earning", label: "Special allowance", amount: sp }, ...(arrears ? [{ kind: "earning", label: `Arrears 25 Oct to 31 Oct (${arrears.days} days)`, amount: arrears.amount }] : []), { kind: "deduction", label: "Professional tax", amount: 200 }] });
const day = (id: string, month: string, days: number, rate: number): BLine => ({ employee_id: id, pay_month: `${month}-01`, kind: "daily", paid_days: days, days_in_month: 31, items: [{ kind: "earning", label: `Daily wages (₹${rate} × ${days} days)`, amount: rate * days }] });
const P = (id: string, x: Partial<BPerson> = {}): BPerson => ({ id, full_name: id, emp_no: null, designation: null, ...x });

ok(bonusOf(15000) === 1250 && bonusOf(14400) === 1200 && bonusOf(8710) === 726 && bonusOf(0) === 0, "8.33% of basic, to the rupee: ₹15,000 → ₹1,250; ₹14,400 → ₹1,200; ₹8,710 → ₹726");
ok(fyStart("2026-11") === "2026-04" && fyStart("2027-02") === "2026-04" && fyStart("2027-04") === "2027-04", "the accounting year starts in April");
// someone who joined 25 Oct,, paid in November's run with 7 days of October as arrears (basic 15,000 of 40,000)
const y = splitLine(sal("Y", "2026-11", 30, 15000, 6000, 19000, { amount: 9032, days: 7 }));
ok(y.length === 2 && y[0].wage_month === "2026-11" && y[0].basic === 15000 && y[1].wage_month === "2026-10" && y[1].paid_days === 7 && y[1].basic === 3387, "joining arrears count for October, at the month's own basic share (₹9,032 × 15/40 = ₹3,387)");

const lines = [day("A", "2026-10", 20, 500), day("A", "2026-11", 24, 600), sal("Y", "2026-11", 30, 15000, 6000, 19000, { amount: 9032, days: 7 }), sal("N", "2026-11", 15, 6250, 2500, 3750),
  day("R", "2026-10", 20, 500), sal("S", "2026-11", 30, 50000, 20000, 30000), day("T", "2026-10", 25, 600), day("T", "2026-11", 20, 600)];
const people = [P("A"), P("Y"), P("N"), P("R"), P("S"), P("T", { exit_type: "terminated", exit_cause: "theft_fraud" })];
const r = proposeBonus(lines, people, [], "2026-11");
const amt = (id: string, m: string) => r.add.find((a) => a.employee_id === id && a.wage_month === m)?.amount;
ok(amt("A", "2026-10") === 833 && amt("A", "2026-11") === 1200, "a daily worker over 30 days: both months, on the whole wage (₹10,000 → ₹833; ₹14,400 → ₹1,200)");
ok(amt("Y", "2026-10") === 282 && amt("Y", "2026-11") === 1250, "37 paid days with the arrears: October ₹282 and November ₹1,250");
ok(!r.add.some((a) => a.employee_id === "N") && r.excluded.some((x) => x.employee_id === "N" && /15 paid days/.test(x.reason)), "15 days in November: not yet (settled in December for both months)");
ok(!r.add.some((a) => a.employee_id === "R"), "20 days and gone: not eligible");
ok(r.excluded.some((x) => x.employee_id === "S" && /over ₹21,000/.test(x.reason)), "basic over ₹21,000 a month: not eligible");
ok(r.excluded.some((x) => x.employee_id === "T" && /misconduct/.test(x.reason)), "dismissed for theft or fraud: not eligible");
// December: the November joiner crosses 30 days. November is a separate payout (added here); December's bonus is on the salary slip, not proposed here
const dec = proposeBonus([...lines, sal("N", "2026-12", 31, 12500, 5000, 7500)], people, r.add.map((a) => ({ employee_id: a.employee_id, wage_month: `${a.wage_month}-01` })), "2026-12");
ok(dec.add.filter((a) => a.employee_id === "N").map((a) => a.wage_month).join() === "2026-11" && !dec.add.some((a) => a.employee_id === "A") && !dec.add.some((a) => a.wage_month >= BONUS_IN_SALARY_FROM), "December: the November joiner's November is added here; nothing for December (it is on the slip); nothing added twice");

// ── the bonus paid with the salary, from the wages of December 2026 ──
{ const emp = (o: Record<string, unknown> = {}) => ({ id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday", salary: { basis: "gross", amount: 35000, period: "month", basic_mode: "fixed", basic_value: 15000 }, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank", ...o }) as unknown as PayEmp;
  const SUN = (d: string) => new Date(d + "T00:00:00").getDay() === 0; const att = (from: string, to: string) => { const a: Record<string, DayStatus> = {}; for (const d of eachDay(from, to)) a[d] = SUN(d) ? "off" : "present"; return a; };
  const run = (e: PayEmp, m: string, a: Record<string, DayStatus>, b: BonusInput | null) => computeLine(e, m, a, [], [], [], [], {}, null, null, b).line!;
  const bon = (l: { items: { kind: string; label: string; amount: number }[] }) => l.items.filter((i) => /^Statutory bonus/.test(i.label));
  const none = run(emp(), "2026-12", att("2026-12-01", "2026-12-31"), null), std: BonusInput = { priorDays: 60, barred: null, catchUp: [] };
  const l = run(emp(), "2026-12", att("2026-12-01", "2026-12-31"), std);
  ok(bon(none).length === 0 && bon(l).length === 1 && bon(l)[0].amount === 1250 && bon(l)[0].kind === "earning" && /December 2026: 8.33% of basic ₹15,000/.test(bon(l)[0].label), "with 30 days behind them: 8.33% of December's basic ₹15,000 = ₹1,250, an earning on the slip");
  ok(l.gross === none.gross + 1250 && l.net === none.net + 1250 - (l.esi_emp - none.esi_emp) && l.pt === none.pt && l.pf_emp === none.pf_emp, "on top of the pay: gross up by the bonus; PT and PF unchanged");
  ok(l.snapshot.esi_wages === Number(none.snapshot.esi_wages) + 1250 && l.esi_emp === Math.ceil(36250 * 0.0075 - 1e-9), "a covered person's ESI wages include the bonus paid with the salary");
  ok(JSON.stringify(l.snapshot.bonus) === JSON.stringify([{ wage_month: "2026-12", basic: 15000, paid_days: 31, amount: 1250 }]), "the line records what it paid (for Form C and the pack)");
  ok(bon(run(emp(), "2026-11", att("2026-11-01", "2026-11-30"), std)).length === 0, "nothing on a November slip: October and November are a separate payout");
  // 30 days: a December joiner (17 Dec, 15 paid days) has none; in January the December bonus is caught up
  const j = emp({ join_date: "2026-12-17" }); const dj = run(j, "2026-12", att("2026-12-17", "2026-12-31"), { priorDays: 0, barred: null, catchUp: [] });
  ok(bon(dj).length === 0 && !dj.snapshot.bonus, "15 paid days so far: no bonus yet");
  const past: BPast[] = [{ employee_id: "e", pay_month: "2026-12-01", kind: "salaried", paid_days: dj.paid_days, days_in_month: 31, items: dj.items, snapshot: dj.snapshot as BPast["snapshot"] }];
  const inJan = bonusInput(past, P("e"), [], "2027-01");
  ok(inJan.priorDays === 15 && inJan.barred === null && inJan.catchUp.length === 1 && inJan.catchUp[0].wage_month === "2026-12", "its standing for January: 15 days behind, December still owed");
  const jj = run(j, "2027-01", att("2027-01-01", "2027-01-31"), inJan);
  ok(bon(jj).length === 2 && /December 2026/.test(bon(jj)[0].label) && bon(jj)[0].amount === bonusOf(inJan.catchUp[0].basic) && bon(jj)[1].amount === 1250, "January, past 30 days: December's bonus caught up and January's own, two lines");
  // once on a line, or added as a separate line, a month is not owed again
  ok(bonusInput([{ ...past[0], snapshot: { bonus: [{ wage_month: "2026-12", basic: 7258, paid_days: 15, amount: 605 }] } }], P("e"), [], "2027-01").catchUp.length === 0 && bonusInput(past, P("e"), [{ employee_id: "e", wage_month: "2026-12-01" }], "2027-01").catchUp.length === 0, "a month already on a slip, or added as a separate bonus line, is not owed again");
  ok(bonusInput([sal("e", "2026-11", 30, 15000, 6000, 14000)], P("e"), [], "2026-12").catchUp.length === 0, "November is never caught up through the salary");
  // barred: dismissed for a listed cause; basic over the ceiling (before, or this month)
  ok(bonusInput(past, P("e", { exit_type: "terminated", exit_cause: "theft_fraud" }), [], "2027-01").barred !== null && bon(run(emp(), "2026-12", att("2026-12-01", "2026-12-31"), { priorDays: 60, barred: "Dismissed", catchUp: [] })).length === 0, "dismissed for theft or fraud: no bonus on the slip");
  ok(/over ₹21,000/.test(bonusInput([sal("e", "2026-11", 30, 50000, 20000, 30000)], P("e"), [], "2026-12").barred ?? "") && bon(run(emp({ salary: { basis: "gross", amount: 100000, period: "month", basic_mode: "pct_gross", basic_value: 50 } }), "2026-12", att("2026-12-01", "2026-12-31"), std)).length === 0, "basic over ₹21,000 a month: no bonus");
  // a daily wage is all basic; a leaver's last days carry it too
  const dw = run(emp({ salary: { basis: "daily", amount: 600 }, left_on: "2026-12-07" }), "2026-12", att("2026-12-01", "2026-12-07"), std);
  ok(bon(dw).length === 1 && bon(dw)[0].amount === bonusOf(dw.items.find((i) => /^Daily wages/.test(i.label))!.amount), "a daily-wage worker who leaves on 7 Dec: 8.33% of the days' wages, with the final pay"); }

// basic of exactly ₹21,000 a month is within the ceiling, whatever part of the month was paid (₹15,581 for 23 of 31 days scales to ₹21,000.48)
ok(!overBonusCeiling(15581, 23, 31) && !overBonusCeiling(21000, 31, 31) && overBonusCeiling(21001, 31, 31) && overBonusCeiling(15600, 23, 31) && !overBonusCeiling(0, 0, 31), "the ceiling test gives back the rupee rounding: ₹21,000 is in, ₹21,001 is out");
{ const r21 = proposeBonus([sal("Z", "2026-11", 23, 15581, 6232, 9348), sal("Z", "2026-10", 31, 21000, 8400, 12600)], [P("Z")], [], "2026-11"); ok(r21.add.filter((a) => a.employee_id === "Z").length === 2 && !r21.excluded.some((x) => x.employee_id === "Z"), "basic ₹21,000 with a part month: due the bonus, not left out as over the ceiling"); }

// the pack: no lines → not applicable; lines unpaid → item 11 missing; paid with proof → both ready
const facts = (x: Partial<Facts>): Facts => ({ months: ["2026-10-01", "2026-11-01"], approved: ["2026-10-01", "2026-11-01"], files: [], ptDeducted: [], ptProof: [], pfProof: [], pfRegistered: false, na: {}, people: 10, left: 0, ...x });
const st = (x: Partial<Facts>, k: "bonus" | "bonus_register") => itemStates(facts(x)).find((i) => i.key === k)!;
ok(st({}, "bonus").state === "na" && st({}, "bonus_register").state === "na", "no bonus lines: both items not applicable (the signed note)");
ok(st({ bonusMonths: ["2026-10-01", "2026-11-01"], bonusOpen: ["Amit (Oct 2026)"] }, "bonus").state === "missing" && st({ bonusMonths: ["2026-10-01"], bonusOpen: ["Amit (Oct 2026)"] }, "bonus_register").state === "ready", "lines not paid yet: item 11 missing, Form C ready");
ok(st({ bonusMonths: ["2026-10-01", "2026-11-01"], bonusOpen: [] }, "bonus").state === "ready", "all paid with proof: ready");
ok(/no bonus for Nov 2026/.test(st({ bonusMonths: ["2026-10-01"], bonusOpen: [] }, "bonus").note), "a month without lines is named");

console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
