export type FieldDef = { key: string; label: string; type?: "text" | "date" | "number" | "select" | "textarea"; options?: string[]; wide?: boolean; hint?: string };
export const FIELD_GROUPS: { title: string; fields: FieldDef[] }[] = [
  { title: "Employment", fields: [
    { key: "full_name", label: "Full name (as in Aadhaar)" }, { key: "emp_no", label: "Employee no.", hint: "Assigned automatically after onboarding." },
    { key: "designation", label: "Designation / role" }, { key: "department", label: "Department" },
    { key: "project", label: "Project" }, { key: "site_location", label: "Work location / site" },
    { key: "base_location", label: "Base location" },
    { key: "employment_type", label: "Employment type", type: "select", options: ["Employee", "Trainee", "Contract", "Intern"] },
    { key: "join_date", label: "Date of joining", type: "date" }, { key: "probation_months", label: "Probation (months)", type: "number" },
    { key: "week_off", label: "Weekly off", type: "select", options: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] },
  ] },
  { title: "Personal", fields: [
    { key: "dob", label: "Date of birth", type: "date" }, { key: "gender", label: "Gender", type: "select", options: ["Male", "Female", "Other"] },
    { key: "marital_status", label: "Marital status", type: "select", options: ["Single", "Married", "Widow", "Widower", "Divorced"] },
    { key: "religion", label: "Religion (optional)" }, { key: "blood_group", label: "Blood group" },
    { key: "email", label: "Email" }, { key: "phone", label: "Contact number" }, { key: "alt_phone", label: "Alt number" },
  ] },
  { title: "Family", fields: [
    { key: "father_spouse_name", label: "Father's / spouse's name" }, { key: "father_spouse_type", label: "Relation", type: "select", options: ["Father", "Spouse"] },
  ] },
  { title: "Address", fields: [
    // State and District are picked from the police-station lists (src/lib/policeStations.ts), in this order, so the police station of the permanent
    // address can then be offered from that district; it goes right after PIN (withPoliceStation)
    { key: "permanent_address", label: "Permanent address", type: "textarea", wide: true },
    { key: "state", label: "State" }, { key: "district", label: "District" }, { key: "city", label: "City" }, { key: "pin", label: "PIN" },
    { key: "current_address", label: "Current / local address (blank = same)", type: "textarea", wide: true },
  ] },
  { title: "Statutory & bank", fields: [
    { key: "aadhaar", label: "Aadhaar number" }, { key: "pan", label: "PAN" }, { key: "bank_name", label: "Bank name" }, { key: "bank_branch", label: "Branch" },
    { key: "account_no", label: "Account number" }, { key: "ifsc", label: "IFSC" }, { key: "uan", label: "UAN (if any)" }, { key: "prev_pf_no", label: "Previous PF a/c no. (if any)" },
  ] },
  { title: "Nominee & emergency contact", fields: [
    { key: "nominee_name", label: "Nominee full name" }, { key: "nominee_relation", label: "Relationship" }, { key: "nominee_age_dob", label: "Nominee age / DOB" },
    { key: "nominee_phone", label: "Nominee phone" }, { key: "nominee_address", label: "Nominee address", type: "textarea", wide: true },
    { key: "emergency_name", label: "Emergency contact person" }, { key: "emergency_phone", label: "Emergency phone" },
  ] },
];
/** Employee Register (Form IV) details (2026-12-compliance-pack.sql). Nationality is always filled (Indian unless changed); the rest are optional.
 *  The first three are also on the self-fill link; the category and service book no. are the office's to fill. */
