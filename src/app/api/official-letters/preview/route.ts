import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { buildOfficialLetterPdf } from "@/lib/pdf/officialLetter";
import { EMPTY_BODY, type LetterContent } from "@/lib/officialLetters";
import { todayISO } from "@/lib/format";

export const runtime = "nodejs";
/** POST the letter as it is on screen → a DRAFT PDF (nothing saved). */
export async function POST(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const b = (await req.json()) as Partial<LetterContent>;
  try {
    const bytes = await buildOfficialLetterPdf({
      recipient: String(b.recipient ?? ""), subject: String(b.subject ?? ""), salutation: String(b.salutation ?? ""), body: b.body ?? EMPTY_BODY, closing: String(b.closing ?? ""),
      signatory_name: String(b.signatory_name ?? ""), signatory_title: String(b.signatory_title ?? ""), with_seal: b.with_seal !== false, enclosures: Array.isArray(b.enclosures) ? b.enclosures.map(String) : [],
      refNo: null, issuedOn: todayISO(), draft: true,
    });
    return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="draft.pdf"' } });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
}
