import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { r2Put } from "@/lib/r2";
import { serveStored } from "@/lib/fileServe";

// Proof of payment for payroll: an advance paid out (bank or UPI screenshot, signed voucher) or a statutory remittance (PF / ESI / PT / TDS challan or receipt).
// Stored under advances/<project>/ or statutory/<project>/. Uploading needs Create in Payroll; opening needs View.
const MAX = 5 * 1024 * 1024;
const KINDS = ["advances", "statutory", "fnf", "bonus"];   // fnf: a full and final settlement's proof of payment or signed acknowledgement (2026-12-fnf-payment.sql); bonus: a statutory bonus transfer (2026-12-bonus.sql)
const rank = async (sb: Awaited<ReturnType<typeof serverClient>>) => { const { data } = await sb.rpc("perm_open_rank", { p_module: "payroll" }); return Number(data) || 0; };

export async function POST(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const form = await req.formData(); const file = form.get("file"); const project = String(form.get("projectId") || ""); const kind = String(form.get("kind") || "advances");
  if (!(file instanceof File) || !/^[0-9a-f-]{36}$/.test(project) || !KINDS.includes(kind)) return new NextResponse("Bad request", { status: 400 });
  if ((await rank(sb)) < 2) return new NextResponse("Not allowed", { status: 403 });
  if (file.size > MAX) return new NextResponse("File too large (max 5 MB)", { status: 413 });
  const path = `${kind}/${project}/${Date.now()}-${file.name.replace(/[^\w.\-]/g, "_")}`;
  try { await r2Put(path, await file.arrayBuffer(), file.type || "application/octet-stream"); } catch (e: any) { return new NextResponse(e.message, { status: 502 }); }
  return NextResponse.json({ path });
}

export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const path = req.nextUrl.searchParams.get("path") || "";
  if (!/^(advances|statutory|fnf|bonus)\/[0-9a-f-]{36}\//.test(path) || path.includes("..")) return new NextResponse("Bad request", { status: 400 });
  if ((await rank(sb)) < 1) return new NextResponse("Not allowed", { status: 403 });
  return serveStored(req, path);
}
