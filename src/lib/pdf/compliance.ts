import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import { MODE_LABEL, appendFnfProof } from "./fnf";
import { COMPANY, companyPan } from "../company";
import { ITEM, ITEMS, PF_PARTS, monthEndOf, monthLabel, monthShort, periodLabel, type ItemKey, type ItemState } from "../compliance";
import { SKILL_CODE } from "../fields";
import { fmtDateDMY, todayISO } from "../format";
import { issuedLetterPdf } from "../letterPdf";
import type { Leaver, PackData, PLine } from "../complianceServer";
import { appendFile, fileKind } from "./attach";
import { drawStamp, embedFonts, newDoc, wrapPlain, type Fonts } from "./common";
import { buildPayslips } from "./payslip";
import { H as PH, ML, TOP_P1, W as PW, Writer } from "./letters";

// The compliance pack's documents, in the client's formats: Employees Register (Form IV), Wages Register (Form I), attendance and recoveries registers,
// salary payments, left workmen, and the signed notes for what does not apply. Each is a PDF on its own; buildPack puts them all together, in the list's order.

const A3L: [number, number] = [1190.55, 841.89], A4L: [number, number] = [841.89, 595.28], A4P: [number, number] = [595.28, 841.89];
const INK = rgb(0.1, 0.1, 0.12), MUTE = rgb(0.42, 0.45, 0.5), RULE = rgb(0.55, 0.58, 0.63), HEAD = rgb(0.86, 0.91, 0.97), SOFT = rgb(0.95, 0.96, 0.98);
const d = (iso?: string | null) => (iso ? fmtDateDMY(iso, "-") : "");
const amt = (x: number) => (x ? x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00");
const days = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/** The establishment lines at the top of every register and paper of the pack (user's decision, 27 Dec 2026): the establishment is the company whose plant it is,
 *  the client record's legal name at the project's place (Chromeni Steels Limited, Mundra, Gujarat); the client, printed as the owner on the statutory forms, is the
 *  project's name (JSL). Before this they were the other way round. */
export const heads = (x: PackData) => ({
  establishment: `${x.client || x.project.name}${x.project.location ? `, ${x.project.location}` : ""}`, owner: x.project.name, employer: COMPANY.name, pan: companyPan(),
});

export type Col = { h: string; w: number; align?: "left" | "right" | "center" };
export type Cell = string | { photo: Uint8Array | null };
export type Table = { size: [number, number]; title: string; sub?: string; rule?: string; meta: [string, string][]; cols: Col[]; rows: Cell[][]; numbers?: boolean; font?: number; minRowH?: number; empty?: string; foot?: string };

/** A register: title block, column heads (repeated on every page), a row of column numbers, then the rows; rows that do not fit go to the next page. */
export async function table(doc: PDFDocument, f: Fonts, t: Table): Promise<{ page: PDFPage; y: number }> {
  const [W, H] = t.size, M = 24, fs = t.font ?? 6.5, lh = fs + 1.6, usable = W - 2 * M;
  const total = t.cols.reduce((s, c) => s + c.w, 0); const ws = t.cols.map((c) => (c.w / total) * usable);
  const xs = ws.map((_, i) => M + ws.slice(0, i).reduce((s, w) => s + w, 0));
  const hs = fs, headLines = t.cols.map((c, i) => wrapPlain(f.bold, c.h, hs, ws[i] - 4)); const headH = Math.max(...headLines.map((l) => l.length)) * (hs + 1.4) + 6;
  // a cell's lines at the table's size, or smaller when one word (a code, a date, a number) is wider than the column
  const fit = (txt: string, i: number) => { let size = fs; for (;;) { const ls = txt ? txt.split("\n").flatMap((p) => wrapPlain(f.reg, p, size, ws[i] - 4)) : []; if (size <= 4 || ls.every((l) => f.reg.widthOfTextAtSize(l, size) <= ws[i] - 3)) return { ls, size }; size -= 0.25; } };
  let page: PDFPage = null as unknown as PDFPage, y = 0, pageNo = 0;
  const text = (p: PDFPage, s: string, x: number, yy: number, size: number, font = f.reg, color = INK) => p.drawText(s, { x, y: yy, size, font, color });
  const start = () => {
    page = doc.addPage(t.size); pageNo++; y = H - M;
    const tw = f.bold.widthOfTextAtSize(t.title, 13); text(page, t.title, (W - tw) / 2, y - 10, 13, f.bold); y -= 14;
    if (t.rule) { const rw = f.ital.widthOfTextAtSize(t.rule, 8); text(page, t.rule, (W - rw) / 2, y - 9, 8, f.ital, MUTE); y -= 11; }
    if (t.sub) { const sw = f.bold.widthOfTextAtSize(t.sub, 9.5); text(page, t.sub, (W - sw) / 2, y - 10, 9.5, f.bold); y -= 13; }
    y -= 8; let x = M;
    t.meta.forEach(([k, v]) => { const s = `${k}: `, vv = v || "—"; const kw = f.bold.widthOfTextAtSize(s, 8), w = kw + f.reg.widthOfTextAtSize(vv, 8); if (x > M && x + w > W - M) { x = M; y -= 12; } text(page, s, x, y - 8, 8, f.bold); text(page, vv, x + kw, y - 8, 8); x += w + 28; });
    y -= 18;
    // column heads
    t.cols.forEach((c, i) => { page.drawRectangle({ x: xs[i], y: y - headH, width: ws[i], height: headH, color: HEAD, borderColor: RULE, borderWidth: 0.5 }); const pad = (headH - headLines[i].length * (hs + 1.4)) / 2; headLines[i].forEach((l, j) => { const lw = f.bold.widthOfTextAtSize(l, hs); text(page, l, xs[i] + (ws[i] - lw) / 2, y - pad - (j + 1) * (hs + 1.4) + 2, hs, f.bold); }); });
    y -= headH;
    if (t.numbers !== false) { t.cols.forEach((_, i) => { page.drawRectangle({ x: xs[i], y: y - 11, width: ws[i], height: 11, borderColor: RULE, borderWidth: 0.5 }); const s = String(i + 1), sw = f.bold.widthOfTextAtSize(s, 6.5); text(page, s, xs[i] + (ws[i] - sw) / 2, y - 8, 6.5, f.bold); }); y -= 11; }
    text(page, `${COMPANY.name} · ${t.title}${t.sub ? ` · ${t.sub}` : ""} · page ${pageNo}`, M, 12, 6.5, f.reg, MUTE);
  };
  start();
  if (!t.rows.length) { text(page, t.empty ?? "Nil", M + 6, y - 16, 9, f.ital, MUTE); y -= 24; }
  for (const r of t.rows) {
    const cells = r.map((c, i) => (typeof c === "string" ? fit(c, i) : { ls: [] as string[], size: fs }));
    const rowH = Math.max(t.minRowH ?? 0, Math.max(1, ...cells.map((c) => c.ls.length)) * lh + 5);
    if (y - rowH < M + 10) start();
    for (let i = 0; i < r.length; i++) {
      page.drawRectangle({ x: xs[i], y: y - rowH, width: ws[i], height: rowH, borderColor: RULE, borderWidth: 0.5 });
      const c = r[i];
      if (typeof c !== "string") {
        if (c.photo) { try { const k = fileKind(c.photo); const img = k === "png" ? await doc.embedPng(c.photo) : k === "jpg" ? await doc.embedJpg(c.photo) : null; if (img) { const s = Math.min((ws[i] - 4) / img.width, (rowH - 4) / img.height); page.drawImage(img, { x: xs[i] + (ws[i] - img.width * s) / 2, y: y - rowH + (rowH - img.height * s) / 2, width: img.width * s, height: img.height * s }); } } catch { /* an unreadable photo is left blank */ } }
        continue;
      }
      const { ls, size } = cells[i]; ls.forEach((l, j) => { const lw = f.reg.widthOfTextAtSize(l, size); const a = t.cols[i].align; const x = a === "right" ? xs[i] + ws[i] - 2 - lw : a === "center" ? xs[i] + (ws[i] - lw) / 2 : xs[i] + 2; text(page, l, x, y - 3 - (j + 1) * lh + 1.5, size); });
    }
    y -= rowH;
  }
  if (t.foot) { const fl = t.foot.split("\n").flatMap((p) => wrapPlain(f.ital, p, 7.5, W - 2 * M)); if (y - fl.length * 10 - 6 < M) start(); fl.forEach((l) => { y -= 10; text(page, l, M, y - 4, 7.5, f.ital, MUTE); }); }
  return { page, y };
}

/** The employee code printed on a client's registers: the client's own code (JSL: CIPCO017, 2026-12-client-codes.sql) when the client numbers our people,
 *  blank until they have one; otherwise our CIP-EMP number. */
export const codeOf = (x: PackData, e: { id: string; emp_no?: string | null }) => (x.clientCodes ? x.clientCodes[e.id] ?? "" : e.emp_no ?? "");

// ---------- 2. Employees Register (Form IV) ----------
const splitName = (full: string) => { const p = full.trim().split(/\s+/); return p.length > 1 ? { name: p.slice(0, -1).join(" "), surname: p[p.length - 1] } : { name: full.trim(), surname: "" }; };
export function form4Spec(x: PackData, photos: Record<string, Uint8Array | null> = {}) {
  const cols: Col[] = [["Sr. No.", 2.2], ["Employee Code", 4], ["Name", 6], ["Surname", 4.5], ["Gender", 3.2], ["Father's Name / Spouse Name", 6], ["Date of Birth", 4.2], ["Nationality", 4], ["Education Level", 4.2], ["Date Of Joining", 4.2], ["Designation", 5], ["Category (HS / S / SS / US)", 3.6], ["Type Of Employment", 4.2], ["Mobile No.", 4.6], ["UAN", 5], ["PAN", 4.6], ["ESIC IP No.", 4.6], ["Bank Account No.", 5.6], ["BANK", 4.6], ["BRANCH (IFSC)", 5.4], ["AADHAR", 5.2], ["Present Address", 8], ["Permanent Address", 8], ["Service Book No.", 3.8], ["Reason for Exit", 5], ["Date of Exit", 4.2], ["Mark of Identification", 5], ["Photo", 4.4], ["Specimen Signature / Thumb Impression**", 5.2], ["Remarks", 4]]
    .map(([hh, w]) => ({ h: hh as string, w: w as number, align: ["Sr. No."].includes(hh as string) ? "center" : undefined }));
  const rows: Cell[][] = x.people.map((e, i) => {
    const nm = splitName(e.full_name); const ex = x.exitOf[e.id];
    return [String(i + 1), codeOf(x, e), nm.name, nm.surname, e.gender ?? "", e.father_spouse_name ?? "", d(e.dob), (e as any).nationality ?? "Indian", (e as any).education_level ?? "", d(e.join_date), e.designation ?? "",
      SKILL_CODE[(e as any).skill_category ?? ""] ?? "", e.employment_type ?? "", e.phone ?? "", e.uan ?? "", e.pan ?? "", e.esic_no ?? "", e.account_no ?? "", e.bank_name ?? "",
      [e.bank_branch, e.ifsc ? `(${e.ifsc})` : ""].filter(Boolean).join(" "), (e.aadhaar ?? "").replace(/(\d{4})(?=\d)/g, "$1 "), e.current_address || e.permanent_address || "", e.permanent_address ?? "",
      (e as any).service_book_no ?? "", ex?.reason ?? "", d(ex?.lastDay), (e as any).identification_mark ?? "", { photo: photos[e.id] ?? null }, "", ""];
  });
  return { cols, rows };
}
export async function form4(doc: PDFDocument, f: Fonts, x: PackData, photos: Record<string, Uint8Array | null>) {
  const h = heads(x); const { cols, rows } = form4Spec(x, photos);
  await table(doc, f, { size: A3L, title: "FORM IV", rule: "(see rule 42(3))", sub: `EMPLOYEE REGISTER · ${periodLabel(x.months)}`, meta: [["Name of the Establishment", h.establishment], ["Name of the Owner", h.owner], ["Name Of Employer", h.employer], ["Pan/Tan Of Employer", h.pan]], cols, rows, font: 5.6, minRowH: 34 });
}

// ---------- 3. Wages Register (Form I) ----------
const earned = (l: PLine, re: RegExp) => l.items.filter((i) => i.kind === "earning" && re.test(i.label)).reduce((s, i) => s + Number(i.amount || 0), 0);
export function form1Spec(x: PackData) {
  const srOf = Object.fromEntries(x.people.map((e, i) => [e.id, i + 1]));
  const cols: Col[] = [["Sr. No. in Employee Register", 3], ["Employee Code", 3.8], ["Name of the Employee", 8], ["Designation", 5.5], ["Department", 4.5], ["Duration of Payment of Wages (Monthly / Fortnightly / Weekly / Daily / Piece-rated)", 6.5], ["Wage Period From", 4.2], ["Wage Period To", 4.2], ["Total No. of Days Worked During the Period", 4.2], ["Rates of Wages - Basic", 4.5], ["Rates of Wages - DA", 3.5], ["Advance Bonus", 3.5], ["Leave Wages", 3.5], ["Holiday Wages", 3.5], ["Overtime Earnings", 3.8], ["Nature of Acts and Omissions for Which Fine Imposed, with Date", 6.5], ["Amount of Fine Imposed", 3.8], ["Damage or loss caused to the employer by neglect or default of the employee", 6.5], ["Amount of Deduction from Wages", 4.5], ["Total Amount of Wages Paid", 4.8], ["Date of Payment", 4.2], ["Employee Signature / Attendance", 5]]
    .map(([hh, w], i) => ({ h: hh as string, w: w as number, align: i === 0 ? "center" : i >= 8 && i <= 18 && i !== 15 && i !== 17 ? "right" : undefined }));
  const paidOn = (l: PLine) => x.payments.filter((p) => p.line_id === l.id).map((p) => p.paid_on).sort().pop();
  const rows: Cell[][] = [];
  for (const m of x.months) {
    const ls = x.lines.filter((l) => l.pay_month === m).sort((a, b) => (srOf[a.employee_id] ?? 999) - (srOf[b.employee_id] ?? 999));
    ls.forEach((l) => {
      const s = l.snapshot || {}; const daily = l.kind === "daily";
      const basic = daily ? Number(s.rate || 0) : earned(l, /^Basic salary/) && l.paid_days ? Math.round((earned(l, /^Basic salary/) / l.paid_days) * l.days_in_month) : 0;
      rows.push([String(srOf[l.employee_id] ?? ""), codeOf(x, { id: l.employee_id, emp_no: s.emp_no }), s.name ?? "", s.designation ?? "", s.department ?? "", "Monthly",   /* wages are paid monthly, daily-wage workers included (their rate stays per day, column 9) */ d(s.window?.from ?? m), d(s.window?.to ?? monthEndOf(m)), days(l.paid_days),
        `${amt(basic)}${daily ? " /day" : " /month"}`, "0.00", "0.00", "0.00", "0.00", amt(earned(l, /overtime/i)), "Nil", "0.00", "Nil", amt(l.deductions), amt(l.net), d(paidOn(l)), ""]);
    });
  }
  return { cols, rows };
}
export async function form1(doc: PDFDocument, f: Fonts, x: PackData) {
  const h = heads(x); const { cols, rows } = form1Spec(x);
  await table(doc, f, { size: A3L, title: "FORM-I", rule: "(See Rule 17 and 42(1), (2) and (3))", sub: `Register of Wages, Overtime, Fine, Deduction for Damage and Loss · ${periodLabel(x.months)}`, meta: [["Name of the Establishment", h.establishment], ["Name of the Owner", h.owner]], cols, rows, font: 6.2, empty: "No approved payroll for these months." });
  await overtimeTable(doc, f, x);
}

// ---------- 3a. Overtime register (after Form I, only when there was overtime): from the approved payroll lines (2026-12-overtime.sql) ----------
export async function overtimeTable(doc: PDFDocument, f: Fonts, x: PackData) {
  type O = { date: string; kind: "holiday" | "offday" | "hours"; qty: number; rate: number; amount: number };
  const srOf = Object.fromEntries(x.people.map((e, i) => [e.id, i + 1]));
  const rows: string[][] = [];
  for (const l of [...x.lines].sort((a, b) => a.pay_month.localeCompare(b.pay_month) || (srOf[a.employee_id] ?? 999) - (srOf[b.employee_id] ?? 999))) {
    const s = (l.snapshot ?? {}) as Record<string, any>; const ot = (s.ot ?? []) as O[];
    for (const o of ot) rows.push([String(srOf[l.employee_id] ?? ""), s.name ?? "", s.designation ?? "", fmtDateDMY(o.date),
      o.kind === "hours" ? "Extended hours" : o.kind === "holiday" ? "Holiday worked" : "Weekly off worked",
      o.kind === "hours" ? `${o.qty} h` : `${o.qty} day`, `${o.rate.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${o.kind === "hours" ? " /h" : " /day"}`,
      o.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 }), monthLabel(l.pay_month.slice(0, 7))]);
  }
  if (!rows.length) return;
  const h = heads(x);
  await table(doc, f, { size: A3L, title: "REGISTER OF OVERTIME", sub: `Overtime paid · ${periodLabel(x.months)}`, meta: [["Name of the Establishment", h.establishment], ["Name of the Owner", h.owner]],
    cols: [{ h: "Sr. No.", w: 2.2, align: "center" }, { h: "Name", w: 9 }, { h: "Designation", w: 6 }, { h: "Date", w: 4, align: "center" }, { h: "Overtime", w: 6 }, { h: "Hours / days", w: 4, align: "center" },
      { h: "Normal rate (₹)", w: 5, align: "right" }, { h: "Overtime earnings (₹)", w: 5, align: "right" }, { h: "Paid with", w: 5 }],
    rows, font: 7, foot: "Holiday and weekly off worked: paid in total twice the day's wage (the extra shown). Extended hours: twice the hourly rate (the day ÷ 8). A day: monthly gross ÷ 30 (daily wage: the daily rate)." });
}

