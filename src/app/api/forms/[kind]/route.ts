import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { blankPccForm, buildKit, fillForm11, fillGratuity, fillJoiningForm, fillPccForm } from "@/lib/pdf/forms";
import { buildEsicPack } from "@/lib/pdf/esic";
import { PHOTO_LINK_DAYS, signPhoto } from "@/lib/photoLink";
import { r2Get } from "@/lib/r2";
import { pccExtras } from "@/lib/pccBuild";
import type { Employee } from "@/lib/types";

export const runtime = "nodejs";
const names: Record<string, string> = { joining: "Joining-Form", form11: "PF-Form-11", gratuity: "Gratuity-Form-F", kit: "Joining-Kit", pcc: "Police-Verification-Form", esic: "ESIC-Details" };

export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  if (kind === "pcc-blank") return new NextResponse(Buffer.from(await blankPccForm()), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Police-Verification-Form (blank).pdf"` } });
  const id = req.nextUrl.searchParams.get("employee");
  const seal = req.nextUrl.searchParams.get("seal") !== "0";
  if (!names[kind]) return new NextResponse("Not found", { status: 404 });
  let { data: e } = await sb.from("employees").select("*").eq("id", id).maybeSingle();
  // whoever runs a person's gate pass prints their forms for the client's file, though they cannot read employee records: the database checks the
  // person and records the download (gate_pass_logged, 2026-12-gate-pass.sql), then the form is made with the server's own access
  let db: any = sb; const gp = req.nextUrl.searchParams.get("gp");
  if (!e && gp && id && ["joining", "form11", "gratuity", "kit", "pcc"].includes(kind)) {
    const { error } = await sb.rpc("gate_pass_logged", { p_project: gp, p_employees: [id], p_kind: kind });
    if (error) return new NextResponse("You do not have access to this person's forms.", { status: 403 });
    db = adminClient(); ({ data: e } = await db.from("employees").select("*").eq("id", id).maybeSingle());
  }
  if (!e) return new NextResponse("Not found", { status: 404 });
  const emp = e as Employee;
  if (kind === "esic") {   // details page with the passport photo (private 7-day download link) + the Aadhaar, PAN and bank passbook from the Documents tab
    const want = [{ key: "aadhaar", label: "Aadhaar card" }, { key: "pan", label: "PAN card" }, { key: "bank", label: "Bank passbook / cancelled cheque" }] as const;
    const { data: docs } = await db.from("employee_documents").select("doc_type, file_path").eq("employee_id", emp.id).in("doc_type", want.map((w) => w.key));
    const files = await Promise.all(want.map(async (w) => { const fp = (docs || []).find((d: any) => d.doc_type === w.key)?.file_path; return { ...w, bytes: fp ? await r2Get(fp) : null }; }));
    const { data: ph } = await db.from("employee_documents").select("file_path").eq("employee_id", emp.id).eq("doc_type", "photo").maybeSingle();
    const photo = { bytes: ph?.file_path ? await r2Get(ph.file_path) : null, url: ph?.file_path ? `${req.nextUrl.origin}/api/photo/${signPhoto(emp.id)}` : null, days: PHOTO_LINK_DAYS };
    const fname = `${names.esic} - ${emp.full_name}.pdf`;
    return new NextResponse(Buffer.from(await buildEsicPack(emp, files, photo)), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${encodeURIComponent(fname)}"` } });
  }
  let photo: Uint8Array | null = null;   // passport photo from the Documents tab, if one has been uploaded
  // the person's project decides the unit details on the police verification form, and whether the kit includes it (pccBuild.ts)
  let proj: any = null;
  if (kind === "pcc") ({ photo, proj } = await pccExtras(db, emp, req.nextUrl.searchParams.get("project")));
  else if (kind === "joining" || kind === "kit") {
    const { data: d } = await db.from("employee_documents").select("file_path").eq("employee_id", emp.id).eq("doc_type", "photo").maybeSingle();
    if (d?.file_path) photo = await r2Get(d.file_path);
  }
  const pcc = kind === "pcc" ? await fillPccForm(emp, proj, photo, req.nextUrl.searchParams.get("pan") === "1") : null;
  // the kit: the three forms, then the Aadhaar and the bank passbook (Documents tab); the police verification form is printed separately
  let docs: { label: string; bytes: Uint8Array | null }[] = [];
  if (kind === "kit") {
    const want = [{ key: "aadhaar", label: "Aadhaar card" }, { key: "bank", label: "Bank passbook / cancelled cheque" }];
    const { data: dd } = await db.from("employee_documents").select("doc_type, file_path").eq("employee_id", emp.id).in("doc_type", want.map((w) => w.key));
    docs = await Promise.all(want.map(async (w) => { const fp = (dd || []).find((d: any) => d.doc_type === w.key)?.file_path; return { label: w.label, bytes: fp ? await r2Get(fp) : null }; }));
  }
  const bytes = kind === "joining" ? await fillJoiningForm(emp, seal, photo) : kind === "form11" ? await fillForm11(emp, seal) : kind === "gratuity" ? await fillGratuity(emp, seal) : kind === "pcc" ? pcc! : await buildKit(emp, seal, photo, docs);
  const fname = `${names[kind]} - ${emp.full_name}.pdf`;
  return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${encodeURIComponent(fname)}"` } });
}
