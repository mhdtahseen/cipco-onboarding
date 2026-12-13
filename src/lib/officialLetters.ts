// Official letters (Letters page, 2026-12-official-letters.sql): free-form letters on the letterhead, tied to a project or to head office (HO).
// Shared by the page and the server. The body is the editor's document (Tiptap JSON); lib/pdf/officialLetter.ts draws it.

export type JNode = { type: string; attrs?: Record<string, any>; content?: JNode[]; text?: string; marks?: { type: string; attrs?: Record<string, any> }[] };

export type OfficialLetter = {
  id: string; project_id: string | null; status: "draft" | "issued" | "cancelled"; ref_no: string | null; issued_on: string | null;
  recipient: string; subject: string; salutation: string; body: JNode; closing: string; signatory_name: string; signatory_title: string;
  with_seal: boolean; enclosures: string[]; pdf_path: string | null; replaces: string | null; cancel_reason: string;
  issued_by: string | null; issued_at: string | null; cancelled_at: string | null; created_by: string | null; created_at: string; updated_at: string;
};

/** What the PDF needs (a draft being previewed or an issued letter). */
export type LetterContent = Pick<OfficialLetter, "recipient" | "subject" | "salutation" | "body" | "closing" | "signatory_name" | "signatory_title" | "with_seal" | "enclosures">;

export const EMPTY_BODY: JNode = { type: "doc", content: [{ type: "paragraph" }] };
export const LETTER_DEFAULTS = { salutation: "Respected Sir,", closing: "Regards,", signatory_title: "Authorized Signatory" };

/** A project code: capitals, digits and "-", up to 12 characters; HO is kept for head office. */
export const PROJECT_CODE = /^[A-Z0-9][A-Z0-9-]{0,11}$/;
export const codeProblem = (c: string) => (!c ? "" : c === "HO" ? "HO is used for head-office letters." : PROJECT_CODE.test(c) ? "" : "Use capitals, digits and - only, up to 12 characters (e.g. JSL).");

/** The plain words of a body, for search. */
export function bodyText(n: JNode | null | undefined): string {
  if (!n) return ""; if (n.text) return n.text;
  return (n.content ?? []).map(bodyText).join(n.type === "paragraph" || n.type === "tableRow" ? "\n" : " ");
}
/** Where the issued PDF is stored: a project's letters next to its documents (so its site team can open them like the other project documents), head office's under letters/. */
export const letterPdfPath = (l: { id: string; project_id: string | null; ref_no: string | null }) =>
  `${l.project_id ? `proj-${l.project_id}/projdoc` : "letters/HO"}/${(l.ref_no ?? l.id).replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`;
export const letterFileName = (l: { ref_no: string | null; subject: string }) => `${(l.ref_no ?? "DRAFT").replace(/\//g, "-")} ${l.subject}`.replace(/[^\w .()-]+/g, "").slice(0, 120).trim() + ".pdf";
