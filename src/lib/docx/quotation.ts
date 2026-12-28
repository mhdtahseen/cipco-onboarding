import {
  AlignmentType, BorderStyle, Document, Footer, Header, HorizontalPositionRelativeFrom, ImageRun, LineRuleType, Packer, PageNumber, Paragraph,
  ShadingType, Table, TableCell, TableLayoutType, TableRow, TabStopType, TextRun, TextWrappingType, VerticalPositionRelativeFrom, WidthType,
  type IParagraphOptions, type ParagraphChild,
} from "docx";
import { COMPANY } from "../company";
import { fmtDateLong } from "../format";
import { costSentence, fillClient, itemPrint, money, rateOnlyNote, totals, type Quote, type QItem } from "../quote";
import { readAsset } from "../pdf/common";

// The quotation as an editable Word file, laid out like the PDF (src/lib/pdf/quotation.ts): letterhead on page 1, faded logo behind every page,
// cover letter, quotation table + notes + terms, optional scope of work, the two supply lists, page numbers. Inter is embedded in the file so it
// looks the same on a computer that does not have it. Keep the two in step when the PDF layout changes.
const PT = 20;                               // twips per point
const px = (pt: number) => Math.round((pt * 96) / 72);
const W = 595.28, H = 841.89, ML = 66, MR = 66, TW = W - ML - MR;
const INK = "1F2433", BLUE = "1A4D9E", BLUEFILL = "A3C4F2", GREY = "595966", FONT = "Inter";
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

const run = (text: string, o: { bold?: boolean; italics?: boolean; size?: number; color?: string; underline?: boolean } = {}) =>
  new TextRun({ text, bold: o.bold, italics: o.italics, size: o.size ? Math.round(o.size * 2) : undefined, color: o.color, underline: o.underline ? {} : undefined });
// **bold** in the wording prints bold, as in the PDF
const rich = (s: string, size?: number) => s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((p) => (p.startsWith("**") && p.endsWith("**") ? run(p.slice(2, -2), { bold: true, size }) : run(p, { size })));
const para = (children: ParagraphChild[], o: Omit<IParagraphOptions, "children"> = {}) => new Paragraph({ ...o, children });
const gap = (before: number, after = 0) => ({ spacing: { before: before * PT, after: after * PT } });

function list(items: string[], o: { numbered?: boolean; italics?: boolean; size?: number }) {
  const size = o.size ?? 10, hang = o.numbered ? 22 : 12;
  return items.map((t, i) => para([run(o.numbered ? `${i + 1}.` : "•", { italics: o.italics, size }), new TextRun({ text: "\t" }), ...(o.italics ? [run(t, { italics: true, size })] : rich(t, size))], {
    indent: { left: 26 * PT, hanging: hang * PT }, tabStops: [{ type: TabStopType.LEFT, position: 26 * PT }],
    spacing: { after: size * 0.6 * PT, line: Math.round(size * 1.55 * PT), lineRule: LineRuleType.AT_LEAST }, keepLines: true,
  }));
}

const border = { style: BorderStyle.SINGLE, size: 6, color: "000000" };
const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const COLS = [36, 195, 70, 76, 86];   // as the PDF: the description is the widest, what a line includes and excludes prints under it

function cell(texts: (string | Paragraph)[], c: number, o: { bold?: boolean; fill?: boolean; center?: boolean } = {}) {
  return new TableCell({
    width: { size: COLS[c] * PT, type: WidthType.DXA },
    shading: o.fill ? { type: ShadingType.CLEAR, color: "auto", fill: BLUEFILL } : undefined,
    margins: { left: 6 * PT, right: 6 * PT, top: 4 * PT, bottom: 4 * PT },
    borders: { top: border, bottom: border, left: border, right: border },
    children: (texts.length ? texts : [""]).map((t) => (typeof t === "string" ? para([run(t, { bold: o.bold, size: 9.5 })], { alignment: o.center ? AlignmentType.CENTER : AlignmentType.LEFT, spacing: { line: 250, lineRule: LineRuleType.AT_LEAST } }) : t)),
  });
}
const row = (cells: (string | Paragraph)[][], o: { bold?: boolean; fill?: boolean; center?: boolean; header?: boolean } = {}) =>
  new TableRow({ tableHeader: o.header, cantSplit: true, children: cells.map((t, c) => cell(t, c, o)) });

