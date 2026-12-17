import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Put } from "@/lib/r2";

// A photo for the daily progress report (2026-12-progress.sql). Only someone who may fill this project's report (the database decides); a photo, 5 MB at most.
// The path is returned and saved on the report as a progress_photos row (which checks the 5-photo limit and that the path is this project's).
const MAX = 5 * 1024 * 1024;
export async function POST(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const form = await req.formData(); const file = form.get("file"); const project = String(form.get("projectId") || "");
  if (!(file instanceof File) || !/^[0-9a-f-]{36}$/.test(project)) return new NextResponse("Bad request", { status: 400 });
  if (!/^image\//.test(file.type)) return new NextResponse("Only photos can be added.", { status: 415 });
  const { data: ok } = await sb.rpc("progress_can_write", { p_project: project }); if (!ok) return new NextResponse("Not allowed", { status: 403 });
  if (file.size > MAX) return new NextResponse("Photo too large (max 5 MB)", { status: 413 });
  const ext = (/\.(jpe?g|png|webp|heic|heif)$/i.exec(file.name)?.[1] || "jpg").toLowerCase();
  const path = `progress/${project}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  try { await r2Put(path, await file.arrayBuffer(), file.type || "image/jpeg"); } catch (e) { return new NextResponse((e as Error).message, { status: 502 }); }
  return NextResponse.json({ path });
}
