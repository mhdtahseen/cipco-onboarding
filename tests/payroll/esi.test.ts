// ESI (docs/ESI.md): covered when wages under the Code on Social Security (the higher of basic and half of total pay) are ₹21,000 a month or less (user's
// decision 29 Dec 2026); the 4% on the month's full pay, the employee's 0.75% rounded up per person and the employer's 3.25% once on the month's total,
// as the labour consultant files it (30 Dec 2026); the company bears the employee's share. On stored lines, worked out again for payrolls approved before
// the rule (October and November 2026), from their own items; October's pay is taken as the pack shows it (PF left out). The figures are the live JSL
// payrolls and the consultant's ESIC filings. Also the month's total and the pack's ESI item.
// Run with `npx tsx tests/payroll/esi.test.ts`, or `npm test`. Set ESI_OUT=<file.pdf> to also write the statement.
import { writeFileSync } from "node:fs";
import { ESI_BASE, esiBorneBy, esiEmployer, esiOfLine, esiWages, statutoryTotals, type StatLine } from "../../src/lib/payroll";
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
/** a stored salaried line with the month's pay as it was: basic, HRA, special (and arrears), on a monthly salary of `monthly` */
const paidLine = (monthly: number, basic: number, hra: number, special: number, o: { arrears?: number; pf?: number; paid?: number; dim?: number; month?: string } = {}): StatLine => {
  const items = [{ kind: "earning", label: "Basic salary", amount: basic }, { kind: "earning", label: "House rent allowance", amount: hra }, { kind: "earning", label: "Special allowance", amount: special }, ...(o.arrears ? [{ kind: "earning", label: "Arrears 27 Oct to 31 Oct (5 days)", amount: o.arrears }] : []), ...(o.pf ? [{ kind: "deduction", label: "Provident fund (12%)", amount: o.pf }] : [])];
  return { ...base, pf_emp: o.pf ?? 0, kind: "salaried", gross: basic + hra + special + (o.arrears ?? 0), paid_days: o.paid ?? 30, days_in_month: o.dim ?? 30, snapshot: { monthly_gross: monthly }, items, pay_month: o.month ?? null };
};

// the rule
ok(ESI_BASE === "gross" && esiWages(15000, 35000) === 35000 && esiWages(13000, 13000) === 13000, "the 4% is charged on full pay");
ok(esiEmployer(101514) === 3300 && esiEmployer(276981) === 9002 && esiEmployer(0) === 0, "the employer's 3.25% rounded up once on the month: ₹1,01,514 → ₹3,300; ₹2,76,981 → ₹9,002 (the consultant's figures)");

ok(esiBorneBy("2026-10") === "Company" && esiBorneBy("2026-11-01") === "Company" && esiBorneBy("2026-12") === "Employee" && esiBorneBy("2027-01-01") === "Employee", "the company bore the employee's share for October and November 2026; deducted from pay from December");

// daily-wage workers: covered up to ₹21,000 a month (26 days); the 4% on the whole wage
let e = esiOfLine(daily(600, 24, 108));
ok(e.covered && e.wages === 14400 && e.emp === 108 && e.er === 468 && e.total === 576, "₹600 a day, 24 days: ₹14,400, ₹108 + ₹468");
ok(!esiOfLine(daily(1000, 16)).covered, "₹1,000 a day (₹26,000 a month, no allowances): not covered");
ok(esiOfLine(daily(800, 26)).covered && !esiOfLine(daily(810, 26)).covered, "₹800 a day is covered, ₹810 is not (₹21,060 a month)");

// salaried staff on basic ₹15,000: covered up to ₹42,000 (the Code's wages); the 4% on their full pay
e = esiOfLine(salaried(35000, 15000, 29, 30));
ok(e.covered && e.wages === 33833 && e.emp === 254 && Math.abs(e.er - 1099.57) < 0.01, "₹35,000 (basic ₹15,000), 29 of 30 days: wages ₹33,833; ₹254 + ₹1,099.57 (rounded with the month)");
ok(esiOfLine(salaried(40000, 15000, 30, 30)).covered, "₹40,000 with basic ₹15,000: covered");
ok(esiOfLine(salaried(42000, 15000, 30, 30)).covered && !esiOfLine(salaried(42100, 15000, 30, 30)).covered, "₹42,000 is covered (Code wages ₹21,000); ₹42,100 is not");
ok(!esiOfLine(salaried(40000, 22000, 30, 30)).covered, "basic above ₹21,000 is out, whatever the total");
e = esiOfLine(salaried(30200, 15100, 29, 30, [{ label: "Arrears 27 Oct to 31 Oct (5 days)", amount: 4871 }]));
ok(e.covered && e.wages === Math.round(30200 * 29 / 30) + 4871, "arrears paid in the month are part of the pay the 4% is on");

// overtime is pay too
const ot = daily(600, 24, 108); ot.items!.push({ kind: "earning", label: "Overtime: holiday worked (2 Dec)", amount: 1200 });
ok(esiOfLine(ot).wages === 15600, "overtime adds to the wages");

