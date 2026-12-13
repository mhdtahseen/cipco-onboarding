import type { SupabaseClient } from "@supabase/supabase-js";
import { buildOfficialLetterPdf } from "./pdf/officialLetter";
import { letterFileName, letterPdfPath, type OfficialLetter } from "./officialLetters";
import { r2Get, r2Put } from "./r2";

// Server only. The PDF of an issued official letter: made once from the frozen content, stored in R2 and listed in the project's Documents.
// If storing failed when it was issued (a network hiccup), the next open makes and stores it then.

export const pdfOf = (l: OfficialLetter, draft = false) =>
  buildOfficialLetterPdf({ ...l, refNo: draft ? null : l.ref_no, issuedOn: l.issued_on ?? new Date().toISOString().slice(0, 10), draft });

/** The stored PDF of an issued letter, storing it (and its Documents entry) first if that has not happened yet. */
export async function issuedPdf(sb: SupabaseClient, l: OfficialLetter): Promise<Uint8Array> {
  if (l.pdf_path) { const b = await r2Get(l.pdf_path); if (b) return b; }
  const bytes = await pdfOf(l);
  if (!l.pdf_path) {
    const path = letterPdfPath(l);
    try {
      await r2Put(path, bytes.slice().buffer, "application/pdf");
      const { error } = await sb.from("official_letters").update({ pdf_path: path }).eq("id", l.id).is("pdf_path", null);
      if (!error) { l.pdf_path = path; await listInProject(sb, l); }
    } catch { /* served anyway; stored on a later open */ }
  }
  return bytes;
}

/** A project's letter in its Documents tab (type "Letter"), once. */
export async function listInProject(sb: SupabaseClient, l: OfficialLetter) {
  if (!l.project_id || !l.pdf_path) return;
  const { data: t } = await sb.from("document_types").select("id").ilike("name", "letter").maybeSingle();
  await sb.from("project_documents").upsert({
    project_id: l.project_id, type_id: t?.id ?? null, title: l.subject, doc_date: l.issued_on, recipient: l.recipient.split("\n")[0]?.trim() ?? "",
    ref_no: l.ref_no ?? "", notes: "Issued from Letters", file_path: l.pdf_path, file_name: letterFileName(l), letter_id: l.id,
  }, { onConflict: "letter_id", ignoreDuplicates: true });
}
