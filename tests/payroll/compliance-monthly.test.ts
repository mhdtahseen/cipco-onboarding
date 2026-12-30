// Every register and statement of the compliance pack is monthly, not combined (src/lib/pdf/compliance.ts monthView, buildPart; 29 Dec 2026): a pack
// covering October and November prints Form IV, Form I, the salary payments, recoveries, attendance and left workmen once for each month, each with
// only that month's people, lines, payments and leavers; the Excel has a sheet per month.
// Run with `npx tsx tests/payroll/compliance-monthly.test.ts`, or `npm test`.
import ExcelJS from "exceljs";
import { PDFDocument } from "pdf-lib";
import { buildPart, monthView } from "../../src/lib/pdf/compliance";
import { registersExcel } from "../../src/lib/complianceExcel";
import { factsOf, type PackData, type PLine } from "../../src/lib/complianceServer";
import { itemStates } from "../../src/lib/compliance";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const person = (id: string, name: string, join: string) => ({ id, full_name: name, dob: "1990-01-01", emp_no: id.toUpperCase(), join_date: join }) as unknown as PackData["people"][number];
const line = (id: string, emp: string, m: string, net: number) => ({ id, run_id: `r${m}`, employee_id: emp, kind: "daily", days_in_month: 30, paid_days: 20, lop_days: 0, gross: net, deductions: 0, net, pf_emp: 0, pf_er: 0, pf_admin: 0, esi_emp: 0, esi_er: 0, pt: 0, er_total: 0, pay_mode: "bank", held: false, items: [{ kind: "earning", label: "Daily wages", amount: net }], snapshot: { name: emp === "a" ? "Asha" : emp === "b" ? "Bhim" : "Chand", rate: 500 }, pay_month: m }) as PLine;
const x: PackData = {
  invoice: { id: "i", invoice_no: "ABC/26-27/002", bill_no: 1, invoice_date: "2026-12-25", status: "issued", project_id: "p", client_id: "c" },
  project: { id: "p", name: "Plant", location: "Kutch" }, client: "Client Ltd",
  pack: { id: "k", invoice_id: "i", project_id: "p", from_month: "2026-10-01", to_month: "2026-11-01", na: {}, complete: false, missing: [], override_reason: null, override_at: null },
  months: ["2026-10-01", "2026-11-01"], windowFrom: "2026-10-01", windowTo: "2026-11-30",
  runs: [{ id: "r2026-10-01", pay_month: "2026-10-01", status: "approved" }, { id: "r2026-11-01", pay_month: "2026-11-01", status: "approved" }],
  // Asha works both months; Bhim only October (left 25 Oct); Chand joins in November
  lines: [line("l1", "a", "2026-10-01", 10000), line("l2", "b", "2026-10-01", 8000), line("l3", "a", "2026-11-01", 12000), line("l4", "c", "2026-11-01", 9000)],
  people: [person("a", "Asha", "2026-10-01"), person("b", "Bhim", "2026-10-01"), person("c", "Chand", "2026-11-03")],
  attendance: [{ employee_id: "a", work_date: "2026-10-05", status: "present" }, { employee_id: "b", work_date: "2026-10-06", status: "present" }, { employee_id: "a", work_date: "2026-11-05", status: "present" }, { employee_id: "c", work_date: "2026-11-06", status: "present" }],
  leavers: [{ employee: person("b", "Bhim", "2026-10-01"), lastDay: "2026-10-25", reason: "Resigned", exitId: "x", settlement: null, fnf: null, notices: [] }], exitOf: { b: { lastDay: "2026-10-25", reason: "Resigned" } },
  // as on the live payroll: advances given and recovered in November only
  advances: [{ id: "v1", employee_id: "a", amount: 7000, given_on: "2026-11-09", instalment: 7000, note: "" }, { id: "v2", employee_id: "c", amount: 1000, given_on: "2026-11-15", instalment: 1000, note: "" }],
  recoveries: [{ advance_id: "v1", amount: 7000, pay_month: "2026-11-01" }, { advance_id: "v2", amount: 1000, pay_month: "2026-11-01" }],
  payments: [{ line_id: "l1", amount: 10000, mode: "bank", paid_on: "2026-11-07", reference: "U1" }, { line_id: "l2", amount: 8000, mode: "bank", paid_on: "2026-11-07", reference: "U2" }, { line_id: "l3", amount: 12000, mode: "bank", paid_on: "2026-12-07", reference: "U3" }, { line_id: "l4", amount: 9000, mode: "bank", paid_on: "2026-12-07", reference: "U4" }],
  statutory: [{ id: "s1", kind: "pt", pay_month: "2026-10-01", amount: 200, paid_on: "2026-10-31", challan_no: "PT1", proof_path: null, files: [] }],
  files: [{ id: "f1", item: "payment_proof", month: "2026-10-01", path: "p1", name: "oct.pdf", created_at: "" }, { id: "f2", item: "undertaking", month: null, path: "u", name: "u.pdf", created_at: "" }],
  pfRegistered: false, onRolls: 3, ptCompanyMonths: [] };

