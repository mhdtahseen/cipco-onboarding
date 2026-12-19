import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { buildImportExcel } from "@/lib/excel";
import type { Employee } from "@/lib/types";
import type { GpSheet } from "@/lib/gatePass";

export const runtime = "nodejs";
export async function GET(req: NextRequest) {
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const ids = req.nextUrl.searchParams.get("ids")?.split(",").filter(Boolean);
  let q = sb.from("employees").select("*").neq("outcome", "rejected").order("created_at");   // never export the rejected pile
  if (ids?.length) q = q.in("id", ids);
  const { data } = await q; const emps = (data || []) as Employee[];
  // the client's own employee code for each person at their project's client (2026-12-client-codes.sql; empty before it is run)
  const codes: Record<string, string> = {};
  if (emps.length && req.nextUrl.searchParams.get("codes") === "client") {   // the sheet for the client; otherwise our CIP-EMP numbers
    const { data: pr } = await sb.from("projects").select("id, client_id"); const clientOf = new Map(((pr || []) as { id: string; client_id: string | null }[]).map((p) => [p.id, p.client_id]));
    const { data: kc } = await sb.from("employee_client_codes").select("employee_id, client_id, code").in("employee_id", emps.map((e) => e.id));
    ((kc || []) as { employee_id: string; client_id: string; code: string }[]).forEach((k) => { const e = emps.find((x) => x.id === k.employee_id); if (e && clientOf.get(e.project_id ?? "") === k.client_id) codes[k.employee_id] = k.code; });
  }
  // the medical and safety pass columns, from each person's gate pass at their project (2026-12-gate-pass.sql; nothing before it is run)
  const gate: Record<string, GpSheet> = {};
  if (emps.length) {
    const { data: gp } = await sb.from("gate_passes").select("employee_id, project_id, ehs_ok, safety_date, medical_result, medical_date").in("employee_id", emps.map((e) => e.id));
    ((gp || []) as (GpSheet & { employee_id: string; project_id: string })[]).forEach((g) => { const e = emps.find((x) => x.id === g.employee_id); if (e && (e.project_id === g.project_id || !e.project_id)) gate[g.employee_id] = g; });
  }
  const buf = await buildImportExcel(emps, codes, gate); const name = Object.keys(codes).length ? "ImportEmployee - client codes.xlsx" : "ImportEmployee.xlsx";
  return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}"` } });
}
