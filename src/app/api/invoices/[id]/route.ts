import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { buildInvoice } from "@/lib/pdf/invoice";
import type { Client, Invoice, InvoiceItem, WorkOrder } from "@/lib/invoice";
import { invoiceRevision } from "@/lib/abstractServer";

// One invoice as a PDF (Admin only; the tables are behind the Admin rules too). A draft prints with a DRAFT mark, a cancelled one with CANCELLED.
// ?seal=0 leaves the seal and signature off (the space stays, to sign and stamp by hand).
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data: r } = await sb.from("user_roles").select("role").eq("user_id", u.user.id).maybeSingle(); if (r?.role !== "admin") return new NextResponse("Forbidden", { status: 403 });
  const { id } = await ctx.params; if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Bad request", { status: 400 });
  // ?rev=<n>: an earlier revision exactly as it was issued (0 = as first issued), from the copy kept when it was reopened (2026-12-invoice-revisions.sql)
  const revQ = req.nextUrl.searchParams.get("rev"); if (revQ !== null && !/^\d{1,3}$/.test(revQ)) return new NextResponse("Bad request", { status: 400 });
  const kept = revQ === null ? null : await invoiceRevision(sb, id, Number(revQ)); if (revQ !== null && !kept) return new NextResponse("That revision was not kept.", { status: 404 });
  const inv = kept ? kept.invoice : (await sb.from("invoices").select("*").eq("id", id).maybeSingle()).data; if (!inv) return new NextResponse("Not found", { status: 404 });
  const [{ data: items }, { data: client }, { data: wo }, { data: proj }] = await Promise.all([
    kept ? Promise.resolve({ data: kept.items }) : sb.from("invoice_items").select("*").eq("invoice_id", id).order("sort"),
    sb.from("clients").select("*").eq("id", inv.client_id).maybeSingle(),
    sb.from("work_orders").select("*").eq("id", inv.work_order_id).maybeSingle(),
    inv.project_id ? sb.from("projects").select("name").eq("id", inv.project_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (!client || !wo) return new NextResponse("The client or work order is missing", { status: 404 });
  const num = (o: Record<string, any>, keys: string[]) => { const c = { ...o }; keys.forEach((k) => { c[k] = Number(c[k]); }); return c; };
  const invoice = num(inv, ["gst_rate", "taxable", "cgst", "sgst", "igst", "round_off", "total", "retention_pct", "retention", "other_deduction", "payable", "tds_pct", "bill_no"]) as Invoice;
  const lines = ((items || []) as any[]).map((i) => num(i, ["rate", "prev_qty", "cum_qty", "qty", "amount"])) as InvoiceItem[];
  const pdf = await buildInvoice({ inv: invoice, items: lines, client: client as Client, wo: num(wo, ["gst_rate", "retention_pct", "tds_pct", "payment_days"]) as WorkOrder, projectName: proj?.name ?? "", withSeal: req.nextUrl.searchParams.get("seal") !== "0" });
  const name = `${(invoice.invoice_no ?? `Draft bill ${invoice.bill_no}`).replace(/[^\w.\- ]/g, "-")}${kept ? (Number(revQ) > 0 ? ` Rev ${revQ}` : " as first issued") : ""}`;
  return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="Invoice ${name}.pdf"` } });
}
