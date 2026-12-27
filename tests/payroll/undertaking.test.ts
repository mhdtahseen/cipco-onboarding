// The HR undertaking filled in from a bill's records (src/lib/pdf/compliance.ts: undertakingSpec, undertakingPdf): it states what the records show,
// month by month, and never more: an unpaid wage, an unremitted contribution or an unapproved payroll is said as such.
// Run with `npx tsx tests/payroll/undertaking.test.ts`, or `npm test`. Set UNDERTAKING_OUT=<file.pdf> to also write the PDF.
import { writeFileSync } from "node:fs";
import { buildPart, undertakingPdf, undertakingSpec } from "../../src/lib/pdf/compliance";
import { factsOf, type PackData, type PLine } from "../../src/lib/complianceServer";
import { itemStates } from "../../src/lib/compliance";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };

const person = (id: string, name: string, dob: string | null) => ({ id, full_name: name, dob, emp_no: id, join_date: "2026-10-01" }) as unknown as PackData["people"][number];
const line = (id: string, emp: string, m: string, net: number, o: Partial<PLine> = {}) => ({ id, run_id: `r${m}`, employee_id: emp, kind: "salaried", days_in_month: 30, paid_days: 30, lop_days: 0, gross: net + 200, deductions: 200, net, pf_emp: 0, pf_er: 0, pf_admin: 0, esi_emp: 0, esi_er: 0, pt: 200, er_total: 0, pay_mode: "bank", held: false, items: [], snapshot: { name: emp === "a" ? "Asha Rao" : "Bhim Singh" }, pay_month: m, ...o }) as PLine;
const base = (o: Partial<PackData> = {}): PackData => ({
  invoice: { id: "i", invoice_no: "ABC/26-27/002", bill_no: 1, invoice_date: "2026-12-25", status: "issued", project_id: "p", client_id: "c" },
  project: { id: "p", name: "Plant Site", location: "Kutch" }, client: "Client Steels Ltd",
  pack: { id: "k", invoice_id: "i", project_id: "p", from_month: "2026-10-01", to_month: "2026-11-01", na: {}, complete: false, missing: [], override_reason: null, override_at: null },
  months: ["2026-10-01", "2026-11-01"], windowFrom: "2026-10-01", windowTo: "2026-11-30",
  runs: [{ id: "r2026-10-01", pay_month: "2026-10-01", status: "approved" }, { id: "r2026-11-01", pay_month: "2026-11-01", status: "approved" }],
  lines: [line("l1", "a", "2026-10-01", 20000), line("l2", "b", "2026-10-01", 15000), line("l3", "a", "2026-11-01", 20000), line("l4", "b", "2026-11-01", 15000)],
  people: [person("a", "Asha Rao", "1990-05-01"), person("b", "Bhim Singh", "1985-01-15")], attendance: [], leavers: [], exitOf: {}, advances: [], recoveries: [],
  payments: [{ line_id: "l1", amount: 20000, mode: "bank", paid_on: "2026-11-07", reference: "U1" }, { line_id: "l2", amount: 15000, mode: "bank", paid_on: "2026-11-07", reference: "U2" }, { line_id: "l3", amount: 20000, mode: "bank", paid_on: "2026-12-07", reference: "U3" }, { line_id: "l4", amount: 15000, mode: "bank", paid_on: "2026-12-07", reference: "U4" }],
  statutory: [{ id: "s1", kind: "pt", pay_month: "2026-10-01", amount: 400, paid_on: "2026-11-20", challan_no: "PT123", proof_path: null, files: [] }],
  files: [], pfRegistered: false, onRolls: 12, ptCompanyMonths: [], ...o });

const text = (x: PackData, ref = {}) => { const u = undertakingSpec(x, ref); return [u.intro, ...u.points].join("\n"); };

