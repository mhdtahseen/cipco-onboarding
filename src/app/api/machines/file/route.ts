import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { serveStored } from "@/lib/fileServe";

// Opens a hired-machine file (see ../upload). Anyone on the project (and the Viewer); an Aadhaar card only for the Site Engineer, Operations, Admin;
// a quotation or salary proof only for Operations, Admin and the Viewer.
export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const path = req.nextUrl.searchParams.get("path") || ""; const m = /^machines\/([0-9a-f-]{36})\/([a-z]+)-[\w.\-]+$/.exec(path);
  if (!m || path.includes("..")) return new NextResponse("Bad request", { status: 400 });
  const [{ data: role }, { data: ok }] = await Promise.all([sb.rpc("app_role"), sb.rpc("can_attend", { p_project: m[1] })]);
  const r = String(role);
  if (!ok && r !== "viewer") return new NextResponse("Not allowed", { status: 403 });
  if (m[2] === "aadhaar" && !["site_engineer", "staff", "admin", "viewer"].includes(r)) return new NextResponse("Not allowed", { status: 403 });
  if ((m[2] === "quotation" || m[2] === "proof") && !["staff", "admin", "viewer"].includes(r)) return new NextResponse("Not allowed", { status: 403 });
  return serveStored(req, path);
}