// ---------- 4. Salary summary (first page of item 4): per month, the wage register's totals down to the net, and how it was paid ----------
// Built from the same lines as Form I and the slips (October PF hidden, company-paid PT as a note), so its totals match them. Employer contributions are
// not wages and are left out on purpose (user, 18 Dec 2026).
const n2 = (v: unknown) => Number(v) || 0;
/** One month's summary: the wage register's totals down to the net, then how it was paid. */
export function salarySummarySpec(x: PackData, m: string) {
  const ded = (l: PLine, re: RegExp) => l.items.filter((i) => i.kind === "deduction" && re.test(i.label)).reduce((t, i) => t + Number(i.amount || 0), 0);
  const z = { people: 0, gross: 0, pf: 0, esi: 0, pt: 0, adv: 0, other: 0, net: 0, bank: 0, upi: 0, cash: 0, owed: 0, coPt: 0 }; const owed: string[] = [];
  x.lines.filter((l) => l.pay_month === m).forEach((l) => {
    const pf = ded(l, /^Provident fund/i), esi = ded(l, /^ESI/i), pt = ded(l, /^Professional tax/i), adv = ded(l, /^Advance recovery/i);
    z.people++; z.gross += n2(l.gross); z.pf += pf; z.esi += esi; z.pt += pt; z.adv += adv; z.other += n2(l.deductions) - pf - esi - pt - adv; z.net += n2(l.net);
    z.coPt += Number((l as { company_pt?: number }).company_pt || 0);
    let paid = 0; x.payments.filter((p) => p.line_id === l.id).forEach((p) => { const k = /upi/i.test(p.mode) ? "upi" : /cash/i.test(p.mode) ? "cash" : "bank"; z[k] += p.amount; paid += p.amount; });
    const left = n2(l.net) - paid; if (left > 0.5) { z.owed += left; owed.push(`${l.snapshot?.name ?? "?"}: ₹${amt(left)}${l.held ? " (on hold)" : ""}`); }
  });
  const minus = (v: number) => amt(v);   // "Less:" in the label says it is taken off
  const rows: Cell[][] = [["Number of employees paid", String(z.people)], ["Gross wages", amt(z.gross)], ["Less: Provident fund (employee)", minus(z.pf)], ["Less: ESI (employee)", minus(z.esi)],
    ["Less: Professional tax", minus(z.pt)], ["Less: Advance recoveries", minus(z.adv)], ...(z.other > 0.5 ? [["Less: Other deductions", minus(z.other)]] : []), ["Net wages payable", amt(z.net)],
    ["Paid by bank transfer", amt(z.bank)], ...(z.upi > 0 ? [["Paid by UPI", amt(z.upi)]] : []), ...(z.cash > 0 ? [["Paid in cash", amt(z.cash)]] : []), ["Total paid", amt(z.bank + z.upi + z.cash)], ["Not yet paid / on hold", amt(z.owed)]];
  const notes = [
    `Gross, deductions and net are the totals of the Register of Wages (Form I) for ${monthLabel(m)}; the amounts paid are the totals of the salary payments table that follows, and the bank's proof follows that.`,
    ...(z.coPt > 0 ? [`Professional tax ₹${amt(z.coPt)} for ${monthLabel(m)} was paid by the company on the employees' behalf, not deducted from their wages.`] : []),
    ...(owed.length ? [`Not yet paid: ${owed.join("; ")}.`] : []),
  ];
  return { people: z.people, cols: [{ h: "Particulars", w: 12 }, { h: "Amount (₹)", w: 5, align: "right" }] as Col[], rows, notes };
}
/** Item 4 starts with one summary page per salary month of the pack. */
export async function salarySummary(doc: PDFDocument, f: Fonts, x: PackData) {
  const h = heads(x);
  for (const m of x.months) { const s = salarySummarySpec(x, m); if (!s.people) continue;
    await table(doc, f, { size: A4P, title: "SALARY SUMMARY", sub: monthLabel(m), meta: [["Establishment", h.establishment], ["Client", h.owner], ["Contractor", h.employer]], numbers: false, font: 10.5, cols: s.cols, rows: s.rows, foot: s.notes.join("\n") }); }
}

