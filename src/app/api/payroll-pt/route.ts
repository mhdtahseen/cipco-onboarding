import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { companyData } from "@/lib/companyServer";
import { monthRange, ptData } from "@/lib/ptStatement";
import { buildPtStatementExcel, buildPtStatementPdf } from "@/lib/pdf/ptStatement";

export const runtime = "nodejs";

// The Professional Tax statement: ?from=YYYY-MM&to=YYYY-MM&project=<id> (left out = all projects, as filed under the company's PTRC) [&fmt=xlsx].
// From the approved payroll of each month. Admin only (payroll is).
export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return new NextResponse("Only an Admin can make the PT statement (it uses payroll).", { status: 403 });
  const q = req.nextUrl.searchParams; const from = q.get("from") || "", to = q.get("to") || from, project = q.get("project") || "";
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || to < from || (project && !/^[0-9a-f-]{36}$/.test(project))) return new NextResponse("Bad request", { status: 400 });
  const months = monthRange(from, to);
  const [data, co, proj] = await Promise.all([ptData(sb, months, project || null), companyData(), project ? sb.from("projects").select("name").eq("id", project).maybeSingle() : Promise.resolve({ data: null })]);
  if (!data.some((m) => m.rows.length)) return new NextResponse("No approved payroll in these months.", { status: 404 });
  const input = { projectName: project ? ((proj.data as { name: string } | null)?.name ?? "Project") : null, months: data, ptrc: (co.ptrc || "").trim() };
  const name = `PT statement ${from}${to !== from ? ` to ${to}` : ""} ${input.projectName ?? "All projects"}`.replace(/[^\w .-]/g, "");
  if (q.get("fmt") === "xlsx") return new NextResponse(new Uint8Array(await buildPtStatementExcel(input)), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(Buffer.from(await buildPtStatementPdf(input)), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}.pdf"` } });
}
