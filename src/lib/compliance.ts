// The compliance pack that goes with each running bill (RA invoice) to the client's HR: the items on their list (12, and ESI since 29 Dec 2026), for the salary months the bill covers.
// Pure (no database): the item list, the months a pack covers, and whether each item is ready. The server gathers the facts (complianceServer.ts)
// and the screen shows the result (components/invoices/CompliancePack.tsx). Tables: 2026-12-compliance-pack.sql.

export type ItemKey = "undertaking" | "form4" | "form1" | "payment_proof" | "payslips" | "recoveries" | "attendance" | "pf" | "pt" | "bonus" | "left" | "bonus_register" | "esi";
/** generated: made by the app from its records · upload: a file you add · fixed: not applicable by its nature (no bonus is paid) */
export type ItemKind = "generated" | "upload" | "fixed";
export type ItemDef = { key: ItemKey; no: number; label: string; kind: ItemKind; help: string };

export const ITEMS: ItemDef[] = [
  { key: "undertaking", no: 1, label: "HR Undertaking", kind: "upload", help: "The signed undertaking, one per bill covering all its salary months, in the client's format (JSL's). Print the filled-in copy, sign and seal it, and upload the signed copy. With nothing uploaded, the pack carries the filled-in copy, unsigned." },
  { key: "form4", no: 2, label: "Employees Register (Form IV)", kind: "generated", help: "Everyone who worked on the project in these months, including those who left." },
  { key: "form1", no: 3, label: "Wages Register (Form I)", kind: "generated", help: "From the approved payroll of each month." },
  { key: "payment_proof", no: 4, label: "Payment Proof", kind: "upload", help: "The bank statement or transfer confirmation of each month's salaries. Uploaded once for a month and used by every bill of the project that covers it." },
  { key: "payslips", no: 5, label: "Pay slip / Salary Slip", kind: "generated", help: "Every salary slip of these months." },
  { key: "recoveries", no: 6, label: "Register for Loan / Recoveries", kind: "generated", help: "Advances given and recovered from salaries." },
  { key: "attendance", no: 7, label: "Attendance Register (Form No. 14)", kind: "generated", help: "The muster roll in the client's format: a mark for each date, then the man-days worked, lost, on holiday and paid. Column 2 is the gate pass ID: the client's employee code (or a gate pass number recorded on the gate pass screen); the serial in the employee register until a person has one." },
  { key: "pf", no: 8, label: "PF Challan, ECR copy and payment receipt", kind: "upload", help: "For each month: the challan, the ECR and the payment receipt." },
  { key: "esi", no: 9, label: "ESI contribution statement, challan and payment receipt", kind: "upload", help: "For each month with ESI due: the statement of covered people (made by the app) and the challan, contribution statement and receipt attached to the payment in Payroll → Statutory." },
  { key: "pt", no: 10, label: "Professional Tax payments, challans and receipt", kind: "upload", help: "The PT challan and receipt of each month, attached to the payment in Payroll → Statutory." },
  { key: "bonus", no: 11, label: "Statutory Bonus payment and proof", kind: "generated", help: "The bonus paid for each month's wages with its date and UTR, then the proofs, from Payroll → Statutory → Statutory bonus (docs/BONUS.md). A month with no bonus lines: the signed \"no bonus\" note." },
  { key: "left", no: 12, label: "Left workmen details with full & final copy", kind: "generated", help: "Who left in these months, with their full and final settlement letter (and, for those who left without notice, the absence notices sent to them)." },
  { key: "bonus_register", no: 13, label: "Bonus Register (Form C & D)", kind: "generated", help: "Form C for each month with bonus lines (Form D is the annual return, filed after the accounting year). A month with none: the signed \"no bonus\" note." },
];
export const ITEM = Object.fromEntries(ITEMS.map((i) => [i.key, i])) as Record<ItemKey, ItemDef>;
/** Items that can be marked "not applicable" by hand, with a reason */
export const CAN_NA: ItemKey[] = ["undertaking", "payment_proof", "pf", "pt", "esi"];
export const PF_PARTS = [{ key: "pf_challan", label: "Challan" }, { key: "pf_ecr", label: "ECR" }, { key: "pf_receipt", label: "Receipt" }] as const;
/**
 * Months whose PF, deducted before the company's PF exemption was settled, is left out of the compliance pack (user's decision, 7 Dec 2026: October 2026 only).
 * In the pack's documents only (slips, Form I, payments): the PF deduction is dropped and the earnings are lowered by the same amount (special allowance first,
 * then HRA, then basic), so the net still matches what the bank paid. The payroll records are not changed.
 */
