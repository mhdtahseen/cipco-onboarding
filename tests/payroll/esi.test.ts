// ESI (docs/ESI.md): the employer's 3.25% on a stored payroll line (as recorded, or worked out for a covered person on a payroll approved before it was
// recorded), the month's statutory total, and the compliance pack's ESI item. Figures are the live October and November 2026 payrolls.
// Run with `npx tsx tests/payroll/esi.test.ts`, or `npm test`. Set ESI_OUT=<file.pdf> to also write the statement.
import { writeFileSync } from "node:fs";
import { esiEmployerOf, esiWagesOf, statutoryTotals, type StatLine } from "../../src/lib/payroll";
import { itemStates, type Facts } from "../../src/lib/compliance";
import { buildEsiStatementExcel, buildEsiStatementPdf } from "../../src/lib/pdf/esiStatement";
import type { EsiMonth } from "../../src/lib/esiStatement";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const daily = (wage: number, emp: number, er = 0): StatLine => ({ pf_emp: 0, pf_er: 0, pf_admin: 0, esi_emp: emp, esi_er: er, pt: 0, gross: wage, items: [{ kind: "earning", label: `Daily wages (₹600 × ${wage / 600} days)`, amount: wage }] });

ok(esiEmployerOf(daily(14400, 108)) === 468, "₹14,400 of wages: employer's share ₹468 (3.25%)");
ok(esiEmployerOf(daily(13800, 104)) === 449, "₹13,800: ₹448.50 rounds up to ₹449");
ok(esiEmployerOf(daily(10000, 75)) === 325, "₹10,000: ₹325");
ok(esiEmployerOf(daily(14400, 108, 470)) === 470, "a share the payroll recorded is used as it is");
ok(esiEmployerOf(daily(16000, 0)) === 0, "a person who is not covered (no employee's share) has no employer's share");
ok(esiEmployerOf({ pf_emp: 0, pf_er: 0, pf_admin: 0, esi_emp: 75, esi_er: 0, pt: 0, gross: 10000 }) === 325, "without the line's items, the gross is used");
const withOt: StatLine = { pf_emp: 0, pf_er: 0, pf_admin: 0, esi_emp: 117, esi_er: 0, pt: 0, gross: 15600, items: [{ kind: "earning", label: "Daily wages (₹600 × 24 days)", amount: 14400 }, { kind: "earning", label: "Overtime: holiday worked (2 Dec)", amount: 1200 }, { kind: "earning", label: "Site allowance", amount: 500 }] };
ok(esiWagesOf(withOt).wages === 14400 && esiWagesOf(withOt).overtime === 1200 && esiEmployerOf(withOt) === 468 + 39, "overtime counts as wages for ESI; a one-off addition does not");

// the two missed months, as on the live payroll: 7 people at ₹500 a day in October, 6 at ₹600 in November
const oct = [daily(8000, 60), ...Array.from({ length: 6 }, () => daily(10000, 75))].map((l) => ({ ...l, items: [{ kind: "earning", label: "Daily wages", amount: l.gross! }] }));
const nov = [daily(13800, 104), ...Array.from({ length: 5 }, () => daily(14400, 108))];
const to = statutoryTotals(oct), tn = statutoryTotals(nov);
ok(to.esiEmp === 510 && to.esiEr === 2210 && to.esi === 2720, "October 2026: ₹510 + ₹2,210 = ₹2,720");
ok(tn.esiEmp === 644 && tn.esiEr === 2789 && tn.esi === 3433, "November 2026: ₹644 + ₹2,789 = ₹3,433");

// the compliance pack's item
const facts = (o: Partial<Facts>): Facts => ({ months: ["2026-10-01", "2026-11-01"], approved: ["2026-10-01", "2026-11-01"], files: [], ptDeducted: [], ptProof: [], pfProof: [], pfRegistered: false, na: {}, people: 9, left: 0, ...o });
const esi = (f: Facts) => itemStates(f).find((s) => s.key === "esi")!;
ok(esi(facts({ esiDue: [] })).state === "na", "nobody covered in these months: not applicable");
ok(esi(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01"] })).state === "missing" && /Nov 2026/.test(esi(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01"] })).note), "a month due without its payment and challan: missing, and it says which month");
ok(esi(facts({ esiDue: ["2026-10-01", "2026-11-01"], esiProof: ["2026-10-01", "2026-11-01"] })).state === "ready", "both months remitted with their papers: ready");
ok(esi(facts({ esiDue: ["2026-10-01"], na: { esi: "Covered under the client's code" } })).state === "na", "it can be marked not applicable with a reason");
{ const order = itemStates(facts({})).map((x) => x.key); ok(order.length === 13 && order.indexOf("esi") === order.indexOf("pf") + 1 && order.indexOf("pt") === order.indexOf("esi") + 1, "the pack has 13 items; ESI comes after PF and before Professional Tax"); }

(async () => {
  const row = (name: string, days: number, wages: number, ip: string) => ({ ipNo: ip, empNo: "CIP-EMP-001", name, project: "Site", kind: "Daily wage", days, wages, emp: Math.ceil(wages * 0.0075), er: Math.ceil(wages * 0.0325 - 1e-9), total: Math.ceil(wages * 0.0075) + Math.ceil(wages * 0.0325 - 1e-9), borne: "Company" as const, lastDay: "" });
  const rows = [row("Worker One", 23, 13800, "3312345678"), row("Worker Two", 24, 14400, "3312345679")];
  const m: EsiMonth = { month: "2026-11", rows, wages: 28200, emp: 212, er: 917, total: 1129, payments: [{ project: "Site", amount: 1129, paid_on: "2026-12-30", challan_no: "0123456789" }] };
  const pdf = await buildEsiStatementPdf({ projectName: "Site", months: [m], code: "33000123450001099" }, false);
  ok(pdf.length > 3000 && Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-", "the statement PDF is built");
  if (process.env.ESI_OUT) writeFileSync(process.env.ESI_OUT, pdf);
  const xl = await buildEsiStatementExcel({ projectName: "Site", months: [m], code: "" });
  ok(xl.length > 3000 && xl.slice(0, 2).toString() === "PK", "the Excel is built (statement and portal-upload sheets)");
  console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
