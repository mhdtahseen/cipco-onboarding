import ExcelJS from "exceljs";
import { PDFDocument, rgb } from "pdf-lib";
import { COMPANY } from "../company";
import { fmtDateDMY } from "../format";
import type { PtInput, PtMonth } from "../ptStatement";
import { drawStamp, embedFonts, newDoc, type Fonts } from "./common";
import { table, type Cell } from "./compliance";

// The Professional Tax statement: for each month, everyone on the approved payroll with what they earned, their slab and their PT, then the month's summary
// by slab (as in the monthly return) and the payments made; a total across the months when there are several. Made to be handed to a client (e.g. JSL):
// one PT figure per person, as on their salary slip (PT the company bore for October 2026 shows as theirs, like the slips; the split is in Payroll → Statutory).
const A4L: [number, number] = [841.89, 595.28], A4P: [number, number] = [595.28, 841.89];
const amt = (x: number) => (x ? x.toLocaleString("en-IN", { maximumFractionDigits: 0 }) : "–");
const mname = (m: string) => new Date(m + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const scope = (x: PtInput) => x.projectName ?? "All projects";
const meta = (x: PtInput, month?: string): [string, string][] => [["Employer", COMPANY.name], ["PTRC no.", x.ptrc || "—"], ["Project", scope(x)], ...(month ? [["Month", mname(month)] as [string, string]] : [])];

async function month(doc: PDFDocument, f: Fonts, x: PtInput, m: PtMonth) {
  const rows: Cell[][] = m.rows.map((r, i) => [String(i + 1), r.empNo, r.name, ...(x.projectName ? [] : [r.project]), r.gender, amt(r.earned), r.slab, r.total ? amt(r.total) : "Nil"]);
  const cols = [{ h: "Sr", w: 2, align: "center" as const }, { h: "Emp no.", w: 5 }, { h: "Name", w: 11 }, ...(x.projectName ? [] : [{ h: "Project", w: 5 }]), { h: "Gender", w: 3.6 },
    { h: "Salary / wages earned in the month (₹)", w: 6, align: "right" as const }, { h: "Slab", w: 8 }, { h: "Professional tax (₹)", w: 5, align: "right" as const }];
  await table(doc, f, { size: A4L, title: "PROFESSIONAL TAX STATEMENT", sub: `${mname(m.month)} · ${scope(x)}`, meta: meta(x, m.month), cols, rows, numbers: false, font: 7.6,
    empty: "No approved payroll for this month.",
    foot: `${m.rows.length} ${m.rows.length === 1 ? "person" : "people"} on the payroll. Professional tax ₹${amt(m.total)}, on the salary / wages earned in the month (days worked), under the Maharashtra slabs.` });
  // the summary by slab, the payments, and the signature
  const pays = m.payments.map((p) => `₹${amt(p.amount)} paid on ${fmtDateDMY(p.paid_on, "-")}${p.challan_no ? `, challan ${p.challan_no}` : ""}${x.projectName ? "" : ` (${p.project})`}`);
  const paid = m.payments.reduce((s, p) => s + p.amount, 0);
  const end = await table(doc, f, { size: A4P, title: "PROFESSIONAL TAX: MONTHLY SUMMARY", sub: `${mname(m.month)} · ${scope(x)}`, meta: meta(x, m.month), numbers: false, font: 8.5,
    cols: [{ h: "Salary / wages earned in the month", w: 10 }, { h: "Employees", w: 3, align: "right" }, { h: "Rate per month", w: 3.4, align: "right" }, { h: "Tax (₹)", w: 3.4, align: "right" }],
    rows: [...m.slabs.map((s) => [s.label, String(s.count), s.rate, s.tax ? amt(s.tax) : "–"]), ["Total", String(m.rows.length), "", amt(m.total)]],
    foot: `${pays.length ? `Paid: ${pays.join("; ")}.` : "Not paid yet."}${paid && Math.abs(paid - m.total) > 0.5 ? ` Balance ₹${amt(m.total - paid)}.` : ""}` });
  await sign(doc, f, end);
}
async function sign(doc: PDFDocument, f: Fonts, at: { page: import("pdf-lib").PDFPage; y: number }) {
  let { page, y } = at; const H = page.getHeight(), M = 40;
  if (y < 150) { page = doc.addPage(A4P); y = A4P[1] - 60; }
  page.drawText(`For ${COMPANY.name}`, { x: M, y: y - 30, size: 9.5, font: f.bold, color: rgb(0.1, 0.1, 0.12) });
  await drawStamp(doc, page, { x: M, top: H - (y - 38), signW: 90, sealW: 62 });
  page.drawText(COMPANY.signatoryLabel, { x: M, y: y - 118, size: 9, font: f.reg, color: rgb(0.4, 0.42, 0.48) });
}

export async function buildPtStatementPdf(x: PtInput): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc);
  await ptPages(doc, f, x);
  return doc.save();
}
/** The statement's pages, into a document being built (also used by the invoice compliance pack) */
export async function ptPages(doc: PDFDocument, f: Fonts, x: PtInput) {
  for (const m of x.months) await month(doc, f, x, m);
  if (x.months.length > 1) {
    const end = await table(doc, f, { size: A4P, title: "PROFESSIONAL TAX: TOTAL", sub: `${mname(x.months[0].month)} to ${mname(x.months[x.months.length - 1].month)} · ${scope(x)}`, meta: meta(x), numbers: false, font: 8.5,
      cols: [{ h: "Month", w: 6 }, { h: "People", w: 3, align: "right" }, { h: "Professional tax (₹)", w: 5, align: "right" }, { h: "Paid (₹)", w: 4, align: "right" }],
      rows: [...x.months.map((m) => [mname(m.month), String(m.rows.length), amt(m.total), amt(m.payments.reduce((s, p) => s + p.amount, 0))]),
        ["Total", "", amt(x.months.reduce((s, m) => s + m.total, 0)), amt(x.months.reduce((s, m) => s + m.payments.reduce((t, p) => t + p.amount, 0), 0))]] });
    await sign(doc, f, end);
  }
}

