import { degrees, PDFFont, rgb } from "pdf-lib";
import { COMPANY } from "../company";
import { fmtDateLong } from "../format";
import type { JNode, LetterContent } from "../officialLetters";
import { drawStamp, embedFonts, newDoc, type Fonts } from "./common";
import { BOTTOM, H, INK, ML, MR, TOP, TOP_P1, W, Writer } from "./letters";

// Official letters (Letters page): the letterhead and the frame (Ref / Date, To, Subject, salutation, closing, signature and seal, enclosures) are fixed;
// the body is whatever was written in the editor: paragraphs, headings, bold / italic / underline, bullet and numbered lists, tables.
// The editor offers only what is drawn here, so the PDF looks like the screen.

type Style = { b: boolean; i: boolean; u: boolean };
type Run = Style & { t: string };
const SIZE = 10, LH = 14.6, CONTENT_W = W - ML - MR;
const LINE = rgb(0.45, 0.48, 0.55), HEAD_FILL = rgb(0.94, 0.94, 0.94);

const fontOf = (f: Fonts, s: Style): PDFFont => (s.b ? f.bold : s.i ? f.ital : f.reg);
/** pdf-lib cannot draw characters the font lacks (tabs, emoji…): keep what Inter has, swap the rest. */
const clean = (t: string) => t.replace(/\t/g, "    ").replace(/[\u2028\u2029]/g, " ").replace(/[^\u0020-\u024F\u2010-\u2027\u2030-\u205E\u20B9\u2122\u2190-\u2193\u2713\u2714\u00A0]/g, "");

/** The runs of an inline node list, split into lines at hard breaks. */
function lineRuns(nodes: JNode[] | undefined, base: Partial<Style> = {}): Run[][] {
  const lines: Run[][] = [[]];
  for (const n of nodes ?? []) {
    if (n.type === "hardBreak") { lines.push([]); continue; }
    if (n.type !== "text" || !n.text) continue;
    const m = new Set((n.marks ?? []).map((x) => x.type));
    lines[lines.length - 1].push({ t: clean(n.text), b: !!base.b || m.has("bold"), i: !!base.i || m.has("italic"), u: !!base.u || m.has("underline") });
  }
  return lines;
}
/** Words (and the spaces between them) laid into lines no wider than `width`. */
function wrapRuns(f: Fonts, runs: Run[], width: number, size: number): Run[][] {
  const toks: Run[] = []; runs.forEach((r) => r.t.split(/(\s+)/).forEach((t) => { if (t) toks.push({ ...r, t }); }));
  const out: Run[][] = []; let cur: Run[] = []; let w = 0;
  const push = () => { while (cur.length && /^\s+$/.test(cur[cur.length - 1].t)) cur.pop(); out.push(cur); cur = []; w = 0; };
  for (const tk of toks) {
    const space = /^\s+$/.test(tk.t); let tw = fontOf(f, tk).widthOfTextAtSize(tk.t, size);
    if (space && !cur.length) continue;
    if (!space && w + tw > width && cur.length) push();
    if (!space && tw > width) {   // one word longer than the line: break it by characters
      let piece = ""; for (const ch of tk.t) { const nw = fontOf(f, tk).widthOfTextAtSize(piece + ch, size); if (nw > width && piece) { cur.push({ ...tk, t: piece }); push(); piece = ch; } else piece += ch; }
      tk.t = piece; tw = fontOf(f, tk).widthOfTextAtSize(piece, size);
    }
    cur.push(tk); w += tw;
  }
  if (cur.length || !out.length) out.push(cur);
  return out;
}
function drawLine(w: Writer, line: Run[], x: number, size: number) {
  let cx = x;
  for (const r of line) {
    const font = fontOf(w.f, r), tw = font.widthOfTextAtSize(r.t, size);
    if (!/^\s+$/.test(r.t)) w.page.drawText(r.t, { x: cx, y: H - w.y, size, font, color: INK });
    if (r.u) w.page.drawLine({ start: { x: cx, y: H - w.y - 1.6 }, end: { x: cx + tw, y: H - w.y - 1.6 }, thickness: 0.6, color: INK });
    cx += tw;
  }
}
/** A paragraph's lines, page by page. */
async function para(w: Writer, nodes: JNode[] | undefined, o: { x?: number; width?: number; size?: number; base?: Partial<Style>; marker?: string; gap?: number } = {}) {
  const size = o.size ?? SIZE, x = o.x ?? ML, width = o.width ?? CONTENT_W, lh = size * 1.46;
  const lines = lineRuns(nodes, o.base).flatMap((l) => wrapRuns(w.f, l, width, size));
  for (let i = 0; i < lines.length; i++) {
    await w.ensure(lh); w.y += lh;
    if (o.marker && i === 0) { const mw = w.f.reg.widthOfTextAtSize(o.marker, size); w.page.drawText(o.marker, { x: x - mw - 5, y: H - w.y, size, font: w.f.reg, color: INK }); }
    drawLine(w, lines[i], x, size);
  }
  w.y += o.gap ?? 5;
}

