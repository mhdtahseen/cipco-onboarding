import ExcelJS from "exceljs";
import { PDFDocument, rgb } from "pdf-lib";
import { COMPANY } from "../company";
import { fmtDateDMY } from "../format";
import type { BonusRow, PayTo } from "../bonusStatement";
import { drawStamp, embedFonts, newDoc, type Fonts } from "./common";
import { table, type Cell } from "./compliance";

// The statutory bonus papers (docs/BONUS.md):
//   * Form C, the bonus register, one per wage month (the Payment of Bonus Rules' columns; the advance paid month by month)
//   * the bonus payments of a month with their date and UTR (compliance pack item 11, before the proofs)
//   * the payment statement: how much to transfer to whom, with the account on file (to make the transfers; not for the client)
const A4L: [number, number] = [841.89, 595.28], A4P: [number, number] = [595.28, 841.89];
const amt = (x: number) => (x ? x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "–");
const mname = (m: string) => new Date(m.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const d = (iso: string | null) => (iso ? fmtDateDMY(iso, "-") : "");
const MODE: Record<string, string> = { bank: "Bank transfer", upi: "UPI", cheque: "Cheque", cash: "Cash" };
const fyOf = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); const s = mo >= 4 ? y : y - 1; return `${s}-${String((s + 1) % 100).padStart(2, "0")}`; };
const fyEnd = (m: string) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); return `31-03-${mo >= 4 ? y + 1 : y}`; };
/** Whether they were 15 or older at the start of the accounting year */
const over15 = (dob: string | null, m: string) => { if (!dob) return "Yes"; const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)); const start = `${mo >= 4 ? y : y - 1}-04-01`; const b = new Date(dob + "T00:00:00"); const s = new Date(start + "T00:00:00"); return s.getFullYear() - b.getFullYear() - (s < new Date(s.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0) >= 15 ? "Yes" : "No"; };
export type BonusInput = { projectName: string | null; establishment?: string | null; rows: BonusRow[] };
const meta = (x: BonusInput, m?: string): [string, string][] => [["Employer", COMPANY.name], ...(x.establishment ? [["Establishment", x.establishment] as [string, string]] : []), ["Project", x.projectName ?? "All projects"], ...(m ? [["Wage month", mname(m)] as [string, string], ["Accounting year", `${fyOf(m)} (ending ${fyEnd(m)})`] as [string, string]] : [])];
const monthsOf = (rows: BonusRow[]) => [...new Set(rows.map((r) => r.wage_month))].sort();

async function sign(doc: PDFDocument, f: Fonts, at: { page: import("pdf-lib").PDFPage; y: number }, seal: boolean) {
  let { page, y } = at; const M = 40;
  if (y < 150) { page = doc.addPage(A4P); y = A4P[1] - 60; } const H = page.getHeight();
  page.drawText(`For ${COMPANY.name}`, { x: M, y: y - 30, size: 9.5, font: f.bold, color: rgb(0.1, 0.1, 0.12) });
  if (seal) await drawStamp(doc, page, { x: M, top: H - (y - 38), signW: 90, sealW: 62 });
  page.drawText(COMPANY.signatoryLabel, { x: M, y: y - 118, size: 9, font: f.reg, color: rgb(0.4, 0.42, 0.48) });
}