/** "Includes: a; b; c" in smaller grey type, the lead-in bold (as the PDF) */
const leadPara = (lead: string, items: string[]) => para([run(`${lead} `, { bold: true, size: 8.5, color: GREY }),
  run(items.map((x, i) => { const t = x.trim().replace(/[.;]\s*$/, ""); return i > 0 && /^[A-Z](?:[a-z]|\s)/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; }).join("; "), { size: 8.5, color: GREY })],
  { spacing: { before: 2 * PT, line: 230, lineRule: LineRuleType.AT_LEAST } });
function itemCells(i: QItem, n: number, fill: (t: string) => string): (string | Paragraph)[][] {
  const p = itemPrint(i), inc = (i.includes || []).map(fill).filter((x) => x.trim()), exc = (i.excludes || []).map(fill).filter((x) => x.trim());
  const desc: (string | Paragraph)[] = [lines(i.desc).join(" "), ...(inc.length ? [leadPara("Includes:", inc)] : []), ...(exc.length ? [leadPara("Excludes:", exc)] : [])];
  return [[String(n)], desc, [p.qty, ...(p.qty === "1 lot" ? [] : lines(i.note))], [p.rate], [p.amount]];
}

/** Download headers for a Word file; the name may hold ₹ or other non-ASCII, so it goes in filename* too. */
export function docxHeaders(name: string) {
  const ascii = name.replace(/[^\x20-\x7E]/g, "").replace(/["\\]/g, "");
  return {
    "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
}

export async function buildQuotationDocx(q: Quote, refNo: string): Promise<Buffer> {
  // logo-watermark.png is logo.png at 7% opacity, like the PDF's watermark (Word has no image opacity of its own); remake it if the logo changes
  const [logo, faded, reg, bold, ital] = await Promise.all([readAsset("logo.png"), readAsset("logo-watermark.png"), readAsset("fonts", "Inter-Regular.ttf"), readAsset("fonts", "Inter-Bold.ttf"), readAsset("fonts", "Inter-Italic.ttf")]);
  const ratio = logo.readUInt32BE(20) / logo.readUInt32BE(16);   // PNG height / width from the IHDR chunk
  const fill = (t: string) => fillClient(t, q);

  const markW = 380, markH = markW * ratio;
  const watermark = () => new ImageRun({
    type: "png", data: faded, transformation: { width: px(markW), height: px(markH) },
    floating: {
      horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: Math.round(((W - markW) / 2) * 12700) },
      verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: Math.round(((H - markH) / 2 + 20) * 12700) },
      behindDocument: true, allowOverlap: true, wrap: { type: TextWrappingType.NONE },
    },
  });
  // letterhead: logo top-left, name and address lines centred 22pt right of the page centre (left indent 44pt shifts the centre by 22)
  const lw = 112, lh = lw * ratio;
  const headLine = (t: string, size: number, color: string, after: number) => para([run(t, { bold: true, size, color })], { alignment: AlignmentType.CENTER, indent: { left: 44 * PT }, spacing: { after: after * PT, line: Math.round(size * 1.15 * PT), lineRule: LineRuleType.EXACT } });
  const firstHeader = new Header({ children: [
    para([watermark(), new ImageRun({ type: "png", data: logo, transformation: { width: px(lw), height: px(lh) },
      floating: { horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 38 * 12700 }, verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: 40 * 12700 }, allowOverlap: true, wrap: { type: TextWrappingType.NONE } } }),
    run(COMPANY.headline1, { bold: true, size: 25, color: BLUE })], { alignment: AlignmentType.CENTER, indent: { left: 44 * PT }, spacing: { after: 0, line: 29 * PT, lineRule: LineRuleType.EXACT } }),
    headLine(COMPANY.headline2, 15.5, BLUE, 2),
    headLine(COMPANY.line1, 6.6, "000000", 1.4), headLine(COMPANY.line2, 6.6, "000000", 1.4), headLine(COMPANY.quoteLine3, 6.6, "000000", 30),
  ] });
  const header = new Header({ children: [para([watermark()])] });
  // every page: the reference at the left, "Page x of y" at the right (as the PDF)
  const footer = new Footer({ children: [para([run(`Ref: ${refNo}`, { size: 8.5, color: GREY }), new TextRun({ text: "\t" }), new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], size: 17, color: GREY })], { tabStops: [{ type: TabStopType.RIGHT, position: Math.round(TW * PT) }] })] });

  const body: (Paragraph | Table)[] = [];
  const rightTab = { tabStops: [{ type: TabStopType.RIGHT, position: Math.round(TW * PT) }] };

  // ── Cover letter ──
  body.push(para([run("To,"), new TextRun({ text: "\t" }), run("Ref: ", { bold: true }), run(refNo)], { ...rightTab, spacing: { after: 0 } }));
  body.push(para([run(q.client_name, { bold: true }), new TextRun({ text: "\t" }), run("Date: ", { bold: true }), run(fmtDateLong(q.quote_date))], { ...rightTab, spacing: { after: 0 } }));
  for (const l of lines(q.client_address)) body.push(para([run(l)], { spacing: { after: 0 } }));
  if (q.supersedes_ref) body.push(para([run(`This quotation supersedes our quotation ${q.supersedes_ref}${q.supersedes_date ? ` dated ${fmtDateLong(q.supersedes_date)}` : ""}, which stands withdrawn.`, { size: 9.5 })], gap(6, 0)));
  body.push(para([run(`Subject: ${q.subject}`, { bold: true, size: 11 })], { alignment: AlignmentType.CENTER, indent: { left: 15 * PT, right: 15 * PT }, ...gap(26, 12) }));
  if (q.kind_attn.trim()) body.push(para([run("Kind Attention: "), run(q.kind_attn, { bold: true })], gap(0, 10)));
  body.push(para([run("Dear Sir,")], gap(0, 4)));
  for (const p of q.intro.split(/\n\s*\n/).filter((x) => x.trim())) body.push(para(rich(p.trim().replace(/\s*\n\s*/g, " ")), { alignment: AlignmentType.JUSTIFIED, spacing: { after: 10 * PT, line: 292, lineRule: LineRuleType.AT_LEAST } }));
  body.push(para([run("Thanking you")], gap(4, 12)));
  body.push(para([run("Yours faithfully,")], { ...gap(12, 0), keepNext: true }));
  body.push(para([run(`For ${COMPANY.name}.`, { bold: true })], { spacing: { after: 0 }, keepNext: !!q.signatory.trim() }));
  if (q.signatory.trim()) body.push(para([run(q.signatory.trim(), { bold: true })]));

  // ── Quotation table, notes, terms ──
  body.push(para([run("Quotation", { bold: true, size: 13 })], { alignment: AlignmentType.CENTER, pageBreakBefore: true, ...gap(10, 12) }));
  const rows = [row([["Sl. No."], ["Description"], ["Qty"], ["Rate"], ["Amount"]], { bold: true, fill: true, center: true, header: true })];
  q.items.forEach((it, n) => rows.push(row(itemCells(it, n + 1, fill))));
  const t = totals(q.items), fixedOnly = t.rateOnly.length > 0;
  const sum = (label: string, v: number, b = true) => rows.push(row([[], [label], [], [], [money(v)]], { bold: b }));
  if ((q.show_total || q.show_gst) && t.total > 0) sum(fixedOnly ? "Total (fixed-quantity items)" : "Total", t.total);
  if (q.show_gst && t.total > 0) { sum("GST @ 18%", t.gst, false); sum(fixedOnly ? "Grand total (fixed-quantity items, incl. GST)" : "Grand Total (incl. GST)", t.grand); }
  body.push(new Table({ rows, layout: TableLayoutType.FIXED, width: { size: Math.round(TW * PT), type: WidthType.DXA }, columnWidths: COLS.map((c) => c * PT) }));
  if (fixedOnly) body.push(para([run(rateOnlyNote(q, t.rateOnly), { italics: true, size: 9.5 })], gap(10, 0)));

  const notes = q.notes.map((n) => fill(n).trim()).filter(Boolean);
  if (notes.length) { body.push(para([run("NOTE :", { italics: true })], { indent: { left: -12 * PT }, keepNext: true, ...gap(20, 4) })); body.push(...list(notes, { italics: true, size: 9.5 })); }

  const terms = q.terms.filter((x) => x.label.trim() && x.value.trim());
  if (terms.length) {
    body.push(para([run("TERMS AND CONDITIONS", { bold: true, size: 10.5 })], { keepNext: true, ...gap(22, 4) }));
    const LBL = 160, nb = { top: none, bottom: none, left: none, right: none };
    body.push(new Table({
      layout: TableLayoutType.FIXED, width: { size: Math.round(TW * PT), type: WidthType.DXA }, columnWidths: [LBL * PT, Math.round((TW - LBL) * PT)],
      borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
      rows: terms.map((tm) => new TableRow({ cantSplit: true, children: [
        new TableCell({ borders: nb, width: { size: LBL * PT, type: WidthType.DXA }, margins: { left: 8 * PT, top: 3 * PT, bottom: 3 * PT }, children: [para([run(tm.label)])] }),
        new TableCell({ borders: nb, width: { size: Math.round((TW - LBL) * PT), type: WidthType.DXA }, margins: { top: 3 * PT, bottom: 3 * PT }, children: lines(fill(tm.value)).map((l) => para([run(l)], { spacing: { after: 0, line: 270, lineRule: LineRuleType.AT_LEAST } })) }),
      ] })),
    }));
  }

  // ── Optional scope of work ──
  const scope = q.include_scope ? q.scope.map((x) => fill(x).trim()).filter(Boolean) : [];
  if (scope.length) {
    body.push(para([run("Scope of Work", { bold: true, size: 13, underline: true })], { alignment: AlignmentType.CENTER, pageBreakBefore: true, ...gap(10, 14) }));
    body.push(...list(scope, { numbered: true }));
  }

  // ── Supply lists ──
  const cs = q.client_supply.map((x) => fill(x).trim()).filter(Boolean), os = q.our_supply.map((x) => fill(x).trim()).filter(Boolean);
  const cc = (q.client_cost || []).map((x) => fill(x).trim()).filter(Boolean);   // supplied by the client, at our cost
  let firstList = true;
  const head = (t2: string) => { body.push(para([run(t2, { bold: true, size: 11.5 })], { alignment: AlignmentType.CENTER, pageBreakBefore: firstList, keepNext: true, ...gap(firstList ? 10 : 30, 8) })); firstList = false; };
  if (cs.length) { head("Client's scope"); body.push(...list(cs, { numbered: true })); }
  if (cc.length) { head("Supplied by the client, at our cost"); body.push(...list(cc, { numbered: true })); body.push(para([run(costSentence(q))], { indent: { left: 4 * PT }, ...gap(2, 0) })); }
  if (os.length) { head(`${COMPANY.short}'s scope`); body.push(...list(os, { numbered: true })); }

  const doc = new Document({
    creator: COMPANY.name, title: `Quotation ${refNo}`, description: q.subject,
    fonts: [{ name: FONT, data: reg, bold, italic: ital }],
    styles: { default: { document: { run: { font: FONT, size: 20, color: INK }, paragraph: { spacing: { line: 276, lineRule: LineRuleType.AUTO } } } } },
    sections: [{
      properties: {
        titlePage: true,
        page: { size: { width: Math.round(W * PT), height: Math.round(H * PT) }, margin: { top: 64 * PT, bottom: 70 * PT, left: ML * PT, right: MR * PT, header: 36 * PT, footer: 26 * PT } },
      },
      headers: { first: firstHeader, default: header }, footers: { first: footer, default: footer },
      children: body,
    }],
  });
  return Packer.toBuffer(doc);
}