async function list(w: Writer, n: JNode, depth: number) {
  const ordered = n.type === "orderedList"; let k = Number(n.attrs?.start ?? 1) || 1;
  const x = ML + 18 + depth * 18, width = W - MR - x;
  for (const item of n.content ?? []) {
    const marker = ordered ? `${k++}.` : depth % 2 ? "–" : "•"; let first = true;
    for (const c of item.content ?? []) {
      if (c.type === "bulletList" || c.type === "orderedList") await list(w, c, depth + 1);
      else { await para(w, c.content, { x, width, marker: first ? marker : undefined, gap: 2 }); first = false; }
    }
  }
  w.y += 3;
}

// ---- tables: column widths from the editor (scaled to the page), a shaded header row repeated on each new page ----
type Cell = { lines: Run[][]; head: boolean; span: number; x: number; w: number };
async function table(w: Writer, n: JNode) {
  const rows = (n.content ?? []).filter((r) => r.type === "tableRow");
  if (!rows.length) return;
  const cols = Math.max(...rows.map((r) => (r.content ?? []).reduce((s, c) => s + (Number(c.attrs?.colspan) || 1), 0)));
  // widths: the editor's own column widths where set (in screen pixels), the rest share what is left
  const set: (number | null)[] = Array(cols).fill(null);
  for (const r of rows) { let i = 0; for (const c of r.content ?? []) { const cw = c.attrs?.colwidth as number[] | null; const sp = Number(c.attrs?.colspan) || 1; if (cw) cw.forEach((v, j) => { if (v && set[i + j] == null) set[i + j] = v; }); i += sp; } }
  const known = set.reduce<number>((s, v) => s + (v ?? 0), 0), unknown = set.filter((v) => v == null).length;
  const fallback = unknown ? Math.max(60, known ? known / Math.max(1, cols - unknown) : 100) : 0;
  const raw = set.map((v) => v ?? fallback), total = raw.reduce((s, v) => s + v, 0);
  const widths = raw.map((v) => (v / total) * CONTENT_W);
  const size = 9.5, lh = size * 1.42, pad = 5;
  const layout = (r: JNode): { cells: Cell[]; h: number } => {
    const cells: Cell[] = []; let i = 0, x = ML;
    for (const c of r.content ?? []) {
      const span = Math.min(Number(c.attrs?.colspan) || 1, cols - i); const cw = widths.slice(i, i + span).reduce((s, v) => s + v, 0); const head = c.type === "tableHeader";
      const lines: Run[][] = [];
      for (const p of c.content ?? []) {
        const inl = p.type === "paragraph" || p.type === "heading" ? p.content : (p.content ?? []).flatMap((q) => q.content ?? []);   // lists inside a cell: their words
        lineRuns(inl, { b: head }).forEach((l) => lines.push(...wrapRuns(w.f, l, cw - 2 * pad, size)));
      }
      cells.push({ lines: lines.length ? lines : [[]], head, span, x, w: cw }); x += cw; i += span;
    }
    if (i < cols) cells.push({ lines: [[]], head: false, span: cols - i, x, w: widths.slice(i).reduce((s, v) => s + v, 0) });   // a short row: an empty cell to the edge
    return { cells, h: Math.max(...cells.map((c) => c.lines.length)) * lh + 2 * pad - 2 };
  };
  const laid = rows.map(layout);
  const headCount = laid.findIndex((r) => !r.cells.every((c) => c.head)); const heads = laid.slice(0, headCount < 0 ? 0 : headCount);
  const drawRow = (r: { cells: Cell[]; h: number }) => {
    const top = w.y;
    for (const c of r.cells) {
      w.page.drawRectangle({ x: c.x, y: H - top - r.h, width: c.w, height: r.h, borderColor: LINE, borderWidth: 0.6, color: c.head ? HEAD_FILL : undefined });
      let ty = top + pad - 2;
      for (const l of c.lines) {
        ty += lh; const lw = l.reduce((s, t) => s + fontOf(w.f, t).widthOfTextAtSize(t.t, size), 0);
        const save = w.y; w.y = ty; drawLine(w, l, c.head ? c.x + (c.w - lw) / 2 : c.x + pad, size); w.y = save;
      }
    }
    w.y += r.h;
  };
  w.y += 4;
  for (let i = 0; i < laid.length; i++) {
    const r = laid[i];
    if (w.y + r.h > H - BOTTOM) { await w.newPage(); if (i >= heads.length) heads.forEach(drawRow); }
    drawRow(r);
  }
  w.y += 8;
}

