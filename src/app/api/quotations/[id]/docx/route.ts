import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { buildQuotationDocx, docxHeaders } from "@/lib/docx/quotation";
import type { Quote } from "@/lib/quote";

export const runtime = "nodejs";
/** GET → the saved quotation as an editable Word file, laid out like its PDF. */
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data } = await sb.from("quotations").select("*").eq("id", id).single();
  if (!data) return new NextResponse("Not found", { status: 404 });
  const q = data as Quote;
  const buf = await buildQuotationDocx(q, q.ref_no || "DRAFT – not issued");
  return new NextResponse(new Uint8Array(buf), { headers: docxHeaders(`Quotation ${q.ref_no ? q.ref_no.split("/").pop() + " " : ""}- ${q.client_name}.docx`) });
}
