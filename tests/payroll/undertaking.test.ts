// The HR undertaking in the client's format (JSL's, src/lib/pdf/compliance.ts: undertakingSpec, undertakingDraft): one per bill naming all its salary months, the client's
// wording word for word, each enclosure marked "Not applicable" where it does not apply that month; and the pack's warning, before
// signing, when the records do not yet show what it certifies (salaries paid by the 7th, ESI paid).
// Run with `npx tsx tests/payroll/undertaking.test.ts`, or `npm test`. Set UNDERTAKING_OUT=<file.pdf> to also write the PDF.
import { writeFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { buildPart, monthView, undertakingPdf, undertakingSpec } from "../../src/lib/pdf/compliance";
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

const daily = (id: string, emp: string, m: string, wage: number): PLine => ({ ...line(id, emp, m, wage), kind: "daily", pt: 0, items: [{ kind: "earning", label: "Daily wages", amount: wage }], snapshot: { name: emp, rate: 600 } } as unknown as PLine);

{ const x = base(); const u = undertakingSpec(x);
  ok(u.title === "Undertaking by contractor" && u.to[0] === "Client Steels Ltd, Kutch", "addressed to the client's establishment");
  ok(u.body.startsWith("This is to certify that as per the agreement with you, we have already made the payment of salary on or before 7th to all our employees deputed at your site during the months of October 2026 and November 2026.") && u.body.includes("We shall wholly liable and responsible") && u.body.endsWith("We will comply with act related to Protection against Human Rights."), "one undertaking for the bill: the client's wording, naming both months");
  ok(u.enclosuresIntro.endsWith("during the months of October 2026 and November 2026.") && u.enclosures.length === 12, "twelve enclosures, as in the client's list");
  ok(u.enclosures[0] === "Attendance Register for the months of October 2026 and November 2026", "the registers name both months");
  ok(u.enclosures[2].endsWith(": Not applicable (not covered under the EPF Act)") && u.enclosures[3].endsWith(": Not applicable (not covered under the EPF Act)"), "PF exempt: PF challan and ECR not applicable");
  ok(u.enclosures[4].endsWith(": Not applicable") && u.enclosures[5].endsWith(": Not applicable"), "nobody covered by ESI in either month: ESI challan and contribution history not applicable");
  ok(!u.enclosures[9].includes("Not applicable") && !u.enclosures[9].includes("only"), "PT deducted in both months: the PT receipt is enclosed");
  ok(["Labour Welfare Fund Receipt: Not applicable", "ER I (Employment Exchange): Not applicable", "The Payment of Leave Encashment and proof: Not applicable"].every((t) => u.enclosures.includes(t)) && u.enclosures[10].includes("no bonus paid"), "Labour Welfare Fund, ER-I and leave encashment not applicable; no bonus paid");
  ok(u.place === "Pune" && u.date === "25-12-2026", "place and the bill's date"); }

{ const one = undertakingSpec(monthView(base(), "2026-11-01"));
  ok(one.body.includes("during the month of November 2026.") && one.enclosures[0] === "Attendance Register for the month of November 2026", "a one-month bill reads exactly as the client wrote it"); }

{ // ESI due in November only, PT in October only
  const x = base({ lines: [line("l1", "a", "2026-10-01", 20000), daily("d1", "w", "2026-11-01", 14400)], payments: [] });
  const u = undertakingSpec(x);
  ok(u.enclosures[4].endsWith(" (November 2026 only)") && u.enclosures[9].endsWith(" (October 2026 only)"), "an enclosure that applies in one month only names that month"); }

{ const x = base({ pfRegistered: true, lines: [daily("d1", "w", "2026-11-01", 14400)], payments: [{ line_id: "d1", amount: 14400, mode: "bank", paid_on: "2026-12-05", reference: "U" }], months: ["2026-11-01"] });
  const u = undertakingSpec(x);
  ok(!u.enclosures[2].includes("Not applicable") && !u.enclosures[4].includes("Not applicable") && u.enclosures[9].endsWith(": Not applicable"), "PF registered and a worker covered by ESI: those enclosed; no PT that month: not applicable"); }

// the warning before signing
{ const x = base({ lines: [daily("d1", "w", "2026-10-01", 10000)], payments: [{ line_id: "d1", amount: 10000, mode: "bank", paid_on: "2026-11-09", reference: "U" }], months: ["2026-10-01"] });
  const st = itemStates(factsOf(x)).find((s) => s.key === "undertaking")!;
  ok(st.state === "missing" && /paid by the 7th for Oct 2026/.test(st.note) && /ESI not yet recorded as paid for Oct 2026/.test(st.note), "salary paid on the 9th and ESI not paid: both said before signing"); }
{ const x = base(); const st = itemStates(factsOf(x)).find((s) => s.key === "undertaking")!;
  ok(st.note === "Add the signed undertaking", "paid by the 7th and no ESI due: no warning"); }

(async () => {
  const pdf = await undertakingPdf(base());
  ok((await PDFDocument.load(pdf)).getPageCount() === 1, "one undertaking for the bill: a single page for two months");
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
