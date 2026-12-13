import type { PDFDocument } from "pdf-lib";
import { fmtDateLong } from "../format";
import { issuedLetterPdf } from "../letterPdf";
import type { LetterRow } from "../types";
import { appendFile, fileKind, notePage } from "./attach";
import { embedFonts, newDoc, type Fonts } from "./common";

// The full and final settlement as paid (2026-12-fnf-payment.sql): the issued letter, then the proof of payment (titled with the amount, date, mode and
// reference) and the signed acknowledgement when added. For the employee's file and the invoice compliance pack (item 11).
export type FnfPaid = { amount: number; mode: string; paid_on: string; reference: string; proof_path: string | null; ack_path: string | null };
export const MODE_LABEL: Record<string, string> = { bank: "bank transfer", upi: "UPI", cash: "cash" };
export const paidLine = (s: FnfPaid) => `₹${Math.round(Number(s.amount)).toLocaleString("en-IN")} paid on ${fmtDateLong(s.paid_on)} by ${MODE_LABEL[s.mode] ?? s.mode}${s.reference ? `, ref. ${s.reference}` : ""}`;

/** The proof and the acknowledgement, after the letter */
export async function appendFnfProof(doc: PDFDocument, f: Fonts, name: string, s: FnfPaid, read: (p: string) => Promise<Uint8Array | null>) {
  const title = `Full and final payment: ${name} · ${paidLine(s)}`;
  const proof = s.proof_path ? await read(s.proof_path) : null;
  if (proof && fileKind(proof) === "pdf") notePage(doc, f, `Proof of payment: ${name}`, paidLine(s));   // a PDF keeps its own pages: the details go on a page before it
  await appendFile(doc, f, title, proof);
  if (s.ack_path) await appendFile(doc, f, `Signed acknowledgement: ${name}`, await read(s.ack_path));
}

export async function buildFnfPdf(letter: LetterRow, name: string, s: FnfPaid, read: (p: string) => Promise<Uint8Array | null>, seal: boolean): Promise<Uint8Array> {
  const doc = await newDoc(); const f = await embedFonts(doc);
  await appendFile(doc, f, "Full and final settlement", (await issuedLetterPdf(letter, seal)).bytes);
  await appendFnfProof(doc, f, name, s, read);
  return doc.save();
}
