// Form No. 14, the attendance register (muster roll) in the client's format, and Form I without the employee code column (docs/COMPLIANCE_PACK.md; the
// templates sent on 31 Dec 2026). The man-days: a half day is half worked and half leave without pay; leave and comp-off are leave with pay; a weekly off
// is a paid holiday for salaried staff only, and not when the run made that person's off days unpaid; the parts add up to the payroll's paid days.
// Run with `npx tsx tests/payroll/form14.test.ts`, or `npm test`.
import { FORM14, form14Spec, form1Spec } from "../../src/lib/pdf/compliance";
import type { PackData } from "../../src/lib/complianceServer";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const M = "2026-12-01";
const P = (id: string, o: Record<string, unknown> = {}) => ({ id, full_name: `Worker ${id}`, father_spouse_name: `Father ${id}`, join_date: "2026-10-01", left_on: null, designation: "Fitter", week_off: "Sunday", salary: { basis: "gross", amount: 30000 }, emp_no: null, ...o });
const att = (id: string, marks: Record<number, string>, meals: number[] = []) => [...Object.entries(marks).map(([dd, status]) => ({ employee_id: id, work_date: `2026-12-${String(dd).padStart(2, "0")}`, status })), ...meals.map((dd) => ({ employee_id: id, work_date: `2026-12-${String(dd).padStart(2, "0")}`, status: null, lunch_vendor_id: "v" }))];
const all = (v: string, skip: number[] = []) => Object.fromEntries(Array.from({ length: 31 }, (_, i) => i + 1).filter((dd) => !skip.includes(dd) && new Date(`2026-12-${String(dd).padStart(2, "0")}T00:00:00Z`).getUTCDay() !== 0).map((dd) => [dd, v]));
const pack = (o: Record<string, unknown>) => ({ months: [M], people: [], attendance: [], holidays: [], leave: {}, lines: [], payments: [], gatePass: {}, client: "Client", project: { name: "Site", location: "" }, ...o }) as unknown as PackData;
const tail = (r: string[]) => { const t = r.slice(-10); return { worked: +t[0], strike: t[1], layoff: t[2], lockout: t[3], lwp: +t[4], lwop: +t[5], notes: t[6], fest: +t[7], wo: +t[8], paid: +t[9] }; };
const day = (r: string[], dd: number) => r[7 + dd - 1];

// the layout
{ const s = form14Spec(pack({ people: [P("a")], attendance: att("a", all("present")) }), M);
  ok(s.cols.length === 7 + 31 + 10 && s.cols[0].h === "1. Sr. No." && /GATEPASS ID/.test(s.cols[1].h) && s.cols[6].h === "11. Period of work" && s.cols[7].h === "1/12/ 2026" && s.cols[s.cols.length - 1].h === "Total man-days paid", "the template's columns: 7 about the worker, a column a date, 10 totals");
  ok(form14Spec(pack({ people: [P("a")], attendance: att("a", all("present")) }), M, true).cols[37].h === "31/12/2026" && /FORM NO\. 14/.test(FORM14.title) && /Rule 29\(1\)\(b\)/.test(FORM14.rule), "Excel writes the dates as the template does; the title and rule are the form's");
  const r = s.rows[0], t = tail(r);
  ok(r[0] === "1" && r[1] === "1" && r[2] === "Worker a" && r[3] === "Father a" && r[4] === "01-10-2026" && r[5] === "Fitter" && r[6] === "01-12-2026 to 31-12-2026", "serial, register serial (no gate pass on record), name, father, appointment, occupation, period");
  ok(t.worked === 27 && t.wo === 4 && t.lwop === 0 && t.fest === 0 && t.paid === 31 && t.strike === "0" && t.layoff === "0" && t.lockout === "0" && day(r, 6) === "WO" && day(r, 7) === "P", "a salaried month: 27 worked + 4 paid weekly offs = 31 paid; strike, lay-off, lockout nil"); }
