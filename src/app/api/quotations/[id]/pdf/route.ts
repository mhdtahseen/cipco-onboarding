import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { buildQuotationPdf } from "@/lib/pdf/quotation";
import { quoteRef, type Quote } from "@/lib/quote";

export const runtime = "nodejs";
// ?rev=<n> gives an earlier version exactly as it was issued (0 = as first issued), from the copy kept when the quotation was revised
// (quotation_revisions, 2026-12-quotation-revise.sql). Without it: the quotation as it stands now.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const rev = req.nextUrl.searchParams.get("rev");
  let q: Quote;
  if (rev !== null) {
    if (!/^\d{1,3}$/.test(rev)) return new NextResponse("Bad request", { status: 400 });
    const { data: old } = await sb.from("quotation_revisions").select("snapshot").eq("quotation_id", id).eq("revision", Number(rev)).maybeSingle();
    if (!old?.snapshot) return new NextResponse("That version was not kept.", { status: 404 });
    q = { ...(old.snapshot as Quote), status: "issued", revision: Number(rev) };
  } else {
    const { data } = await sb.from("quotations").select("*").eq("id", id).single();
    if (!data) return new NextResponse("Not found", { status: 404 });
    q = data as Quote;
  }
  const bytes = await buildQuotationPdf(q, quoteRef(q));
  const fname = `Quotation ${q.ref_no ? q.ref_no.split("/").pop() + " " : ""}${rev !== null ? (Number(rev) > 0 ? `Rev ${rev} ` : "as first issued ") : ""}- ${q.client_name}.pdf`;
  return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${encodeURIComponent(fname)}"` } });
}