// ---------- 4. Salary payments (before the uploaded bank proof) ----------
export async function paymentsTable(doc: PDFDocument, f: Fonts, x: PackData) {
  const h = heads(x); const srOf = Object.fromEntries(x.people.map((e, i) => [e.id, i + 1]));
  const rows: Cell[][] = []; let total = 0;
  for (const m of x.months) x.lines.filter((l) => l.pay_month === m).sort((a, b) => (srOf[a.employee_id] ?? 999) - (srOf[b.employee_id] ?? 999)).forEach((l) => {
    const ps = x.payments.filter((p) => p.line_id === l.id); const paid = ps.reduce((s, p) => s + p.amount, 0); total += paid;
    rows.push([String(srOf[l.employee_id] ?? ""), l.snapshot?.name ?? "", monthShort(m), amt(l.net), amt(paid), ps.map((p) => d(p.paid_on)).join(", "), [...new Set(ps.map((p) => p.mode.toUpperCase()))].join(", "), ps.map((p) => p.reference).filter(Boolean).join(", "), l.held ? "On hold" : paid + 0.005 < l.net ? "Part paid" : ""]);
  });
  await table(doc, f, { size: A4L, title: "SALARY PAYMENTS", sub: periodLabel(x.months), meta: [["Establishment", h.establishment], ["Employer", h.employer]], numbers: false, font: 7.5,
    cols: [{ h: "Sr. No.", w: 2.4, align: "center" }, { h: "Name", w: 9 }, { h: "Month", w: 3.6 }, { h: "Net wages", w: 4.2, align: "right" }, { h: "Paid", w: 4.2, align: "right" }, { h: "Paid on", w: 4.4 }, { h: "Mode", w: 3 }, { h: "Reference (UTR)", w: 8 }, { h: "Remarks", w: 3.6 }],
    rows, empty: "No approved payroll for these months.", foot: `Total paid: ${amt(total)}. The bank's proof of these payments follows.` });
}