export const PF_HIDDEN_MONTHS = ["2026-10-01"];
export type FileItem = "undertaking" | "payment_proof" | "pf_challan" | "pf_ecr" | "pf_receipt" | "pt" | "other";

// ---------- months ----------
/** "2026-11-01" for any date in November 2026 */
export const monthOf = (iso: string) => `${iso.slice(0, 7)}-01`;
export const addMonths = (m: string, n: number) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)) - 1 + n; const d = new Date(Date.UTC(y, mo, 1)); return d.toISOString().slice(0, 10); };
export const monthEndOf = (m: string) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)); return d.toISOString().slice(0, 10); };
export const monthLabel = (m: string) => new Date(m.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
export const monthShort = (m: string) => new Date(m.slice(0, 7) + "-01T00:00:00").toLocaleDateString("en-IN", { month: "short", year: "numeric" });
/** Every month from..to, inclusive (none if either is missing) */
export function monthsOf(from: string | null, to: string | null): string[] {
  if (!from || !to) return []; const out: string[] = []; for (let m = monthOf(from); m <= monthOf(to) && out.length < 36; m = addMonths(m, 1)) out.push(m); return out;
}
export const periodLabel = (months: string[]) => (!months.length ? "No salary month" : months.length === 1 ? monthLabel(months[0]) : `${monthShort(months[0])} to ${monthShort(months[months.length - 1])}`);

/**
 * The salary months a bill's pack covers: from the month after the project's previous pack (or the project's first month of work) to the month before the bill's month.
 * A bill raised in December carries November's salaries; a bill raised in March after one in January carries January and February. Null when there is no month to cover.
 */
export function defaultPeriod(invoiceDate: string, prevTo: string | null, firstMonth: string | null): { from: string; to: string } | null {
  const to = addMonths(monthOf(invoiceDate), -1);
  const from = prevTo ? addMonths(monthOf(prevTo), 1) : firstMonth ? monthOf(firstMonth) : to;
  return from <= to ? { from, to } : null;
}

// ---------- is each item ready ----------
export type Facts = {
  months: string[];
  approved: string[];                         // months whose payroll for the project is approved
  files: { item: FileItem; month: string | null }[];
  ptDeducted: string[];                       // months with professional tax deducted from someone
  ptProof: string[];                          // months with a PT payment that has its proof attached (Payroll → Statutory)
  pfProof: string[];                          // months with a PF payment that has its proof attached (counts as the challan)
  esiDue?: string[];                          // months in which someone on the payroll is covered by ESI (docs/ESI.md)
  esiProof?: string[];                        // months with an ESI payment that has a paper attached (Payroll → Statutory)
  lateSalary?: string[];                      // months whose salaries were not all paid by the 7th of the next month (the client's undertaking certifies it)
  pfRegistered: boolean;
  na: Record<string, string>;                 // marked not applicable by hand: item -> reason
  people: number;                             // on the Employees Register
  left: number;                               // left in these months
  bonusMonths?: string[];                     // months with statutory bonus lines (2026-12-bonus.sql)
  bonusOpen?: string[];                       // "<name> (<month>)" of bonus lines not yet recorded as paid, or paid without a proof
  fnfNoProof?: string[];                      // leavers whose full and final payment is recorded without its proof
  noClientCode?: string[];                    // people on the registers with no client employee code, when the client numbers our people (2026-12-client-codes.sql)
};
export type ItemState = { key: ItemKey; state: "ready" | "missing" | "na"; note: string };

export function itemStates(x: Facts): ItemState[] {
  const has = (item: FileItem, m: string | null) => x.files.some((f) => f.item === item && (m === null || f.month === m));
  const notApproved = x.months.filter((m) => !x.approved.includes(m));
  const payroll = notApproved.length ? `${notApproved.map(monthShort).join(", ")} payroll not approved yet` : "";
  return ITEMS.map((d): ItemState => {
    const k = d.key, na = x.na[k];
    if (!x.months.length && k !== "undertaking") return { key: k, state: "na", note: "No salary month in this bill" };
    if (na && CAN_NA.includes(k)) return { key: k, state: "na", note: na };
    switch (k) {
      case "undertaking": { if (has("undertaking", null)) return { key: k, state: "ready", note: "Signed copy added" };
        // what the client's undertaking certifies and the records do not show yet: say so before it is signed
        const late = (x.lateSalary || []).filter((m) => x.months.includes(m)), esiOpen = x.months.filter((m) => (x.esiDue || []).includes(m) && !(x.esiProof || []).includes(m));
        const warn = [...(late.length ? [`salaries not all paid by the 7th for ${late.map(monthShort).join(", ")}`] : []), ...(esiOpen.length ? [`ESI not yet recorded as paid for ${esiOpen.map(monthShort).join(", ")}`] : [])];
        return { key: k, state: "missing", note: `Add the signed undertaking${warn.length ? `. Before signing: ${warn.join("; ")}` : ""}` }; }
      case "form4": return x.people ? { key: k, state: "ready", note: `${x.people} ${x.people === 1 ? "person" : "people"}${x.noClientCode?.length ? `; no client employee code yet: ${x.noClientCode.join(", ")} (blank on the registers)` : ""}` } : { key: k, state: "missing", note: "Nobody worked on the project in these months" };
      case "form1": case "payslips": case "recoveries": return payroll ? { key: k, state: "missing", note: payroll } : { key: k, state: "ready", note: "" };
      case "attendance": return { key: k, state: "ready", note: "" };
      case "payment_proof": { const miss = x.months.filter((m) => !has("payment_proof", m)); return miss.length ? { key: k, state: "missing", note: `Add the proof for ${miss.map(monthShort).join(", ")}` } : { key: k, state: "ready", note: "" }; }
      case "pf": {
        if (!x.pfRegistered) return { key: k, state: "na", note: "PF exempt (under 20 employees): an exemption note goes in the pack" };
        const miss = x.months.flatMap((m) => PF_PARTS.filter((p) => !(has(p.key, m) || (p.key === "pf_challan" && x.pfProof.includes(m)))).map((p) => `${p.label} ${monthShort(m)}`));
        return miss.length ? { key: k, state: "missing", note: `Add: ${miss.join(", ")}` } : { key: k, state: "ready", note: "" };
      }
      case "pt": {
        const due = x.months.filter((m) => x.ptDeducted.includes(m));
        if (!due.length) return { key: k, state: "na", note: "No professional tax deducted in these months" };
        const miss = due.filter((m) => !has("pt", m) && !x.ptProof.includes(m));
        return miss.length ? { key: k, state: "missing", note: `Add the PT challan for ${miss.map(monthShort).join(", ")}` } : { key: k, state: "ready", note: "" };
      }
      case "esi": {
        const due = x.months.filter((m) => (x.esiDue || []).includes(m));
        if (!due.length) return { key: k, state: "na", note: "Nobody on the payroll of these months is covered by ESI" };
        const miss = due.filter((m) => !(x.esiProof || []).includes(m));
        return miss.length ? { key: k, state: "missing", note: `Record the ESI payment with its challan for ${miss.map(monthShort).join(", ")}` } : { key: k, state: "ready", note: "" };
      }
      case "bonus": case "bonus_register": {
        const with_ = x.months.filter((m) => (x.bonusMonths || []).includes(m));
        if (!with_.length) return { key: k, state: "na", note: "No bonus paid" };
        const part = with_.length < x.months.length ? ` (${with_.map(monthShort).join(", ")}; no bonus for ${x.months.filter((m) => !with_.includes(m)).map(monthShort).join(", ")})` : "";
        if (k === "bonus" && x.bonusOpen?.length) return { key: k, state: "missing", note: `Record the payment with its proof for ${x.bonusOpen.join(", ")} (Payroll → Statutory → Statutory bonus)` };
        return { key: k, state: "ready", note: k === "bonus" ? `Paid${part}` : `Form C${part}` };
      }
      case "left": return x.fnfNoProof?.length ? { key: k, state: "missing", note: `Add the F&F proof of payment for ${x.fnfNoProof.join(", ")} (their Exit tab)` } : { key: k, state: "ready", note: x.left ? `${x.left} left` : "Nobody left: a nil statement" };
    }
  });
}
export const missingOf = (s: ItemState[]) => s.filter((i) => i.state === "missing").map((i) => ITEM[i.key].label);
