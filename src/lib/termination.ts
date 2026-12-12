// Termination and discipline: the causes, the earlier record of each, and the wording of the warning, show cause notice, suspension and termination letters.
// Pure (no database), so the screen and the server agree. The database is 2026-12-termination.sql. Admin only.
import { COMPANY } from "./company";
import { fmtDateLong } from "./format";
import { calcSalary } from "./salary";
import type { Employee } from "./types";

export type CauseKey =
  | "insubordination" | "absence" | "intoxication" | "safety" | "theft_fraud" | "false_documents" | "violence" | "harassment" | "damage" | "camp_rules" | "neglect" | "other_misconduct"
  | "performance" | "probation" | "medical" | "client_ban" | "verification" | "redundancy" | "other";
export type Cause = { key: CauseKey; label: string; misconduct: boolean; phrase: string; hint: string };

/** Misconduct first (dismissal; a show cause notice comes before it), then the causes that are nobody's fault (one month's notice or pay instead). */
export const CAUSES: Cause[] = [
  { key: "insubordination", label: "Insubordination", misconduct: true, phrase: "insubordination", hint: "you refused the Site Engineer's instruction to …" },
  { key: "absence", label: "Unauthorised absence / habitual late coming", misconduct: true, phrase: "unauthorised absence from duty and habitual late coming", hint: "you remained absent without leave on …" },
  { key: "intoxication", label: "Intoxication on duty", misconduct: true, phrase: "reporting for duty, or being found on the premises, under the influence of alcohol or drugs", hint: "you were found under the influence of alcohol at the site at about … hrs" },
  { key: "safety", label: "Safety violation", misconduct: true, phrase: "a violation of the safety rules, endangering yourself and others", hint: "you were working at height without a safety harness, despite being told to wear one" },
  { key: "theft_fraud", label: "Theft, fraud or dishonesty", misconduct: true, phrase: "theft, fraud and dishonesty in connection with the company's business", hint: "you were found taking … out of the site without authorisation" },
  { key: "false_documents", label: "False documents or information at joining", misconduct: true, phrase: "furnishing false documents and information at the time of joining", hint: "the … certificate you submitted at joining was found not to be genuine" },
  { key: "violence", label: "Violence, fighting or threats", misconduct: true, phrase: "riotous and disorderly behaviour, and assault or threats to a co-worker", hint: "you assaulted / threatened … at the camp" },
  { key: "harassment", label: "Sexual harassment (after the internal committee's finding)", misconduct: true, phrase: "sexual harassment at the workplace, as found by the Internal Committee", hint: "the Internal Committee, in its report dated …, found that you …" },
  { key: "damage", label: "Wilful damage to property", misconduct: true, phrase: "wilful damage to the property of the company or its client", hint: "you damaged … at the site" },
  { key: "camp_rules", label: "Breach of camp / accommodation rules", misconduct: true, phrase: "a breach of the rules of the company accommodation", hint: "you brought outsiders into the camp at night / created a disturbance …" },
  { key: "neglect", label: "Neglect of duty (sleeping on duty, gambling)", misconduct: true, phrase: "neglect of duty", hint: "you were found sleeping on duty at about … hrs" },
  { key: "other_misconduct", label: "Other misconduct", misconduct: true, phrase: "misconduct", hint: "describe what happened" },
  { key: "performance", label: "Unsatisfactory performance", misconduct: false, phrase: "unsatisfactory performance", hint: "the work expected of you and where it fell short (optional)" },
  { key: "probation", label: "Not confirmed after probation", misconduct: false, phrase: "unsatisfactory performance during probation", hint: "optional" },
  { key: "medical", label: "Medically unfit for the job", misconduct: false, phrase: "medical unfitness for the job", hint: "the medical advice (optional)" },
  { key: "client_ban", label: "Client gate pass withdrawn / barred by the client", misconduct: false, phrase: "the withdrawal of your gate pass by our client", hint: "what the client said, and when (optional)" },
  { key: "verification", label: "Police / background verification not cleared", misconduct: false, phrase: "an adverse police or background verification", hint: "optional" },
  { key: "redundancy", label: "Redundancy / reduction of work", misconduct: false, phrase: "the reduction of work", hint: "optional" },
  { key: "other", label: "Other (no misconduct)", misconduct: false, phrase: "administrative reasons", hint: "the reason" },
];
export const causeOf = (k: string | null | undefined) => CAUSES.find((c) => c.key === k) ?? null;
export const isMisconduct = (k: string | null | undefined) => !!causeOf(k)?.misconduct;