// ---------- 6. Loans / recoveries ----------
export async function recoveriesTable(doc: PDFDocument, f: Fonts, x: PackData) {
  const h = heads(x); const nameOf = Object.fromEntries(x.people.map((e) => [e.id, e])); const srOf = Object.fromEntries(x.people.map((e, i) => [e.id, i + 1]));
  const first = x.months[0] ?? "";
  const rows: Cell[][] = x.advances.map((a) => {
    const recs = x.recoveries.filter((r) => r.advance_id === a.id); const before = recs.filter((r) => r.pay_month < first).reduce((s, r) => s + r.amount, 0);
    const during = x.months.map((m) => ({ m, v: recs.filter((r) => r.pay_month === m).reduce((s, r) => s + r.amount, 0) })).filter((r) => r.v);
    const inP = during.reduce((s, r) => s + r.v, 0); return { a, before, during, inP, bal: Math.max(0, a.amount - before - inP) };
  }).filter((r) => r.a.given_on >= first || r.a.amount - r.before > 0.005)
    .map((r) => { const e = nameOf[r.a.employee_id]; return [String(srOf[r.a.employee_id] ?? ""), e?.full_name ?? "", e?.designation ?? "", d(r.a.given_on), r.a.note || "Salary advance", amt(r.a.amount), amt(r.a.instalment), amt(r.before), r.during.map((x2) => `${monthShort(x2.m)}: ${amt(x2.v)}`).join("\n") || "—", amt(r.before + r.inP), amt(r.bal)]; });
  await table(doc, f, { size: A4L, title: "REGISTER OF LOANS / ADVANCES AND RECOVERIES", sub: periodLabel(x.months), meta: [["Establishment", h.establishment], ["Employer", h.employer]], font: 7.2,
    cols: [{ h: "Sr. No. in Employee Register", w: 3, align: "center" }, { h: "Name", w: 8 }, { h: "Designation", w: 5 }, { h: "Date of advance", w: 4 }, { h: "Purpose", w: 6 }, { h: "Amount", w: 4, align: "right" }, { h: "Monthly instalment", w: 4, align: "right" }, { h: `Recovered before ${first ? monthShort(first) : ""}`, w: 4.4, align: "right" }, { h: "Recovered in these months", w: 6.5 }, { h: "Total recovered", w: 4, align: "right" }, { h: "Balance", w: 4, align: "right" }],
    rows, empty: "Nil: no loan or advance outstanding or given in these months." });
}

