// Sub-sections on an abstract's sheet (src/lib/abstract.ts sectionsOf; src/lib/pdf/abstract.ts): rows grouped in the order each sub-section first appears,
// rows without one first under "Other", parts and notes counting nothing, and a line with none left as it was; the PDF is built with headings and sub-totals.
// Run with `npx tsx tests/payroll/abstract-sections.test.ts`, or `npm test`. Set SECTIONS_OUT=<file.pdf> to also write the PDF.
import { writeFileSync } from "node:fs";
import { sectionsOf, type AbstractLine, type Measurement } from "../../src/lib/abstract";
import { buildAbstract } from "../../src/lib/pdf/abstract";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
let n = 0;
const w = (label: string, kg: number, section: string | null, o: Partial<Measurement> = {}): Measurement => ({ id: `m${++n}`, work_order_id: "w", work_order_item_id: "a", invoice_id: "i", sort: n, kind: "weight", label, ref: null,
  l_mm: null, b_mm: null, t_mm: null, nos: 1, unit_wt: kg, dia_in: null, length_m: null, pct: 100, is_part: false, hold: false, measured_on: null, weight_kg: kg, qty: Math.round(kg / 1000 * 100000) / 100000, section, ...o });

const EQ = "Equipment, as per the packing list";
const rows = [w("Fire hydrant pipe, 700 m x 220 x 6", 22165.81, "Piping", { ref: "Packing list" }), w("Top grinding head machine (5199014404)", 10387, EQ, { ref: "Additional items, package 28, gross weight" }),
  w("8 m cleaning and drying machine parts 1 to 3, and 2 pumps", 12410, EQ, { ref: "Container 1, packages 1, 2, 3, 9, 10, gross weight" }), w("Cleaning and drying machine part 4, press filter system and others", 10580, EQ, { ref: "Container 2, 15 packages, gross weight" }),
  w("Water tanks, eddy fan, cooling fan and others", 1910, EQ, { ref: "Container 3, 7 packages, gross weight" }), w("Uncoiler, paper winding and laminating machines and others", 18050, EQ, { ref: "Container 4, packages 4-1 to 4-9, gross weight" }),
  w("Recoiler, belt wrapper, uncoiler support and others", 18210, EQ, { ref: "Container 5, packages 5-1 to 5-6, gross weight" }), w("Coil cars, 2-rolls pinching machine, scales and others", 15490, EQ, { ref: "Container 6, packages 6-1 to 6-17, gross weight" }),
  w("Welding machine", 2200, EQ, { ref: "Additional items, package 29, gross weight" })];
// the steel kept for a later bill is not on this bill, so not in the sheet

const g = sectionsOf(rows);
ok(g.length === 2 && g[0].name === "Piping" && g[1].name === EQ, "two sub-sections, in the order they first appear");
ok(g[1].kg === 89237 && g[1].qty === 89.237, "equipment: 89,237.00 kg = 89.237 MT");
ok(g[0].kg === 22165.81 && g[0].qty === 22.166, "piping: 22,165.81 kg = 22.166 MT");
const reordered = sectionsOf(rows.map((m, i) => ({ ...m, sort: m.section === "Piping" ? 100 : i })));
ok(reordered[0].name === EQ && reordered[1].name === "Piping", "the order follows the rows' order: put equipment first by moving the pipe row down");
const mixed = sectionsOf([w("A", 1000, "Piping"), w("B", 500, null), w("C", 200, "Piping", { is_part: true })]);
ok(mixed[0].name === "Other" && mixed[0].kg === 500 && mixed[1].kg === 1000, "rows without a sub-section come first under Other; a part counts nothing");
const none = sectionsOf([w("A", 1000, null), w("B", 500, null)]);
ok(none.length === 1 && none[0].name === null && none[0].qty === 1.5, "a line with no sub-sections is one unnamed group, as before");

(async () => {
  const eqFirst = rows.map((m, i) => ({ ...m, sort: m.section === "Piping" ? 100 : i }));
  const line: AbstractLine = { item: { id: "a", description: "1.10 · 3095971 · Loading, unloading & shifting", unit: "MT", poQty: 360, rate: 900 }, earlier: 0, thisBill: 111.403, rows: eqFirst, measured: 111.403, status: "match", sheet: "A" };
  const pdf = await buildAbstract({ billNo: 1, invoiceNo: "CIPCO/26-27/002", revision: 3, status: "draft", invoiceDate: "25-12-2026", period: "20 Nov 2026 to 19 Dec 2026", work: "Erection work", poNo: "PO1", poDate: "", client: "Client", project: "Site", lines: [line], invoiceTaxable: 100262.7, withSeal: false });
  ok(pdf.length > 5000 && Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-", "the abstract is built with its sub-sections");
  if (process.env.SECTIONS_OUT) writeFileSync(process.env.SECTIONS_OUT, pdf);
  console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
