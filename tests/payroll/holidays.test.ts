// Holidays in payroll (2026-12-holidays.sql; payrollData marks an unmarked holiday that is not the weekly off as "holiday"): paid for salaried staff
// as usual, paid at the daily rate for daily-wage workers, counted on the slip. Run with `npx tsx tests/payroll/holidays.test.ts`, or `npm test`.
import { computeLine, eachDay, type DayStatus, type PayEmp } from "../../src/lib/payroll";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const base = { id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday",
  salary: { basis: "monthly", amount: 31000 }, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank" } as unknown as PayEmp;
const daily = { ...base, salary: { basis: "daily", amount: 800 } } as unknown as PayEmp;
const SUN = (d: string) => new Date(d + "T00:00:00").getDay() === 0;
// December 2026: present every working day, Sundays left to the weekly off
const att = (over: Record<string, DayStatus> = {}) => { const a: Record<string, DayStatus> = {}; for (const d of eachDay("2026-12-01", "2026-12-31")) if (!SUN(d)) a[d] = "present"; return { ...a, ...over }; };

// salaried: a holiday instead of present changes nothing in pay; instead of absent it removes the LOP
const s0 = computeLine(base, "2026-12", att(), [], [], []).line!;
const sH = computeLine(base, "2026-12", att({ "2026-12-25": "holiday" }), [], [], []).line!;
const sA = computeLine(base, "2026-12", att({ "2026-12-25": "absent" }), [], [], []).line!;
ok(sH.gross === s0.gross && sH.lop_days === 0, `salaried: the holiday is a paid day (${sH.gross} = ${s0.gross}, LOP ${sH.lop_days})`);
ok(sA.lop_days === 1 && sA.gross < s0.gross, "salaried: the same day absent would have been LOP");
ok(sH.snapshot.counts.holiday === 1 && sH.snapshot.counts.present === s0.snapshot.counts.present - 1, "the slip counts 1 holiday");

// daily wage: paid the daily rate on a holiday
const d0 = computeLine(daily, "2026-12", att({ "2026-12-25": "absent" }), [], [], []).line!;
const dH = computeLine(daily, "2026-12", att({ "2026-12-25": "holiday" }), [], [], []).line!;
ok(dH.gross - d0.gross === 800, `daily wage: the holiday pays ₹800 (${d0.gross} → ${dH.gross})`);
// worked on the holiday: a normal present day for now (double pay comes with overtime)
const dW = computeLine(daily, "2026-12", att({ "2026-12-25": "present" }), [], [], []).line!;
ok(dW.gross === dH.gross, "daily wage: working on the holiday is paid as a normal day for now");
// a holiday on the weekly off is not marked "holiday" (payrollData leaves the weekly off), so a Sunday stays unpaid for daily wage
const dS = computeLine(daily, "2026-12", att(), [], [], []).line!;
ok(dS.gross === dW.gross, "daily wage: Sundays (weekly off) stay unpaid");
ok(computeLine(daily, "2026-12", att({ "2026-12-25": null }), [], [], []).blockers.length === 1, "an unmarked non-holiday day still blocks the payroll");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
