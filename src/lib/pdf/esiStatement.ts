import ExcelJS from "exceljs";
import { PDFDocument, rgb } from "pdf-lib";
import { COMPANY } from "../company";
import { fmtDateDMY } from "../format";
import type { EsiInput, EsiMonth } from "../esiStatement";
import { drawStamp, embedFonts, newDoc, type Fonts } from "./common";
import { table, type Cell } from "./compliance";

// The ESI contribution statement (docs/ESI.md): for each month, every covered person with their ESIC number, days, wages and both shares, then what was
// remitted; a total across the months when there are several. Made to be handed to a client with the challan and the payment receipt. The Excel has, for
// each month, a second sheet in the column order of the ESIC portal's monthly-contribution upload.
const A4L: [number, number] = [841.89, 595.28], A4P: [number, number] = [595.28, 841.89];
const amt = (x: number) => (x ? x.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : "–");
const mname = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const scope = (x: EsiInput) => x.projectName ?? "All projects";
const meta = (x: EsiInput, month?: string): [string, string][] => [["Employer", COMPANY.name], ["ESIC employer code", x.code || "—"], ["Project", scope(x)], ...(month ? [["Wage month", mname(month)] as [string, string]] : [])];
const paidLine = (x: EsiInput, m: EsiMonth) => { const pays = m.payments.map((p) => `₹${amt(p.amount)} paid on ${fmtDateDMY(p.paid_on, "-")}${p.challan_no ? `, challan ${p.challan_no}` : ""}${x.projectName ? "" : ` (${p.project})`}`); const paid = m.payments.reduce((s, p) => s + p.amount, 0);
  return `${pays.length ? `Remitted: ${pays.join("; ")}.` : "Not remitted yet."}${paid && Math.abs(paid - m.total) > 0.5 ? ` Balance ₹${amt(Math.round((m.total - paid) * 100) / 100)}.` : ""}`; };

async function sign(doc: PDFDocument, f: Fonts, at: { page: import("pdf-lib").PDFPage; y: number }, seal: boolean) {
  let { page, y } = at; const M = 40;
  if (y < 150) { page = doc.addPage(A4P); y = A4P[1] - 60; } const H = page.getHeight();
  page.drawText(`For ${COMPANY.name}`, { x: M, y: y - 30, size: 9.5, font: f.bold, color: rgb(0.1, 0.1, 0.12) });
  if (seal) await drawStamp(doc, page, { x: M, top: H - (y - 38), signW: 90, sealW: 62 });
  page.drawText(COMPANY.signatoryLabel, { x: M, y: y - 118, size: 9, font: f.reg, color: rgb(0.4, 0.42, 0.48) });
}
async function month(doc: PDFDocument, f: Fonts, x: EsiInput, m: EsiMonth, seal: boolean) {
  const rows: Cell[][] = [...m.rows.map((r, i) => [String(i + 1), r.ipNo || "—", r.empNo, r.name, ...(x.projectName ? [] : [r.project]), r.kind, String(r.days), amt(r.wages), amt(r.emp), r.borne, amt(r.er), amt(r.total)]),
    ...(m.rows.length ? [["", "", "", "Total", ...(x.projectName ? [] : [""]), "", "", amt(m.wages), amt(m.emp), "", amt(m.er), amt(m.total)]] : [])];
  const cols = [{ h: "Sr", w: 2, align: "center" as const }, { h: "ESIC IP no.", w: 6 }, { h: "Emp no.", w: 5 }, { h: "Name", w: 11 }, ...(x.projectName ? [] : [{ h: "Project", w: 5 }]), { h: "Paid", w: 4.6 }, { h: "Days", w: 3, align: "right" as const },
    { h: "Wages for ESI (₹)", w: 6, align: "right" as const }, { h: "Employee's share 0.75% (₹)", w: 5.4, align: "right" as const }, { h: "Employee's share borne by", w: 5 }, { h: "Employer's share 3.25% (₹)", w: 5.4, align: "right" as const }, { h: "Total (₹)", w: 5, align: "right" as const }];
  const end = await table(doc, f, { size: A4L, title: "ESI CONTRIBUTION STATEMENT", sub: `${mname(m.month)} · ${scope(x)}`, meta: meta(x, m.month), cols, rows, numbers: false, font: 7.6,
    empty: "Nobody on the approved payroll of this month is covered by ESI.",
    foot: `${m.rows.length} ${m.rows.length === 1 ? "person" : "people"} covered: wages of ₹21,000 a month or less under the Code on Social Security, 2020 (wages = basic pay, and not less than half of total pay). Contribution ₹${amt(m.total)}: 4% of the month's full pay; the employee's 0.75% rounded up for each person, the employer's 3.25% rounded up once on the month's total. ${m.month >= "2026-12" ? "The employee's share is deducted from pay." : "The company bore the employee's share; nothing was deducted from pay."}\n${paidLine(x, m)}` });
  await sign(doc, f, end, seal);
}
/** The statement's pages, into a document being built (also used by the invoice compliance pack) */
export async function esiPages(doc: PDFDocument, f: Fonts, x: EsiInput, seal = true) {
  for (const m of x.months) await month(doc, f, x, m, seal);
  if (x.months.length > 1) {
    const end = await table(doc, f, { size: A4P, title: "ESI CONTRIBUTION: TOTAL", sub: `${mname(x.months[0].month)} to ${mname(x.months[x.months.length - 1].month)} · ${scope(x)}`, meta: meta(x), numbers: false, font: 8.5,
      cols: [{ h: "Wage month", w: 6 }, { h: "People", w: 3, align: "right" }, { h: "Wages (₹)", w: 5, align: "right" }, { h: "Contribution (₹)", w: 5, align: "right" }, { h: "Remitted (₹)", w: 4, align: "right" }],
      rows: [...x.months.map((m) => [mname(m.month), String(m.rows.length), amt(m.wages), amt(m.total), amt(m.payments.reduce((s, p) => s + p.amount, 0))]),
        ["Total", "", amt(x.months.reduce((s, m) => s + m.wages, 0)), amt(x.months.reduce((s, m) => s + m.total, 0)), amt(x.months.reduce((s, m) => s + m.payments.reduce((t, p) => t + p.amount, 0), 0))]] });
    await sign(doc, f, end, seal);
  }
}
export async function buildEsiStatementPdf(x: EsiInput, seal = true): Promise<Uint8Array> { const doc = await newDoc(); const f = await embedFonts(doc); await esiPages(doc, f, x, seal); return doc.save(); }

