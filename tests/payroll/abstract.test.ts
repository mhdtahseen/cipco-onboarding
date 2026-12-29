// Measurements and the abstract (src/lib/abstract.ts; 2026-12-abstract.sql): a row's weight and quantity by kind (the same sums as the database),
// a line's measured total, measured against billed, and the lines an abstract prints.
// Run with `npx tsx tests/payroll/abstract.test.ts`, or `npm test`.
import { lineTag, splitLine } from "../../src/lib/pdf/abstract";
import { sumQty, abstractLines, abstractValue, calcRow, kindsFor, lineStatus, measuredTotal, pendingRows, unitKg, type Measurement, type MKind } from "../../src/lib/abstract";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
let n = 0;
const row = (item: string, unit: string, kind: MKind, o: Partial<Measurement> = {}): Measurement => {
  const m = { id: `m${++n}`, work_order_id: "w", work_order_item_id: item, invoice_id: null, sort: n, kind, label: "x", ref: null, l_mm: null, b_mm: null, t_mm: null, nos: 1, unit_wt: null, dia_in: null, length_m: null, pct: 100, is_part: false, hold: false, measured_on: null, weight_kg: null, qty: 0, ...o } as Measurement;
  const c = calcRow(m, unit); m.weight_kg = c.kg; m.qty = c.qty; return m; };

// the trench cover sheet from the site notebook: every row, and the total it writes (2,682.97 kg)
const P = (l: number, b: number, nos: number) => row("c", "MT", "plate", { l_mm: l, b_mm: b, t_mm: 6, nos });
const bar = (nos: number) => row("c", "MT", "length", { l_mm: 450, unit_wt: 0.888, nos });
const sheet = [P(895, 1265, 36), P(120, 110, 72), bar(72), P(1530, 440, 1), P(1450, 510, 2), P(490, 1390, 1), P(480, 1880, 1), P(490, 1740, 1), P(1045, 1010, 6), P(330, 150, 1), P(120, 110, 24), bar(24),
  row("c", "MT", "length", { l_mm: 4110, unit_wt: 4.012 }), P(770, 1820, 2)];
ok(sheet[0].weight_kg === 1919.72 && sheet[2].weight_kg === 28.77 && sheet[8].weight_kg === 298.27, "rows match the notebook: 1,919.72 / 28.77 / 298.27 kg");
const kgSum = Math.round(sheet.reduce((s, m) => s + (m.weight_kg || 0), 0) * 100) / 100;
ok(kgSum === 2682.97, `the sheet totals 2,682.97 kg (${kgSum})`);
ok(measuredTotal(sheet) === 2.683, "= 2.683 MT, to the 3 decimals a bill carries");
ok(unitKg(sheet[0]) === 53.325 && unitKg(sheet[2]) === 0.4, "unit weights: 53.325 kg a plate, 0.400 kg a bar");

ok(calcRow({ kind: "pipe", dia_in: 8, length_m: 650, nos: 1, pct: 100, is_part: false, l_mm: null, b_mm: null, t_mm: null, unit_wt: null }, "ind").qty === 5200, "8 inch × 650 m = 5,200 inch-dia-metre");
ok(row("b", "MT", "weight", { unit_wt: 10000, pct: 70 }).qty === 7, "a 70% share of 10,000 kg = 7 MT");
ok(row("b", "KG", "weight", { unit_wt: 250 }).qty === 250, "a line billed in kg stays in kg");
const noWt = row("b", "MT", "weight"), part = row("b", "MT", "weight", { unit_wt: 900, is_part: true });
ok(noWt.qty === 0 && pendingRows([noWt, part]).length === 1, "equipment without a weight counts nothing and is flagged; a part is not flagged");
ok(part.qty === 0 && part.weight_kg === 900, "a part is listed with its weight, not counted");
ok(!!calcRow({ kind: "plate", l_mm: 100, b_mm: null, t_mm: 6, nos: 1, pct: 100, is_part: false, unit_wt: null, dia_in: null, length_m: null }, "MT").problem, "a plate without a breadth is a problem");
ok(!!calcRow({ kind: "weight", unit_wt: 5, nos: 1, pct: 100, is_part: false, l_mm: null, b_mm: null, t_mm: null, dia_in: null, length_m: null }, "ind").problem, "a weight row on a line in ind is a problem");
ok(kindsFor("MT").includes("plate") && !kindsFor("MT").includes("pipe") && kindsFor("ind").includes("pipe") && !kindsFor("EA").includes("weight"), "weight kinds on MT / kg lines, pipe and quantity on the others");

