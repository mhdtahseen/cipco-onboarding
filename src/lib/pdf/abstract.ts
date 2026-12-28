import { degrees, rgb, type PDFPage, type RGB } from "pdf-lib";
import { drawStamp, embedFonts, newDoc, wrapPlain } from "./common";
import { COMPANY } from "../company";
import { money, qtyText } from "../invoice";
import { abstractValue, isWeightUnit, sectionsOf, unitKg, type AbstractLine, type Measurement } from "../abstract";

// The abstract of a running bill (docs/ABSTRACT.md), laid out as the sample the user approved (2026-12-24): page 1 the abstract of quantities
// (both parties, the bill's details, one row per billed work-order line with its sheet letter and a status tag), then one measurement sheet per line
// (ruled like a measurement book, with a result box: measured against billed, and what earlier bills claimed), then the certification. Landscape A4,
// because the abstract of quantities has twelve columns.
export type AbstractPdfInput = {
  billNo: number; invoiceNo: string | null; revision?: number; status: "draft" | "issued" | "cancelled";
  invoiceDate: string; period: string; work: string; poNo: string; poDate: string;
  client: string; project: string;
  lines: AbstractLine[];
  invoiceTaxable: number;
  withSeal?: boolean;
};

const W = 841.89, H = 595.28, M = 36, CW = W - 2 * M, BOTTOM = 46;
const ink = rgb(0.11, 0.13, 0.19), mute = rgb(0.36, 0.4, 0.46), grid = rgb(0.81, 0.83, 0.86), brand = rgb(0.12, 0.31, 0.64), brandSoft = rgb(0.91, 0.93, 0.976);
const TAG: Record<"ok" | "short" | "wait", { fg: RGB; bg: RGB }> = {
  ok: { fg: rgb(0.12, 0.48, 0.3), bg: rgb(0.9, 0.96, 0.925) }, short: { fg: rgb(0.7, 0.15, 0.12), bg: rgb(0.984, 0.914, 0.906) }, wait: { fg: rgb(0.54, 0.35, 0), bg: rgb(0.988, 0.945, 0.847) } };
const kg = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const dim = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 }));
const d3 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 }));
const q3 = (v: number) => Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });   // quantities on the abstract of quantities, like a measurement book

/** "1.70 · 3070723 · Fabrication of grating / trench covers" → the PO line no., and the description with its service code after it */
export function splitLine(description: string): { no: string; text: string } {
  const p = description.split(" · ");
  if (p.length >= 2 && /^\d+(\.\d+)*$/.test(p[0].trim())) { const code = p.length >= 3 && /^\d{5,}$/.test(p[1].trim()) ? p[1].trim() : ""; const text = p.slice(code ? 2 : 1).join(" · "); return { no: p[0].trim(), text: code ? `${text} (${code})` : text }; }
  return { no: "", text: description };
}
/** The tag of a line: Supported, Short by x, Over by x, No measurements */
export function lineTag(l: AbstractLine): { text: string; kind: "ok" | "short" | "wait" } {
  if (l.status === "match") return { text: "Supported", kind: "ok" };
  if (l.status === "none") return { text: "No measurements", kind: "wait" };
  return { text: `${l.status === "short" ? "Short" : "Over"} ${qtyText(Math.abs(l.measured - l.thisBill))}`, kind: "short" };
}

type Col = { head: string; w: number; right?: boolean };
type Cell = { t: string; bold?: boolean; color?: RGB; tag?: "ok" | "short" | "wait"; lead?: string };   // tag: t drawn as a filled tag, after `lead` in bold

