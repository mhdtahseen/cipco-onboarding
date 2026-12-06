import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Put } from "@/lib/r2";
import { serveStored } from "@/lib/fileServe";

export const runtime = "nodejs";

// A file for a bill's compliance pack: the signed HR undertaking, a month's payment proof, PF challan / ECR / receipt, PT challan. Stored under compliance/<pack>/. Admin only.
const MAX = 10 * 1024 * 1024;
const ITEMS = ["undertaking", "payment_proof", "pf_challan", "pf_ecr", "pf_receipt", "pt", "other"];

export async function POST(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return NextResponse.json({ error: "Only an Admin can add files to the compliance pack." }, { status: 403 });
  const form = await req.formData(); const file = form.get("file"); const pack = String(form.get("packId") || ""); const item = String(form.get("item") || ""); const month = String(form.get("month") || "");
  if (!(file instanceof File) || !/^[0-9a-f-]{36}$/.test(pack) || !ITEMS.includes(item) || (month && !/^\d{4}-\d{2}-01$/.test(month))) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: "File too large (max 10 MB)." }, { status: 413 });
  const path = `compliance/${pack}/${Date.now()}-${file.name.replace(/[^\w.\-]/g, "_")}`;
  try { await r2Put(path, await file.arrayBuffer(), file.type || "application/octet-stream"); } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }); }
  const { data, error } = await sb.from("compliance_files").insert({ pack_id: pack, item, month: month || null, path, name: file.name.slice(0, 120) }).select("id").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ id: data.id, path });
}

export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const path = req.nextUrl.searchParams.get("path") || "";
  if (!/^(compliance|statutory)\/[0-9a-f-]{36}\//.test(path) || path.includes("..")) return new NextResponse("Bad request", { status: 400 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return new NextResponse("Not allowed", { status: 403 });
  return serveStored(req, path);
}