export const EDUCATION = ["No schooling", "Up to 5th", "Up to 8th", "10th pass", "12th pass", "ITI / Diploma", "Graduate", "Post graduate"];
export const SKILL_CATEGORIES = ["Highly skilled", "Skilled", "Semi skilled", "Unskilled"];
/** Form IV's category column: HS / S / SS / US */
export const SKILL_CODE: Record<string, string> = { "Highly skilled": "HS", Skilled: "S", "Semi skilled": "SS", Unskilled: "US" };
export const REGISTER_SELF: FieldDef[] = [
  { key: "nationality", label: "Nationality" },
  { key: "education_level", label: "Education level (optional)", type: "select", options: EDUCATION },
  { key: "identification_mark", label: "Mark of identification (optional)", hint: "A mole, scar or birthmark that can be seen, e.g. \"Mole on left cheek\"." },
];
export const REGISTER_OFFICE: FieldDef[] = [
  { key: "skill_category", label: "Category (optional)", type: "select", options: SKILL_CATEGORIES, hint: "Printed on the Employee Register as HS / S / SS / US." },
  { key: "service_book_no", label: "Service book no. (optional)" },
];
export const REGISTER_FIELDS = [...REGISTER_SELF, ...REGISTER_OFFICE];
/** Arrived on site (2026-12-site-dates.sql), right after the joining date: meals are recorded from this day, attendance and salary from the joining date. */
export const ARRIVAL_FIELD: FieldDef = { key: "arrived_on", label: "Arrived on site (optional)", type: "date", hint: "If they reached the site before joining: meals from this day; attendance and salary from the joining date." };
/** Payroll details, shown only on the internal employee form (never on the candidate self-fill link). Needs the payroll migration. */
export const PAYROLL_GROUP: { title: string; fields: FieldDef[] } = { title: "Payroll", fields: [
  { key: "left_on", label: "Last working day (when they leave)", type: "date", hint: "Pay and the attendance sheet stop after this date. Leave blank while they are working." },
  { key: "pay_mode", label: "Paid by", type: "select", options: ["bank", "upi", "cash"] },
  { key: "upi_id", label: "UPI ID (if paid by UPI)" },
  { key: "esic_no", label: "ESIC insurance (IP) number (optional)", hint: "The 10-digit Insurance No. on the ESIC e-Pehchan card. Leave blank if they are not covered." },
] };
/** Police verification (Gujarat PCC form): the one detail it needs that the rest of the record does not hold. On the internal employee form once 2026-11-pcc-form.sql has added the column. */
export const PCC_GROUP: { title: string; fields: FieldDef[] } = { title: "Police verification (PCC form)", fields: [
  { key: "native_police_station", label: "Police station of permanent address (optional)", wide: true },
] };
/** The Address group's fields with the police-station field placed right after PIN (State → District → City → PIN → police station). */
export const withPoliceStation = (fields: FieldDef[], ps: FieldDef = PCC_GROUP.fields[0]) => fields.flatMap((f) => (f.key === "pin" ? [f, ps] : [f]));
export const EMPTY: Record<string, any> = { father_spouse_type: "Father", base_location: "Pune, Maharashtra", employment_type: "Employee", probation_months: 6, week_off: "Sunday", status: "onboarding" };

export function validate(e: Record<string, any>): Record<string, string> {
  const w: Record<string, string> = {};
  const a = (e.aadhaar || "").replace(/\s/g, ""); if (a && !/^\d{12}$/.test(a)) w.aadhaar = "Aadhaar should be 12 digits";
  if (e.pan && !/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(e.pan)) w.pan = "PAN format looks wrong (ABCDE1234F)";
  if (e.ifsc && !/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/.test(e.ifsc)) w.ifsc = "IFSC format looks wrong";
  if (e.uan && !/^\d{12}$/.test(e.uan.replace(/\s/g, ""))) w.uan = "UAN should be 12 digits";
  if (e.phone && !/^\d{10}$/.test(e.phone.replace(/\s/g, ""))) w.phone = "Phone should be 10 digits";
  if (e.esic_no && !/^\d{10}$/.test(String(e.esic_no).replace(/\s/g, ""))) w.esic_no = "ESIC insurance number is 10 digits";
  if (e.pin && !/^\d{6}$/.test(e.pin)) w.pin = "PIN should be 6 digits";
  if ("nationality" in e && !String(e.nationality ?? "").trim()) w.nationality = "Enter the nationality";
  if (e.arrived_on && e.join_date && e.arrived_on > e.join_date) w.arrived_on = "Arrival should be on or before the joining date";
  return w;
}

/** What a site self-fill form must have (2026-12-complete-details.sql checks the same): payroll and the registers cannot do without these.
 *  A detail already on the record counts. Each entry is one requirement; any of its keys will do (an address: current or permanent). */
export const REQUIRED_SITE: { keys: string[]; label: string }[] = [
  { keys: ["dob"], label: "Date of birth" }, { keys: ["aadhaar"], label: "Aadhaar number" }, { keys: ["current_address", "permanent_address"], label: "Address" },
  { keys: ["bank_name"], label: "Bank name" }, { keys: ["account_no"], label: "Bank account number" }, { keys: ["ifsc"], label: "IFSC" },
];
export const SITE_SOURCES = ["supervisor", "site_link", "complete"];
/** The requirements not met: has(key) says whether that detail is filled in (or already on the record) */
export const missingRequired = (has: (key: string) => boolean) => REQUIRED_SITE.filter((r) => !r.keys.some(has));