ok(lineStatus(2.683, 2.683, 14) === "match" && lineStatus(2.683, 9, 14) === "short" && lineStatus(5200, 3000, 1) === "over" && lineStatus(0, 65, 0) === "none", "measured against billed: match / short / over / none");

const items = [{ id: "a", description: "Loading", unit: "MT", poQty: 360, rate: 900 }, { id: "c", description: "Trench covers", unit: "MT", poQty: 12, rate: 15000 }, { id: "d", description: "Pipeline", unit: "ind", poQty: 6060, rate: 160 }, { id: "z", description: "Valves", unit: "EA", poQty: 20, rate: 200 }];
const pipe = row("d", "ind", "pipe", { dia_in: 8, length_m: 375 });
const lines = abstractLines(items, [...sheet, pipe], { c: { earlier: 0, thisBill: 2.683 }, d: { earlier: 0, thisBill: 3000 }, a: { earlier: 0, thisBill: 22.166 } });
ok(lines.length === 3 && lines.map((l) => l.sheet).join("") === "ABC" && lines[0].item.id === "a", "an abstract lists the billed lines in order, lettered A, B, C; unbilled lines are left out");
ok(lines[0].status === "none" && lines[1].status === "match" && lines[2].status === "match", "a billed line without measurements is shown as such");
ok(abstractValue(lines) === 22.166 * 900 + 2.683 * 15000 + 480000, "the abstract's value is the billed quantities at their rates");
const prev = abstractLines(items, [...sheet, pipe], null, { c: 9 });
ok(prev.length === 2 && prev[0].thisBill === 2.683 && prev[0].earlier === 9, "the preview lists lines with measurements, with what is billed on issued bills");

// how the abstract prints a line: the PO line number apart from the description, and the tag beside its sheet letter
const sp = splitLine("1.70 · 3070723 · Fabrication of grating / trench covers");
ok(sp.no === "1.70" && sp.text === "Fabrication of grating / trench covers (3070723)", "PO line 1.70, with the service code after the description");
ok(splitLine("Extra work as instructed").no === "" && splitLine("Extra work as instructed").text === "Extra work as instructed", "a line without a number prints as it is");
ok(lineTag(lines[1]).text === "Supported" && lineTag(lines[0]).text === "No measurements", "tags: Supported, No measurements");
const shortLine = abstractLines(items, sheet, { c: { earlier: 0, thisBill: 9 } })[0];
ok(lineTag(shortLine).text === "Short 6.317" && lineTag(shortLine).kind === "short", "the old Bill 1: 9 MT billed against 2.683 measured prints Short 6.317");
// the next bill continues the abstract: what earlier bills claimed is carried on the line
const next = abstractLines(items, [P(1000, 1000, 10)], { c: { earlier: 2.683, thisBill: 0.471 } })[0];
ok(next.earlier === 2.683 && next.thisBill === 0.471 && next.status === "match", "Bill 2 carries Bill 1's 2.683 MT as earlier and adds its own 0.471");

// rounding a line's total as the database does (29 Dec 2026): Bill 1's erection rows (Rev. 4) add to exactly 45.5185 MT
{ const erection = [2.0, 1.34, 2.25, 1.8, 1.8, 1.8, 1.725, 0.4025, 5.1935, 7.0, 0.605, 1.34, 6.415, 0.605, 0.4025, 1.315, 0.955, 2.61, 1.5, 4.46];
  ok(Math.abs(erection.reduce((s, x) => s + x, 0) - 45.5185) < 1e-9 && Math.round(erection.reduce((s, x) => s + x, 0) * 1000) / 1000 === 45.518, "(added as decimals they come out just under 45.5185, which used to round down to 45.518)");
  ok(sumQty(erection) === 45.519, "45.5185 MT rounds up to 45.519, as in the database");
  ok(sumQty([0.1, 0.2]) === 0.3 && sumQty([2.08, 0.62]) === 2.7, "decimals that do not add exactly in floating point still give the right total");
  ok(sumQty([1.0005]) === 1.001 && sumQty([1.00049]) === 1, "half a thousandth rounds up; just under it rounds down");
  ok(sumQty([-1.0005]) === -1.001 && sumQty([]) === 0, "a negative total rounds away from zero, as the database does; nothing adds to 0");
  ok(sumQty(["2.68297", 0]) === 2.683, "quantities given as text (as the database returns them) are read as numbers"); }
console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