// ---------- 7. Attendance register (a page set per month) ----------
const DAYN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export async function attendanceTable(doc: PDFDocument, f: Fonts, x: PackData) {
  const h = heads(x); const srOf = Object.fromEntries(x.people.map((e, i) => [e.id, i + 1]));
  const mark: Record<string, string> = {}; const ate = new Set<string>();
  x.attendance.forEach((r) => { if (r.status) mark[`${r.employee_id}|${r.work_date}`] = r.status; if (r.breakfast_vendor_id || r.lunch_vendor_id || r.dinner_vendor_id) ate.add(`${r.employee_id}|${r.work_date}`); });
  const CODE: Record<string, string> = { present: "P", absent: "A", half: "½", off: "WO" };
  const hol = new Set(x.holidays ?? []);   // holidays: H on a day with no mark (the weekly off stays WO)
  for (const m of x.months) {
    const end = monthEndOf(m); const n = Number(end.slice(8, 10)); const dates = Array.from({ length: n }, (_, i) => `${m.slice(0, 8)}${String(i + 1).padStart(2, "0")}`);
    const who = x.people.filter((e) => dates.some((dt) => mark[`${e.id}|${dt}`]) || x.lines.some((l) => l.pay_month === m && l.employee_id === e.id));
    const rows: Cell[][] = who.map((e) => {
      const cells = dates.map((dt) => { if ((e.join_date && dt < e.join_date) || (e.left_on && dt > e.left_on)) return ate.has(`${e.id}|${dt}`) ? "M" : "–"; const s = mark[`${e.id}|${dt}`]; const lv = x.leave?.[`${e.id}|${dt}`] ?? 0; if (s === "absent" && lv < 0) return "CO"; if (s === "absent" && lv > 0) return lv >= 1 ? "L" : "½L"; if (s) return CODE[s] ?? ""; return e.week_off && DAYN[new Date(dt + "T00:00:00Z").getUTCDay()] === e.week_off ? "WO" : hol.has(dt) ? "H" : ""; });
      const cnt = (c: string) => cells.filter((v) => v === c).length; const line = x.lines.find((l) => l.pay_month === m && l.employee_id === e.id);
      return [String(srOf[e.id]), e.full_name, e.designation ?? "", ...cells, String(cnt("P")), String(cnt("½")), String(cnt("A") + cnt("½L") * 0.5), String(cnt("L") + cnt("½L") * 0.5 + cnt("CO")), String(cnt("WO")), line ? days(line.paid_days) : ""];
    });
    await table(doc, f, { size: A3L, title: "ATTENDANCE REGISTER", sub: monthLabel(m), meta: [["Name of the Establishment", h.establishment], ["Name of the Owner", h.owner], ["Name Of Employer", h.employer]], numbers: false, font: 6.4,
      cols: [{ h: "Sr. No.", w: 2.2, align: "center" }, { h: "Name", w: 9 }, { h: "Designation", w: 5.5 }, ...dates.map((dt) => ({ h: `${Number(dt.slice(8))} ${DAYN[new Date(dt + "T00:00:00Z").getUTCDay()].slice(0, 2)}`, w: 1.55, align: "center" as const })), { h: "P", w: 1.7, align: "center" }, { h: "½", w: 1.7, align: "center" }, { h: "A", w: 1.7, align: "center" }, { h: "L / CO", w: 2.2, align: "center" }, { h: "WO", w: 1.9, align: "center" }, { h: "Paid days", w: 2.6, align: "center" }],
      rows, foot: "P present · ½ half day · A absent · L leave (paid) · ½L half leave, half absent · CO comp-off (paid) · WO weekly off · H holiday · M on site, meals only (before joining or after the last working day; not on duty, not paid) · – before joining or after leaving · blank: not marked." });
  }
}

// ---------- 11. Left workmen ----------
export async function leftTable(doc: PDFDocument, f: Fonts, x: PackData) {
  const h = heads(x); const srOf = Object.fromEntries(x.people.map((e, i) => [e.id, i + 1]));
  const net = (l: Leaver) => { const v = l.settlement?.vars?.rows; try { const rows = v ? (JSON.parse(v) as { amount: number }[]) : null; return rows ? amt(Math.round(rows.reduce((s, r) => s + Number(r.amount || 0), 0))) : ""; } catch { return ""; } };
  await table(doc, f, { size: A4L, title: "LEFT WORKMEN DETAILS", sub: periodLabel(x.months), meta: [["Establishment", h.establishment], ["Employer", h.employer]], numbers: false, font: 7.5,
    cols: [{ h: "Sr. No. in Employee Register", w: 3, align: "center" }, { h: "Employee Code", w: 4 }, { h: "Name", w: 9 }, { h: "Designation", w: 5.5 }, { h: "Date of joining", w: 4.2 }, { h: "Last working day", w: 4.2 }, { h: "Reason for exit", w: 9 }, { h: "Full & final settlement", w: 5 }, { h: "Net settled", w: 4, align: "right" }, { h: "Paid", w: 6 }],
    rows: x.leavers.map((l) => [String(srOf[l.employee.id] ?? ""), codeOf(x, l.employee), l.employee.full_name, l.employee.designation ?? "", d(l.employee.join_date), d(l.lastDay), l.reason, l.settlement ? `${l.settlement.ref_no}, ${d(l.settlement.issued_on)}` : "Not issued yet", l.fnf ? amt(Math.round(Number(l.fnf.amount))) : net(l),
      l.fnf ? `${d(l.fnf.paid_on)}, ${MODE_LABEL[l.fnf.mode] ?? l.fnf.mode}${l.fnf.reference ? `, ${l.fnf.reference}` : ""}` : ""]),
    empty: "Nil: nobody left in these months.", foot: x.leavers.length ? `Each full and final settlement letter follows, with its proof of payment where it was paid on settlement.${x.leavers.some((l) => l.notices?.length) ? " For those who left without notice, the notices for unauthorised absence sent to them come before their settlement." : ""}` : undefined });
}
export async function settlementLetters(doc: PDFDocument, f: Fonts, x: PackData, seal: boolean, read?: (p: string) => Promise<Uint8Array | null>) {
  for (const l of x.leavers) {
    // someone who left without notice: the notices for unauthorised absence sent to them first, in the order they were issued
    for (const n of l.notices ?? []) { const { bytes } = await issuedLetterPdf(n, seal); await appendFile(doc, f, `${n.vars?.subject || "Notice for unauthorised absence"}: ${l.employee.full_name}`, bytes); }
    if (!l.settlement) continue;
    const { bytes } = await issuedLetterPdf(l.settlement, seal); await appendFile(doc, f, `Full and final settlement: ${l.employee.full_name}`, bytes);
    if (l.fnf && read) await appendFnfProof(doc, f, l.employee.full_name, l.fnf, read);
  }
}

// ---------- signed notes: PF exemption, no bonus, an item marked not applicable ----------
async function note(doc: PDFDocument, f: Fonts, x: PackData, title: string, paras: string[], seal: boolean) {
  // on the company's own letterhead (the one every letter uses), with the same Date line, seal and signature
  const w = new Writer(doc, f); await w.start(); w.y = TOP_P1 + 4; const h = heads(x);
  const dateLine = `Date: ${d(todayISO())}`; w.page.drawText(dateLine, { x: PW - 66 - f.reg.widthOfTextAtSize(dateLine, 10), y: PH - w.y, size: 10, font: f.reg, color: INK }); w.y += 22;
  const row = (k: string, v: string) => { w.text(`${k}:`, ML, 10, f.bold); for (const l of wrapPlain(f.reg, v, 10, PW - 2 * 66 - 92)) { w.text(l, ML + 92, 10, f.reg); w.y += 14.6; } };
  row("Establishment", h.establishment); if (h.owner) row("Client", h.owner); row("Salary months", periodLabel(x.months)); w.y += 10;
  w.center(title, 12.5, f.bold); w.y += 24;
  for (const s of paras) await w.para(s, { gap: 8 });
  await w.ensure(150); w.y += 18;
  w.text(`For ${COMPANY.name}`, ML, 10, f.bold); const top = w.y + 4;
  if (seal) await drawStamp(doc, w.page, { x: ML, top, signW: 92, signMaxH: 46, sealW: 60, sealDx: 108, sealDy: 4 });
  w.y += 70; w.text("___________________________", ML, 10, f.reg); w.y += 14; w.text(COMPANY.signatoryLabel, ML, 9.5, f.reg, MUTE);
}
export const pfNote = (doc: PDFDocument, f: Fonts, x: PackData, seal: boolean) => note(doc, f, x, "Provident Fund: not applicable", [
  `${COMPANY.name} is not covered under the Employees' Provident Funds and Miscellaneous Provisions Act, 1952, as it employs fewer than 20 persons${x.onRolls ? ` (${x.onRolls} on its rolls in ${x.months.length ? monthLabel(x.months[x.months.length - 1]) : "the last month"})` : ""}.`,
  "No PF challan, ECR or payment receipt is therefore generated for these months. We will register and remit contributions from the month the Act applies to us, and provide the challans, ECR and receipts from then on."], seal);