export async function buildPtStatementExcel(x: PtInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); wb.creator = COMPANY.name;
  const head = (ws: ExcelJS.Worksheet, cols: string[]) => { const r = ws.addRow(cols); r.font = { bold: true }; r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE8F7" } }; ws.views = [{ state: "frozen", ySplit: 1 }]; };
  if (x.months.length > 1) {
    const t = wb.addWorksheet("Total"); head(t, ["Month", "People", "Professional tax", "Paid"]);
    x.months.forEach((m) => t.addRow([mname(m.month), m.rows.length, m.total, m.payments.reduce((s, p) => s + p.amount, 0)]));
    t.columns.forEach((c, i) => { c.width = i === 0 ? 18 : 16; });
  }
  for (const m of x.months) {
    const ws = wb.addWorksheet(mname(m.month).slice(0, 31));
    head(ws, ["Sr", "Emp no.", "Name", "Project", "Gender", "Salary / wages earned in the month", "Slab", "Professional tax"]);
    m.rows.forEach((r, i) => ws.addRow([i + 1, r.empNo, r.name, r.project, r.gender, r.earned, r.slab, r.total]));
    ws.addRow([]); const s = ws.addRow(["", "", "Summary by slab", "", "", "Employees", "Rate", "Tax"]); s.font = { bold: true };
    m.slabs.forEach((sl) => ws.addRow(["", "", sl.label, "", "", sl.count, sl.rate, sl.tax]));
    const tot = ws.addRow(["", "", "Total", "", "", m.rows.length, "", m.total]); tot.font = { bold: true };
    m.payments.forEach((p) => ws.addRow(["", "", `Paid ${p.paid_on}${p.challan_no ? `, challan ${p.challan_no}` : ""}${x.projectName ? "" : ` (${p.project})`}`, "", "", "", "", p.amount]));
    [6, 14, 28, 14, 9, 22, 24, 16].forEach((w, i) => { ws.getColumn(i + 1).width = w; }); ws.getColumn(2).numFmt = "@";
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
