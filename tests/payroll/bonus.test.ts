// Statutory bonus (docs/BONUS.md): 8.33% of the basic earned each month, no cap, for everyone with 30 paid days in the accounting year by the month settled,
// every month they were paid in; a joining month paid as arrears in the next run counts for the month it was earned in. The figures are the live JSL
// payrolls of October and November 2026 (₹18,444 for 10 people, agreed with the user on 30 Dec 2026). Also the pack's bonus items.
// Run with `npx tsx tests/payroll/bonus.test.ts`, or `npm test`.
import { bonusOf, fyStart, proposeBonus, splitLine, type BLine, type BPerson } from "../../src/lib/bonus";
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
// December: the November joiner crosses 30 days and is settled for November too; the lines already added are not proposed again
const dec = proposeBonus([...lines, sal("N", "2026-12", 31, 12500, 5000, 7500)], people, r.add.map((a) => ({ employee_id: a.employee_id, wage_month: `${a.wage_month}-01` })), "2026-12");
ok(dec.add.filter((a) => a.employee_id === "N").map((a) => a.wage_month).join() === "2026-11,2026-12" && !dec.add.some((a) => a.employee_id === "A"), "December: the November joiner gets November and December; nothing added twice");

// the pack: no lines → not applicable; lines unpaid → item 11 missing; paid with proof → both ready
const facts = (x: Partial<Facts>): Facts => ({ months: ["2026-10-01", "2026-11-01"], approved: ["2026-10-01", "2026-11-01"], files: [], ptDeducted: [], ptProof: [], pfProof: [], pfRegistered: false, na: {}, people: 10, left: 0, ...x });
const st = (x: Partial<Facts>, k: "bonus" | "bonus_register") => itemStates(facts(x)).find((i) => i.key === k)!;
ok(st({}, "bonus").state === "na" && st({}, "bonus_register").state === "na", "no bonus lines: both items not applicable (the signed note)");
ok(st({ bonusMonths: ["2026-10-01", "2026-11-01"], bonusOpen: ["Amit (Oct 2026)"] }, "bonus").state === "missing" && st({ bonusMonths: ["2026-10-01"], bonusOpen: ["Amit (Oct 2026)"] }, "bonus_register").state === "ready", "lines not paid yet: item 11 missing, Form C ready");
ok(st({ bonusMonths: ["2026-10-01", "2026-11-01"], bonusOpen: [] }, "bonus").state === "ready", "all paid with proof: ready");
ok(/no bonus for Nov 2026/.test(st({ bonusMonths: ["2026-10-01"], bonusOpen: [] }, "bonus").note), "a month without lines is named");

console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