ok(form14Spec(pack({ people: [P("a")], attendance: att("a", all("present")), clientCodes: { a: "CIPCO017" } }), M).rows[0][1] === "CIPCO017", "column 2 is the gate pass ID: the client's employee code");
ok(form14Spec(pack({ people: [P("a")], attendance: att("a", all("present")), clientCodes: { a: "CIPCO017" }, gatePass: { a: "GP-1042" } }), M).rows[0][1] === "GP-1042" && form14Spec(pack({ people: [P("a")], attendance: att("a", all("present")), clientCodes: {} }), M).rows[0][1] === "1", "a gate pass number recorded on the gate pass screen comes first; with neither, the register serial");
// marks: half, absent, leave, comp-off, a holiday
{ const marks = { ...all("present"), 2: "half", 3: "absent", 4: "absent", 5: "absent", 8: "absent", 9: "holiday" };
  const s = form14Spec(pack({ people: [P("a")], attendance: att("a", marks), leave: { "a|2026-12-04": 1, "a|2026-12-05": -1, "a|2026-12-08": 0.5 }, holidays: ["2026-12-25"] }), M); const r = s.rows[0], t = tail(r);
  ok(day(r, 2) === "½" && day(r, 3) === "A" && day(r, 4) === "L" && day(r, 5) === "CO" && day(r, 8) === "½L" && day(r, 9) === "H", "the marks: ½, A, L, CO, ½L, H");
  ok(t.worked === 27 - 6 + 0.5 && t.lwp === 2.5 && t.lwop === 0.5 + 1 + 0.5 && t.fest === 1 && t.paid === t.worked + t.lwp + t.fest + t.wo, "half day: ½ worked, ½ without pay; leave and comp-off with pay; the holiday counted; the parts add up");
  const u = form14Spec(pack({ people: [P("a")], attendance: att("a", all("present", [25])), holidays: ["2026-12-25"] }), M).rows[0]; ok(day(u, 25) === "H" && tail(u).fest === 1, "a listed holiday with no mark is H"); }
// a daily wage: the weekly off is not paid
{ const t = tail(form14Spec(pack({ people: [P("d", { salary: { basis: "daily", amount: 600 } })], attendance: att("d", all("present")) }), M).rows[0]); ok(t.worked === 27 && t.wo === 0 && t.paid === 27, "daily wage: 27 worked, no paid weekly off, 27 paid"); }
// the payroll's paid days; off days made unpaid on the run
{ const line = (o: Record<string, unknown>) => ({ id: "l", employee_id: "a", pay_month: M, kind: "salaried", paid_days: 23, days_in_month: 31, items: [], snapshot: {}, ...o });
  const marks = { ...all("present", [3, 4, 10, 11]), 3: "off", 4: "off", 10: "absent", 11: "absent" };
  const t = tail(form14Spec(pack({ people: [P("a")], attendance: att("a", marks), lines: [line({ snapshot: { off_as_lop: true } })] }), M).rows[0]);
  ok(t.wo === 0 && t.worked === 23 && t.paid === 23 && t.worked + t.lwp + t.fest + t.wo === t.paid, "off days made unpaid on the run are not paid weekly holidays; the total is the payroll's paid days");
  ok(tail(form14Spec(pack({ people: [P("a")], attendance: att("a", marks), lines: [line({ paid_days: 29 })] }), M).rows[0]).wo === 6, "otherwise marked offs and Sundays are paid weekly holidays"); }
// a joiner with meals before joining, and a leaver
{ const s = form14Spec(pack({ people: [P("j", { join_date: "2026-12-11" }), P("l", { left_on: "2026-12-07" })], attendance: [...att("j", all("present", [1, 2, 3, 4, 5, 7, 8, 9, 10]), [9, 10]), ...att("l", all("present", Array.from({ length: 24 }, (_, i) => i + 8)))] }), M);
  const j = s.rows[0], l = s.rows[1];
  ok(day(j, 8) === "–" && day(j, 9) === "M" && day(j, 11) === "P" && /Joined 11-12-2026; Meals only: 2 days/.test(tail(j).notes) && j[6] === "11-12-2026 to 31-12-2026", "a joiner: – before joining, M for meals only, the remark and the period");
  ok(day(l, 8) === "–" && /Left 07-12-2026/.test(tail(l).notes) && l[6] === "01-12-2026 to 07-12-2026" && tail(l).worked === 6 && l[0] === "2" && l[1] === "2", "a leaver: – after the last day, the remark and the period"); }
