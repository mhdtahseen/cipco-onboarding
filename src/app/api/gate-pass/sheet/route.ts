import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { buildImportExcel } from "@/lib/excel";
import type { Employee } from "@/lib/types";
import type { GpSheet } from "@/lib/gatePass";

export const runtime = "nodejs";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The ImportEmployee sheet for the client, for the people chosen on the gate pass screen. Whoever runs those gate passes may download it, though they
// cannot read employee records: the database checks every person and records the download (gate_pass_logged), then the server builds the sheet.
// People with no client employee code yet get the next ones (the screen shows and confirms them first).
export async function GET(req: NextRequest) {
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const project = req.nextUrl.searchParams.get("project") || ""; const ids = (req.nextUrl.searchParams.get("ids") || "").split(",").filter((x) => UUID.test(x));
  if (!UUID.test(project) || !ids.length || ids.length > 200) return new NextResponse("Bad request", { status: 400 });
  const { error } = await sb.rpc("gate_pass_logged", { p_project: project, p_employees: ids, p_kind: "sheet" });
  if (error) return new NextResponse(error.message, { status: 403 });
  const db = adminClient();
  const { data } = await db.from("employees").select("*").in("id", ids).order("join_date").order("created_at"); const emps = (data || []) as Employee[];
  // codes: only for the people posted to this project (a linked head-office person has no posting, so no client code)
  const posted = emps.filter((e) => e.project_id === project).map((e) => e.id); const codes: Record<string, string> = {};
  if (posted.length) {
    const { data: got, error: ce } = await sb.rpc("client_codes_assign", { p_employees: posted, p_dry: false });
    if (ce) return new NextResponse(ce.message, { status: 400 });
    ((got || []) as { employee_id: string; code: string }[]).forEach((x) => { codes[x.employee_id] = x.code; });
  }
  const { data: gp } = await db.from("gate_passes").select("employee_id, ehs_ok, safety_date, medical_result, medical_date").eq("project_id", project).in("employee_id", ids);
  const gate: Record<string, GpSheet> = {}; ((gp || []) as (GpSheet & { employee_id: string })[]).forEach((g) => { gate[g.employee_id] = g; });
  const buf = await buildImportExcel(emps, codes, gate);
  return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="ImportEmployee.xlsx"`, "Cache-Control": "private, no-store" } });
}