export type DisciplineKind = "warning" | "show_cause" | "suspension";
export type Discipline = {
  id: string; employee_id: string; kind: DisciplineKind; cause: string; incident_on: string | null; details: string; reply_by: string | null; from_on: string | null;
  show_cause_id: string | null; letter_id: string | null; reply_state: "received" | "none" | null; reply_on: string | null; reply_note: string; created_at: string;
  voided_at: string | null; void_reason: string;
};
export type TermNotice = "served" | "pay_in_lieu" | "none";
export const NOTICE: Record<TermNotice, { label: string; help: string }> = {
  served: { label: "One month's notice", help: "They work out the month; the last working day is a month after the notice." },
  pay_in_lieu: { label: "Pay instead of notice", help: "They leave now; one month's pay is added to the full and final settlement." },
  none: { label: "No notice (misconduct)", help: "Dismissal for misconduct: no notice and no notice pay." },
};
export const DISCIPLINE_LABEL: Record<DisciplineKind, string> = { warning: "Warning", show_cause: "Show cause notice", suspension: "Suspension" };

const d = (iso: string | null | undefined) => (iso ? fmtDateLong(iso) : "");
const ORD = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export const ordinal = (n: number) => ORD[n - 1] ?? `${n}th`;
const day = (r: Discipline) => r.incident_on || r.created_at.slice(0, 10);

/** The earlier warnings and show cause notices for the same cause (not withdrawn), oldest first. `except`: the record being written now. */
export function priorOf(records: Discipline[], cause: string, except?: string | null): Discipline[] {
  return records.filter((r) => r.cause === cause && r.kind !== "suspension" && !r.voided_at && r.id !== except).sort((a, b) => day(a).localeCompare(day(b)));
}
/** "This is the third recorded instance of insubordination on your part. Earlier: a warning letter dated 3 November 2026 and a show cause notice dated …" (nothing when it is the first) */
export function historyLine(records: Discipline[], cause: string, except?: string | null): string {
  const c = causeOf(cause); const prior = priorOf(records, cause, except); if (!c || !prior.length) return "";
  const list = prior.map((r) => `a ${r.kind === "warning" ? "warning letter" : "show cause notice"} dated ${d(r.created_at.slice(0, 10))}${r.incident_on && r.incident_on !== r.created_at.slice(0, 10) ? ` (for the incident of ${d(r.incident_on)})` : ""}`);
  const joined = list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return `This is the ${ordinal(prior.length + 1)} recorded instance of ${c.phrase} on your part. Earlier, you were issued ${joined}.`;
}
/** For the screen: "Insubordination: 2 earlier (warning 3 Nov, show cause 20 Nov)" */
export function countLabel(records: Discipline[], cause: string, except?: string | null): string {
  const c = causeOf(cause); const prior = priorOf(records, cause, except); if (!c) return "";
  if (!prior.length) return `${c.label}: nothing earlier on record.`;
  const short = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return `${c.label}: ${prior.length} earlier on record (${prior.map((r) => `${r.kind === "warning" ? "warning" : "show cause"} ${short(r.created_at.slice(0, 10))}`).join(", ")}). This will be the ${ordinal(prior.length + 1)}.`;
}

