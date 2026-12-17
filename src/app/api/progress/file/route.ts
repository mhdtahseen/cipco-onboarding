import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { serveStored } from "@/lib/fileServe";

// Opens a progress report photo, for someone who may see that project's reports.
export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const path = req.nextUrl.searchParams.get("path") || ""; const m = /^progress\/([0-9a-f-]{36})\/[\w.\-]+$/.exec(path);
  if (!m) return new NextResponse("Bad request", { status: 400 });
  const { data: ok } = await sb.rpc("progress_can_see", { p_project: m[1] }); if (!ok) return new NextResponse("Not allowed", { status: 403 });
  return serveStored(req, path);
}
