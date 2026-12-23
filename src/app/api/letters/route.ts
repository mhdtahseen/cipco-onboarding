import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { prepareLetter, type LetterRequest } from "@/lib/letterBuild";
import { buildLetterPdf } from "@/lib/pdf/letters";
import { todayISO } from "@/lib/format";

export const runtime = "nodejs";

/** POST → issue a letter (snapshot + reference number). With preview:true → just returns a DRAFT pdf, nothing saved. */
export async function POST(req: NextRequest) {
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const body = (await req.json()) as LetterRequest;
  if (!["offer", "appointment"].includes(body.kind)) return NextResponse.json({ error: "bad kind" }, { status: 400 });
  try {
    const { vars, sections, annexure } = await prepareLetter(sb, body);
    const withSeal = body.with_seal !== false;
    // the date printed on the letter: today, or for an appointment letter with the box ticked, the day they arrived on site (from their record, never from the browser)
    let issuedOn = todayISO();
    if (body.kind === "appointment" && body.date_from_arrival) {
      const { data: e } = await sb.from("employees").select("arrived_on").eq("id", body.employee_id).maybeSingle();
      const arrived = (e as { arrived_on?: string | null } | null)?.arrived_on;
      if (!arrived) return NextResponse.json({ error: "No arrival date is recorded for this person. Untick “Date it the day they arrived” or add the arrival date in Details." }, { status: 400 });
      if (arrived > issuedOn) return NextResponse.json({ error: "Their arrival date is in the future. Untick “Date it the day they arrived” to date the letter today." }, { status: 400 });
      issuedOn = arrived;
    }
    if (body.preview) {
      const bytes = await buildLetterPdf({ kind: body.kind, sections, vars, refNo: "DRAFT – not issued", issuedOn, withSeal, annexure });
      return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="draft.pdf"' } });
    }
    const { data: ref, error: refErr } = await sb.rpc("next_ref", { p_kind: body.kind });
    if (refErr) return NextResponse.json({ error: refErr.message }, { status: 500 });
    const { data: row, error } = await sb.from("letters").insert({ employee_id: body.employee_id, kind: body.kind, ref_no: ref, sections, vars, with_seal: withSeal, annexure, issued_on: issuedOn }).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(row);
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
