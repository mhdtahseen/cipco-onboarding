import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { readEsicFor } from "@/lib/esicRead";
import { readEsicBatch } from "@/lib/esicBatch";

export const maxDuration = 60;
// Reads the ESIC Insurance Number from an uploaded e-Pehchan card and saves it when it is safe to (src/lib/esicRead.ts).
//   { employeeId }: one person, after their card is uploaded (Admin or Operations, or whoever may edit employees)
//   { all: true }:  everyone with a card and no number yet, a few at a time (Admin); call again while "remaining" is above 0
export async function POST(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({})) as { employeeId?: string; all?: boolean };
  const [{ data: admin }, { data: staff }] = await Promise.all([sb.rpc("is_admin"), sb.rpc("is_staff")]);
  if (body.all) {
    if (!admin) return NextResponse.json({ error: "Only an Admin can read all the cards at once." }, { status: 403 });
    return NextResponse.json(await readEsicBatch(adminClient(), u.user.id));
  }
  if (!body.employeeId || !/^[0-9a-f-]{36}$/i.test(body.employeeId)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  if (!staff) return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  return NextResponse.json(await readEsicFor(adminClient(), body.employeeId, u.user.id));
}
