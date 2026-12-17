// Leave in payroll (2026-12-leave.sql works out how much of each absent / half day leave covers; payroll pays that part).
// Run with `npx tsx tests/payroll/leave.test.ts`, or `npm test`.
import { computeLine, eachDay, type DayStatus, type PayEmp } from "../../src/lib/payroll";
import { leaveEncRow } from "../../src/lib/offboarding";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const base = { id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday",
  salary: { basis: "monthly", amount: 31000 }, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank" } as unknown as PayEmp;
const SUN = (d: string) => new Date(d + "T00:00:00").getDay() === 0;
const att = (over: Record<string, DayStatus> = {}) => { const a: Record<string, DayStatus> = {}; for (const d of eachDay("2026-12-01", "2026-12-31")) if (!SUN(d)) a[d] = "present"; return { ...a, ...over }; };
const two = att({ "2026-12-08": "absent", "2026-12-09": "absent" });

const full = computeLine(base, "2026-12", att(), [], [], []).line!;
const none = computeLine(base, "2026-12", two, [], [], []).line!;
const lv = computeLine(base, "2026-12", two, [], [], [], [], { "2026-12-08": 1, "2026-12-09": 0.5 }, 0).line!;
ok(none.lop_days === 2, "two absences without leave: 2 LOP");
ok(lv.lop_days === 0.5 && lv.paid_days === full.paid_days - 0.5, `with 1.5 leave: L + ½L → 0.5 LOP (paid ${lv.paid_days} of ${full.paid_days})`);
ok(Math.abs(lv.gross - (full.gross - Math.round(full.gross / 31 * 0.5))) <= 1, `gross: half a day less than a full month (${lv.gross} vs ${full.gross})`);
ok(lv.snapshot.counts.leave === 1.5 && lv.snapshot.leave_balance === 0, "the slip shows leave 1.5 and balance 0");

const half = computeLine(base, "2026-12", att({ "2026-12-08": "half" }), [], [], [], [], { "2026-12-08": 0.5 }, 1).line!;
ok(half.lop_days === 0 && half.gross === full.gross, "a half-day with the other half on leave is paid in full");
const over = computeLine(base, "2026-12", att({ "2026-12-08": "half" }), [], [], [], [], { "2026-12-08": 1 }, 1).line!;
ok(over.paid_days === full.paid_days, "leave never pays more than the missing half of a half-day");

const daily = { ...base, salary: { basis: "daily", amount: 800 } } as unknown as PayEmp;
const d0 = computeLine(daily, "2026-12", two, [], [], []).line!;
ok(d0.gross === computeLine(daily, "2026-12", two, [], [], [], [], {}, null).line!.gross && d0.snapshot.leave_balance == null, "daily wage: no leave, nothing changes");

// leave encashment in the F&F: unused days × monthly gross ÷ 30
const enc = leaveEncRow(2.5, 35000);
ok(!!enc && enc.amount === 2917 && enc.tag === "adj" && enc.label.startsWith("Leave encashment (2.5 days × ₹1,166.67"), `encashment: 2.5 days of ₹35,000 → ₹2,917 (${enc?.label})`);
ok(leaveEncRow(0, 35000) === null && leaveEncRow(-1, 35000) === null && leaveEncRow(1, 0) === null, "no line for a zero or negative balance, or no salary");
ok(leaveEncRow(1, 30000)!.label.includes("1 day ×") && leaveEncRow(1, 30000)!.amount === 1000, "1 day of ₹30,000 → ₹1,000");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
