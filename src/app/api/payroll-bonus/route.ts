import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { monthRange } from "@/lib/ptStatement";
import { bonusRows, payTo } from "@/lib/bonusStatement";
import { buildBonusExcel, buildFormCPdf, buildPayStatementPdf } from "@/lib/pdf/bonus";

export const runtime = "nodejs";

// The statutory bonus papers (docs/BONUS.md): ?from=YYYY-MM&to=YYYY-MM&project=<id> (left out = all projects)
//   &doc=pay  the payment statement: how much to transfer to whom, with the account on file (&all=1 includes what is already paid)
//   &doc=formc  Form C, one page set per wage month   [&fmt=xlsx: the payment statement and a Form C sheet per month] [&seal=0]
// Admin only (it has account numbers and uses payroll).
export async function GET(req: NextRequest) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return new NextResponse("Only an Admin can make the bonus papers.", { status: 403 });
  const q = req.nextUrl.searchParams; const from = q.get("from") || "", to = q.get("to") || from, project = q.get("project") || "", kind = q.get("doc") || "pay";
  if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || to < from || (project && !/^[0-9a-f-]{36}$/.test(project)) || !["pay", "formc"].includes(kind)) return new NextResponse("Bad request", { status: 400 });
  const { rows, missingTable } = await bonusRows(sb, monthRange(from, to), project || null);
  if (missingTable) return new NextResponse("Run 2026-12-bonus.sql in the Supabase SQL editor first.", { status: 500 });
  if (!rows.length) return new NextResponse("No bonus lines for these months. Add them in Payroll → Statutory → Statutory bonus.", { status: 404 });
  const { data: proj } = project ? await sb.from("projects").select("name").eq("id", project).maybeSingle() : { data: null };
  const input = { projectName: project ? ((proj as { name: string } | null)?.name ?? "Project") : null, rows };
  const pay = payTo(rows, q.get("all") !== "1");
  const name = `${kind === "formc" ? "Form C bonus register" : "Bonus payment statement"} ${from}${to !== from ? ` to ${to}` : ""} ${input.projectName ?? "All projects"}`.replace(/[^\w .-]/g, "");
  if (q.get("fmt") === "xlsx") return new NextResponse(new Uint8Array(await buildBonusExcel(input, pay)), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${name}.xlsx"` } });
  const pdf = kind === "formc" ? await buildFormCPdf(input, q.get("seal") !== "0") : await buildPayStatementPdf(input, pay);
  return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}.pdf"` } });
}
