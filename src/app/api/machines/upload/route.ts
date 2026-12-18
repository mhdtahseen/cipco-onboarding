import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Put } from "@/lib/r2";

// A file for hired machines (2026-12-machines-*.sql, docs/HIRED_MACHINES.md), kept under machines/<project>/<what>-…:
//   doc (machine / operator documents) and aadhaar: the Site Engineer, Operations, Admin · meter (hour-meter photo) and diesel (pump bill): anyone on the site ·
//   quotation and proof (salary payment): Operations, Admin. The tables check the path again when it is saved.
const MAX = 5 * 1024 * 1024;
const WHO: Record<string, string[]> = { doc: ["site_engineer", "staff", "admin"], aadhaar: ["site_engineer", "staff", "admin"], meter: ["supervisor", "site_engineer", "staff", "admin"], diesel: ["supervisor", "site_engineer", "staff", "admin"], quotation: ["staff", "admin"], proof: ["staff", "admin"] };
export async function POST(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const form = await req.formData(); const file = form.get("file"); const project = String(form.get("projectId") || ""); const what = String(form.get("what") || "");
  if (!(file instanceof File) || !/^[0-9a-f-]{36}$/.test(project) || !WHO[what]) return new NextResponse("Bad request", { status: 400 });
  const [{ data: role }, { data: ok }] = await Promise.all([sb.rpc("app_role"), sb.rpc("can_attend", { p_project: project })]);
  if (!ok || !WHO[what].includes(String(role))) return new NextResponse("Not allowed", { status: 403 });
  if (file.size > MAX) return new NextResponse("File too large (max 5 MB)", { status: 413 });
  const path = `machines/${project}/${what}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${file.name.replace(/[^\w.\-]/g, "_").slice(-60)}`;
  try { await r2Put(path, await file.arrayBuffer(), file.type || "application/octet-stream"); } catch (e) { return new NextResponse((e as Error).message, { status: 502 }); }
  return NextResponse.json({ path });
}
