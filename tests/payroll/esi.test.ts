// ESI under the Code on Social Security (docs/ESI.md; user's decision 29 Dec 2026): covered when wages (the higher of basic and half of total pay) are
// ₹21,000 a month or less; the 4% on those wages; the company bears the employee's share. On stored lines, worked out again for payrolls approved before
// the rule (October and November 2026), from their own items. The figures are the live JSL payrolls. Also the month's total and the pack's ESI item.
// Run with `npx tsx tests/payroll/esi.test.ts`, or `npm test`. Set ESI_OUT=<file.pdf> to also write the statement.
import { writeFileSync } from "node:fs";
import { esiOfLine, esiWages, statutoryTotals, type StatLine } from "../../src/lib/payroll";
import { itemStates, type Facts } from "../../src/lib/compliance";
import { buildEsiStatementExcel, buildEsiStatementPdf } from "../../src/lib/pdf/esiStatement";
import type { EsiMonth } from "../../src/lib/esiStatement";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const base = { pf_emp: 0, pf_er: 0, pf_admin: 0, esi_emp: 0, esi_er: 0, pt: 0 };
const daily = (rate: number, days: number, emp = 0): StatLine => ({ ...base, esi_emp: emp, kind: "daily", gross: rate * days, paid_days: days, days_in_month: 30, snapshot: { rate }, items: [{ kind: "earning", label: `Daily wages (₹${rate} × ${days} days)`, amount: rate * days }] });
const salaried = (monthly: number, basicM: number, paid: number, dim: number, extra: { label: string; amount: number }[] = []): StatLine => {
  const r = paid / dim, b = Math.round(basicM * r), hra = Math.round(basicM * 0.4 * r), sp = Math.round(monthly * r) - b - hra;
  const items = [{ kind: "earning", label: "Basic salary", amount: b }, { kind: "earning", label: "House rent allowance", amount: hra }, { kind: "earning", label: "Special allowance", amount: sp }, ...extra.map((x) => ({ kind: "earning", ...x }))];
  return { ...base, kind: "salaried", gross: items.reduce((t, i) => t + i.amount, 0), paid_days: paid, days_in_month: dim, snapshot: { monthly_gross: monthly }, items };
};

// the rule
ok(esiWages(15000, 35000) === 17500 && esiWages(15000, 25000) === 15000 && esiWages(13000, 13000) === 13000, "ESI wages: the higher of basic and half of total pay; a daily wage is all basic");

// daily-wage workers: covered up to ₹21,000 a month (26 days); the 4% on the whole wage
let e = esiOfLine(daily(600, 24, 108));
ok(e.covered && e.wages === 14400 && e.emp === 108 && e.er === 468 && e.total === 576, "₹600 a day, 24 days: ₹14,400, ₹108 + ₹468");
ok(!esiOfLine(daily(1000, 16)).covered, "₹1,000 a day (₹26,000 a month, no allowances): not covered");
ok(esiOfLine(daily(800, 26)).covered && !esiOfLine(daily(810, 26)).covered, "₹800 a day is covered, ₹810 is not (₹21,060 a month)");

// salaried staff on basic ₹15,000: covered up to ₹42,000; the 4% on half of their pay
e = esiOfLine(salaried(35000, 15000, 29, 30));
ok(e.covered && Math.abs(e.wages - 16916.5) < 1 && e.emp === 127 && e.er === 550, "₹35,000 (basic ₹15,000), 29 of 30 days: wages = half of ₹33,833 = ₹16,916.50; ₹127 + ₹550");
ok(esiOfLine(salaried(40000, 15000, 30, 30)).covered, "₹40,000 with basic ₹15,000: wages ₹20,000, covered");
ok(esiOfLine(salaried(42000, 15000, 30, 30)).covered && !esiOfLine(salaried(42100, 15000, 30, 30)).covered, "₹42,000 is covered (wages ₹21,000); ₹42,100 is not");
ok(!esiOfLine(salaried(40000, 22000, 30, 30)).covered, "basic above ₹21,000 is out, whatever the total");
e = esiOfLine(salaried(30200, 15100, 29, 30, [{ label: "Arrears 27 Oct to 31 Oct (5 days)", amount: 4871 }]));
ok(e.covered && e.wages === Math.round((e.wages) * 100) / 100 && e.wages > 17000, "arrears paid in the month are part of total pay");