// the month's view
const oct = monthView(x, "2026-10-01"), nov = monthView(x, "2026-11-01");
ok(oct.months.join() === "2026-10-01" && oct.windowTo === "2026-10-31" && nov.windowTo === "2026-11-30", "a month's view covers that month only");
ok(oct.people.map((e) => e.full_name).join() === "Asha,Bhim" && nov.people.map((e) => e.full_name).join() === "Asha,Chand", "October lists Asha and Bhim; November Asha and Chand");
ok(oct.lines.length === 2 && nov.lines.length === 2 && oct.payments.length === 2 && nov.payments.every((p) => ["l3", "l4"].includes(p.line_id)), "each month has its own payroll lines and payments");
ok(oct.leavers.length === 1 && nov.leavers.length === 0 && !!oct.exitOf.b && !!nov.exitOf.b, "Bhim leaves in October's left-workmen list, not November's; his exit stays on the register after it");
ok(oct.advances.length === 0 && oct.recoveries.length === 0 && nov.advances.length === 2 && nov.recoveries.length === 2, "advances given in November are not on October's loans register; they are on November's");
ok(oct.statutory.length === 1 && nov.statutory.length === 0 && oct.files.some((f) => f.item === "payment_proof") && !nov.files.some((f) => f.item === "payment_proof") && nov.files.some((f) => f.item === "undertaking"), "statutory payments and monthly files go with their month; the undertaking (no month) stays");

(async () => {
  const states = itemStates(factsOf(x)); const opts = { seal: false, read: async () => null, photos: async () => ({}) };
  const pages = async (part: Parameters<typeof buildPart>[2], data = x) => (await PDFDocument.load(await buildPart(data, states, part, opts))).getPageCount();
  const one = { ...x, months: ["2026-11-01"], pack: { ...x.pack, from_month: "2026-11-01" } };
  for (const part of ["form4", "form1", "left", "attendance"] as const) {
    const two = await pages(part), single = await pages(part, monthView(one, "2026-11-01"));
    ok(two >= 2 * single && single >= 1, `${part}: one set of pages per month (${two} pages for two months, ${single} for one)`);
  }
  // the loans register is the exception (29 Dec 2026): one page for the bill, a heading per month, a table or a Nil line
  ok(await pages("recoveries") === 1, "loans register: both months on one page (October a Nil line, November its table)");
  ok(await pages("payment_proof") >= 4, "salary payments: each month's summary and payments table, then that month's bank proof");
  { const octRec = await buildPart(oct, itemStates(factsOf(oct)), "recoveries", opts), novRec = await buildPart(nov, itemStates(factsOf(nov)), "recoveries", opts);
    const text = async (b: Uint8Array) => Buffer.from(b).toString("latin1");
    ok((await text(octRec)).length > 0 && (await PDFDocument.load(octRec)).getPageCount() === 1 && (await PDFDocument.load(novRec)).getPageCount() === 1, "each month's loans register is built on its own page"); }
  if (process.env.REC_OUT) (await import("node:fs")).writeFileSync(process.env.REC_OUT, await buildPart(x, states, "recoveries", opts));
  if (process.env.MONTHLY_OUT) (await import("node:fs")).writeFileSync(process.env.MONTHLY_OUT, await buildPart(x, states, "form1", opts));
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load((await registersExcel(x, "both")) as unknown as ArrayBuffer);
  ok(wb.worksheets.map((w) => w.name).join("|") === "Form IV Oct 2026|Form IV Nov 2026|Form I Oct 2026|Form I Nov 2026|Form 14 Oct 2026|Form 14 Nov 2026", "the Excel has a Form IV, a Form I and a Form 14 sheet for each month");
  console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
