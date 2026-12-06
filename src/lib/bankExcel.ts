import ExcelJS from "exceljs";
import { BANK, COMPANY } from "./company";

// The salary payment file for the bank (bulk upload), alongside the signed letter. A plain grid: heads in row 1, one row per account, no merged cells,
// no total inside the table (it is on the Summary sheet). Account numbers are text, so leading zeros and long numbers stay exact.
export type BankFileRow = { name: string; account: string; ifsc: string; bank: string; branch: string; amount: number; codes: string[] };
export type BankFileInput = { rows: BankFileRow[]; mode: string; payMonth: string; projectName: string; refNo: string; date: string; valueDate: string | null; debitBank: string; debitBranch: string; debitAccount: string };

/** Letters and spaces only, in capitals: what bank systems accept for a beneficiary name */
export const bankName = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z ]+/g, " ").replace(/\s+/g, " ").trim().toUpperCase();
/** Within the company's own bank (same first 4 letters of the IFSC) it is a transfer (IFT); otherwise the mode chosen */
export const modeFor = (ifsc: string, chosen: string, ownIfsc = BANK.ifsc) => (chosen === "transfer within the bank" || (ownIfsc && ifsc.slice(0, 4).toUpperCase() === ownIfsc.slice(0, 4).toUpperCase()) ? "IFT" : chosen);

export async function buildBankExcel(x: BankFileInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = COMPANY.name;
  const ws = wb.addWorksheet("Payments");
  const narration = `SALARY ${x.payMonth}`.toUpperCase().slice(0, 30);
  ws.columns = [
    { header: "Sr. No.", key: "no", width: 8 }, { header: "Beneficiary Name", key: "name", width: 34 }, { header: "Beneficiary Account No.", key: "account", width: 24 },
    { header: "IFSC", key: "ifsc", width: 14 }, { header: "Bank Name", key: "bank", width: 24 }, { header: "Branch", key: "branch", width: 22 }, { header: "Amount", key: "amount", width: 14 },
    { header: "Payment Mode", key: "mode", width: 13 }, { header: "Narration", key: "narration", width: 24 }, { header: "Employee Code", key: "code", width: 24 },
  ];
  x.rows.forEach((r, i) => ws.addRow({ no: i + 1, name: bankName(r.name), account: r.account.replace(/\s+/g, ""), ifsc: r.ifsc.replace(/\s+/g, "").toUpperCase(), bank: r.bank, branch: r.branch, amount: Math.round(r.amount * 100) / 100, mode: modeFor(r.ifsc, x.mode), narration, code: r.codes.join(", ") }));
  ws.getRow(1).font = { bold: true }; ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE8F7" } };
  ws.getColumn("account").numFmt = "@"; ws.getColumn("ifsc").numFmt = "@"; ws.getColumn("code").numFmt = "@"; ws.getColumn("amount").numFmt = "0.00";
  ws.views = [{ state: "frozen", ySplit: 1 }];

  const total = Math.round(x.rows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
  const sm = wb.addWorksheet("Summary"); sm.columns = [{ width: 30 }, { width: 44 }];
  ([["Company", COMPANY.name], ["Debit account (company)", x.debitAccount], ["Company IFSC", BANK.ifsc], ["Bank", [x.debitBank, x.debitBranch].filter(Boolean).join(", ")], ["Salary for", x.payMonth], ["Project", x.projectName],
    ["Letter reference", x.refNo], ["Prepared on", x.date], ["Process on", x.valueDate ?? "Earliest"], ["Number of payments", x.rows.length], ["Total amount", total]] as [string, string | number][])
    .forEach(([k, v]) => { const r = sm.addRow([k, v]); r.getCell(1).font = { bold: true }; if (k === "Debit account (company)") r.getCell(2).numFmt = "@"; if (k === "Total amount") r.getCell(2).numFmt = "#,##0.00"; });
  sm.addRow([]); sm.addRow(["Payment mode", "IFT = transfer within the company's bank; NEFT / RTGS / IMPS to other banks"]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
