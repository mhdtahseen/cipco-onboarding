// On-call people in payroll (2026-12-on-call.sql; src/lib/payroll.ts): in the run of every month they worked in (no 20th rule), paid only for the
// days marked present inside a visit, weekly offs and holidays unpaid, no leave, overtime only where the Admin decided it, visit pay already
// handed over deducted, and the expected salary. Run with `npx tsx tests/payroll/on-call.test.ts`, or `npm test`.
import { computeLine, eachDay, expectedLine, OT_DEFAULT, treatment, visitDays, type DayStatus, type OtInput, type PayEmp } from "../../src/lib/payroll";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const reg = { id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday",
  salary: { basis: "inhand", amount: 15000 }, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank" } as unknown as PayEmp;
const oc = (visits: [string, string | null][], more: Partial<PayEmp> = {}) => ({ ...reg, engagement: "on_call", visits: visits.map(([from_date, to_date], i) => ({ id: `v${i}`, from_date, to_date })), ...more }) as PayEmp;
const SUN = (d: string) => new Date(d + "T00:00:00").getDay() === 0;
const present = (from: string, to: string, over: Record<string, DayStatus> = {}) => { const a: Record<string, DayStatus> = {}; for (const d of eachDay(from, to)) if (!SUN(d)) a[d] = "present"; return { ...a, ...over }; };
const ot = (o: Partial<OtInput> = {}): OtInput => ({ policy: OT_DEFAULT, holidays: new Set(), offdayOt: new Set(), hours: {}, ...o });
const full = computeLine(reg, "2026-12", present("2026-12-01", "2026-12-31"), [], [], []).line!;
const G = full.snapshot.monthly_gross as number;

// who is in which run
const two = oc([["2026-12-03", "2026-12-12"], ["2026-12-24", "2027-01-05"]]);
ok(treatment(two, "2026-12") === "in_run" && treatment(two, "2027-01") === "in_run", "in the run of each month they worked in, though they came after the 20th");
ok(treatment(two, "2026-11") === "off_site" && treatment(two, "2027-02") === "off_site", "not in a month with no visit day");
ok(visitDays(two, "2026-12-01", "2026-12-31").length === 10 + 8 && visitDays(oc([["2026-12-28", null]]), "2026-12-01", "2026-12-31").length === 4, "visit days in December: 3–12 and 24–31; an open visit runs to the month end");

// 3–12 Dec, present on every day but the Sunday (6 Dec): 9 days paid out of 31
const v = oc([["2026-12-03", "2026-12-12"]]);
const l = computeLine(v, "2026-12", present("2026-12-03", "2026-12-12"), [], [], []).line!;
ok(l.paid_days === 9 && l.lop_days === 1 && l.gross === Math.round(G * 9 / 31), `9 days paid, the Sunday unpaid: gross ${l.gross} = ${Math.round(G * 9 / 31)}`);
ok((l.snapshot.window as { from: string; to: string }).from === "2026-12-03" && (l.snapshot.window as { to: string }).to === "2026-12-12" && !!l.snapshot.on_call, "the slip's window is the visit");
const r0 = computeLine(v, "2026-12", present("2026-12-03", "2026-12-12"), [], [], []);
ok(r0.blockers.length === 0 && r0.flags.some((f) => f.startsWith("on call: 10 visit days, 9 worked")) && !r0.flags.includes("joined this month"), "nothing outside the visit counts as unmarked; flagged as on call");
// a regular person joining on the 3rd is paid for the Sundays too
const rj = computeLine({ ...reg, join_date: "2026-12-03", left_on: "2026-12-12" } as PayEmp, "2026-12", present("2026-12-03", "2026-12-12"), [], [], []).line!;
ok(rj.paid_days === 10, "(a Regular person over the same days is paid the Sunday: 10 days)");
// days not marked inside the visit hold the payroll; an absent day is unpaid
ok(computeLine(v, "2026-12", present("2026-12-03", "2026-12-10"), [], [], []).blockers.some((b) => b.includes("2 days not marked")), "days not marked inside the visit block the run");
ok(computeLine(v, "2026-12", present("2026-12-03", "2026-12-12", { "2026-12-08": "absent" }), [], [], [], [], { "2026-12-08": 1 }, 5).line!.paid_days === 8, "an absent day is unpaid: no leave covers it");
// a holiday inside the visit, not worked, is unpaid; worked, it is one normal day, and overtime only if the Admin said so
const hol = oc([["2026-12-22", "2026-12-26"]]);
const notWorked = computeLine(hol, "2026-12", present("2026-12-22", "2026-12-26", { "2026-12-25": "holiday" }), [], [], [], [], {}, null, ot({ holidays: new Set(["2026-12-25"]) })).line!;
ok(notWorked.paid_days === 4 && !notWorked.items.some((i) => i.label.startsWith("Overtime")), "a holiday not worked is unpaid");
const worked = computeLine(hol, "2026-12", present("2026-12-22", "2026-12-26"), [], [], [], [], {}, null, ot({ holidays: new Set(["2026-12-25"]) })).line!;
ok(worked.paid_days === 5 && !worked.items.some((i) => i.label.startsWith("Overtime")), "a holiday worked is one normal day, with no automatic double pay");
const asOt = computeLine(hol, "2026-12", present("2026-12-22", "2026-12-26"), [], [], [], [], {}, null, ot({ holidays: new Set(["2026-12-25"]), offdayOt: new Set(["2026-12-25"]) })).line!;
ok(asOt.items.some((i) => i.label.includes("holiday worked (25 Dec)") && i.amount === Math.round(G / 30)), "the Admin makes it overtime: one extra day");
const sunOt = computeLine(v, "2026-12", present("2026-12-03", "2026-12-12", { "2026-12-06": "present" }), [], [], [], [], {}, null, ot({ offdayOt: new Set(["2026-12-06"]) })).line!;
ok(sunOt.paid_days === 10 && sunOt.items.some((i) => i.label.includes("weekly off worked (6 Dec)")), "a Sunday worked: a normal day, plus overtime when decided");
// daily wage
const dl = computeLine(oc([["2026-12-03", "2026-12-12"]], { salary: { basis: "daily", amount: 800 } } as Partial<PayEmp>), "2026-12", present("2026-12-03", "2026-12-12"), [], [], []).line!;
ok(dl.kind === "daily" && dl.gross === 800 * 9, "daily wage: 9 days × ₹800");
// a visit across two months: each month pays its own days
const x = oc([["2026-12-28", "2027-01-04"]]); const a2 = present("2026-12-28", "2027-01-04");
ok(computeLine(x, "2026-12", a2, [], [], []).line!.paid_days === 4 && computeLine(x, "2027-01", a2, [], [], []).line!.paid_days === 3, "28 Dec to 4 Jan: 4 days in December's run, 3 in January's (the Sunday unpaid)");

// advances: the whole amount comes back when no visit carries on; an instalment when one does
const adv = [{ id: "a", instalment: 500, owed: 3000 }];
ok(computeLine(v, "2026-12", present("2026-12-03", "2026-12-12"), [], [], adv).line!.items.some((i) => i.label.startsWith("Advance recovery") && i.amount === 3000), "the whole advance is recovered when the visit has ended");
ok(computeLine(oc([["2026-12-03", null]]), "2026-12", present("2026-12-03", "2026-12-31"), [], [], adv).line!.items.some((i) => i.label.startsWith("Advance recovery") && i.amount === 500), "an instalment while the visit carries on");

// pay handed over at the end of the visit
const paid = { ...v, visitPaid: [{ visit_id: "v0", amount: l.net, paid_on: "2026-12-12", from_date: "2026-12-03", to_date: "2026-12-12" }] } as PayEmp;
const pl = computeLine(paid, "2026-12", present("2026-12-03", "2026-12-12"), [], [], []);
ok(pl.line!.net === 0 && pl.line!.gross === l.gross && pl.line!.pf_emp === l.pf_emp && pl.line!.items.some((i) => i.kind === "deduction" && i.label === "Paid at the end of the visit (3 Dec to 12 Dec) on 12 Dec"), "paid at the end of the visit: same gross and PF for the registers, nothing left to pay");
const over = computeLine(paid, "2026-12", present("2026-12-03", "2026-12-12", { "2026-12-11": "absent" }), [], [], []);
ok(over.line!.net < 0 && over.warnings.some((w) => w.includes("more was paid at the end of the visit")), "attendance corrected afterwards: the difference is shown, with a warning");

// expected salary: an open visit is taken to the month end, weekly offs unpaid
const open = oc([["2026-12-15", null]]);
const ex = expectedLine(open, "2026-12", present("2026-12-15", "2026-12-18"), [], [], [], [], "2026-12-18");
ok(ex.line!.paid_days === 15 && ex.marked === 4 && ex.assumedAhead === 11 && ex.window!.to === "2026-12-31", `expected: 15 working days from 15 Dec to the month end (${ex.line!.paid_days})`);
ok(expectedLine(oc([["2026-11-01", "2026-11-10"]]), "2026-12", {}, [], [], [], [], "2026-12-18").line === undefined, "off site all month: nothing expected");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
