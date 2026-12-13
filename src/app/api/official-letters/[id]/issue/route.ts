import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { issuedPdf } from "@/lib/officialLetterServer";
import type { OfficialLetter } from "@/lib/officialLetters";

export const runtime = "nodejs";
/** Issue a draft: the database gives the reference number and freezes it (official_letter_issue), then the PDF is made, stored and listed in the project's Documents. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser();
  if (!u.user) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const { error: e1 } = await sb.rpc("official_letter_issue", { p_id: id });
  if (e1) return NextResponse.json({ error: e1.message }, { status: 400 });
  const { data, error } = await sb.from("official_letters").select("*").eq("id", id).single();
  if (error || !data) return NextResponse.json({ error: error?.message ?? "Not found" }, { status: 500 });
  const l = data as OfficialLetter;
  try { await issuedPdf(sb, l); } catch { /* issued; the PDF is made on the first open */ }
  return NextResponse.json(l);
}
