import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { readEsicBatch } from "@/lib/esicBatch";

export const maxDuration = 60;
// The one-off reading of the e-Pehchan cards already uploaded (and a later catch-up if needed): proves itself with the server's CRON_SECRET, like the
// scheduled jobs. Reads a few cards per call and saves only numbers that pass the checks (src/lib/esicRead.ts); call again while "remaining" is above 0.
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET || ""; const got = req.headers.get("x-cron-secret") || "";
  if (!secret || got !== secret) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  return NextResponse.json(await readEsicBatch(adminClient(), null));
}
