import type { AnnexureRow, SalaryCfg } from "./salary";
export type Employee = {
  id: string; emp_no: string | null; full_name: string; father_spouse_name: string | null; father_spouse_type: string | null;
  dob: string | null; gender: string | null; marital_status: string | null; religion: string | null; blood_group: string | null;
  email: string | null; phone: string | null; alt_phone: string | null; permanent_address: string | null; current_address: string | null;
  city: string | null; district: string | null; state: string | null; pin: string | null;
  aadhaar: string | null; pan: string | null; bank_name: string | null; bank_branch: string | null; account_no: string | null; ifsc: string | null;
  uan: string | null; prev_pf_no: string | null;
  nominee_name: string | null; nominee_relation: string | null; nominee_age_dob: string | null; nominee_address: string | null; nominee_phone: string | null;
  emergency_name: string | null; emergency_phone: string | null;
  designation: string | null; department: string | null; project: string | null; project_id?: string | null; site_location: string | null; base_location: string | null;
  employment_type: string | null; join_date: string | null; probation_months: number | null; monthly_ctc: number | null; salary: Partial<SalaryCfg> | null;
  week_off: string | null; left_on?: string | null; pay_mode?: string | null; upi_id?: string | null; esic_no?: string | null; status: string | null; notes: string | null;
  call_notes: string | null; interview_notes: string | null;
  native_police_station?: string | null;   // PCC form (2026-11-pcc-form.sql)
  stationed_at?: "site" | "head_office";
  arrived_on?: string | null;               // 2026-12-site-dates.sql: on site (meals) from this day; duty and salary from join_date    // 2026-11-stationed-at.sql: head office has no site posting, only project links
  engagement?: "regular" | "on_call" | null;   // 2026-12-on-call.sql: Regular (on site every day) or On-call (only for visits)
  stage: string; outcome: "active" | "rejected"; closed_reason: string | null; closed_note: string | null; closed_stage: string | null; closed_at: string | null;
};

export type Clause = {
  id: string; letter_type: "offer" | "appointment"; key: string; title: string; body: string;
  is_core: boolean; default_on: boolean; sort_order: number; active: boolean;
  rules: { designations?: string[]; departments?: string[]; projects?: string[]; employment_types?: string[] } | null;
};
export type Section = { title: string; body: string };
export type MailTemplate = { id: string; key: string; name: string; subject: string; body: string; sort_order: number };
export type LetterRow = {
  id: string; employee_id: string; kind: "offer" | "appointment" | import("./offboarding").ExitLetterKind; ref_no: string; issued_on: string;
  sections: Section[]; vars: Record<string, string>; with_seal: boolean; created_at: string; annexure: AnnexureSnapshot | null; exit_id?: string | null;
};

export const DOC_TYPES: { key: string; label: string }[] = [
  { key: "aadhaar", label: "Aadhaar card" },
  { key: "pan", label: "PAN card" },
  { key: "bank", label: "Bank passbook / cancelled cheque" },
  { key: "uan", label: "UAN / previous PF details" },
  { key: "esic_card", label: "ESIC e-Pehchan card" },
  { key: "photo", label: "Passport-size photographs" },
  { key: "form32", label: "Medical Form 32" },
  { key: "form33", label: "Medical Form 33" },
  { key: "fitness_report", label: "Medical fitness report" },
  { key: "esic_medical", label: "ESIC medical acceptance card" },
  { key: "pcc", label: "Police Clearance Certificate (PCC)" },
  { key: "offer_signed", label: "Signed offer letter" },
  { key: "joining_signed", label: "Signed joining form" },
  { key: "form11_signed", label: "Signed PF Form 11" },
  { key: "gratuity_signed", label: "Signed Gratuity Form F" },
];

/** Head-office people need the same documents as the site team for a gate pass, except the ESIC and medical ones. */
export const HEAD_OFFICE_SKIP_DOCS = new Set(["esic_card", "esic_medical", "form32", "form33", "fitness_report"]);
export const isHeadOffice = (e: { stationed_at?: string | null } | null | undefined) => e?.stationed_at === "head_office";
/** The document checklist that applies to this person. */
export const docTypesFor = (e: { stationed_at?: string | null } | null | undefined) => (isHeadOffice(e) ? DOC_TYPES.filter((d) => !HEAD_OFFICE_SKIP_DOCS.has(d.key)) : DOC_TYPES);
export type EmployeeProject = { id: string; employee_id: string; project_id: string; role: string; from_date: string | null; to_date: string | null; gate_pass: boolean };

export type AnnexureSnapshot = { rows: AnnexureRow[]; notes: string[]; name: string; designation: string; department: string };

export type Project = { id: string; name: string; location: string; description: string; status: "active" | "closed"; closed_on: string | null; created_at: string; client_id?: string | null; state_code?: string | null;
  /** 2026-12-official-letters.sql: the short code in official letter numbers (CIPCO/GEN/<code>/…) */
  code?: string | null;
  /** 2026-12-progress-geo.sql: the site pin; progress photos farther than site_radius_m (500 unless changed) are flagged */
  site_lat?: number | null; site_lng?: number | null; site_radius_m?: number;
  /** 2026-12-progress-from.sql: the first day a progress report is expected; empty = not tracked yet */
  progress_from?: string | null;
  /** 2026-11-tea-settings.sql: the default tea vendor and the rounds served (none = tea off) */
  tea_vendor_id?: string | null; tea_rounds?: ("morning" | "evening")[];
  police_verification?: boolean; unit_name?: string | null; unit_location?: string | null; unit_border_distance?: string | null; unit_sensitive?: string | null; contract_until?: string | null; site_incharge_phone?: string | null };   // PCC form (2026-11-pcc-form.sql)
export type Department = { id: string; name: string; active: boolean };
export type ExpenseCategory = { id: string; name: string; active: boolean; sort_order: number };
export type ProjectExpense = { id: string; project_id: string; category_id: string; expense_date: string; amount: number; description: string; employee_id: string | null; bill_path: string | null; created_at: string; source?: string | null };
export type DocType = { id: string; name: string; active: boolean; sort_order: number };
export type ProjectDocument = { id: string; project_id: string; type_id: string | null; title: string; doc_date: string; recipient: string; ref_no: string; notes: string; file_path: string; file_name: string; created_at: string; letter_id?: string | null };