export const bonusNote = (doc: PDFDocument, f: Fonts, x: PackData, seal: boolean) => note(doc, f, x, "Statutory Bonus: not applicable", [
  "No bonus has been paid to the workmen deployed at this establishment for these months, so there is no bonus payment proof, and no Bonus Register (Form C) or annual return (Form D) for this period.",
  "Where bonus becomes payable under the Payment of Bonus Act, 1965, it is paid once a year, and the payment proof and Forms C and D will be provided with the bill that follows it."], seal);
export const naNote = (doc: PDFDocument, f: Fonts, x: PackData, item: ItemKey, reason: string, seal: boolean) => note(doc, f, x, `${ITEM[item].label}: not applicable`, [reason], seal);

// ---------- 1. HR Undertaking: a copy filled in from the records, to print, sign and upload ----------
// The client's own format, where it has one, is uploaded as before. This is the contractor's declaration for the pack's salary months, and every figure in it
// is read from the same records as the registers that follow, so it cannot say more than they show: an unpaid wage or an unremitted contribution is stated as such.
export type UndertakingRef = { woNo?: string | null; woDate?: string | null; work?: string | null };
export function undertakingSpec(x: PackData, ref: UndertakingRef = {}) {
  const h = heads(x); const rs = (v: number) => `Rs. ${amt(v)}`; const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  const approved = new Set(x.runs.filter((r) => r.status === "approved").map((r) => r.pay_month));
  const bill = `${x.invoice.invoice_no ? `Invoice ${x.invoice.invoice_no}` : `Running bill ${x.invoice.bill_no} (draft)`} dated ${d(x.invoice.invoice_date)}`;
  const meta: [string, string][] = [["To", `The HR Department, ${h.owner}`], ["Client", h.owner], ["Establishment", h.establishment],
    ...(ref.woNo ? [["Work order", `${ref.woNo}${ref.woDate ? ` dated ${d(ref.woDate)}` : ""}${ref.work ? `, ${ref.work}` : ""}`] as [string, string]] : []), ["Bill", bill], ["Salary months", periodLabel(x.months)]];
  const points: string[] = [];
  // 1. the people
  const start = x.windowFrom ?? x.invoice.invoice_date; const adult = x.people.length > 0 && x.people.every((e) => !!e.dob && String(e.dob) <= `${Number(start.slice(0, 4)) - 18}${start.slice(4)}`);
  points.push(`${x.people.length} ${x.people.length === 1 ? "workman was" : "workmen were"} deployed by us at this establishment in these months, as listed in the Employees Register (Form IV) enclosed.${adult ? " Each of them is above 18 years of age." : ""}`);
  // 2. wages, month by month
  const wages = x.months.map((m) => {
    if (!approved.has(m)) return `${monthLabel(m)}: the payroll is not approved yet.`;
    const ls = x.lines.filter((l) => l.pay_month === m); const net = ls.reduce((t, l) => t + n2(l.net), 0); let paid = 0; const owed: string[] = [];
    ls.forEach((l) => { const p = x.payments.filter((q) => q.line_id === l.id).reduce((t, q) => t + q.amount, 0); paid += p; const left = n2(l.net) - p; if (left > 0.5) owed.push(`${l.snapshot?.name ?? "one workman"} ${rs(left)}${l.held ? " (on hold)" : ""}`); });
    return `${monthLabel(m)}: net wages of ${rs(net)} were payable to ${ls.length} ${ls.length === 1 ? "workman" : "workmen"}, and ${rs(paid)} has been paid${owed.length ? `. Not yet paid: ${owed.join("; ")}.` : " in full."}`;
  });
  points.push(`Wages for these months have been paid directly to the workmen as follows. ${wages.join(" ")} The Wages Register (Form I), the salary slips and the proof of payment are enclosed.`);
  points.push("The wages paid are not less than the minimum rates of wages notified for each workman's category, and no deduction has been made from wages other than the statutory deductions and the recovery of advances shown in the registers enclosed.");
  // 3. provident fund  4. ESI  5. professional tax: what was due each month and what is recorded as remitted
  const remitted = (kind: string, m: string) => x.statutory.filter((s) => s.kind === kind && s.pay_month === m);
  const stat = (kind: string, due: (m: string) => boolean) => x.months.filter(due).map((m) => { const ps = remitted(kind, m);
    return ps.length ? `${monthLabel(m)}: ${ps.map((s) => `${rs(s.amount)} remitted on ${d(s.paid_on)}${s.challan_no ? `, challan ${s.challan_no}` : ""}`).join("; ")}.` : `${monthLabel(m)}: not yet remitted.`; });
  if (!x.pfRegistered) points.push(`Provident fund: we are not covered under the Employees' Provident Funds and Miscellaneous Provisions Act, 1952, as we employ fewer than 20 persons${x.onRolls ? ` (${x.onRolls} on our rolls in ${monthLabel(x.months[x.months.length - 1] ?? x.invoice.invoice_date)})` : ""}. No contribution is therefore deducted or remitted. We will register and remit from the month the Act applies to us.`);
  else { const pf = stat("pf", (m) => x.lines.some((l) => l.pay_month === m && l.pf_emp > 0) || remitted("pf", m).length > 0);
    points.push(pf.length ? `Provident fund contributions (employee and employer) for these months: ${pf.join(" ")} The challan, ECR and payment receipt are enclosed.` : "Provident fund: no contribution was deducted from any workman in these months."); }
  { const esi = stat("esi", (m) => x.lines.some((l) => l.pay_month === m && l.esi_emp > 0) || remitted("esi", m).length > 0);
    points.push(esi.length ? `ESI contributions for these months: ${esi.join(" ")}` : "ESI: no contribution was deducted from any workman in these months."); }
  { const pt = stat("pt", (m) => x.lines.some((l) => l.pay_month === m && l.pt > 0) || x.ptCompanyMonths.includes(m) || remitted("pt", m).length > 0);
    points.push(pt.length ? `Professional tax for these months: ${pt.join(" ")} The challans and receipts are enclosed.` : "Professional tax: none was due for these months."); }
  // 6. bonus  7. those who left
  points.push("No statutory bonus was paid in these months. Bonus payable under the Payment of Bonus Act, 1965 is paid once a year, and its proof and registers will be given with the bill that follows it.");
  if (!x.leavers.length) points.push("No workman left our service at this establishment in these months.");
  else { const paid = x.leavers.filter((l) => l.fnf), open = x.leavers.filter((l) => !l.fnf);
    points.push(`${x.leavers.length} ${x.leavers.length === 1 ? "workman" : "workmen"} left in these months.${paid.length ? ` The full and final settlement of ${list(paid.map((l) => l.employee.full_name))} has been paid.` : ""}${open.length ? ` The full and final settlement of ${list(open.map((l) => l.employee.full_name))} is not yet recorded as paid.` : ""} The details and the settlement letters are enclosed.`); }
  points.push("The registers and documents enclosed with this bill are true copies of the records we maintain for this establishment.");
  return { title: "UNDERTAKING", meta, intro: `We, ${h.employer}, the contractor for the above work, declare the following in respect of the workmen deployed by us at the above establishment for the salary ${x.months.length === 1 ? "month" : "months"} of ${periodLabel(x.months)}.`, points };
}
/** The undertaking as pages, on the company's letterhead like every letter: the date, who it is to, the numbered declarations, and room to sign and seal. It is never stamped: it is signed by hand. */
export async function undertakingDraft(doc: PDFDocument, f: Fonts, x: PackData, ref: UndertakingRef = {}, inPack = false) {
  const first = doc.getPageCount(); const u = undertakingSpec(x, ref); const w = new Writer(doc, f); await w.start(); w.y = TOP_P1 + 4;
  const dateLine = `Date: ${d(todayISO())}`; w.page.drawText(dateLine, { x: PW - 66 - f.reg.widthOfTextAtSize(dateLine, 10), y: PH - w.y, size: 10, font: f.reg, color: INK }); w.y += 22;
  for (const [k, v] of u.meta) { await w.ensure(16); w.text(`${k}:`, ML, 10, f.bold); for (const l of wrapPlain(f.reg, v, 10, PW - 2 * 66 - 92)) { w.text(l, ML + 92, 10, f.reg); w.y += 14.6; } }
  w.y += 10; await w.ensure(30); w.center(u.title, 13, f.bold); w.y += 22;
  await w.para(u.intro, { gap: 8 });
  for (let i = 0; i < u.points.length; i++) {
    await w.ensure(i === u.points.length - 1 ? 40 + 150 : 34);   // the last declaration travels with the place to sign: a page with only a signature on it proves nothing
    w.page.drawText(`${i + 1}.`, { x: ML, y: PH - (w.y + 14.6), size: 10, font: f.bold, color: INK });
    await w.para(u.points[i], { x: ML + 22, width: PW - 2 * 66 - 22, gap: 6 });
  }
  await w.ensure(150); w.y += 18;
  w.text(`For ${COMPANY.name}`, ML, 10, f.bold); w.y += 70;
  w.page.drawLine({ start: { x: ML, y: PH - w.y + 12 }, end: { x: ML + 190, y: PH - w.y + 12 }, thickness: 0.6, color: RULE });
  w.text(COMPANY.signatoryLabel, ML, 9.5, f.reg, MUTE); w.page.drawText("Signature and seal", { x: ML + 210, y: PH - w.y, size: 9, font: f.ital, color: MUTE }); w.y += 20;
  w.text("Name:", ML, 9.5, f.reg, MUTE); w.text("Place:", ML + 250, 9.5, f.reg, MUTE); w.text("Date:", ML + 370, 9.5, f.reg, MUTE);
  // inside the pack, while no signed copy or client format is uploaded: a small note at the foot that this copy is unsigned, so it is not sent by mistake
  if (inPack) doc.getPages().slice(first).forEach((p) => { const t = "Unsigned copy: to be signed and sealed. A signed copy, or the client's own format, uploaded for item 1 replaces this page."; p.drawText(t, { x: (PW - f.ital.widthOfTextAtSize(t, 7.5)) / 2, y: 22, size: 7.5, font: f.ital, color: MUTE }); });
}