// overtime is part of total pay: it adds only where half of the new total is above basic
const ot = daily(600, 24, 108); ot.items!.push({ kind: "earning", label: "Overtime: holiday worked (2 Dec)", amount: 1200 });
ok(esiOfLine(ot).wages === 14400, "a daily wage's overtime under half of its pay adds nothing (the wage is above half of the total)");

// a line run under the rule carries its own figures
ok(esiOfLine({ ...base, esi_emp: 127, esi_er: 550, snapshot: { esi_rule: "code-2026-12", esi_wages: 16916.5 } }).total === 677, "a line run under the rule is read as recorded");
ok(!esiOfLine({ ...base, snapshot: { esi_rule: "code-2026-12" } }).covered, "and with no ESI recorded it is not covered");

// the two missed months, as on the live payroll
const oct = [daily(500, 16), ...Array.from({ length: 6 }, () => daily(500, 20))];
const nov = [daily(600, 23), ...Array.from({ length: 5 }, () => daily(600, 24)), daily(1000, 16)];
ok(statutoryTotals(oct).esi === 2720, "October 2026, daily-wage workers: ₹2,720");
ok(statutoryTotals(nov).esi === 3433, "November 2026, daily-wage workers: ₹3,433 (the ₹1,000-a-day worker is not covered)");

// the compliance pack's item
const facts = (o: Partial<Facts>): Facts => ({ months: ["2026-10-01", "2026-11-01"], approved: ["2026-10-01", "2026-11-01"], files: [], ptDeducted: [], ptProof: [], pfProof: [], pfRegistered: false, na: {}, people: 9, left: 0, ...o });
const item = (f: Facts) => itemStates(f).find((s) => s.key === "esi")!;
ok(item(facts({ esiDue: [] })).state === "na", "nobody covered: not applicable");
ok(item(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01"] })).state === "missing", "a covered month without its payment and papers: missing");
ok(item(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01", "2026-11-01"] })).state === "ready", "both remitted with papers: ready");
{ const order = itemStates(facts({})).map((x) => x.key); ok(order.length === 13 && order.indexOf("esi") === order.indexOf("pf") + 1 && order.indexOf("pt") === order.indexOf("esi") + 1, "13 items; ESI after PF and before Professional Tax"); }

(async () => {
  const row = (name: string, days: number, wages: number) => ({ ipNo: "3312345678", empNo: "CIP-EMP-001", name, project: "Site", kind: "Monthly", days, wages, emp: Math.ceil(wages * 0.0075), er: Math.ceil(wages * 0.0325), total: Math.ceil(wages * 0.0075) + Math.ceil(wages * 0.0325), borne: "Company" as const, lastDay: "" });
  const rows = [row("Worker One", 29, 16916.5), row("Worker Two", 30, 20000)]; const t = (k: "wages" | "emp" | "er" | "total") => rows.reduce((s, r) => s + r[k], 0);
  const m: EsiMonth = { month: "2026-11", rows, wages: t("wages"), emp: t("emp"), er: t("er"), total: t("total"), payments: [] };
  const pdf = await buildEsiStatementPdf({ projectName: "Site", months: [m], code: "" }, false);
  ok(pdf.length > 3000 && Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-", "the statement PDF is built"); if (process.env.ESI_OUT) writeFileSync(process.env.ESI_OUT, pdf);
  const xl = await buildEsiStatementExcel({ projectName: "Site", months: [m], code: "" });
  ok(xl.length > 3000 && xl.slice(0, 2).toString() === "PK", "the Excel is built");
  console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