/** One month's pay, for pay instead of notice: the monthly gross (a daily-wage worker: the rate × their days a month). Editable on the settlement. */
export function noticePay(e: Pick<Employee, "salary" | "gender">): number {
  const c = e.salary ? calcSalary(e.salary, e.gender) : null; if (!c) return 0;
  return Math.round(c.daily ? c.daily.rate * c.daily.days : c.monthly.gross);
}

type Draft = { subject: string; to: "person"; paragraphs: string[]; ack: "receipt" };
const sentence = (s: string) => { const t = s.trim().replace(/[.\s]+$/, ""); return t ? t + "." : ""; };

export function draftWarning(e: Employee, a: { cause: string; incident_on: string; details: string; records: Discipline[] }): Draft {
  const c = causeOf(a.cause);
  return { subject: "Warning Letter", to: "person", ack: "receipt", paragraphs: [
    `It has been reported that on ${d(a.incident_on) || "[date]"}, ${sentence(a.details) || "[describe what happened]."} This amounts to ${c?.phrase ?? "[cause]"}, which is not acceptable under the company's rules.`,
    ...(historyLine(a.records, a.cause) ? [historyLine(a.records, a.cause)] : []),
    "You are hereby warned to refrain from such conduct. Any repetition will lead to strict disciplinary action, which may include the termination of your services without further notice.",
    "Please sign the copy of this letter in acknowledgement of its receipt.",
  ] };
}

export function draftShowCause(e: Employee, a: { cause: string; incident_on: string; details: string; reply_by: string; records: Discipline[] }): Draft {
  const c = causeOf(a.cause);
  return { subject: "Show Cause Notice", to: "person", ack: "receipt", paragraphs: [
    `It has been reported that on ${d(a.incident_on) || "[date]"}, ${sentence(a.details) || "[describe what happened]."}`,
    `This act amounts to ${c?.phrase ?? "[cause]"}, which is a misconduct under the company's rules.${historyLine(a.records, a.cause) ? " " + historyLine(a.records, a.cause) : ""}`,
    `You are hereby directed to show cause in writing, on or before ${d(a.reply_by) || "[date]"}, why disciplinary action, which may extend to the termination of your services, should not be taken against you.`,
    "If no reply is received by that date, it will be presumed that you have no explanation to offer, and the company will take such action as it considers fit without any further notice.",
  ] };
}

export function draftSuspension(e: Employee, a: { from_on: string; sc: Discipline | null }): Draft {
  const c = causeOf(a.sc?.cause);
  return { subject: "Suspension Pending Enquiry", to: "person", ack: "receipt", paragraphs: [
    a.sc ? `This refers to the show cause notice dated ${d(a.sc.created_at.slice(0, 10))} issued to you for ${c?.phrase ?? "misconduct"}${a.sc.incident_on ? ` on ${d(a.sc.incident_on)}` : ""}.` : "This refers to the serious misconduct reported against you on [date]: [describe what happened].",
    `Pending an enquiry into the matter, you are suspended from duty with effect from ${d(a.from_on) || "[date]"}. During the suspension you are not to enter the work site or the company premises, except when called for the enquiry, and you are to remain available at the address on record.`,
    "You will be paid a subsistence allowance during the suspension as per the applicable rules. The suspension is not a punishment; the company's decision will be communicated to you after the enquiry.",
  ] };
}

