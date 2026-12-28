import { PDFDocument, PDFFont, PDFImage, rgb } from "pdf-lib";
import { COMPANY } from "../company";
import { fmtDateLong } from "../format";
import { costSentence, fillClient, itemPrint, money, rateOnlyNote, totals, type Quote, type QItem } from "../quote";
import { Fonts, embedFonts, newDoc, readAsset, wrapPlain } from "./common";
import { BOTTOM, H, INK, ML, MR, TOP, TOP_P1, W, Writer } from "./letters";

// Quotation layout: cover letter, quotation table + notes + terms, optional scope of work, then the two supply lists.
class QWriter extends Writer {
  mark?: PDFImage;
  constructor(doc: PDFDocument, f: Fonts) { super(doc, f); this.line3 = COMPANY.quoteLine3; }
  async watermark() {
    this.mark ??= await this.doc.embedPng(await readAsset("logo.png"));
    const w = 380, h = (w * this.mark.height) / this.mark.width;
    this.page.drawImage(this.mark, { x: (W - w) / 2, y: (H - h) / 2 - 20, width: w, height: h, opacity: 0.07 });
  }
  async start() { this.page = this.doc.addPage([W, H]); await this.watermark(); this.y = TOP_P1; await this.header(); }
  async newPage() { await super.newPage(); await this.watermark(); }
}

const BLUEFILL = rgb(0.64, 0.77, 0.95), LINE = rgb(0, 0, 0);
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

async function list(w: QWriter, items: string[], o: { font: PDFFont; numbered?: boolean; size?: number }) {
  const size = o.size ?? 10, lh = size * 1.55, x0 = ML + 26, width = W - MR - x0;
  for (let i = 0; i < items.length; i++) {
    const ls = wrapPlain(o.font, items[i], size, width);
    await w.ensure(lh * Math.min(ls.length, 2));
    for (let j = 0; j < ls.length; j++) {
      await w.ensure(lh); w.y += lh;
      if (j === 0) w.page.drawText(o.numbered ? `${i + 1}.` : "•", { x: o.numbered ? x0 - 22 : x0 - 12, y: H - w.y, size, font: o.font, color: INK });
      w.page.drawText(ls[j], { x: x0, y: H - w.y, size, font: o.font, color: INK });
    }
    w.y += size * 0.6;
  }
}

/** A line of a table cell: plain text, or with a bold lead-in ("Includes: …") and its own size and colour */
type Ln = { t: string; lead?: string; size?: number; grey?: boolean };
const GREY = rgb(0.3, 0.32, 0.38);
function itemCells(i: QItem, n: number) {
  const p = itemPrint(i);
  return { sl: String(n), desc: lines(i.desc).join(" "), qty: [p.qty, ...(p.qty === "1 lot" ? [] : lines(i.note))], rate: p.rate, amount: p.amount,
    includes: (i.includes || []).map((x) => x.trim()).filter(Boolean), excludes: (i.excludes || []).map((x) => x.trim()).filter(Boolean) };
}
/** "Includes: a; b; c" wrapped to the column, the lead-in in bold on the first line */
function leadLines(f: Fonts, lead: string, items: string[], size: number, width: number): Ln[] {
  if (!items.length) return [];
  // one sentence: "a; b; c" (an abbreviation keeps its capitals)
  const text = items.map((x, i) => { const t = x.replace(/[.;]\s*$/, ""); return i > 0 && /^[A-Z](?:[a-z]|\s)/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; }).join("; "), lw = f.bold.widthOfTextAtSize(lead + " ", size);
  const words = text.split(/\s+/); const out: Ln[] = []; let cur = "", first = true;
  for (const w of words) {
    const room = first ? width - lw : width; const next = cur ? `${cur} ${w}` : w;
    if (f.reg.widthOfTextAtSize(next, size) > room && cur) { out.push(first ? { lead, t: cur, size, grey: true } : { t: cur, size, grey: true }); first = false; cur = w; } else cur = next;
  }
  if (cur || first) out.push(first ? { lead, t: cur, size, grey: true } : { t: cur, size, grey: true });
  return out;
}

