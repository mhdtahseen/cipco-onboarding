import ExcelJS from "exceljs";
import { periodLabel } from "./compliance";
import type { PackData } from "./complianceServer";
import { FORM14, form14Meta, form14Spec, form1Spec, form4Spec, heads, monthView } from "./pdf/compliance";
import { monthShort } from "./compliance";

// Form IV (Employees Register), Form I (Wages Register) and Form No. 14 (Attendance Register) as Excel, for a client that wants to fill or check them in a spreadsheet. Same columns as the PDFs.
type Spec = { cols: { h: string; w: number; no?: string }[]; rows: (string | { photo: Uint8Array | null })[][] };
function sheet(wb: ExcelJS.Workbook, name: string, title: string, rule: string, sub: string, meta: [string, string][], spec: Spec, numbers = true, foot = "") {
  const ws = wb.addWorksheet(name, { pageSetup: { orientation: "landscape", paperSize: 8 as ExcelJS.PaperSize, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const n = spec.cols.length; const last = ws.getColumn(n).letter;
  [title, rule, sub].forEach((t, i) => { if (!t) return; const r = ws.addRow([t]); ws.mergeCells(`A${r.number}:${last}${r.number}`); r.getCell(1).alignment = { horizontal: "center" }; r.getCell(1).font = { bold: i !== 1, italic: i === 1, size: i === 0 ? 13 : 10 }; });
  const m = ws.addRow(meta.flatMap(([k, v]) => [`${k}:`, v, ""])); m.font = { bold: false }; meta.forEach((_, i) => { m.getCell(i * 3 + 1).font = { bold: true }; });
  ws.addRow([]);
  const hr = ws.addRow(spec.cols.map((c) => c.h)); hr.height = 42;
  hr.eachCell((c) => { c.font = { bold: true, size: 9 }; c.alignment = { wrapText: true, vertical: "middle", horizontal: "center" }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE8F7" } }; c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } }; });
  if (numbers) { const nr = ws.addRow(spec.cols.map((c, i) => c.no ?? i + 1)); nr.eachCell({ includeEmpty: true }, (c) => { c.font = { bold: true, size: 8 }; c.alignment = { horizontal: "center" }; c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } }; }); }
  spec.rows.forEach((row) => { const r = ws.addRow(row.map((c) => (typeof c === "string" ? c : c.photo ? "On file" : ""))); r.eachCell({ includeEmpty: true }, (c) => { c.numFmt = "@"; c.alignment = { wrapText: true, vertical: "top" }; c.font = { size: 9 }; c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } }; }); });
  spec.cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(8, Math.round(c.w * 3.2)); });
  if (foot) { ws.addRow([]); const fr = ws.addRow([foot]); ws.mergeCells(`A${fr.number}:${last}${fr.number}`); fr.getCell(1).font = { italic: true, size: 8 }; fr.getCell(1).alignment = { wrapText: true }; fr.height = 26; }
  ws.views = [{ state: "frozen", ySplit: hr.number + (numbers ? 1 : 0) }];
}
/** Form IV, Form I and Form No. 14 as Excel: one sheet per salary month for each (every register is monthly, 29 Dec 2026) */
export async function registersExcel(x: PackData, which: "form4" | "form1" | "form14" | "both"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(); const h = heads(x);
  const views = x.months.length ? x.months.map((m) => monthView(x, m)) : [x];
  if (which === "form4" || which === "both") for (const v of views) sheet(wb, `Form IV ${v.months[0] ? monthShort(v.months[0]) : ""}`.trim().slice(0, 31), "FORM IV", "(see rule 42(3))", `EMPLOYEE REGISTER · ${periodLabel(v.months)}`, [["Name of the Establishment", h.establishment], ["Name of the Owner", h.owner], ["Name Of Employer", h.employer], ["Pan/Tan Of Employer", h.pan]], form4Spec(v));
  if (which === "form1" || which === "both") for (const v of views) sheet(wb, `Form I ${v.months[0] ? monthShort(v.months[0]) : ""}`.trim().slice(0, 31), "FORM-I", "(See Rule 17 and 42(1), (2) and (3))", `Register of Wages, Overtime, Fine, Deduction for Damage and Loss · ${periodLabel(v.months)}`, [["Name of the Establishment", h.establishment], ["Name of the Owner", h.owner]], form1Spec(v));
  if (which === "form14" || which === "both") for (const v of views) for (const m of v.months) sheet(wb, `Form 14 ${monthShort(m)}`.slice(0, 31), FORM14.title, FORM14.rule, "", form14Meta(v, m), form14Spec(v, m, true), false, FORM14.foot);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
