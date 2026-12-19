import { NextRequest, NextResponse } from "next/server";
import { serverClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { serveStored } from "@/lib/fileServe";

export const runtime = "nodejs";
// Opens the photo of a person's temporary pass form (what=temp) or gate pass (what=pass) for whoever may look at their gate pass. These two are the
// only stored files the site can open here: the documents it uploads for the file (Aadhaar, medical report…) are for the office.
export async function GET(req: NextRequest) {
  const sb = await serverClient();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return new NextResponse("Unauthorized", { status: 401 });
  const q = req.nextUrl.searchParams; const employee = q.get("employee") || "", project = q.get("project") || "", what = q.get("what");
  if (what !== "temp" && what !== "pass") return new NextResponse("Bad request", { status: 400 });
  const { data: can } = await sb.rpc("gate_pass_can", { p_employee: employee, p_project: project, p_need: 1 });
  if (!can) return new NextResponse("You do not have access to this file.", { status: 403 });
  const { data } = await adminClient().from("gate_passes").select("temp_form_path, pass_path").eq("employee_id", employee).eq("project_id", project).maybeSingle();
  const path = what === "temp" ? data?.temp_form_path : data?.pass_path;
  if (!path || path.includes("..")) return new NextResponse("Not found", { status: 404 });
  return serveStored(req, path);
}
