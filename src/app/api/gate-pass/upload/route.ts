import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { r2Put } from "@/lib/r2";
import { readEsicFor } from "@/lib/esicRead";

export const runtime = "nodejs";
export const maxDuration = 60;
const MAX = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A photo or PDF uploaded from the gate pass screen (2026-12-gate-pass.sql). kind "temp" (temporary pass form) and "pass" (the gate pass) are kept on
// the gate pass; any other kind is one of the documents of the client's file and becomes the person's document. The database decides who may
// (gate_pass_can: the office, or the site for the people at its own project), since a Supervisor cannot read employee records.
// An e-Pehchan card has its ESIC number read and saved (src/lib/esicRead.ts); if it cannot be saved safely, the office is asked to look.
export async function POST(req: NextRequest) {
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const form = await req.formData();
  const file = form.get("file"); const employeeId = String(form.get("employeeId") || ""); const projectId = String(form.get("projectId") || ""); const kind = String(form.get("kind") || "");
  if (!(file instanceof File) || !UUID.test(employeeId) || !UUID.test(projectId) || !/^[a-z0-9_]+$/.test(kind)) return new NextResponse("Bad request", { status: 400 });
  if (file.size > MAX) return new NextResponse("File too large (max 5 MB)", { status: 413 });
  if (file.type !== "application/pdf" && !/^image\//.test(file.type)) return new NextResponse("Upload a photo or a PDF.", { status: 400 });
  const { data: can, error: ce } = await sb.rpc("gate_pass_can", { p_employee: employeeId, p_project: projectId, p_need: 2 });
  if (ce) return new NextResponse(/gate_pass_can|schema cache/i.test(ce.message) ? "Gate passes need the 2026-12-gate-pass.sql migration." : ce.message, { status: 500 });
  if (!can) return new NextResponse("You cannot upload for this person.", { status: 403 });
  const own = kind === "temp" || kind === "pass";
  const path = `${employeeId}/${own ? "gatepass" : kind}/${Date.now()}-${own ? kind + "-" : ""}${file.name.replace(/[^\w.\-]/g, "_")}`;
  try { await r2Put(path, await file.arrayBuffer(), file.type); } catch (e) { return new NextResponse((e as Error).message, { status: 502 }); }
  const { error } = own ? await sb.rpc("gate_pass_set", { p_employee: employeeId, p_project: projectId, p_patch: { [kind === "temp" ? "temp_form_path" : "pass_path"]: path } })
    : await sb.rpc("gate_pass_doc", { p_employee: employeeId, p_project: projectId, p_doc: kind, p_path: path });
  if (error) return new NextResponse(error.message, { status: 400 });
  let esic: { status: string; number?: string; reason: string } | null = null;
  if (kind === "esic_card") {
    try {
      const r = await readEsicFor(adminClient(), employeeId, u.user.id); esic = { status: r.status, number: r.status === "saved" ? r.number : undefined, reason: r.reason };
      if (r.status === "needs_check") await sb.rpc("gate_pass_help", { p_employee: employeeId, p_project: projectId, p_note: `e-Pehchan card: ${r.reason} The ESIC number was not saved.` });
    } catch (e) { esic = { status: "error", reason: (e as Error).message }; }
  }
  return NextResponse.json({ ok: true, esic });
}