/** Form C for each wage month of the rows */
export async function formCPages(doc: PDFDocument, f: Fonts, x: BonusInput, seal = true) {
  for (const m of monthsOf(x.rows)) {
    const rs = x.rows.filter((r) => r.wage_month === m); const tot = rs.reduce((s, r) => s + r.amount, 0), totB = rs.reduce((s, r) => s + r.basic, 0), paid = rs.filter((r) => r.paid_on).reduce((s, r) => s + r.amount, 0);
    const rows: Cell[][] = [...rs.map((r, i) => [String(i + 1), r.emp_no, r.name, r.father || "—", over15(r.dob, m), r.designation || "—", String(r.paid_days), amt(r.basic), amt(r.amount), "–", "–", "–", "–", "–", amt(r.amount), r.paid_on ? amt(r.amount) : "Not paid yet", d(r.paid_on), ""]),
      ["", "", "Total", "", "", "", "", amt(totB), amt(tot), "", "", "", "", "", amt(tot), amt(paid), "", ""]];
    const end = await table(doc, f, { size: A4L, title: "FORM C · BONUS PAID TO EMPLOYEES", sub: `Statutory bonus paid in advance for the wages of ${mname(m)} · accounting year ${fyOf(m)}`, meta: meta(x, m), numbers: true, font: 6.6, minRowH: 20,
      cols: [{ h: "Sl no", w: 1.6, align: "center" }, { h: "Emp no.", w: 3.6 }, { h: "Name of the employee", w: 7 }, { h: "Father's / husband's name", w: 6 }, { h: "15 years of age at the start of the year", w: 3.4, align: "center" }, { h: "Designation", w: 4.6 },
        { h: "Days worked in the month", w: 3, align: "right" }, { h: "Salary or wage (basic) for the month (₹)", w: 4.4, align: "right" }, { h: "Bonus payable (₹)", w: 3.8, align: "right" }, { h: "Puja / customary bonus paid", w: 3.2, align: "right" },
        { h: "Interim bonus paid earlier", w: 3.2, align: "right" }, { h: "Income tax deducted", w: 3, align: "right" }, { h: "Deduction for financial loss", w: 3.2, align: "right" }, { h: "Total deducted", w: 3, align: "right" },
        { h: "Net amount payable (₹)", w: 3.8, align: "right" }, { h: "Amount actually paid (₹)", w: 3.8, align: "right" }, { h: "Date paid", w: 3.6 }, { h: "Signature / thumb impression", w: 4.4 }],
      rows, foot: `Bonus at ${rs[0]?.rate ?? 8.33}% of the basic earned in the month (there is no dearness allowance in the salary structure; a daily wage is all basic), paid in advance every month for everyone with 30 days worked in the accounting year. Paid by bank transfer to the account the employee's salary is paid into; the transfer reference is on the bonus payments statement. The annual return (Form D) is filed after the accounting year ends.` });
    await sign(doc, f, end, seal);
  }
}

/** The month's bonus payments with their date, mode and UTR (pack item 11; the proofs follow) */
export async function paymentPages(doc: PDFDocument, f: Fonts, x: BonusInput, seal = true) {
  for (const m of monthsOf(x.rows)) {
    const rs = x.rows.filter((r) => r.wage_month === m); const tot = rs.reduce((s, r) => s + r.amount, 0);
    const end = await table(doc, f, { size: A4P, title: "STATUTORY BONUS: PAYMENTS", sub: `For the wages of ${mname(m)}`, meta: meta(x, m), numbers: false, font: 7.8,
      cols: [{ h: "Sr", w: 1.6, align: "center" }, { h: "Emp no.", w: 4 }, { h: "Name", w: 8 }, { h: "Basic (₹)", w: 3.6, align: "right" }, { h: "Bonus (₹)", w: 3.4, align: "right" }, { h: "Paid on", w: 3.6 }, { h: "Mode", w: 3.6 }, { h: "UTR / reference", w: 5.6 }],
      rows: [...rs.map((r, i) => [String(i + 1), r.emp_no, r.name, amt(r.basic), amt(r.amount), d(r.paid_on) || "Not paid yet", r.with_salary ? `With the salary of ${mname(r.with_salary)}${r.mode ? ` (${(MODE[r.mode] ?? r.mode).toLowerCase()})` : ""}` : r.mode ? MODE[r.mode] ?? r.mode : "", r.reference]), ["", "", "Total", "", amt(tot), "", "", ""]] });
    await sign(doc, f, end, seal);
  }
}

