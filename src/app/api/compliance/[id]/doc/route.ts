import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { ensurePack, gather, statusOf } from "@/lib/complianceServer";
import { ITEM, ITEMS, periodLabel, type ItemKey } from "@/lib/compliance";
import { buildPart } from "@/lib/pdf/compliance";
import { registersExcel } from "@/lib/complianceExcel";
import { r2Get } from "@/lib/r2";
import { ptData } from "@/lib/ptStatement";
import { esiData } from "@/lib/esiStatement";
import { companyData } from "@/lib/companyServer";

export const runtime = "nodejs";
export const maxDuration = 60;

/** One item of the pack (?part=form4 …) or the whole pack (?part=pack) as a PDF; ?part=undertaking&draft=1 gives the undertaking filled in, to sign; ?fmt=xlsx gives Form IV / Form I (part=form4, form1 or registers) as Excel. ?seal=0 leaves the seal off the notes. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const sb = await serverClient(); const { data: u } = await sb.auth.getUser(); if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const { id } = await ctx.params; if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Bad request", { status: 400 });
  const { data: admin } = await sb.rpc("is_admin"); if (!admin) return new NextResponse("Only an Admin can download the compliance pack.", { status: 403 });
  const q = req.nextUrl.searchParams; const part = q.get("part") || "pack"; const xlsx = q.get("fmt") === "xlsx";
  if (part !== "pack" && part !== "registers" && !ITEMS.some((i) => i.key === part)) return new NextResponse("Bad request", { status: 400 });
  const { invoice, pack, error } = await ensurePack(sb, id); if (error) return new NextResponse(error, { status: 500 });
  if (!invoice || !pack) return new NextResponse("This bill has no project, so there is no compliance pack.", { status: 404 });
  const d = await gather(sb, invoice, pack);
  const base = `${d.project.name} ${invoice.invoice_no ?? `Bill ${invoice.bill_no}`} ${periodLabel(d.months)}`.replace(/[^\w .,-]/g, "-");
  if (xlsx) {
    if (!["form4", "form1", "attendance", "registers"].includes(part)) return new NextResponse("Excel is available for Form IV, Form I and Form No. 14.", { status: 400 });
    const buf = await registersExcel(d, part === "form4" ? "form4" : part === "form1" ? "form1" : part === "attendance" ? "form14" : "both");
    const fname = `${part === "form4" ? "Form IV Employee Register" : part === "form1" ? "Form I Wages Register" : part === "attendance" ? "Form 14 Attendance Register" : "Form IV, Form I and Form 14"} - ${base}.xlsx`;
    return new NextResponse(new Uint8Array(buf), { headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${encodeURIComponent(fname)}"` } });
  }
  if (part === "registers") return new NextResponse("Bad request", { status: 400 });
  // item 1 filled in from the records, to print, sign and upload (?part=undertaking&draft=1); never stamped
  // the work order the undertaking names (also used when the pack has to include the filled-in copy)
  const { data: w } = part === "undertaking" || part === "pack" ? await sb.from("invoices").select("work_orders(wo_no, wo_date, title)").eq("id", id).maybeSingle() : { data: null };
  const wo = (w as { work_orders?: { wo_no: string | null; wo_date: string | null; title: string | null } | null } | null)?.work_orders ?? null;
  const undertaking = { woNo: wo?.wo_no, woDate: wo?.wo_date, work: wo?.title };
  if (part === "undertaking" && q.get("draft") === "1") {
    const { undertakingPdf } = await import("@/lib/pdf/compliance");
    const pdf = await undertakingPdf(d, undertaking);
    return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${encodeURIComponent(`HR Undertaking to sign - ${base}.pdf`)}"` } });
  }
  const states = await statusOf(sb, d);
  const photos = async () => {
    const out: Record<string, Uint8Array | null> = {}; const ids = d.people.map((e) => e.id);
    for (let i = 0; i < ids.length; i += 150) { const { data } = await sb.from("employee_documents").select("employee_id,file_path").eq("doc_type", "photo").in("employee_id", ids.slice(i, i + 150)); for (const r of (data || []) as { employee_id: string; file_path: string | null }[]) if (r.file_path) out[r.employee_id] = await r2Get(r.file_path).catch(() => null); }
    return out;
  };
  const pt = async () => { const months = d.months.map((m) => m.slice(0, 7)); if (!months.length) return null; const [data, co] = await Promise.all([ptData(sb, months, invoice.project_id), companyData()]); return { projectName: d.project.name, months: data, ptrc: (co.ptrc || "").trim() }; };
  const esi = async () => { const months = d.months.map((m) => m.slice(0, 7)); if (!months.length) return null; const [data, co] = await Promise.all([esiData(sb, months, invoice.project_id), companyData()]); return { projectName: d.project.name, months: data, code: (co.esic || "").trim() }; };
  const pdf = await buildPart(d, states, part as ItemKey | "pack", { seal: q.get("seal") !== "0", read: (p) => r2Get(p).catch(() => null), photos, pt, esi, undertaking });
  const fname = `${part === "pack" ? "Compliance pack" : ITEM[part as ItemKey].label.replace(/[/()]/g, " ").replace(/\s+/g, " ").trim()} - ${base}.pdf`;
  return new NextResponse(Buffer.from(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${encodeURIComponent(fname)}"` } });
}
