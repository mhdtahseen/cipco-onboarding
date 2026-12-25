import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { buildAbstract } from "@/lib/pdf/abstract";
import { invoiceAbstract } from "@/lib/abstractServer";

// The abstract of one invoice as a PDF (docs/ABSTRACT.md): the lines billed and the measurements behind each. Admin only, like the invoice itself.
// ?seal=0 leaves the seal and signature off the "Checked by" box.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data: r } = await sb.from("user_roles").select("role").eq("user_id", u.user.id).maybeSingle(); if (r?.role !== "admin") return new NextResponse("Forbidden", { status: 403 });
  const { id } = await ctx.params; if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Bad request", { status: 400 });
  const a = await invoiceAbstract(sb, id, req.nextUrl.searchParams.get("seal") !== "0"); if (!a.input) return new NextResponse(a.error ?? "Not found", { status: 404 });
  const pdf = await buildAbstract(a.input);
  return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="Abstract ${a.name}.pdf"` } });
}