async function blocks(w: Writer, nodes: JNode[] | undefined) {
  for (const n of nodes ?? []) {
    if (n.type === "paragraph") { if (!(n.content ?? []).length) { w.y += LH * 0.7; continue; } await para(w, n.content); }
    else if (n.type === "heading") { await w.ensure(LH * 3); w.y += 4; await para(w, n.content, { size: 11, base: { b: true }, gap: 3 }); }
    else if (n.type === "bulletList" || n.type === "orderedList") await list(w, n, 0);
    else if (n.type === "table") await table(w, n);
    else if (n.type === "horizontalRule") { await w.ensure(12); w.y += 6; w.page.drawLine({ start: { x: ML, y: H - w.y }, end: { x: W - MR, y: H - w.y }, thickness: 0.6, color: LINE }); w.y += 6; }
    else if (n.content) await blocks(w, n.content);
  }
}

export async function buildOfficialLetterPdf(a: LetterContent & { refNo: string | null; issuedOn: string; draft?: boolean }): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc); const w = new Writer(doc, f);
  await w.start(); w.y = TOP_P1 + 4;
  const t = (s: string, x: number, font: PDFFont, size = SIZE) => w.text(clean(s), x, size, font);
  // Ref and Date on one line
  if (a.refNo) t(`Ref: ${a.refNo}`, ML, f.bold); w.rightText(clean(`Date: ${fmtDateLong(a.issuedOn)}`), SIZE, f.reg); w.y += 22;
  // To
  t("To,", ML, f.bold); w.y += 15;
  a.recipient.split("\n").map((l) => l.trim()).filter(Boolean).forEach((l, i) => { for (const part of wrapRuns(f, [{ t: clean(l), b: i === 0, i: false, u: false }], CONTENT_W, SIZE)) { drawLine(w, part, ML, SIZE); w.y += 14.5; } });
  w.y += 10;
  // Subject
  if (a.subject.trim()) { const lines = wrapRuns(f, [{ t: clean(`Sub: ${a.subject.trim()}`), b: true, i: false, u: false }], CONTENT_W, SIZE); for (const l of lines) { drawLine(w, l, ML, SIZE); w.y += 14.5; } w.y += 10; }
  if (a.salutation.trim()) { t(a.salutation.trim(), ML, f.bold); w.y += 4; }
  w.y -= LH - 14.5;   // the body's first line sits one line below
  await blocks(w, a.body?.content);
  // closing, company, signature and seal, signatory
  const enc = a.enclosures.map((e) => e.trim()).filter(Boolean);
  await w.ensure(150 + (enc.length ? 30 + enc.length * 15 : 0)); w.y += 18;   // the signature and the enclosures stay together
  if (a.closing.trim()) { t(a.closing.trim(), ML, f.bold); w.y += 26; }
  t(`For ${COMPANY.name}`, ML, f.bold);
  const top = w.y + 4;
  if (a.with_seal) await drawStamp(doc, w.page, { x: ML, top, signW: 92, signMaxH: 46, sealW: 60, sealDx: 108, sealDy: 4 });
  w.y += 70; t("___________________________", ML, f.reg); w.y += 14;
  t(a.signatory_title.trim() || "Authorized Signatory", ML, f.bold); w.y += 14;
  if (a.signatory_name.trim()) { t(a.signatory_name.trim(), ML, f.reg); w.y += 14; }
  // enclosures
  if (enc.length) {
    await w.ensure(30 + enc.length * 15); w.y += 14; t(enc.length === 1 ? "Enclosure:" : "Enclosures:", ML, f.bold);
    for (const e of enc) { const lines = wrapRuns(f, [{ t: clean(e), b: false, i: false, u: false }], CONTENT_W - 24, SIZE); lines.forEach((l, i) => { w.y += 14.5; if (i === 0) w.page.drawText("•", { x: ML + 8, y: H - w.y, size: SIZE, font: f.reg, color: INK }); drawLine(w, l, ML + 22, SIZE); }); }
  }
  const pages = doc.getPages();
  pages.forEach((p, i) => {
    if (pages.length > 1) { const s = `Page ${i + 1} of ${pages.length}`; p.drawText(s, { x: (W - f.reg.widthOfTextAtSize(s, 8.5)) / 2, y: 34, size: 8.5, font: f.reg, color: rgb(0.35, 0.35, 0.4) }); }
    if (a.draft) p.drawText("DRAFT", { x: 150, y: 260, size: 110, font: f.bold, color: rgb(0.85, 0.2, 0.2), opacity: 0.12, rotate: degrees(40) });
    if (i > 0 && a.refNo) p.drawText(a.refNo, { x: ML, y: H - TOP + 26, size: 8, font: f.reg, color: rgb(0.4, 0.4, 0.45) });
  });
  return doc.save();
}
