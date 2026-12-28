// Quotation pricing (src/lib/quote.ts): how each line is priced (fixed quantity, unit rate only, lump sum), what prints in the three cells, the total and
// its note, the at-our-cost sentence, the client's name in the wording; and that the PDF and the Word file are built with all of it.
// Run with `npx tsx tests/payroll/quote-pricing.test.ts`, or `npm test`. Set QUOTE_OUT=<file.pdf> to also write the PDF.
import { writeFileSync } from "node:fs";
import { basisOf, costSentence, emptyQuote, fillClient, itemAmount, itemPrint, rateOnlyNote, totals, type QItem, type Quote } from "../../src/lib/quote";
import { buildQuotationPdf } from "../../src/lib/pdf/quotation";
import { buildQuotationDocx } from "../../src/lib/docx/quotation";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const it = (o: Partial<QItem>): QItem => ({ desc: "Line", qty: "", unit: "MT", note: "", rate: "", lump: false, amount: "", ...o });

// lines saved before the change have no basis
ok(basisOf(it({ qty: "3000", rate: "4500" })) === "qty", "an old line with a number is a fixed quantity");
ok(basisOf(it({ qty: "TBD ", rate: "7000" })) === "rate", "an old line with TBD as quantity is a unit rate only");
ok(basisOf(it({ lump: true, amount: "50000" })) === "lump", "an old lump-sum line stays one");
ok(basisOf(it({ qty: "TBD", basis: "qty" })) === "qty", "a saved basis wins");

// the three cells
ok(JSON.stringify(itemPrint(it({ qty: "3000", rate: "4500", basis: "qty" }))) === JSON.stringify({ qty: "3,000 MT", rate: "₹4,500 / MT", amount: "₹1,35,00,000/-" }), "fixed: 3,000 MT · ₹4,500 / MT · ₹1,35,00,000/-");
ok(JSON.stringify(itemPrint(it({ qty: "TBD", rate: "12000", basis: "rate" }))) === JSON.stringify({ qty: "As advised by client", rate: "₹12,000 / MT", amount: "At actuals" }), "unit rate only: as advised by client · ₹12,000 / MT · at actuals");
ok(JSON.stringify(itemPrint(it({ amount: "250000", basis: "lump" }))) === JSON.stringify({ qty: "1 lot", rate: "Lump sum", amount: "₹2,50,000/-" }), "lump sum: 1 lot · Lump sum · amount");
ok(itemAmount(it({ qty: "500", rate: "6000", basis: "rate" })) === 0, "a unit-rate line counts nothing, even with a quantity typed earlier");

// the total and its note
const items = [it({ desc: "Dismantling", qty: "3000", rate: "4500", basis: "qty" }), it({ desc: "Refurbishing", rate: "7000", basis: "rate" }), it({ desc: "Painting", rate: "6000", basis: "rate" }), it({ desc: "", rate: "1", basis: "rate" })];
const t = totals(items);
ok(t.total === 13500000 && JSON.stringify(t.rateOnly) === "[2,3]", "the total is the fixed lines only; the unit-rate lines are numbered (a blank line is not)");
const q = { client_name: "Man Industries (India) Ltd", client_short: "MAN Industries" };
ok(rateOnlyNote(q, [2, 3, 4]) === "Items 2, 3 and 4 are quoted at a unit rate. They are billed on the quantity advised by MAN Industries and measured at site, at the rates above.", "the note under the table, several lines");
ok(rateOnlyNote(q, [2]) === "Item 2 is quoted at a unit rate. It is billed on the quantity advised by MAN Industries and measured at site, at the rate above.", "the note under the table, one line");

// the at-our-cost sentence, three ways
ok(/paid directly to MAN Industries or deducted from our RA bills, as mutually agreed/.test(costSentence({ ...q, client_cost_mode: "either" })), "either way, as agreed");
ok(/paid directly to MAN Industries\.$/.test(costSentence({ ...q, client_cost_mode: "direct" })), "paid directly");
ok(/deducted from our RA bills\.$/.test(costSentence({ ...q, client_cost_mode: "deduct" })), "deducted from our bills");

// the client's name in the wording
ok(fillClient("fall under {{client}}'s scope", q) === "fall under MAN Industries' scope", "a name ending in s takes an apostrophe alone");
ok(fillClient("fall under {{client}}'s scope", { client_name: "Chromeni", client_short: "JSL" }) === "fall under JSL's scope", "another name keeps 's");

// defaults of a new quotation
const e = emptyQuote("2026-12-28");
ok(e.terms[0].label === "GST" && /deducted at source/i.test(e.terms[1].value) && /payable within 15 days of submission/.test(e.terms[2].value) && e.client_cost_mode === "either", "a new quotation starts with the corrected terms");

(async () => {
  const full: Quote = { ...e, client_name: "Man Industries (India) Ltd", client_short: "MAN Industries", subject: "Dismantling", show_total: true,
    items: [{ ...items[0], includes: ["Match-marking and tagging", "Shifting to the lay-down area"], excludes: ["Cranes"] }, { ...items[1], includes: ["Cleaning", "Bagging and tagging"], excludes: ["Re-assembly (another site)"] }],
    client_supply: ["Paint, primer and thinner."], client_cost: ["Oxygen and LPG cylinders.", "Use of the canteen."], our_supply: ["Abrasive and an air compressor."] };
  const pdf = await buildQuotationPdf(full, "DRAFT – not issued");
  ok(pdf.length > 20000 && Buffer.from(pdf.slice(0, 5)).toString() === "%PDF-", "the PDF is built");
  if (process.env.QUOTE_OUT) writeFileSync(process.env.QUOTE_OUT, pdf);
  const docx = await buildQuotationDocx(full, "DRAFT – not issued");
  ok(docx.length > 20000 && docx.slice(0, 2).toString() === "PK", "the Word file is built");
  const plain = await buildQuotationPdf({ ...e, client_name: "Client", items: [it({ desc: "Old line", qty: "10", rate: "100" })], show_total: true }, "Q/1");
  ok(plain.length > 1000, "an old quotation without the new fields still builds");
  console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0;
})();