{ const u = undertakingSpec(base(), { woNo: "PO-1", woDate: "2026-09-01", work: "Erection work" }); const t = [u.intro, ...u.points].join("\n");
  ok(u.meta.some(([k, v]) => k === "Work order" && v.includes("PO-1") && v.includes("01-09-2026")), "the work order and its date are named");
  ok(u.meta.some(([k, v]) => k === "Bill" && v.includes("ABC/26-27/002")) && u.meta.some(([k, v]) => k === "To" && v === "The HR Department, Plant Site"), "the bill is named, and it is addressed to the client as the project names it");
  ok(u.meta.some(([k, v]) => k === "Client" && v === "Plant Site") && u.meta.some(([k, v]) => k === "Establishment" && v === "Client Steels Ltd, Kutch"), "client: the project's name; establishment: the client company's legal name at the project's place");
  ok(/2 workmen were deployed/.test(t) && /above 18 years/.test(t), "two people, all adults: the age line is printed");
  ok(/October 2026: net wages of Rs\. 35,000\.00 were payable to 2 workmen, and Rs\. 35,000\.00 has been paid in full\./.test(t), "October: net payable and paid in full");
  ok(/not covered under the Employees' Provident Funds/.test(t) && /12 on our rolls in November 2026/.test(t), "PF exempt: the exemption is stated with the head count");
  ok(/ESI: no contribution was deducted/.test(t), "no ESI deducted: said so");
  ok(/October 2026: Rs\. 400\.00 remitted on 20-11-2026, challan PT123\./.test(t) && /November 2026: not yet remitted\./.test(t), "PT: October's challan is quoted, November is stated as not yet remitted");
  ok(/No workman left/.test(t), "nobody left"); }

{ const x = base(); x.payments = x.payments.filter((p) => p.line_id !== "l4"); x.lines[3].held = true; const t = text(x);
  ok(/November 2026: net wages of Rs\. 35,000\.00 were payable to 2 workmen, and Rs\. 20,000\.00 has been paid\. Not yet paid: Bhim Singh Rs\. 15,000\.00 \(on hold\)\./.test(t), "an unpaid wage is stated, with the name, and never 'paid in full'"); }

{ const x = base(); x.runs[1].status = "draft"; x.lines = x.lines.filter((l) => l.pay_month !== "2026-11-01"); ok(/November 2026: the payroll is not approved yet\./.test(text(x)), "an unapproved month is stated as such"); }

{ const x = base({ pfRegistered: true }); x.lines.forEach((l) => (l.pf_emp = 1800)); x.statutory.push({ id: "s2", kind: "pf", pay_month: "2026-10-01", amount: 7200, paid_on: "2026-11-14", challan_no: "TRRN9", proof_path: null, files: [] }); const t = text(x);
  ok(/Provident fund contributions[^\n]*October 2026: Rs\. 7,200\.00 remitted on 14-11-2026, challan TRRN9\. November 2026: not yet remitted\./.test(t), "PF registered: the challan is quoted and the missing month is stated"); }

{ const x = base(); x.people.push(person("c", "No Dob", null)); ok(!/above 18 years/.test(text(x)), "a missing date of birth: the age line is left out");
  const y = base(); y.people.push(person("d", "Young One", "2010-01-01")); ok(!/above 18 years/.test(text(y)), "someone under 18 on the register: the age line is left out"); }

{ const x = base(); const e = x.people[1]; x.leavers = [{ employee: e, lastDay: "2026-11-10", reason: "Resigned", exitId: "x", settlement: null, fnf: null, notices: [] }]; ok(/1 workman left in these months\. The full and final settlement of Bhim Singh is not yet recorded as paid\./.test(text(x)), "a leaver whose settlement is not paid is stated");
  x.leavers[0].fnf = { amount: 5000, mode: "bank", paid_on: "2026-11-12", reference: "F1", proof_path: "p" } as any; ok(/The full and final settlement of Bhim Singh has been paid\./.test(text(x)), "a paid settlement is stated"); }

{ const x = base({ months: ["2026-11-01"], windowFrom: "2026-11-01" }); x.lines.forEach((l) => (l.pt = 0)); x.statutory = []; const t = text(x);
  ok(/salary month of November 2026/.test(t) && /Professional tax: none was due/.test(t), "one month, no PT due"); }

(async () => {
  const pdf = await undertakingPdf(base(), { woNo: "PO-1", woDate: "2026-09-01", work: "Erection work" });
  ok(pdf.length > 2000 && Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-", "the PDF is built");
  if (process.env.UNDERTAKING_OUT) writeFileSync(process.env.UNDERTAKING_OUT, pdf);
  // the signed notes of the pack (here: no bonus) are drawn on the same letterhead
  const x = base(); const note = await buildPart(x, itemStates(factsOf(x)), "bonus", { seal: false, read: async () => null, photos: async () => ({}) });
  ok(note.length > 20000 && Buffer.from(note.slice(0, 5)).toString() === "%PDF-", "a signed note of the pack is built on the letterhead (it carries the logo)");
  if (process.env.NOTE_OUT) writeFileSync(process.env.NOTE_OUT, note);
  // item 1 of the pack: with nothing uploaded it carries the filled-in copy (no file is read); with an upload (the client's own format, or the signed copy) that file is used instead
  { let reads = 0; const none = await buildPart(x, itemStates(factsOf(x)), "undertaking", { seal: false, read: async () => { reads++; return null; }, photos: async () => ({}), undertaking: { woNo: "PO-1" } });
    ok(reads === 0 && none.length > 20000, "nothing uploaded: the pack's item 1 is the filled-in undertaking, no file is read");
    const y = base({ files: [{ id: "f", item: "undertaking", month: null, path: "u/signed.pdf", name: "signed.pdf", created_at: "2026-12-27" }] }); const own = await undertakingPdf(base());
    let asked = ""; const withFile = await buildPart(y, itemStates(factsOf(y)), "undertaking", { seal: false, read: async (p) => { asked = p; return own; }, photos: async () => ({}) });
    ok(asked === "u/signed.pdf" && withFile.length > 1000, "a file uploaded for item 1 is the one used (the filled-in copy is not added)"); }
  console.log(`${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
})();
