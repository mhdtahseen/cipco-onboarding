import { COMPANY } from "./company";

/** How a line is priced (2026-12-28): a fixed quantity × rate; a unit rate only, the quantity to be advised by the client (billed at actuals, no amount, not in the total);
 *  or a lump sum. Lines saved before this have no basis: see basisOf. includes / excludes print under the description. */
export type QBasis = "qty" | "rate" | "lump";
export type QItem = { desc: string; qty: string; unit: string; note: string; rate: string; lump: boolean; amount: string; basis?: QBasis; includes?: string[]; excludes?: string[] };
/** How the client-supplied items paid by us are settled */
export type CostMode = "direct" | "deduct" | "either";
export type QTerm = { label: string; value: string };
export type Quote = {
  id?: string; ref_no: string | null; status: "draft" | "issued"; quote_date: string;
  client_name: string; client_short: string; client_address: string; kind_attn: string; subject: string; intro: string;
  items: QItem[]; show_total: boolean; show_gst: boolean; notes: string[]; terms: QTerm[];
  include_scope: boolean; scope: string[]; client_supply: string[]; our_supply: string[]; signatory: string;
  // 2026-12-quotation-pricing.sql: what the client supplies at our cost (gas, the canteen) and how that cost is settled
  client_cost?: string[]; client_cost_mode?: CostMode;
  created_at?: string; updated_at?: string;
  client_id?: string | null; project_id?: string | null;   // links to the client list and the project (optional)
  // 2026-12-quotation-revise.sql: revised under the same number (revision 1, 2…), or a rework that supersedes an earlier quotation
  revision?: number; supersedes_id?: string | null; supersedes_ref?: string | null; supersedes_date?: string | null;
};
/** The reference as printed: the number, "Rev. n" once revised, and "(draft)" while a revision is not issued yet. */
export const quoteRef = (q: Pick<Quote, "ref_no" | "status" | "revision">) =>
  q.ref_no ? `${q.ref_no}${Number(q.revision) > 0 ? ` Rev. ${q.revision}` : ""}${q.status === "draft" ? " (draft)" : ""}` : "DRAFT – not issued";
export type LibKind = "scope" | "client_supply" | "our_supply" | "note" | "payment_terms" | "client_cost" | "item_includes" | "item_excludes";
/** Library kinds whose lines are filed under a tag: the job type for scope steps, the line's description for what a line includes / excludes */
export const TAGGED_KINDS: LibKind[] = ["scope", "item_includes", "item_excludes"];
export type QLib = { id: string; kind: LibKind; tag: string | null; body: string; default_on: boolean; sort_order: number; active: boolean };

export const GST_RATE = 0.18;
export const DEFAULT_INTRO = "We acknowledge with thanks the receipt of your verbal enquiry for the above subject. We are pleased to quote our most competitive offer for the same. If you require any further clarification, please feel free to contact us.";
export const BLANK_ITEM: QItem = { desc: "", qty: "", unit: "MT", note: "", rate: "", lump: false, amount: "", basis: "qty", includes: [], excludes: [] };
export const DEFAULT_TERMS: QTerm[] = [
  { label: "GST", value: "18% extra" }, { label: "TDS", value: "Deducted at source as applicable" }, { label: "Payment Terms", value: "RA bills fortnightly, payable within 15 days of submission" },
  { label: "Completion Period", value: "3 Months from the Date of Start of Work." }, { label: "Mobilisation Period", value: "1 Month from the Date of Issue of PO" },
];
export const emptyQuote = (today: string): Quote => ({
  ref_no: null, status: "draft", quote_date: today, client_name: "", client_short: "", client_address: "", kind_attn: "", subject: "", intro: DEFAULT_INTRO,
  items: [{ ...BLANK_ITEM }], show_total: false, show_gst: false, notes: [], terms: DEFAULT_TERMS.map((t) => ({ ...t })),
  include_scope: false, scope: [], client_supply: [], our_supply: [], signatory: COMPANY.quoteSignatory, client_cost: [], client_cost_mode: "either",
});

