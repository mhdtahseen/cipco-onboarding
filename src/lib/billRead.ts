// Reading a bill with Gemini: what comes back, tidied for the bill entry form. Shared by the server route and the form.
import { JSL_UNITS } from "@/lib/units";

export const GEMINI_MODEL = "gemini-3.5-flash-lite";
/** Paid-tier prices, USD per 1M tokens (input, output incl. thinking). On the free tier nothing is charged: this is what it would cost. */
export const GEMINI_PRICE = { input: 0.3, output: 2.5 };

/** What Gemini is asked, and the shape of its answer */
export const BILL_PROMPT = `Read this Indian purchase bill / tax invoice and return its details as JSON.
Rules: copy text exactly as printed; bill_date is the invoice's own date (not an e-invoice acknowledgement date), as YYYY-MM-DD; numbers without commas or currency;
gst_pct is the line's GST rate in % (CGST+SGST together, or IGST), 0 if the bill shows no GST; rate is the price per unit before GST; amount is the line's value before GST;
bill_total is the grand total payable; other_charges is freight, packing or loading added to the total outside the item lines (a discount as a minus), 0 if none, and never the round off;
leave a field empty or 0 when it is not on the bill. Never guess a GSTIN or a bill number.`;
export const BILL_SCHEMA = { type: "OBJECT", properties: {
  vendor_name: { type: "STRING" }, vendor_gstin: { type: "STRING" }, bill_no: { type: "STRING" }, bill_date: { type: "STRING" }, bill_total: { type: "NUMBER" }, other_charges: { type: "NUMBER" },
  items: { type: "ARRAY", items: { type: "OBJECT", properties: { name: { type: "STRING" }, hsn: { type: "STRING" }, qty: { type: "NUMBER" }, unit: { type: "STRING" }, rate: { type: "NUMBER" }, gst_pct: { type: "NUMBER" }, amount: { type: "NUMBER" } }, required: ["name", "qty", "rate", "amount"] } } },
  required: ["vendor_name", "bill_no", "bill_date", "bill_total", "items"] };

export type ReadItem = { name: string; hsn: string; qty: number; unit: string; unitRaw: string; rate: number; gst_pct: number };
export type ReadBill = { vendor_name: string; vendor_gstin: string; bill_no: string; bill_date: string; bill_total: number; other_charges: number; items: ReadItem[] };
export type ReadUsage = { input: number; output: number; thinking: number; total: number; usd: number; ms: number };

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const num = (v: unknown) => { const n = Number(String(v ?? "").replace(/[,₹\s]/g, "")); return Number.isFinite(n) ? n : 0; };
const str = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** The bill's unit in the JSL list, or "" when it has none there (the person chooses) */
export function unitOf(raw: string): string {
  const u = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!u) return "";
  const exact = JSL_UNITS.find((x) => x.toLowerCase() === u); if (exact) return exact;
  if (/^(pc|pcs|piece|pieces|pce)$/.test(u)) return "Pcs";
  if (/^(no|nos|number|numbers|nb)$/.test(u)) return "No";
  if (/^(kg|kgs|kilo|kilogram|kilograms)$/.test(u)) return "Kg";
  if (/^(m|mtr|mtrs|meter|meters|metre|metres|rmt)$/.test(u)) return "Meter";
  if (/^(ft|feet|foot|rft)$/.test(u)) return "FT";
  if (/^(in|inch|inches)$/.test(u)) return "Inch";
  if (/^(mt|ton|tons|tonne|tonnes|mts)$/.test(u)) return "MT";
  return "";
}

/** Gemini's answer, checked: dates and GSTINs that don't look right are dropped rather than guessed */
export function tidy(raw: any): ReadBill {
  const date = str(raw?.bill_date); const gstin = str(raw?.vendor_gstin).toUpperCase().replace(/\s/g, "");
  const items: ReadItem[] = (Array.isArray(raw?.items) ? raw.items : []).map((i: any) => {
    const qty = num(i?.qty), amount = num(i?.amount); let rate = num(i?.rate);
    if (!rate && qty > 0 && amount > 0) rate = round(amount / qty, 4);   // a bill that prints only the line's amount
    const gst = num(i?.gst_pct); const unitRaw = str(i?.unit);
    return { name: str(i?.name).slice(0, 200), hsn: str(i?.hsn).replace(/\s/g, "").slice(0, 12), qty: round(qty, 3), unit: unitOf(unitRaw), unitRaw, rate: round(rate, 4), gst_pct: gst >= 0 && gst <= 40 ? gst : 0 };
  }).filter((i: ReadItem) => i.name && i.qty > 0);
  return {
    vendor_name: str(raw?.vendor_name).slice(0, 200), vendor_gstin: GSTIN.test(gstin) ? gstin : "", bill_no: str(raw?.bill_no).slice(0, 60),
    bill_date: /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date)) ? date : "", bill_total: round(Math.max(0, num(raw?.bill_total))),
    other_charges: Math.abs(num(raw?.other_charges)) < 1 ? 0 : round(num(raw?.other_charges)),   // under ₹1 is the round off, which the bill check already allows
    items,
  };
}

/** "S.M.B. Trading Corp." and "SMB TRADING CORP" are the same vendor */
export const looseKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
