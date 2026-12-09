import { NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { sendPush } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Notifications → Settings → "Send me a test notification": one notification to every device the signed-in person has switched on (not kept in the list).
export async function POST() {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const r = await sendPush([u.user.id], { title: "Test notification", body: "Notifications are working on this device. Tap to open the app.", url: "/notifications", tag: "test" }, { record: false });
  if (!r.configured) return NextResponse.json({ error: "Notifications are not set up on the server (VAPID keys missing)." }, { status: 503 });
  return NextResponse.json({ devices: r.devices[u.user.id] ?? 0 });
}
