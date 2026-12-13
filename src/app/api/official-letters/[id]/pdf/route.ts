import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { issuedPdf, pdfOf } from "@/lib/officialLetterServer";
import { letterFileName, type OfficialLetter } from "@/lib/officialLetters";

export const runtime = "nodejs";
/** The letter's PDF: an issued (or cancelled) letter as stored; a draft as a DRAFT preview of what is saved. ?download=1 saves it. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data } = await sb.from("official_letters").select("*").eq("id", id).maybeSingle();
  if (!data) return new NextResponse("Not found", { status: 404 });
  const l = data as OfficialLetter;
  const bytes = l.status === "draft" ? await pdfOf(l, true) : await issuedPdf(sb, l);
  const how = req.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline";
  return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${how}; filename="${encodeURIComponent(letterFileName(l))}"` } });
}