/** How much to transfer to whom (not for the client: it has account numbers) */
export async function buildPayStatementPdf(x: BonusInput, pay: PayTo[]): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc); const ms = monthsOf(x.rows); const tot = pay.reduce((s, p) => s + p.amount, 0);
  await table(doc, f, { size: A4L, title: "STATUTORY BONUS: PAYMENT STATEMENT", sub: `${ms.length ? `${mname(ms[0])}${ms.length > 1 ? ` to ${mname(ms[ms.length - 1])}` : ""}` : ""} · to be paid to the accounts on file`, meta: meta(x), numbers: false, font: 8,
    cols: [{ h: "Sr", w: 1.6, align: "center" }, { h: "Emp no.", w: 4 }, { h: "Name", w: 8 }, { h: "For the wages of", w: 6 }, { h: "Bank", w: 6 }, { h: "Account no.", w: 6 }, { h: "IFSC", w: 4.4 }, { h: "Amount (₹)", w: 3.8, align: "right" }, { h: "Status", w: 4 }],
    rows: [...pay.map((p, i) => [String(i + 1), p.emp_no, p.name, p.months.map((m) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" })).join(", "), p.via ? `${p.bank || "—"} (${p.via}'s account)` : p.bank || "—", p.account_no || "No bank details on file", p.ifsc || "—", amt(p.amount), p.paid ? "Paid" : p.left_on ? `To pay (left ${d(p.left_on)})` : "To pay"]),
      ["", "", "Total", "", "", "", "", amt(tot), ""]],
    foot: `${pay.length} ${pay.length === 1 ? "person" : "people"}, ₹${amt(tot)}. Narration: "Statutory bonus ${ms.map((m) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short" })).join("–")} ${ms[0]?.slice(0, 4) ?? ""}". After paying, record each payment with its UTR and proof in Payroll > Statutory > Statutory bonus. Contains account numbers: keep it internal.` });
  return doc.save();
}

export async function buildFormCPdf(x: BonusInput, seal = true): Promise<Uint8Array> { const doc = await newDoc(); const f = await embedFonts(doc); await formCPages(doc, f, x, seal); return doc.save(); }

export async function buildBonusExcel(x: BonusInput, pay: PayTo[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = COMPANY.name;
  const head = (ws: ExcelJS.Worksheet, cols: string[]) => { const r = ws.addRow(cols); r.font = { bold: true }; r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE8F7" } }; r.alignment = { wrapText: true, vertical: "top" }; ws.views = [{ state: "frozen", ySplit: 1 }]; };
  const ps = wb.addWorksheet("Payment statement");
  head(ps, ["Sr", "Emp no.", "Name", "For the wages of", "Bank", "Account no.", "IFSC", "Amount", "Status"]);
  pay.forEach((p, i) => ps.addRow([i + 1, p.emp_no, p.name, p.months.join(", "), p.via ? `${p.bank} (${p.via}'s account)` : p.bank, p.account_no || "No bank details on file", p.ifsc, p.amount, p.paid ? "Paid" : "To pay"]));
  ps.addRow(["", "", "Total", "", "", "", "", pay.reduce((s, p) => s + p.amount, 0), ""]).font = { bold: true };
  [5, 13, 28, 18, 22, 20, 14, 12, 10].forEach((w, i) => { ps.getColumn(i + 1).width = w; }); ps.getColumn(6).numFmt = "@";
  for (const m of monthsOf(x.rows)) {
    const ws = wb.addWorksheet(`Form C ${new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" })}`);
    head(ws, ["Sl no", "Emp no.", "Name", "Father's / husband's name", "15 years of age", "Designation", "Days worked", "Basic for the month", "Bonus payable", "Puja / customary bonus", "Interim bonus", "Income tax", "Financial loss", "Total deducted", "Net payable", "Amount paid", "Date paid", "UTR / reference"]);
    x.rows.filter((r) => r.wage_month === m).forEach((r, i) => ws.addRow([i + 1, r.emp_no, r.name, r.father, over15(r.dob, m), r.designation, r.paid_days, r.basic, r.amount, 0, 0, 0, 0, 0, r.amount, r.paid_on ? r.amount : 0, r.paid_on ?? "", r.reference]));
    [6, 13, 26, 24, 10, 18, 9, 12, 11, 10, 10, 9, 10, 10, 11, 11, 12, 18].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
