// Overtime in payroll (2026-12-overtime.sql settings and decisions; src/lib/payroll.ts pays them): holiday and weekly off worked at 2× in total,
// extended hours at 2× the hourly rate (a day = gross ÷ 30 or the daily rate, an hour = the day ÷ 8), comp-off paying a daily-wage absence, ESI on it.
// Run with `npx tsx tests/payroll/overtime.test.ts`, or `npm test`.
import { computeLine, eachDay, OT_DEFAULT, type DayStatus, type OtInput, type PayEmp } from "../../src/lib/payroll";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const base = { id: "e", full_name: "Test", emp_no: null, designation: null, department: null, gender: "Male", join_date: "2026-10-01", left_on: null, week_off: "Sunday",
  salary: { basis: "inhand", amount: 15000 }, pan: null, uan: null, bank_name: null, account_no: "1", ifsc: "X", upi_id: null, pay_mode: "bank" } as unknown as PayEmp;
const daily = { ...base, salary: { basis: "daily", amount: 800 } } as unknown as PayEmp;
const SUN = (d: string) => new Date(d + "T00:00:00").getDay() === 0;
const att = (over: Record<string, DayStatus> = {}) => { const a: Record<string, DayStatus> = {}; for (const d of eachDay("2026-12-01", "2026-12-31")) if (!SUN(d)) a[d] = "present"; return { ...a, ...over }; };
const ot = (o: Partial<OtInput> = {}): OtInput => ({ policy: OT_DEFAULT, holidays: new Set(), offdayOt: new Set(), hours: {}, ...o });
const items = (l: { items: { label: string; amount: number }[] }) => l.items.filter((i) => i.label.startsWith("Overtime"));

const s0 = computeLine(base, "2026-12", att(), [], [], []).line!;
const gross = s0.snapshot.monthly_gross as number; const day = gross / 30;

// salaried, holiday worked (25 Dec, present): one extra day (2× in total)
const sh = computeLine(base, "2026-12", att(), [], [], [], [], {}, null, ot({ holidays: new Set(["2026-12-25"]) })).line!;
ok(items(sh).length === 1 && items(sh)[0].amount === Math.round(day) && items(sh)[0].label.includes("holiday worked (25 Dec)"), `salaried holiday worked: +1 day (${items(sh)[0]?.amount} = ${Math.round(day)})`);
ok(sh.gross === s0.gross + Math.round(day) && (sh.snapshot.ot as unknown[]).length === 1, "gross goes up by it and the slip keeps the detail");
ok(sh.pf_emp === s0.pf_emp, "no PF on overtime");
// ESI (docs/ESI.md, 30 Dec 2026): the 4% is on full pay, so overtime counts in full; the employee's 0.75% is rounded up once on the month's wages
{ ok(sh.snapshot.esi_wages === s0.snapshot.esi_wages + Math.round(day) && sh.esi_emp === Math.ceil(Number(sh.snapshot.esi_wages) * 0.0075 - 1e-9) && sh.esi_emp > s0.esi_emp, `ESI on all of the overtime (${s0.esi_emp} → ${sh.esi_emp})`);
  ok(sh.items.some((i) => i.label === "ESI (employee)" && i.amount === sh.esi_emp) && sh.net === sh.gross - sh.deductions && sh.er_total === sh.pf_er + sh.pf_admin + sh.esi_er, "from December 2026 the employee's 0.75% is deducted from pay (and is not in the employer's cost)");
  const nov = computeLine(base, "2026-11", att(), [], [], []).line;
  ok(!nov || (!nov.items.some((i) => /^ESI/.test(i.label)) && nov.er_total === nov.pf_er + nov.pf_admin + nov.esi_er + nov.esi_emp), "before December the company bore it: nothing deducted"); }
// holiday pay switched off
const off = computeLine(base, "2026-12", att(), [], [], [], [], {}, null, ot({ policy: { ...OT_DEFAULT, holiday_pay: false }, holidays: new Set(["2026-12-25"]) })).line!;
ok(items(off).length === 0, "holiday pay switched off in the settings: nothing extra");

// weekly off (Sun 13 Dec) worked: only when the Admin decided OT
const wk = att({ "2026-12-13": "present" });
ok(items(computeLine(base, "2026-12", wk, [], [], [], [], {}, null, ot()).line!).length === 0, "weekly off worked, not decided: nothing extra");
const so = computeLine(base, "2026-12", wk, [], [], [], [], {}, null, ot({ offdayOt: new Set(["2026-12-13"]) })).line!;
ok(items(so)[0]?.amount === Math.round(day) && items(so)[0].label.includes("weekly off worked (13 Dec)"), "decided OT: +1 day");

// daily wage: holiday worked → 2× the daily rate in total; half-day → half of the extra
const d0 = computeLine(daily, "2026-12", att(), [], [], []).line!;
const dh = computeLine(daily, "2026-12", att(), [], [], [], [], {}, null, ot({ holidays: new Set(["2026-12-25"]) })).line!;
ok(dh.gross - d0.gross === 800, "daily wage holiday worked: +₹800 (2× in total)");
const dhh = computeLine(daily, "2026-12", att({ "2026-12-25": "half" }), [], [], [], [], {}, null, ot({ holidays: new Set(["2026-12-25"]) })).line!;
ok(items(dhh)[0]?.amount === 400 && items(dhh)[0].label.includes("25 Dec ½"), "a half-day on a holiday: half the extra (₹400)");

// extended hours: 3 h on 17 Dec at 2 × (day ÷ 8)
const eh = computeLine(base, "2026-12", att(), [], [], [], [], {}, null, ot({ hours: { "2026-12-17": 3 } })).line!;
ok(items(eh)[0]?.amount === Math.round((day / 8) * 2 * 3) && items(eh)[0].label === "Overtime: extended hours (3 h)", `salaried +3 h: ₹${items(eh)[0]?.amount}`);
const deh = computeLine(daily, "2026-12", att(), [], [], [], [], {}, null, ot({ hours: { "2026-12-17": 3 } })).line!;
ok(items(deh)[0]?.amount === 600, "daily wage +3 h: 3 × ₹100 × 2 = ₹600");
const nh = computeLine(base, "2026-12", att({ "2026-12-17": "half" }), [], [], [], [], {}, null, ot({ hours: { "2026-12-17": 3 } })).line!;
ok(items(nh).length === 0, "no extended hours on a half-day");

// comp-off pays a daily-wage absence (leave_days covers it)
const da = computeLine(daily, "2026-12", att({ "2026-12-18": "absent" }), [], [], []).line!;
const dc = computeLine(daily, "2026-12", att({ "2026-12-18": "absent" }), [], [], [], [], { "2026-12-18": 1 }).line!;
ok(dc.gross - da.gross === 800, "daily wage: an absence covered by comp-off is paid (₹800)");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
