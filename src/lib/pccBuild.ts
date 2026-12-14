import { fillPccForm } from "@/lib/pdf/forms";
import { r2Get } from "@/lib/r2";
import type { Employee } from "@/lib/types";

// Server only. What the police verification form needs besides the employee: their passport photo (Documents tab) and the project whose unit details are printed.
// A head-office person has no site posting: `asked` names one of the projects they need a gate pass for (2026-11-stationed-at.sql).
// Used by the Forms tab (/api/forms/pcc, with the signed-in person's access) and by the shared link (/api/share/[token], with the server key).
export async function pccExtras(sb: any, emp: Employee, asked: string | null) {
  let photo: Uint8Array | null = null;
  const { data: d } = await sb.from("employee_documents").select("file_path").eq("employee_id", emp.id).eq("doc_type", "photo").maybeSingle();
  if (d?.file_path) photo = await r2Get(d.file_path);
  let proj: any = null; let pid = emp.project_id ?? null;
  if (asked && /^[0-9a-f-]{36}$/.test(asked) && asked !== pid) { const { data: l } = await sb.from("employee_projects").select("id").eq("employee_id", emp.id).eq("project_id", asked).eq("gate_pass", true).maybeSingle(); if (l) pid = asked; }
  if (pid) {
    const { data: pr } = await sb.from("projects").select("*").eq("id", pid).maybeSingle();
    if (pr?.client_id) { const { data: c } = await sb.from("clients").select("name").eq("id", pr.client_id).maybeSingle(); proj = { ...pr, client_name: c?.name ?? null }; } else proj = pr;
  }
  return { photo, proj };
}

export async function buildPcc(sb: any, emp: Employee, asked: string | null, withPan: boolean) {
  const { photo, proj } = await pccExtras(sb, emp, asked);
  return fillPccForm(emp, proj, photo, withPan);
}