// Form I: the client's template has no employee code column, and its own numbering
{ const x = pack({ people: [P("a")], lines: [{ id: "l", employee_id: "a", pay_month: M, kind: "salaried", paid_days: 31, days_in_month: 31, gross: 30000, deductions: 200, net: 29800, items: [{ kind: "earning", label: "Basic salary", amount: 15000 }, { kind: "earning", label: "Statutory bonus (advance), December 2026: 8.33% of basic ₹15,000", amount: 1250 }], snapshot: { name: "Worker a", designation: "Fitter" } }] });
  const s = form1Spec(x); const hs = s.cols.map((c) => c.h);
  ok(s.cols.length === 21 && !hs.includes("Employee Code") && hs[1] === "Name of the Employee" && s.rows[0].length === 21 && s.rows[0][1] === "Worker a", "Form I: 21 columns, no employee code; the name follows the serial");
  ok(s.cols.map((c) => c.no).join() === "1,2,3,4,5,6,7,8,9,10,,,,13,14,15,16,17,18,19,20" && hs[10] === "Advance Bonus" && s.rows[0][10] === "1,250.00", "numbered as the template: 1 to 10, the three unnumbered wage columns, then 13 to 20; Advance Bonus from the slip"); }
// Form I, Advance Bonus: the separate bonus payout (October and November 2026) is shown for the wages it is for, so the column agrees with Form C
{ const ln = (id: string, m: string, extra: { kind: string; label: string; amount: number }[] = []) => ({ id: id + m, employee_id: id, pay_month: m, kind: "salaried", paid_days: 30, days_in_month: 30, gross: 30000, deductions: 0, net: 30000, items: [{ kind: "earning", label: "Basic salary", amount: 15000 }, ...extra], snapshot: { name: `Worker ${id}` } });
  const b = (id: string, wm: string, amount: number, o: Record<string, unknown> = {}) => ({ employee_id: id, wage_month: wm, amount, ...o });
  const x = pack({ months: ["2026-10-01", "2026-11-01", "2026-12-01"], people: [P("a"), P("n")],
    lines: [ln("a", "2026-10-01"), ln("a", "2026-11-01"), ln("n", "2026-11-01"), ln("a", "2026-12-01", [{ kind: "earning", label: "Statutory bonus (advance), December 2026: 8.33% of basic ₹15,000", amount: 1250 }])],
    bonus: [b("a", "2026-10", 1250), b("a", "2026-11", 1250), b("n", "2026-10", 300), b("n", "2026-11", 1250), b("a", "2026-12", 1250, { with_salary: "2026-12" })] });
  const col = (m: string) => { const v = { ...x, months: [m], linesAll: x.lines, bonusAll: x.bonus, lines: x.lines.filter((l) => l.pay_month === m), bonus: (x.bonus || []).filter((q) => `${q.wage_month}-01` === m) } as PackData; return Object.fromEntries(form1Spec(v).rows.map((r) => [r[1], r[10]])); };
  ok(col("2026-10-01")["Worker a"] === "1,250.00" && col("2026-11-01")["Worker a"] === "1,250.00", "October and November: the separate bonus for the month's wages is in Advance Bonus");
  ok(col("2026-11-01")["Worker n"] === "1,550.00", "a joiner whose October days were paid in November: both months' bonus on the November line (no October line of their own)");
  ok(col("2026-12-01")["Worker a"] === "1,250.00", "December: the bonus on the slip, not counted twice");
  const whole = form1Spec(x).rows.reduce((t, r) => t + Number(String(r[10]).replace(/,/g, "")), 0); ok(whole === 5300 && whole === (x.bonus || []).reduce((t, q) => t + q.amount, 0), "over the pack the column adds up to the bonus register (₹5,300)"); }

console.log(`\n${pass} passed, ${fail} failed`); if (fail) process.exit(1);
