import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { adminClient } from "@/lib/supabase/admin";
import { dispatchPush } from "@/lib/pushDispatch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Called by the database as soon as updates are saved (2026-12-notif-push.sql), with the same shared secret as the 5-minute job: sends what is due to phones.
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET || ""; const got = req.headers.get("x-cron-secret") || "";
  const a = Buffer.from(secret), b = Buffer.from(got);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  let db: ReturnType<typeof adminClient>; try { db = adminClient(); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
  const r = await dispatchPush(db).catch((e) => ({ error: (e as Error).message }));
  return NextResponse.json(r, { status: "error" in r ? 500 : 200 });
}