export async function buildEsiStatementExcel(x: EsiInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = COMPANY.name;
  const head = (ws: ExcelJS.Worksheet, cols: string[]) => { const r = ws.addRow(cols); r.font = { bold: true }; r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE8F7" } }; r.alignment = { wrapText: true, vertical: "top" }; ws.views = [{ state: "frozen", ySplit: 1 }]; };
  for (const m of x.months) {
    const short = new Date(m.month + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
    const ws = wb.addWorksheet(`${short} statement`);
    head(ws, ["Sr", "ESIC IP no.", "Emp no.", "Name", "Project", "Paid", "Days", "Wages for ESI", "Employee's share 0.75%", "Employee's share borne by", "Employer's share 3.25%", "Total"]);
    m.rows.forEach((r, i) => ws.addRow([i + 1, r.ipNo, r.empNo, r.name, r.project, r.kind, r.days, r.wages, r.emp, r.borne, r.er, r.total]));
    const tot = ws.addRow(["", "", "", "Total", "", "", "", m.wages, m.emp, "", m.er, m.total]); tot.font = { bold: true };
    m.payments.forEach((p) => ws.addRow(["", "", "", `Remitted ${p.paid_on}${p.challan_no ? `, challan ${p.challan_no}` : ""}${x.projectName ? "" : ` (${p.project})`}`, "", "", "", "", "", "", "", p.amount]));
    [5, 16, 13, 28, 14, 12, 7, 16, 14, 14, 14, 12].forEach((w, i) => { ws.getColumn(i + 1).width = w; }); ws.getColumn(2).numFmt = "@"; ws.getColumn(3).numFmt = "@";
    // the same people in the column order of the ESIC portal's monthly-contribution upload: copy these rows into the portal's own template
    const up = wb.addWorksheet(`${short} portal upload`);
    head(up, ["IP Number", "IP Name", "No of Days for which wages paid/payable during the month", "Total Monthly Wages", "Reason Code for Zero workings days (0 for all other reasons)", "Last Working Day (dd/mm/yyyy, only for a person who left)"]);
    m.rows.forEach((r) => up.addRow([r.ipNo, r.name, Math.ceil(r.days), Math.round(r.wages), 0, r.lastDay ? r.lastDay.split("-").reverse().join("/") : ""]));
    [16, 30, 22, 18, 26, 26].forEach((w, i) => { up.getColumn(i + 1).width = w; }); up.getColumn(1).numFmt = "@";
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
