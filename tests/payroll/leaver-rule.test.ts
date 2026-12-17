// Payroll maths for leaving after the 20th (src/lib/payroll.ts, LEAVER_RULE_FROM): the exit month's run leaves them out, the next run is their
// final pay for last month's days only. Run with `npx tsx tests/payroll/leaver-rule.test.ts`, or `npm test`.
import { computeLine, eachDay, expectedLine, finalRunOf, treatment, type DayStatus, type PayEmp } from "../../src/lib/payroll";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const base = { id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday",
  salary: { basis: "monthly", amount: 31000 }, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank" } as unknown as PayEmp;
const att: Record<string, DayStatus> = {}; for (const d of eachDay("2026-11-01", "2027-01-31")) att[d] = "present";
const late = { ...base, left_on: "2026-12-25" }, early = { ...base, left_on: "2026-12-15" }, old = { ...base, left_on: "2026-11-25" };

ok(finalRunOf("2026-12-25") === "2027-01" && finalRunOf("2026-12-20") === "2026-12" && finalRunOf("2026-11-25") === "2026-11", "final run: after the 20th → next month; on the 20th → same; before Dec 2026 → same");
ok(treatment(late, "2026-12") === "next_run", "left 25 Dec: not in December's run");
ok(treatment(late, "2027-01") === "in_run" && treatment(late, "2027-02") === "left", "in January's run, gone in February");
ok(treatment(early, "2026-12") === "in_run" && treatment(early, "2027-01") === "left", "left 15 Dec: December only");
ok(treatment(old, "2026-12") === "left", "left 25 Nov (before the rule): already paid in November");

const r = computeLine(late, "2027-01", att, [], [], [{ id: "a", instalment: 500, owed: 3000 }]);
ok(!!r.line && r.line.days_in_month === 31 && r.line.paid_days === 25 && r.line.snapshot.window.from === "2026-12-01" && r.line.snapshot.window.to === "2026-12-25", `January run pays 1–25 Dec (${r.line?.paid_days} days)`);
const full = computeLine(base, "2026-12", att, [], [], []);
ok(Math.abs(r.line!.gross - Math.round((full.line!.gross * 25) / 31)) <= 1, `gross = 25/31 of a full December (${r.line!.gross} vs ${full.line!.gross})`);
ok(r.line!.items.some((i) => i.advance_id && i.amount === 3000), "the whole advance is recovered in the final run");
ok(r.line!.snapshot.final_for === "2026-12" && r.flags.some((f) => f.startsWith("final pay")), "flagged as final pay for December");

const jl = { ...base, join_date: "2026-12-22", left_on: "2026-12-28" };
ok(treatment(jl, "2026-12") === "next_run" && treatment(jl, "2027-01") === "in_run", "joined 22 and left 28 Dec: paid in January");
const r2 = computeLine(jl, "2027-01", att, [], [], []);
ok(r2.line!.paid_days === 7 && !r2.line!.snapshot.arrears, `only 22–28 Dec, not counted twice as arrears (${r2.line!.paid_days})`);

const x = expectedLine(late, "2027-01", {}, [], [], [], [], "2026-12-16");
ok(!!x.line && x.window?.from === "2026-12-01" && x.window?.to === "2026-12-25" && x.line.paid_days === 25, `expected for January fills 1–25 Dec (${x.line?.paid_days})`);
const nd = computeLine(late, "2027-01", att, [], [{ id: "n", kind: "no_pay", label: "", amount: 0, days: null, reason: "" }], []);
ok(!!nd.withheld, "a forfeit marker on January withholds the final pay");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