// a line run under the rule carries its own wages; the employer's share is read from them
e = esiOfLine({ ...base, esi_emp: 254, esi_er: 1100, snapshot: { esi_rule: "full-2026-12", esi_wages: 33833 } });
ok(e.covered && e.wages === 33833 && e.emp === 254 && Math.abs(e.er - 1099.57) < 0.01, "a line run under the rule is read from its recorded wages");
ok(!esiOfLine({ ...base, snapshot: { esi_rule: "full-2026-12" } }).covered, "and with no ESI recorded it is not covered");

// October: the pack leaves its PF out, and so does the ESI (as filed)
const barad = paidLine(35000, 8710, 3484, 8129, { pf: 1045, paid: 18, dim: 31, month: "2026-10-01" }), rahul = paidLine(25000, 7573, 3029, 4543, { pf: 909, paid: 18, dim: 31, month: "2026-10-01" });
ok(esiOfLine(barad).wages === 19278 && esiOfLine(rahul).wages === 14236, "October's salaried pay without its PF: ₹19,278 and ₹14,236, as filed");
ok(esiOfLine({ ...barad, pay_month: "2026-11-01" }).wages === 20323 && esiOfLine({ ...barad, pay_month: null }).wages === 20323, "in any other month (or with no month given) the pay is as paid");

// the two missed months, as on the live payroll, against the consultant's ESIC filings
const octD = [daily(500, 16), ...Array.from({ length: 6 }, () => daily(500, 20))];
const novD = [daily(600, 23), ...Array.from({ length: 5 }, () => daily(600, 24)), daily(1000, 16)];
const oct = [...octD, { ...barad, pay_month: null }, { ...rahul, pay_month: null }];
{ const t = statutoryTotals(oct, 0, "2026-10"); ok(t.esiWages === 101514 && t.esiEmp === 762 && t.esiEr === 3300 && t.esi === 4062, "October 2026: wages ₹1,01,514, ₹762 + ₹3,300 = ₹4,062, as filed"); }
const nov = [...novD, paidLine(35000, 15000, 6000, 12833, { paid: 29 }), paidLine(40000, 15000, 6000, 18516), paidLine(40000, 15000, 6000, 12516, { arrears: 15516 }), paidLine(35000, 15000, 6000, 13064), paidLine(12500, 7500, 3000, 2000)];
{ const t = statutoryTotals(nov, 0, "2026-11"); ok(t.esiWages === 254745 && t.esiEmp === 1913 && t.esiEr === 8280 && t.esi === 10193, "November 2026, the people on the filing's rows: wages ₹2,54,745, ₹1,913 + ₹8,280 = ₹10,193"); }
ok(statutoryTotals(novD).esi === 3433, "November's daily-wage workers alone: ₹3,433 (the ₹1,000-a-day worker is not covered)");

// the compliance pack's item
const facts = (o: Partial<Facts>): Facts => ({ months: ["2026-10-01", "2026-11-01"], approved: ["2026-10-01", "2026-11-01"], files: [], ptDeducted: [], ptProof: [], pfProof: [], pfRegistered: false, na: {}, people: 9, left: 0, ...o });
const item = (f: Facts) => itemStates(f).find((s) => s.key === "esi")!;
ok(item(facts({ esiDue: [] })).state === "na", "nobody covered: not applicable");
ok(item(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01"] })).state === "missing", "a covered month without its payment and papers: missing");
ok(item(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01", "2026-11-01"] })).state === "ready", "both remitted with papers: ready");
{ const order = itemStates(facts({})).map((x) => x.key); ok(order.length === 13 && order.indexOf("esi") === order.indexOf("pf") + 1 && order.indexOf("pt") === order.indexOf("esi") + 1, "13 items; ESI after PF and before Professional Tax"); }

(async () => {
  const row = (name: string, days: number, wages: number) => ({ ipNo: "3312345678", empNo: "CIP-EMP-001", name, project: "Site", kind: "Monthly", days, wages, emp: Math.ceil(wages * 0.0075), er: Math.round(wages * 3.25) / 100, total: Math.ceil(wages * 0.0075) + Math.round(wages * 3.25) / 100, borne: "Company" as const, lastDay: "" });
  const rows = [row("Worker One", 29, 33833), row("Worker Two", 30, 40000)]; const t = (k: "wages" | "emp") => rows.reduce((s, r) => s + r[k], 0);
  const m: EsiMonth = { month: "2026-11", rows, wages: t("wages"), emp: t("emp"), er: esiEmployer(t("wages")), total: t("emp") + esiEmployer(t("wages")), payments: [] };
  const pdf = await buildEsiStatementPdf({ projectName: "Site", months: [m], code: "" }, false);
  ok(pdf.length > 3000 && Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-", "the statement PDF is built"); if (process.env.ESI_OUT) writeFileSync(process.env.ESI_OUT, pdf);
  const xl = await buildEsiStatementExcel({ projectName: "Site", months: [m], code: "" });
  ok(xl.length > 3000 && xl.slice(0, 2).toString() === "PK", "the Excel is built");
  console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