const num = (s: string) => { const n = Number(String(s ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const isNum = (s: string) => { const t = String(s ?? "").replace(/,/g, "").trim(); return t !== "" && Number.isFinite(Number(t)); };
/** A line's pricing. Lines saved before 2026-12-28 have none: a lump sum stays one, a quantity that is not a number (TBD, "as per actual") is a unit rate only, the rest are fixed. */
export const basisOf = (i: QItem): QBasis => i.basis ?? (i.lump ? "lump" : String(i.qty ?? "").trim() && !isNum(i.qty) ? "rate" : "qty");
export const itemAmount = (i: QItem) => { const b = basisOf(i); return b === "lump" ? num(i.amount) : b === "rate" ? 0 : num(i.qty) * num(i.rate); };
/** The three cells as printed (PDF and Word alike) */
export function itemPrint(i: QItem) {
  const b = basisOf(i), u = (i.unit || "").trim(), n = (x: string) => (isNum(x) ? inr(num(x)) : String(x ?? "").trim());
  const rate = `₹${n(i.rate)}${u ? ` / ${u}` : ""}`;
  if (b === "lump") return { qty: "1 lot", rate: "Lump sum", amount: money(num(i.amount)) };
  if (b === "rate") return { qty: "As advised by client", rate, amount: "At actuals" };
  return { qty: `${n(i.qty)}${u ? ` ${u}` : ""}`, rate, amount: money(itemAmount(i)) };
}
export const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const money = (n: number) => `₹${inr(n)}/-`;
export function totals(items: QItem[]) {
  const total = items.reduce((s, i) => s + itemAmount(i), 0); const gst = Math.round(total * GST_RATE * 100) / 100;
  const rateOnly = items.map((i, n) => (i.desc.trim() && basisOf(i) === "rate" ? n + 1 : 0)).filter(Boolean);   // the line numbers quoted at a unit rate only
  return { total, gst, grand: total + gst, rateOnly };
}
/** "Items 2, 3 and 4" */
export const itemsLabel = (ns: number[]) => (ns.length === 1 ? `Item ${ns[0]}` : `Items ${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`);
/** The note under the table when some lines are quoted at a unit rate only */
export const rateOnlyNote = (q: Pick<Quote, "client_name" | "client_short">, ns: number[]) =>
  `${itemsLabel(ns)} ${ns.length === 1 ? "is" : "are"} quoted at a unit rate. ${ns.length === 1 ? "It is" : "They are"} billed on the quantity advised by ${q.client_short.trim() || q.client_name} and measured at site, at the ${ns.length === 1 ? "rate" : "rates"} above.`;
/** The sentence under "Supplied by the client, at our cost" */
export const costSentence = (q: Pick<Quote, "client_name" | "client_short" | "client_cost_mode">) => {
  const c = q.client_short.trim() || q.client_name;
  return q.client_cost_mode === "direct" ? `The cost of the above will be borne by us and paid directly to ${c}.`
    : q.client_cost_mode === "deduct" ? "The cost of the above will be borne by us and deducted from our RA bills."
    : `The cost of the above will be borne by us, paid directly to ${c} or deducted from our RA bills, as mutually agreed.`;
};
export const COST_MODES: { key: CostMode; label: string }[] = [{ key: "either", label: "Either, as mutually agreed" }, { key: "direct", label: "Paid directly to the client" }, { key: "deduct", label: "Deducted from our RA bills" }];
export const fillClient = (t: string, q: Pick<Quote, "client_name" | "client_short">) => { const c = q.client_short.trim() || q.client_name;
  // a name ending in s takes an apostrophe alone: "MAN Industries' scope", not "MAN Industries's"
  return t.replace(/\{\{\s*client\s*\}\}(['’])s\b/gi, (_m, ap) => (/s$/i.test(c) ? `${c}${ap}` : `${c}${ap}s`)).replace(/\{\{\s*client\s*\}\}/gi, c); };
