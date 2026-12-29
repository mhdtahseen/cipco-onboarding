import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { companyData } from "@/lib/companyServer";
import { monthRange } from "@/lib/ptStatement";
import { esiData } from "@/lib/esiStatement";
import { buildEsiStatementExcel, buildEsiStatementPdf } from "@/lib/pdf/esiStatement";

export const runtime = "nodejs";

// The ESI contribution statement: ?from=YYYY-MM&to=YYYY-MM&project=<id> (left out = all projects, as the monthly contribution is filed for the company)
// [&fmt=xlsx: the statement, and a sheet in the ESIC portal's upload columns] [&seal=0]. From the approved payroll of each month. Admin only (payroll is).
export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return new NextResponse("Only an Admin can make the ESI statement (it uses payroll).", { status: 403 });
  const q = req.nextUrl.searchParams; const from = q.get("from") || "", to = q.get("to") || from, project = q.get("project") || "";
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || to < from || (project && !/^[0-9a-f-]{36}$/.test(project))) return new NextResponse("Bad request", { status: 400 });
  const months = monthRange(from, to);
  const [data, co, proj] = await Promise.all([esiData(sb, months, project || null), companyData(), project ? sb.from("projects").select("name").eq("id", project).maybeSingle() : Promise.resolve({ data: null })]);
  if (!data.some((m) => m.rows.length)) return new NextResponse("Nobody on the approved payroll of these months is covered by ESI.", { status: 404 });
  const input = { projectName: project ? ((proj.data as { name: string } | null)?.name ?? "Project") : null, months: data, code: (co.esic || "").trim() };
  const name = `ESI statement ${from}${to !== from ? ` to ${to}` : ""} ${input.projectName ?? "All projects"}`.replace(/[^\w .-]/g, "");
  if (q.get("fmt") === "xlsx") return new NextResponse(new Uint8Array(await buildEsiStatementExcel(input)), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(Buffer.from(await buildEsiStatementPdf(input, q.get("seal") !== "0")), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}.pdf"` } });
}