export async function buildQuotationPdf(q: Quote, refNo: string): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc); const w = new QWriter(doc, f);
  const fill = (t: string) => fillClient(t, q);
  await w.start();

  // ── Cover letter ──
  w.y = TOP_P1 + 4;
  const labelled = (label: string, value: string, bold = false) => {
    const lw = f.bold.widthOfTextAtSize(label + " ", 10), vf = bold ? f.bold : f.reg, vw = vf.widthOfTextAtSize(value, 10);
    w.page.drawText(label + " ", { x: W - MR - lw - vw, y: H - w.y, size: 10, font: f.bold, color: INK });
    w.page.drawText(value, { x: W - MR - vw, y: H - w.y, size: 10, font: vf, color: INK });
  };
  w.text("To,", ML, 10, f.reg); labelled("Ref:", refNo); w.y += 15;
  w.text(q.client_name, ML, 10, f.bold); labelled("Date:", fmtDateLong(q.quote_date)); w.y += 15;
  for (const l of lines(q.client_address)) { w.text(l, ML, 10, f.reg); w.y += 15; }
  // a rework: the client sees which quotation this one replaces
  if (q.supersedes_ref) { w.y += 6; for (const l of wrapPlain(f.reg, `This quotation supersedes our quotation ${q.supersedes_ref}${q.supersedes_date ? ` dated ${fmtDateLong(q.supersedes_date)}` : ""}, which stands withdrawn.`, 9.5, W - ML - MR)) { w.text(l, ML, 9.5, f.reg); w.y += 13; } }
  w.y += 22;
  for (const l of wrapPlain(f.bold, `Subject: ${q.subject}`, 11, W - ML - MR - 30)) { w.center(l, 11, f.bold); w.y += 15; }
  w.y += 12;
  if (q.kind_attn.trim()) { w.text("Kind Attention: ", ML, 10, f.reg); w.text(q.kind_attn, ML + f.reg.widthOfTextAtSize("Kind Attention: ", 10), 10, f.bold); w.y += 24; }
  w.text("Dear Sir,", ML, 10, f.reg); w.y += 8;
  for (const p of q.intro.split(/\n\s*\n/).filter((x) => x.trim())) await w.para(p.trim(), { gap: 10 });
  w.y += 4; await w.para("Thanking you", { gap: 12 });
  await w.ensure(90); w.y += 12;
  w.text("Yours faithfully,", ML, 10, f.reg); w.y += 14;
  w.text(`For ${COMPANY.name}.`, ML, 10, f.bold); w.y += 14;
  if (q.signatory.trim()) w.text(q.signatory.trim(), ML, 10, f.bold);

  // ── Quotation table, notes, terms ──
  await w.newPage(); w.y = TOP + 24;
  w.center("Quotation", 13, f.bold); w.y += 26;
  // the description column is the widest: what a line includes and excludes prints under it
  const cols = [36, 195, 70, 76, 86], x0 = ML, tw = cols.reduce((a, b) => a + b, 0), size = 9.5, lh = 12.5;
  // a cell's lines laid out once, so the row height and what is drawn always agree: the offset of each line from the row's top, and the cell's height
  const layout = (cell: (Ln | string)[]) => {
    let off = 14, prevPlain = true; const at: number[] = [];
    cell.forEach((raw, i) => { const styled = typeof raw !== "string";
      if (i > 0) off += styled ? (raw as Ln).size! + 3 + (prevPlain ? 3 : 0) : lh;   // a little space between the description and its first "Includes" line
      at.push(off); prevPlain = !styled; });
    return { at, h: (cell.length ? off : 14) - 14 + lh + 10 };
  };
  const drawRow = async (cells: (Ln | string)[][], o: { bold?: boolean; fill?: boolean; center?: boolean[] } = {}) => {
    const lay = cells.map(layout); const h = Math.max(...lay.map((x) => x.h)); await w.ensure(h);
    const top = w.y, bottom = H - top - h, font = o.bold ? f.bold : f.reg;
    if (o.fill) w.page.drawRectangle({ x: x0, y: bottom, width: tw, height: h, color: BLUEFILL });
    let cx = x0;
    cols.forEach((cw, c) => {
      w.page.drawRectangle({ x: cx, y: bottom, width: cw, height: h, borderColor: LINE, borderWidth: 0.8 });
      (cells[c] || []).forEach((raw, i) => {
        const l: Ln = typeof raw === "string" ? { t: raw } : raw; const sz = l.size ?? size, color = l.grey ? GREY : INK, yy = top + lay[c].at[i];
        let tx = o.center?.[c] ? cx + (cw - font.widthOfTextAtSize(l.t, sz)) / 2 : cx + 6;
        if (l.lead) { w.page.drawText(l.lead, { x: tx, y: H - yy, size: sz, font: f.bold, color }); tx += f.bold.widthOfTextAtSize(l.lead + " ", sz); }
        if (l.t) w.page.drawText(l.t, { x: tx, y: H - yy, size: sz, font: typeof raw === "string" ? font : f.reg, color });
      });
      cx += cw;
    });
    w.y += h;
  };
  const wrapCell = (t: string, c: number, font = f.reg) => (t ? wrapPlain(font, t, size, cols[c] - 12) : []);
  await drawRow([["Sl. No."], ["Description"], ["Qty"], ["Rate"], ["Amount"]], { bold: true, fill: true, center: [true, true, true, true, true] });
  for (let n = 0; n < q.items.length; n++) {
    const c = itemCells(q.items[n], n + 1);
    const desc: (Ln | string)[] = [...wrapCell(c.desc, 1), ...leadLines(f, "Includes:", c.includes.map(fill), 8.5, cols[1] - 12), ...leadLines(f, "Excludes:", c.excludes.map(fill), 8.5, cols[1] - 12)];
    await drawRow([[c.sl], desc, c.qty.flatMap((t2) => wrapCell(t2, 2)), wrapCell(c.rate, 3), wrapCell(c.amount, 4)]);
  }
  const t = totals(q.items);
  const sumRow = (label: string, v: number, bold = true) => drawRow([[], wrapCell(label, 1, bold ? f.bold : f.reg), [], [], wrapCell(money(v), 4, bold ? f.bold : f.reg)], { bold });
  // with lines quoted at a unit rate only, the total says what it covers; with nothing priced it is left out
  const fixedOnly = t.rateOnly.length > 0;
  if ((q.show_total || q.show_gst) && t.total > 0) await sumRow(fixedOnly ? "Total (fixed-quantity items)" : "Total", t.total);
  if (q.show_gst && t.total > 0) { await sumRow("GST @ 18%", t.gst, false); await sumRow(fixedOnly ? "Grand total (fixed-quantity items, incl. GST)" : "Grand Total (incl. GST)", t.grand); }
  if (fixedOnly) { w.y += 10; for (const l of wrapPlain(f.ital, rateOnlyNote(q, t.rateOnly), 9.5, tw)) { await w.ensure(14); w.y += 13; w.page.drawText(l, { x: x0, y: H - w.y, size: 9.5, font: f.ital, color: INK }); } }

  const notes = q.notes.map((n) => fill(n).trim()).filter(Boolean);
  if (notes.length) { await w.ensure(70); w.y += 26; w.text("NOTE :", ML - 12, 10, f.ital); w.y += 6; await list(w, notes, { font: f.ital, size: 9.5 }); }

  const terms = q.terms.filter((x) => x.label.trim() && x.value.trim());
  if (terms.length) {
    await w.ensure(80); w.y += 30; w.text("TERMS AND CONDITIONS", ML, 10.5, f.bold); w.y += 8;
    for (const tm of terms) {
      const vl = lines(fill(tm.value)).flatMap((l) => wrapPlain(f.reg, l, 10, W - MR - (ML + 160)));
      await w.ensure(lh * vl.length + 8); w.y += 16;
      w.text(tm.label, ML + 8, 10, f.reg);
      vl.forEach((l, i) => { w.page.drawText(l, { x: ML + 160, y: H - w.y - i * 13.5, size: 10, font: f.reg, color: INK }); });
      w.y += (vl.length - 1) * 13.5 + 4;
    }
  }

  // ── Optional scope of work ──
  const scope = q.include_scope ? q.scope.map((x) => fill(x).trim()).filter(Boolean) : [];
  if (scope.length) {
    await w.newPage(); w.y = TOP + 24;
    w.center("Scope of Work", 13, f.bold); w.y += 8; w.page.drawLine({ start: { x: W / 2 - 52, y: H - w.y }, end: { x: W / 2 + 52, y: H - w.y }, thickness: 0.8, color: INK }); w.y += 10;
    await list(w, scope, { font: f.reg, numbered: true });
  }

  // ── Supply lists ──
  const cs = q.client_supply.map((x) => fill(x).trim()).filter(Boolean), os = q.our_supply.map((x) => fill(x).trim()).filter(Boolean);
  const cc = (q.client_cost || []).map((x) => fill(x).trim()).filter(Boolean);   // supplied by the client, paid for by us (2026-12-quotation-pricing.sql)
  if (cs.length || os.length || cc.length) {
    await w.newPage(); w.y = TOP + 24; let any = false;
    const head = async (t2: string) => { if (any) { await w.ensure(120); w.y += 34; } any = true; w.center(t2, 11.5, f.bold); w.y += 8; };
    if (cs.length) { await head("Client's scope"); await list(w, cs, { font: f.reg, numbered: true }); }
    if (cc.length) { await head("Supplied by the client, at our cost"); await list(w, cc, { font: f.reg, numbered: true }); await w.para(costSentence(q), { x: ML + 4, width: W - ML - MR - 4, size: 10, gap: 0 }); }
    if (os.length) { await head(`${COMPANY.short}'s scope`); await list(w, os, { font: f.reg, numbered: true }); }
  }

  // every page: the reference at the left, "Page x of y" at the right
  const pages = doc.getPages(), mute = rgb(0.35, 0.35, 0.4);
  pages.forEach((p, i) => { const s2 = `Page ${i + 1} of ${pages.length}`; p.drawText(s2, { x: W - MR - f.reg.widthOfTextAtSize(s2, 8.5), y: 34, size: 8.5, font: f.reg, color: mute }); p.drawText(`Ref: ${refNo}`, { x: ML, y: 34, size: 8.5, font: f.reg, color: mute }); });
  return doc.save();
}