export async function buildAbstract(d: AbstractPdfInput): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc);
  let page: PDFPage = doc.addPage([W, H]); let y = H - M;
  const newPage = () => { page = doc.addPage([W, H]); y = H - M; };
  const txt = (t: string, x: number, yy: number, size = 8.5, font = f.reg, color = ink) => { if (t) page.drawText(t, { x, y: yy, size, font, color }); };
  const right = (t: string, xr: number, yy: number, size = 8.5, font = f.reg, color = ink) => txt(t, xr - font.widthOfTextAtSize(t, size), yy, size, font, color);
  const caption = (t: string) => { txt(t.toUpperCase(), M, y, 7, f.reg, mute); y -= 14; };
  /** a small filled tag, as the sample's Supported / Short / Weights needed */
  const tag = (t: string, kind: "ok" | "short" | "wait", x: number, yy: number, size = 7.5) => { const w = f.bold.widthOfTextAtSize(t, size) + 10; page.drawRectangle({ x, y: yy - 3.5, width: w, height: size + 6, color: TAG[kind].bg }); txt(t, x + 5, yy, size, f.bold, TAG[kind].fg); return w; };

  // ── ruled tables: a soft header, every cell boxed ──
  const head = (cols: Col[]) => {
    let x = M; const h = 17;
    cols.forEach((c) => { page.drawRectangle({ x, y: y - h, width: c.w, height: h, color: brandSoft, borderColor: grid, borderWidth: 0.6 });
      const t = c.head.toUpperCase(); let s = 6.8; while (s > 5.2 && f.bold.widthOfTextAtSize(t, s) > c.w - 8) s -= 0.2; const tw = f.bold.widthOfTextAtSize(t, s);
      txt(t, c.right ? x + c.w - 5 - tw : x + 5, y - 11.5, s, f.bold, ink); x += c.w; });
    y -= h;
  };
  /** one row; every text column wraps onto as many lines as it needs (numbers and tags stay on one line, shrunk to fit), so nothing runs into the next column */
  const row = (cols: Col[], cells: Cell[], _wrapCol: number, onBreak: () => void, opts: { total?: boolean } = {}) => {
    const fontOf = (ce: Cell) => (ce.bold || opts.total ? f.bold : f.reg);
    const wrapped = cells.map((ce, i) => (cols[i].right || ce.tag || !ce.t ? null : ce.t.split("\n").flatMap((part) => wrapPlain(fontOf(ce), part, 8.2, cols[i].w - 10))));   // a line break in the text starts a new line
    const h = Math.max(1, ...wrapped.map((w) => (w ? w.length : 1))) * 10.5 + 7;
    if (y - h < BOTTOM) { newPage(); onBreak(); }
    let x = M;
    cols.forEach((c, i) => { const ce = cells[i]; const font = fontOf(ce); page.drawRectangle({ x, y: y - h, width: c.w, height: h, borderColor: grid, borderWidth: 0.6 });
      const ls = wrapped[i];
      if (ce.tag) { const lw = ce.lead ? f.bold.widthOfTextAtSize(ce.lead, 8.2) + 5 : 0; if (ce.lead) txt(ce.lead, x + 5, y - 11.5, 8.2, f.bold); tag(ce.t, ce.tag, x + 5 + lw, y - 11.5, 6.5); }
      else if (ls) ls.forEach((ln, k) => { let sz = 8.2; while (sz > 5.8 && font.widthOfTextAtSize(ln, sz) > c.w - 8) sz -= 0.2; txt(ln, x + 5, y - 11.5 - k * 10.5, sz, font, ce.color ?? ink); })   // (a single word wider than the column still shrinks)
      else if (ce.t) { let sz = 8.2; while (sz > 5.8 && font.widthOfTextAtSize(ce.t, sz) > c.w - 8) sz -= 0.2; const tw = font.widthOfTextAtSize(ce.t, sz); txt(ce.t, c.right ? x + c.w - 5 - tw : x + 5, y - 11.5, sz, font, ce.color ?? ink); }
      x += c.w; });
    if (opts.total) page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 1.4, color: ink });
    y -= h;
  };

  // ── page 1: both parties, the bill, the abstract of quantities ──
  caption("Page 1 · Abstract of quantities");
  txt(COMPANY.name, M, y, 13, f.bold); right(d.client, W - M, y, 13, f.bold); y -= 13;
  txt(`Abstract of work done, with Running Account Bill ${d.billNo}`, M, y, 8.5, f.reg, mute); right(`PO ${d.poNo}${d.poDate ? ` dated ${d.poDate}` : ""}`, W - M, y, 8.5, f.reg, mute); y -= 9;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 2, color: brand }); y -= 18;
  const meta: [string, string][] = [["Invoice", `${d.invoiceNo ? `${d.invoiceNo}${Number(d.revision) > 0 ? ` (Rev. ${d.revision})` : ""}` : `Bill ${d.billNo} (draft)`}, dated ${d.invoiceDate}`], ["Work", d.work], ["Period", d.period], ["Taxable value", `₹${money(d.invoiceTaxable)}`]];
  const mw = CW / 4; let mh = 0;
  meta.forEach(([k, v], i) => { const x = M + i * mw; txt(k.toUpperCase(), x, y, 6.8, f.reg, mute); const ls = wrapPlain(f.reg, v, 9, mw - 14); ls.forEach((ln, kk) => txt(ln, x, y - 12 - kk * 11, 9, f.reg, ink)); mh = Math.max(mh, ls.length); });
  y -= 12 + mh * 11 + 10;

  const S: Col[] = [{ head: "PO line", w: 40 }, { head: "Description", w: 170 }, { head: "Unit", w: 32 }, { head: "PO qty", w: 56, right: true }, { head: "Earlier", w: 50, right: true }, { head: "This bill", w: 56, right: true },
    { head: "To date", w: 56, right: true }, { head: "Balance", w: 56, right: true }, { head: "Rate ₹", w: 56, right: true }, { head: "Amount ₹", w: 76, right: true }, { head: "Measured", w: 52, right: true }, { head: "Sheet", w: 69.89 }];
  const sHead = () => { caption("Abstract of quantities, continued"); head(S); }; head(S);
  for (const l of d.lines) {
    const p = splitLine(l.item.description), toDate = l.earlier + l.thisBill, tg = lineTag(l);
    const secs = sectionsOf(l.rows.filter((m) => m.kind !== "note")), named = secs.length > 0 && secs[0].name !== null;
    row(S, [{ t: p.no }, { t: p.text }, { t: l.item.unit }, { t: l.item.poQty ? q3(l.item.poQty) : "—" }, { t: q3(l.earlier) }, { t: q3(l.thisBill), bold: true }, { t: q3(toDate) }, { t: l.item.poQty ? q3(l.item.poQty - toDate) : "—" },
      { t: money(l.item.rate) }, { t: money(Math.round(l.thisBill * l.item.rate * 100) / 100) }, { t: l.status === "none" ? "—" : q3(l.measured) }, { t: tg.text, tag: tg.kind, lead: l.sheet }], 1, sHead);
    // a row of its own for each sub-section of the line's sheet: no PO line number, its share of this bill at the line's rate, in grey
    // (they add up to the line above, which is the one counted in the total)
    if (named) secs.forEach((g, i) => row(S, [{ t: "" }, { t: `${l.sheet}${i + 1}  ${g.name}`, color: mute }, { t: l.item.unit, color: mute }, { t: "" }, { t: "" }, { t: q3(g.qty), color: mute }, { t: "" }, { t: "" },
      { t: money(l.item.rate), color: mute }, { t: money(Math.round(g.qty * l.item.rate * 100) / 100), color: mute }, { t: q3(g.qty), color: mute }, { t: `${l.sheet}${i + 1}`, color: mute }], 1, sHead));
  }
  const total = abstractValue(d.lines), same = Math.abs(total - d.invoiceTaxable) < 0.01;
  { // the total row, spanning to the amount column
    const h = 19; if (y - h < BOTTOM) { newPage(); sHead(); }
    const span = S.slice(0, 9).reduce((s, c) => s + c.w, 0); page.drawRectangle({ x: M, y: y - h, width: span, height: h, borderColor: grid, borderWidth: 0.6 }); page.drawRectangle({ x: M + span, y: y - h, width: S[9].w, height: h, borderColor: grid, borderWidth: 0.6 });
    page.drawRectangle({ x: M + span + S[9].w, y: y - h, width: S[10].w + S[11].w, height: h, borderColor: grid, borderWidth: 0.6 }); page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 1.4, color: ink });
    txt(same ? "Total, equal to the invoice's taxable value" : "Total", M + 5, y - 12.5, 8.5, f.bold); right(money(total), M + span + S[9].w - 5, y - 12.5, 8.5, f.bold); y -= h + 12;
  }
  if (!same) { txt(`The invoice's taxable value is ₹${money(d.invoiceTaxable)}: it differs from this total by ₹${money(Math.abs(total - d.invoiceTaxable))}.`, M, y, 8.5, f.reg, TAG.short.fg); y -= 12; }
  for (const ln of wrapPlain(f.reg, "ind = inch-dia-metre (pipe diameter in inches × length in metres). “Measured” is the total of that line's measurement sheet. “Earlier” is what the bills before this one claimed on the line.", 8, CW)) { txt(ln, M, y, 8, f.reg, mute); y -= 10.5; }

  // ── one measurement sheet per line ──
  for (const l of d.lines) {
    newPage(); const p = splitLine(l.item.description);
    const rows = l.rows.filter((m) => m.kind !== "note"), notes = l.rows.filter((m) => m.kind === "note"); const byWeight = isWeightUnit(l.item.unit);
    const sized = rows.some((m) => m.kind === "plate" || m.kind === "length"), anyRef = rows.some((m) => !!m.ref), anyPct = rows.some((m) => Number(m.pct) < 100), manyNos = rows.some((m) => Number(m.nos) !== 1);
    caption(`Sheet ${l.sheet} · Measurement`);
    const rt = `₹${money(l.item.rate)} / ${l.item.unit}${byWeight && sized ? " · steel at 7.85 g/cm³" : byWeight ? " · weight from the packing list" : ""}`; const rw = f.reg.widthOfTextAtSize(rt, 8.5);
    const titleLines = wrapPlain(f.bold, `${p.no ? `PO line ${p.no} · ` : ""}${p.text}`, 11.5, CW - rw - 24); titleLines.forEach((ln, k) => txt(ln, M, y - k * 14, 11.5, f.bold)); right(rt, W - M, y, 8.5, f.reg, mute); y -= titleLines.length * 14 + 6;

    // the columns this sheet needs (a plate sheet has sizes; an equipment sheet has references; a pipe sheet has diameter and length)
    const fixed: Col[] = byWeight
      ? [...(sized ? [{ head: "L mm", w: 58, right: true }, { head: "B mm", w: 58, right: true }, { head: "T mm", w: 48, right: true }] : []), { head: "Nos", w: 46, right: true }, { head: "Unit kg", w: 74, right: true },
          ...(anyPct ? [{ head: "Share %", w: 48, right: true }] : []), { head: "Weight kg", w: 92, right: true }]
      : [{ head: "Dia inch", w: 64, right: true }, { head: "Length m", w: 74, right: true }, ...(manyNos ? [{ head: "Nos", w: 46, right: true }] : []), ...(anyPct ? [{ head: "Share %", w: 48, right: true }] : []), { head: l.item.unit === "ind" || /in/i.test(l.item.unit) ? "inch-dia-m" : `Qty ${l.item.unit}`, w: 92, right: true }];
    const refW = anyRef ? (rows.some((m) => (m.ref || "").length > 48) ? 262 : 190) : 0, itemW = CW - 28 - refW - fixed.reduce((s, c) => s + c.w, 0);
    const C: Col[] = [{ head: "#", w: 28 }, { head: byWeight ? (sized ? "Item" : "Equipment / material") : "Line", w: itemW }, ...(anyRef ? [{ head: "Reference", w: refW }] : []), ...fixed];
    const cHead = () => { caption(`Sheet ${l.sheet} · Measurement, continued · ${p.no ? `PO line ${p.no}` : p.text}`); head(C); };   // on a new page of the same sheet
    if (!rows.length) { txt("No measurements have been entered for this line.", M, y - 4, 9, f.ital, TAG.short.fg); y -= 22; }
    else {
      head(C); let n = 0;
      const groups = sectionsOf(rows), named = groups[0]?.name !== null;
      /** a full-width band: a sub-section's heading, or its sub-total with the quantity at the right */
      const band = (label: string, value: string | null, o: { fill?: boolean } = {}) => {
        const h = 17; if (y - h < BOTTOM) { newPage(); cHead(); } const lastW = C[C.length - 1].w;
        if (value === null) page.drawRectangle({ x: M, y: y - h, width: CW, height: h, color: o.fill ? brandSoft : undefined, borderColor: grid, borderWidth: 0.6 });
        else { page.drawRectangle({ x: M, y: y - h, width: CW - lastW, height: h, borderColor: grid, borderWidth: 0.6 }); page.drawRectangle({ x: M + CW - lastW, y: y - h, width: lastW, height: h, borderColor: grid, borderWidth: 0.6 }); }
        txt(label, M + 5, y - 11.5, 8.2, f.bold, value === null ? brand : ink); if (value !== null) right(value, M + CW - 5, y - 11.5, 8.2, f.bold); y -= h;
      };
      for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      if (named) { band(`${l.sheet}${gi + 1}   ${g.name}`, null, { fill: true }); n = 0; }   // numbering starts again in each sub-section
      for (const m of g.rows) {
        const num = m.is_part ? "" : String(++n); const item = `${m.is_part ? "· " : ""}${m.label}${m.kind === "length" ? ` (${d3(m.unit_wt)} kg/m)` : ""}`; const col = m.is_part ? mute : ink;
        const cells: Cell[] = [{ t: num }, { t: item, color: col }, ...(anyRef ? [{ t: m.ref || "", color: col }] : [])];
        if (byWeight) {
          if (sized) cells.push({ t: m.kind === "weight" ? "—" : dim(m.l_mm), color: col }, { t: m.kind === "plate" ? dim(m.b_mm) : "—", color: col }, { t: m.kind === "plate" ? dim(m.t_mm) : "—", color: col });
          cells.push({ t: dim(m.nos), color: col }, { t: m.kind === "weight" ? dim(unitKg(m)) : d3(unitKg(m)), color: col }); if (anyPct) cells.push({ t: Number(m.pct) < 100 ? dim(m.pct) : "", color: col });
          cells.push({ t: m.is_part ? "in the row above" : kg(m.weight_kg), color: col });
        } else {
          cells.push({ t: m.kind === "pipe" ? dim(m.dia_in) : "—", color: col }, { t: m.kind === "pipe" ? dim(m.length_m) : "—", color: col }); if (manyNos) cells.push({ t: dim(m.nos), color: col }); if (anyPct) cells.push({ t: Number(m.pct) < 100 ? dim(m.pct) : "", color: col });
          cells.push({ t: m.is_part ? "in the row above" : qtyText(Number(m.qty)), color: col });
        }
        row(C, cells, 1, cHead);
      }
      if (named) band(`Sub-total ${l.sheet}${gi + 1}  ·  ${q3(g.qty)} ${l.item.unit}`, byWeight ? kg(g.kg) : qtyText(g.qty));
      }
      // total measured, spanning to the last column
      const h = 19; if (y - h < BOTTOM) { newPage(); cHead(); } const lastW = C[C.length - 1].w;
      page.drawRectangle({ x: M, y: y - h, width: CW - lastW, height: h, borderColor: grid, borderWidth: 0.6 }); page.drawRectangle({ x: M + CW - lastW, y: y - h, width: lastW, height: h, borderColor: grid, borderWidth: 0.6 }); page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 1.4, color: ink });
      txt("Total measured", M + 5, y - 12.5, 8.5, f.bold);
      right(byWeight ? kg(rows.filter((m) => !m.is_part).reduce((s, m) => s + Number(m.weight_kg || 0), 0)) : qtyText(l.measured), M + CW - 5, y - 12.5, 8.5, f.bold); y -= h;
    }
    // the result box: measured against billed, then how this bill continues the earlier ones
    const noteLines = notes.flatMap((nt) => wrapPlain(f.reg, nt.label, 8.5, CW)); const LOW = 34;   // the footer is at 24
    y -= 12; if (y - 52 - noteLines.length * 11.5 < LOW - 11.5 && rows.length) newPage();
    const tg = lineTag(l), u = l.item.unit; page.drawRectangle({ x: M, y: y - 40, width: CW, height: 40, borderColor: grid, borderWidth: 0.8 });
    let x = M + 10; const pair = (k: string, v: string) => { txt(k, x, y - 15, 9, f.reg); x += f.reg.widthOfTextAtSize(k, 9) + 5; txt(v, x, y - 15, 9, f.bold); x += f.bold.widthOfTextAtSize(v, 9) + 26; };
    pair("Measured", `${q3(l.measured)} ${u}`); pair("Billed this bill", `${q3(l.thisBill)} ${u}`); tag(tg.kind === "ok" ? "Supported" : tg.kind === "wait" ? tg.text : `${tg.text} ${u}`, tg.kind, x, y - 15, 7.5);
    txt(`Earlier bills ${q3(l.earlier)} ${u}  ·  To date ${q3(l.earlier + l.thisBill)} ${u}${l.item.poQty ? `  ·  PO quantity ${q3(l.item.poQty)} ${u}  ·  Balance ${q3(l.item.poQty - l.earlier - l.thisBill)} ${u}` : ""}`, M + 10, y - 31, 8, f.reg, mute);
    y -= 52;
    for (const ln of noteLines) { if (y < LOW) newPage(); txt(ln, M, y, 8.5, f.reg, mute); y -= 11.5; }
  }

  // ── certification ──
  if (y - 150 < BOTTOM) newPage(); else y -= 16;
  caption("Certification"); txt("Certified that the work above was carried out and measured at site", M, y, 11, f.bold); y -= 14;
  const bw = (CW - 28) / 3, bh = 92, by = y - bh; const boxes: [string, string][] = [["Prepared by", `Site Engineer, ${COMPANY.short || "the contractor"}`], ["Checked by", `For ${COMPANY.name}`], ["Verified by", `Engineer in charge, ${d.client}`]];
  boxes.forEach(([a, b], i) => { const bx = M + i * (bw + 14); page.drawRectangle({ x: bx, y: by, width: bw, height: bh, borderColor: grid, borderWidth: 0.8 });
    txt(a, bx + 10, y - 16, 9, f.bold); let s = 8; while (s > 6 && f.reg.widthOfTextAtSize(b, s) > bw - 20) s -= 0.25; txt(b, bx + 10, by + 20, s, f.reg, mute); txt(i === 1 ? "Name · Signature · Seal · Date" : "Name · Signature · Date", bx + 10, by + 9, 8, f.reg, mute); });
  if (d.withSeal !== false) await drawStamp(doc, page, { x: M + bw + 14 + bw - 132, top: H - (by + bh - 8), signW: 62, signMaxH: 30, sealW: 44 });

  const pages = doc.getPages(); const tagLine = `${d.invoiceNo ? `${d.invoiceNo}${Number(d.revision) > 0 ? ` Rev. ${d.revision}` : ""}` : `Bill ${d.billNo}, draft`}  ·  Abstract`;
  pages.forEach((pg, i) => pg.drawText(`Page ${i + 1} of ${pages.length}  ·  ${tagLine}`, { x: M, y: 24, size: 7.5, font: f.reg, color: mute }));
  if (d.status === "cancelled") pages.forEach((pg) => pg.drawText("CANCELLED", { x: 250, y: 220, size: 80, font: f.bold, color: rgb(0.85, 0.2, 0.2), opacity: 0.18, rotate: degrees(25) }));
  if (d.status === "draft") pages.forEach((pg) => pg.drawText("DRAFT", { x: 260, y: 220, size: 90, font: f.bold, color: rgb(0.4, 0.45, 0.55), opacity: 0.1, rotate: degrees(25) }));
  return doc.save();
}

export type { Measurement };