// ---------- the cover: what is in the pack ----------
export async function cover(doc: PDFDocument, f: Fonts, x: PackData, states: ItemState[]) {
  const h = heads(x);
  await table(doc, f, { size: A4P, title: "COMPLIANCE DOCUMENTS", sub: `${x.invoice.invoice_no ?? `Draft bill ${x.invoice.bill_no}`} · salary months: ${periodLabel(x.months)}`, numbers: false, font: 8.5,
    meta: [["Establishment", h.establishment], ["Client", h.owner], ["Contractor", h.employer], ["PAN", h.pan]],
    cols: [{ h: "S no", w: 1.6, align: "center" }, { h: "Compliance", w: 10 }, { h: "Provided by", w: 3.4 }, { h: "Provided to", w: 3 }, { h: "Remarks", w: 8 }],
    rows: ITEMS.map((i) => { const s = states.find((z) => z.key === i.key)!; return [String(i.no), i.label, "Contractor", "HR SPOC", s.state === "ready" ? (s.note ? `Enclosed · ${s.note}` : "Enclosed") : s.state === "na" ? `Not applicable · ${s.note}` : `To follow · ${s.note}`]; }) });
}

/** Every uploaded file of an item, in month order, each under its own title */
export async function filesOf(doc: PDFDocument, f: Fonts, x: PackData, items: string[], read: (path: string) => Promise<Uint8Array | null>, label: (item: string, month: string | null) => string) {
  const fs = x.files.filter((z) => items.includes(z.item)).sort((a, b) => String(a.month).localeCompare(String(b.month)) || items.indexOf(a.item) - items.indexOf(b.item));
  for (const z of fs) await appendFile(doc, f, `${label(z.item, z.month)}${z.name ? ` (${z.name})` : ""}`, await read(z.path));
  return fs.length;
}
export const fileLabel = (item: string, month: string | null) => `${item === "undertaking" ? "HR Undertaking" : item === "payment_proof" ? "Payment proof" : item === "pt" ? "Professional tax" : item.startsWith("pf_") ? `PF ${PF_PARTS.find((p) => p.key === item)?.label ?? ""}` : "Document"}${month ? `, ${monthLabel(month)}` : ""}`;

export async function undertakingPdf(x: PackData, ref: UndertakingRef = {}): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc); await undertakingDraft(doc, f, x, ref);
  const pages = doc.getPages(); if (pages.length > 1) pages.forEach((p, i) => { const t = `Page ${i + 1} of ${pages.length}`; p.drawText(t, { x: (PW - f.reg.widthOfTextAtSize(t, 8.5)) / 2, y: 34, size: 8.5, font: f.reg, color: MUTE }); });
  return doc.save();
}

/** The pack's data for one salary month (user's decision, 29 Dec 2026: every register monthly, not combined): that month's payroll lines, attendance and
 *  payments, the people on them (in the register's order), the exits up to the month's end, and the leavers and statutory payments of that month. */
