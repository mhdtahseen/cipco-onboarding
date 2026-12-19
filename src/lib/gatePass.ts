// Gate passes (2026-12-gate-pass.sql; docs/GATE_PASS.md): what the Supervisor's list shows for each person, and what their file is still waiting for.
// A row comes from gate_pass_list: names and what is done, never Aadhaar or bank numbers; of the medical only fit / unfit and its date.
export type GpRow = {
  employee_id: string; name: string; designation: string; join_date: string | null; head_office: boolean;
  docs: string[]; has_esic: boolean; client_code: string | null;
  has_temp_form: boolean; hod_ok: boolean; ehs_ok: boolean; safety_date: string | null; temp_valid_to: string | null;
  medical_result: "fit" | "unfit" | null; medical_date: string | null; sheet_on: string | null; submitted_on: string | null;
  has_pass: boolean; pass_no: string; pass_valid_to: string | null; issued_on: string | null; had_before: boolean; help_note: string; help_at: string | null;
};

/** The documents of the client's file that are uploaded here. `site`: not for head-office people (no medical or ESIC documents for them). */
export const GP_DOCS: { key: string; label: string; site?: boolean; needed: boolean }[] = [
  { key: "aadhaar", label: "Aadhaar card", needed: true },
  { key: "bank", label: "Bank passbook / cancelled cheque", needed: true },
  { key: "form32", label: "Medical Form 32", site: true, needed: true },
  { key: "form33", label: "Medical Form 33", site: true, needed: true },
  { key: "fitness_report", label: "Medical fitness report", site: true, needed: true },
  { key: "pcc", label: "Police Clearance Certificate (PCC)", needed: true },
  { key: "esic_card", label: "ESIC e-Pehchan card", site: true, needed: false },
];
export const gpDocsFor = (r: { head_office: boolean }) => GP_DOCS.filter((d) => !d.site || !r.head_office);

/** What still has to be done before the file can go to the client. */
export function gpMissing(r: GpRow): string[] {
  const m: string[] = [];
  if (!r.has_temp_form) m.push("temporary pass form photo");
  if (!r.hod_ok) m.push("HOD approval");
  if (!r.ehs_ok) m.push("EHS (safety) clearance");
  if (!r.safety_date) m.push("safety induction date");
  gpDocsFor(r).filter((d) => d.needed && !r.docs.includes(d.key)).forEach((d) => m.push(d.label));
  if (!r.head_office) { if (r.medical_result === "unfit") m.push("medical: UNFIT"); else if (!r.medical_result || !r.medical_date) m.push("medical result and date"); }
  return m;
}
/** Not in the way of submitting, but the client's sheet will have a blank for it. */
export function gpWarnings(r: GpRow): string[] {
  const w: string[] = [];
  if (!r.head_office && !r.has_esic) w.push("ESIC number not on record (upload the e-Pehchan card)");
  if (!r.temp_valid_to && !r.issued_on) w.push("temporary pass valid-till date not entered");
  return w;
}
const diff = (a: string, b: string) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86400000);

export type GpState = { key: "issued" | "submitted" | "ready" | "waiting"; label: string; missing: string[]; daysLeft: number | null; expired: boolean };
/** Where a person is. daysLeft: on the temporary pass, while the file is not submitted (negative: it has run out). */
export function gpState(r: GpRow, today: string): GpState {
  const missing = gpMissing(r);
  const daysLeft = !r.issued_on && !r.submitted_on && r.temp_valid_to ? diff(r.temp_valid_to, today) : null;
  const base = { missing, daysLeft, expired: daysLeft !== null && daysLeft < 0 };
  if (r.issued_on) return { ...base, key: "issued", label: r.had_before ? "Has a gate pass" : "Gate pass issued" };
  if (r.submitted_on) return { ...base, key: "submitted", label: "File submitted · waiting for the gate pass" };
  if (!missing.length) return { ...base, key: "ready", label: "Ready to submit" };
  return { ...base, key: "waiting", label: `Waiting for ${missing.length} thing${missing.length === 1 ? "" : "s"}` };
}
export const gpDaysLabel = (n: number) => (n < 0 ? `Temporary pass ran out ${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "Temporary pass runs out today" : `Temporary pass: ${n} day${n === 1 ? "" : "s"} left`);

/** For the client's ImportEmployee sheet: the four pass columns from a person's gate pass. */
export type GpSheet = { ehs_ok?: boolean | null; safety_date?: string | null; medical_result?: string | null; medical_date?: string | null };
export function gpSheetCells(g: GpSheet | undefined): { MedicalPassFlag?: string; MedicalPassDate?: string; SafetyPassFlag?: string; SafetyPassDate?: string } {
  if (!g) return {};
  return {
    ...(g.medical_result ? { MedicalPassFlag: g.medical_result === "fit" ? "FIT" : "UNFIT", ...(g.medical_date ? { MedicalPassDate: g.medical_date } : {}) } : {}),
    ...(g.ehs_ok && g.safety_date ? { SafetyPassFlag: "CLEAR", SafetyPassDate: g.safety_date } : {}),
  };
}