export type TermExit = { last_day: string; left_site_on?: string | null; term_cause: string; term_notice: TermNotice | null; term_instant: boolean; term_incident_on: string | null; term_details: string; term_show_cause: string | null };
export function draftTermination(e: Employee, x: TermExit, records: Discipline[]): Draft {
  const c = causeOf(x.term_cause); const role = e.designation || "a member of our team"; const co = COMPANY.name; const eff = d(x.last_day) || "[date]";
  const sc = records.find((r) => r.id === x.term_show_cause) ?? null; const mis = !!c?.misconduct; const det = sentence(x.term_details);
  const when = x.term_instant ? `with immediate effect, from ${eff}` : `with effect from the close of working hours on ${eff}`;
  const out: string[] = [];
  if (mis && sc) {
    out.push(`This refers to the show cause notice dated ${d(sc.created_at.slice(0, 10))} issued to you for ${c!.phrase}${sc.incident_on ? ` on ${d(sc.incident_on)}` : ""}.` +
      (sc.reply_state === "received" ? ` Your reply${sc.reply_on ? ` dated ${d(sc.reply_on)}` : ""} has been carefully considered and found unsatisfactory.` : ` You did not reply by ${d(sc.reply_by)}, as directed.`));
  } else if (mis) {
    out.push(`On ${d(x.term_incident_on) || "[date]"}, ${det || "[describe what happened]."} This amounts to ${c!.phrase}, which is a serious misconduct under the company's rules.`);
  } else {
    const why: Record<string, string> = {
      performance: `Your performance as ${role} has not met the standard required of the position, despite the guidance given to you.`,
      probation: `Your performance and conduct during your probation as ${role} have been reviewed, and the company has decided not to confirm your services.`,
      medical: `On medical advice, you are not fit to continue the duties of ${role}, and the company has no other suitable position for you.`,
      client_ban: `Our client has withdrawn your gate pass${e.project ? ` for the ${e.project} project` : ""}, and you can no longer be deployed there. The company has no other suitable position for you.`,
      verification: "Your police / background verification, a condition of your appointment, has not been cleared.",
      redundancy: `Owing to the reduction of work${e.project ? ` at our ${e.project} project` : ""}, your position as ${role} is no longer required.`,
      other: "[State the reason.]",
    };
    const key = c?.key && why[c.key] ? c.key : "other";
    out.push(key === "other" ? det || why.other : `${why[key]}${det ? ` ${det}` : ""}`);
  }
  const hist = mis ? historyLine(records, x.term_cause, sc?.id) : "";
  if (mis) out.push(`${hist ? hist + " " : ""}Accordingly, you are dismissed from the services of ${co} for misconduct, ${when}. As this is a dismissal for misconduct, no notice or pay in lieu of notice is due.`);
  else if (x.term_notice === "served") out.push(`Accordingly, this letter is one month's notice of the termination of your services as ${role} with ${co}. Your last working day will be ${eff}, and you are to continue your duties until then.`);
  else out.push(`Accordingly, your services as ${role} with ${co} are terminated ${when}. You will be paid one month's salary in lieu of notice with your full and final settlement.`);
  out.push(`You are to return all company property in your possession (identity card, PPE, tools, gate pass and any other items) and vacate the company accommodation by ${d(x.left_site_on && x.left_site_on > x.last_day ? x.left_site_on : x.last_day) || "[date]"}. Your full and final settlement will be made after the exit formalities are completed${mis ? ", less any amount recoverable from you" : ""}.`);
  out.push(mis ? "Please sign the copy of this letter in acknowledgement of its receipt." : "We thank you for your services and wish you well for the future.");
  return { subject: mis ? "Termination of Services (Dismissal)" : "Termination of Services", to: "person", ack: "receipt", paragraphs: out };
}

/** May the termination letter be issued? null when allowed, else why not (an Admin can override). */
export function terminationBlock(x: (TermExit & { exit_type: string; status: string }) | null, records: Discipline[], today: string): string | null {
  if (!x || x.status === "cancelled") return "Record the termination on the Exit tab first.";
  if (x.exit_type !== "terminated") return "The exit is not a termination.";
  if (!x.term_cause) return "Choose the cause of the termination (Edit the exit).";
  if (!isMisconduct(x.term_cause)) return null;
  const sc = records.find((r) => r.id === x.term_show_cause && !r.voided_at);
  if (!sc) return x.term_instant ? null : "A dismissal for misconduct needs a show cause notice first, or record it as an instant termination with your reason.";
  if (!sc.reply_state && sc.reply_by && sc.reply_by >= today) return x.term_instant ? null : `Their reply to the show cause notice is due by ${d(sc.reply_by)}. Wait for it, or record the reply.`;
  return null;
}