export function monthView(x: PackData, m: string): PackData {
  const end = monthEndOf(m); const lines = x.lines.filter((l) => l.pay_month === m); const lineIds = new Set(lines.map((l) => l.id));
  const attendance = x.attendance.filter((a) => a.work_date >= m && a.work_date <= end);
  const ids = new Set([...lines.map((l) => l.employee_id), ...attendance.map((a) => a.employee_id)]);
  return { ...x, months: [m], windowFrom: m, windowTo: end, runs: x.runs.filter((r) => r.pay_month === m), lines, attendance, people: x.people.filter((e) => ids.has(e.id)),
    exitOf: Object.fromEntries(Object.entries(x.exitOf).filter(([, v]) => v.lastDay <= end)), leavers: x.leavers.filter((l) => l.lastDay >= m && l.lastDay <= end),
    payments: x.payments.filter((p) => lineIds.has(p.line_id)), statutory: x.statutory.filter((z) => z.pay_month === m), files: x.files.filter((z) => !z.month || z.month === m) };
}

/** One item as its own PDF, or the whole pack (cover first, then 1 to 12) */
// the papers of a remittance recorded in Payroll → Statutory, in the order the client reads them: challan, ECR, receipt
const PAPER: Record<string, string> = { challan: "challan", ecr: "ECR", receipt: "payment receipt", other: "proof of payment" };
const byPaper = <T extends { kind: string }>(fs: T[]) => [...fs].sort((a, b) => ["challan", "ecr", "receipt", "other"].indexOf(a.kind) - ["challan", "ecr", "receipt", "other"].indexOf(b.kind));
export async function buildPart(x: PackData, states: ItemState[], part: ItemKey | "pack", o: { seal: boolean; read: (path: string) => Promise<Uint8Array | null>; photos: () => Promise<Record<string, Uint8Array | null>>; undertaking?: UndertakingRef; esi?: () => Promise<import("../esiStatement").EsiInput | null>; pt?: () => Promise<import("../ptStatement").PtInput | null> }): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc);
  const st = (k: ItemKey) => states.find((s) => s.key === k)!;
  // every register and statement is made month by month: one set of pages per salary month, each with its own heading and people
  const perMonth = async (fn: (v: PackData) => Promise<void>) => { if (!x.months.length) { await fn(x); return; } for (const m of x.months) await fn(monthView(x, m)); };
  const ofMonth = <T extends { months: { month: string }[] }>(input: T, v: PackData): T => ({ ...input, months: input.months.filter((mm) => `${mm.month}-01` === v.months[0]) });
  const add = async (k: ItemKey) => {
    const s = st(k), na = x.pack.na?.[k];
    if (na && s.state === "na" && k !== "pf" && k !== "pt") { await naNote(doc, f, x, k, na, o.seal); return; }
    switch (k) {
      case "undertaking": if (!(await filesOf(doc, f, x, ["undertaking"], o.read, fileLabel))) await undertakingDraft(doc, f, x, o.undertaking ?? {}, true); return;   // an uploaded file (the client's own format, or the signed copy) comes first; with none, the filled-in copy to sign
      case "form4": { const ph = await o.photos(); await perMonth((v) => form4(doc, f, v, ph)); return; }
      case "form1": await perMonth((v) => form1(doc, f, v)); return;
      case "payment_proof": await perMonth(async (v) => { await salarySummary(doc, f, v); await paymentsTable(doc, f, v); await filesOf(doc, f, v, ["payment_proof"], o.read, fileLabel); }); return;
      case "payslips": { const slips = x.months.flatMap((m) => x.lines.filter((l) => l.pay_month === m).map((l) => { const own = l.snapshot?.emp_no || x.people.find((e) => e.id === l.employee_id)?.emp_no || null;   // the employee code as on Form I (the client's code where the client numbers our people); a slip approved before the person was numbered takes today's number
        return { projectName: x.project.name, payMonth: m, line: { ...l, snapshot: { ...(l.snapshot || {}), emp_no: codeOf(x, { id: l.employee_id, emp_no: own }) || own } } }; })); if (!slips.length) { (await import("./attach")).notePage(doc, f, ITEM[k].label, "No approved payroll for these months."); return; } const src = await PDFDocument.load(await buildPayslips(slips)); (await doc.copyPages(src, src.getPageIndices())).forEach((p) => doc.addPage(p)); return; }
      case "recoveries": await perMonth((v) => recoveriesTable(doc, f, v)); return;
      case "attendance": await perMonth((v) => attendanceTable(doc, f, v)); return;
      case "pf": if (!x.pfRegistered) { await pfNote(doc, f, x, o.seal); return; } if (na) { await naNote(doc, f, x, k, na, o.seal); return; }
        await perMonth(async (v) => { for (const sp of v.statutory.filter((z) => z.kind === "pf")) for (const fl of byPaper(sp.files)) await appendFile(doc, f, `PF ${PAPER[fl.kind] ?? "proof"}, ${monthLabel(sp.pay_month)}${sp.challan_no ? ` (${sp.challan_no})` : ""}`, await o.read(fl.path));
          await filesOf(doc, f, v, ["pf_challan", "pf_ecr", "pf_receipt"], o.read, fileLabel); }); return;
      case "pt": if (na) { await naNote(doc, f, x, k, na, o.seal); return; } if (s.state === "na") { await naNote(doc, f, x, k, s.note, o.seal); return; }
        { const all = o.pt ? await o.pt() : null; const { ptPages } = await import("./ptStatement");
          await perMonth(async (v) => { const one = all ? ofMonth(all, v) : null; if (one && one.months.some((m) => m.rows.length)) await ptPages(doc, f, one);   // the month's PT statement, then its challans
            for (const sp of v.statutory.filter((z) => z.kind === "pt")) for (const fl of byPaper(sp.files)) await appendFile(doc, f, `Professional tax ${PAPER[fl.kind] ?? "proof"}, ${monthLabel(sp.pay_month)}${sp.challan_no ? ` (${sp.challan_no})` : ""}`, await o.read(fl.path));
            await filesOf(doc, f, v, ["pt"], o.read, fileLabel); }); }
        return;
      case "esi": if (na) { await naNote(doc, f, x, k, na, o.seal); return; } if (s.state === "na") { await naNote(doc, f, x, k, s.note, o.seal); return; }
        { const all = o.esi ? await o.esi() : null; const { esiPages } = await import("./esiStatement");
          await perMonth(async (v) => { const one = all ? ofMonth(all, v) : null; if (one && one.months.some((m) => m.rows.length)) await esiPages(doc, f, one, o.seal);   // the month's ESI statement, then its challan, statement and receipt
            for (const sp of v.statutory.filter((z) => z.kind === "esi")) for (const fl of byPaper(sp.files)) await appendFile(doc, f, `ESI ${fl.kind === "ecr" ? "contribution statement" : PAPER[fl.kind] ?? "proof"}, ${monthLabel(sp.pay_month)}${sp.challan_no ? ` (${sp.challan_no})` : ""}`, await o.read(fl.path)); }); }
        return;
      case "bonus": case "bonus_register": await bonusNote(doc, f, x, o.seal); return;
      case "left": await perMonth(async (v) => { await leftTable(doc, f, v); await settlementLetters(doc, f, v, o.seal, o.read); }); return;
    }
  };
  if (part === "pack") { await cover(doc, f, x, states); for (const i of ITEMS) { if (i.key === "bonus_register") continue; await add(i.key); } }   // one bonus note covers both bonus items (11 and 13)
  else await add(part);
  return doc.save();
}
