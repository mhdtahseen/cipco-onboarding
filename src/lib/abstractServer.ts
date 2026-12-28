import type { SupabaseClient } from "@supabase/supabase-js";
import { abstractLines, toMeasurement, type AbstractItem } from "./abstract";
import type { AbstractPdfInput } from "./pdf/abstract";

// Gathers what the abstract PDF prints (docs/ABSTRACT.md): the lines billed on an invoice, each with the measurements the invoice claims.
// Called with the signed-in Admin's client, so the Admin-only rules apply.
const dmy = (iso?: string | null) => (iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
type Row = Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any

async function base(sb: SupabaseClient, woId: string) {
  const [{ data: wo }, { data: items }] = await Promise.all([sb.from("work_orders").select("*").eq("id", woId).maybeSingle(), sb.from("work_order_items").select("*").eq("work_order_id", woId).order("sort")]);
  if (!wo) return null;
  const [{ data: client }, { data: proj }] = await Promise.all([sb.from("clients").select("name").eq("id", wo.client_id).maybeSingle(), wo.project_id ? sb.from("projects").select("name").eq("id", wo.project_id).maybeSingle() : Promise.resolve({ data: null })]);
  const list: AbstractItem[] = ((items || []) as Row[]).map((i) => ({ id: i.id, description: i.description, unit: i.unit, poQty: Number(i.qty), rate: Number(i.rate) }));
  return { wo: wo as Row, items: list, client: (client as Row | null)?.name ?? "", project: (proj as Row | null)?.name ?? "" };
}

/** A kept revision of an invoice (2026-12-invoice-revisions.sql): the invoice, its lines and its abstract's rows as they were issued. Null when it was not kept. */
export async function invoiceRevision(sb: SupabaseClient, invoiceId: string, rev: number): Promise<{ invoice: Row; items: Row[]; measurements: Row[] } | null> {
  const { data, error } = await sb.from("invoice_reopens").select("snapshot").eq("invoice_id", invoiceId).eq("revision", rev).order("reopened_at", { ascending: false }).limit(1).maybeSingle();
  const snap = (data as { snapshot?: { invoice?: Row; items?: Row[]; measurements?: Row[] } | null } | null)?.snapshot;
  if (error || !snap?.invoice) return null;
  return { invoice: { ...snap.invoice, status: "issued", revision: rev }, items: snap.items || [], measurements: snap.measurements || [] };
}

/** The abstract of one invoice: its billed lines, each with the measurements the invoice claims. With `rev`, the abstract of that earlier revision, from its kept copy. */
export async function invoiceAbstract(sb: SupabaseClient, invoiceId: string, withSeal: boolean, rev: number | null = null): Promise<{ input?: AbstractPdfInput; name?: string; error?: string }> {
  let inv: Row | null, lines: Row[], ms: Row[];
  if (rev !== null) {
    const k = await invoiceRevision(sb, invoiceId, rev); if (!k) return { error: "That revision was not kept." };
    inv = k.invoice; lines = k.items; ms = k.measurements;
  } else {
    inv = (await sb.from("invoices").select("*").eq("id", invoiceId).maybeSingle()).data as Row | null; if (!inv) return { error: "Invoice not found" };
    const [l, m] = await Promise.all([sb.from("invoice_items").select("*").eq("invoice_id", invoiceId).order("sort"), sb.from("wo_measurements").select("*").eq("invoice_id", invoiceId)]);
    if (m.error) return { error: /wo_measurements|schema cache|does not exist/i.test(m.error.message) ? "The abstract needs the 2026-12-abstract.sql migration." : m.error.message };
    lines = (l.data || []) as Row[]; ms = (m.data || []) as Row[];
  }
  const b = await base(sb, inv.work_order_id); if (!b) return { error: "The work order is missing" };
  const billed: Record<string, { earlier: number; thisBill: number }> = {}; const items = [...b.items];
  lines.forEach((l) => { if (!(Number(l.qty) > 0)) return;
    if (l.work_order_item_id) { billed[l.work_order_item_id] = { earlier: Number(l.prev_qty), thisBill: Number(l.qty) }; const it = items.find((x) => x.id === l.work_order_item_id); if (it) it.rate = Number(l.rate); }   // the rate the bill was raised at
    else { const id = `extra:${l.id}`; items.push({ id, description: `${l.description} (extra, not in the order)`, unit: l.unit, poQty: 0, rate: Number(l.rate) }); billed[id] = { earlier: 0, thisBill: Number(l.qty) }; } });
  return { name: `${(inv.invoice_no ?? `Draft bill ${inv.bill_no}`).replace(/[^\w.\- ]/g, "-")}${rev !== null ? (rev > 0 ? ` Rev ${rev}` : " as first issued") : ""}`, input: {
    billNo: Number(inv.bill_no), invoiceNo: inv.invoice_no, revision: Number(inv.revision || 0), status: inv.status, invoiceDate: dmy(inv.invoice_date), period: inv.period_from || inv.period_to ? `${dmy(inv.period_from)} to ${dmy(inv.period_to)}` : "—",
    work: b.wo.title, poNo: b.wo.wo_no, poDate: b.wo.wo_date ? dmy(b.wo.wo_date) : "", client: b.client, project: b.project, withSeal, invoiceTaxable: Number(inv.taxable),
    lines: abstractLines(items, ms.map(toMeasurement), billed) } };
}
