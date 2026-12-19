// Reading a new person's Aadhaar, PAN, bank proof and ESIC e-Pehchan card with Gemini (employee page → "Fill in from documents", 2026-12-read-ids.sql),
// and the checks run on what comes back. Shared by the server route (the call) and the page (the review). The person always checks before anything is saved.

export const ID_PROMPT = `These files are an Indian worker's identity documents, sent as photos or PDFs (often forwarded on WhatsApp, possibly blurry, rotated or cropped).
Files are numbered from 0 in the order given. For EACH file say what it is:
"aadhaar" (front, back or both sides of an Aadhaar card or e-Aadhaar), "pan" (PAN card), "bank" (bank passbook first page, cancelled cheque or bank statement),
"esic" (ESIC e-Pehchan card, ESIC insurance card or ESIC registration / temporary identity certificate), "other".
Then read the details. Copy text exactly as printed; never guess or invent. Leave a field empty ("") when it is not shown or not readable.
- aadhaar: name in English; date of birth as YYYY-MM-DD (if only a year of birth is printed, give YYYY); gender Male / Female / Other; the 12-digit Aadhaar number without spaces
  (ignore the 16-digit VID); the relation line before the address exactly as printed, e.g. "S/O Ramesh Kumar", "W/O …", "D/O …", "C/O …";
  the address in English WITHOUT that relation line, as one line; and from the address its PIN (6 digits), state, district and city / village.
- pan: name; father's name; date of birth YYYY-MM-DD; the 10-character PAN.
- bank: account holder's name; account number (digits only); IFSC (11 characters: 4 letters, then always the digit 0, then 6 letters or digits —
  Bank of Baroda's last 6 are usually letters, e.g. BARB0KOYALI); bank name; branch. India Post: an India Post Payments Bank account's IFSC is IPOS0000001;
  a Post Office Savings Bank passbook's is IPOS0000DOP.
- esic: the insured person's name; father's or husband's name; date of birth YYYY-MM-DD; the Insurance Number (IP number, 10 digits, digits only, labelled
  "Insurance No." or "IP No.": not the employer code, not the dispensary code, not a phone number); the date of registration / appointment YYYY-MM-DD.
If a document type is not among the files, leave its fields empty.`;

const S = { type: "STRING" };
export const ID_SCHEMA = {
  type: "OBJECT",
  properties: {
    files: { type: "ARRAY", items: { type: "OBJECT", properties: { index: { type: "INTEGER" }, kind: { type: "STRING", enum: ["aadhaar", "pan", "bank", "esic", "other"] } }, required: ["index", "kind"] } },
    aadhaar: { type: "OBJECT", properties: { name: S, dob: S, gender: S, number: S, relation: S, address: S, pin: S, state: S, district: S, city: S } },
    pan: { type: "OBJECT", properties: { name: S, father_name: S, dob: S, number: S } },
    bank: { type: "OBJECT", properties: { holder: S, account_no: S, ifsc: S, bank_name: S, branch: S } },
    esic: { type: "OBJECT", properties: { name: S, father_name: S, dob: S, number: S, registered_on: S } },
  },
  required: ["files", "aadhaar", "pan", "bank", "esic"],
};

export type DocKind = "aadhaar" | "pan" | "bank" | "esic" | "other";
export type IdRead = {
  files: { index: number; kind: DocKind }[];
  aadhaar: { name: string; dob: string; gender: string; number: string; relation: string; address: string; pin: string; state: string; district: string; city: string };
  pan: { name: string; father_name: string; dob: string; number: string };
  bank: { holder: string; account_no: string; ifsc: string; bank_name: string; branch: string };
  esic: { name: string; father_name: string; dob: string; number: string; registered_on: string };   // the ESIC e-Pehchan card
  ifsc?: { bank: string; branch: string; city: string } | null;   // the IFSC looked up in the public IFSC list (server)
  ifscFrom?: string;   // the IFSC as read, when the lookup found it only under a corrected spelling
};

const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const pick = <T extends string>(o: any, keys: readonly T[]) => Object.fromEntries(keys.map((k) => [k, str(o?.[k])])) as Record<T, string>;
/** Gemini's answer, made safe: every field a trimmed string, numbers in their usual shape. */
export function tidyIds(raw: any): IdRead {
  const a = pick(raw?.aadhaar, ["name", "dob", "gender", "number", "relation", "address", "pin", "state", "district", "city"] as const);
  a.number = a.number.replace(/\D/g, ""); a.pin = a.pin.replace(/\D/g, ""); a.dob = isoDate(a.dob); a.gender = /^f/i.test(a.gender) ? "Female" : /^m/i.test(a.gender) ? "Male" : a.gender ? "Other" : "";
  const p = pick(raw?.pan, ["name", "father_name", "dob", "number"] as const); p.number = p.number.replace(/\s/g, "").toUpperCase(); p.dob = isoDate(p.dob);
  const b = pick(raw?.bank, ["holder", "account_no", "ifsc", "bank_name", "branch"] as const); b.account_no = b.account_no.replace(/\D/g, ""); b.ifsc = fixIfsc(b.ifsc, b.bank_name);
  const e = pick(raw?.esic, ["name", "father_name", "dob", "number", "registered_on"] as const); e.number = e.number.replace(/\D/g, ""); e.dob = isoDate(e.dob); e.registered_on = isoDate(e.registered_on);
  const files = (Array.isArray(raw?.files) ? raw.files : []).map((f: any) => ({ index: Number(f?.index), kind: (["aadhaar", "pan", "bank", "esic"].includes(f?.kind) ? f.kind : "other") as DocKind })).filter((f: { index: number }) => Number.isInteger(f.index));
  return { files, aadhaar: a, pan: p, bank: b, esic: e };
}
/** YYYY-MM-DD from what Gemini gave (it may still send DD/MM/YYYY); a bare year stays a year. */
function isoDate(s: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) || /^\d{4}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

// ---------- checks ----------
// Aadhaar numbers end in a Verhoeff check digit: a misread digit almost always fails it.
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function aadhaarValid(n: string): boolean {
  const d = n.replace(/\D/g, ""); if (!/^[2-9]\d{11}$/.test(d)) return false;
  let c = 0; d.split("").reverse().forEach((ch, i) => { c = VD[c][VP[i % 8][Number(ch)]]; }); return c === 0;
}
/** An ESIC Insurance Number (IP number) is 10 digits. */
export const esicValid = (n: string) => /^\d{10}$/.test(n);
export const panValid = (p: string) => /^[A-Z]{5}\d{4}[A-Z]$/.test(p);
export const ifscValid = (s: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s);

/** An IFSC as people and readers usually get it wrong, put right where the rule is certain: spaces and case; the 5th character is always the digit 0
 *  (never the letter O); India Post has only two codes: IPOS0000001 (India Post Payments Bank) and IPOS0000DOP (Post Office Savings Bank). */
export function fixIfsc(raw: string, bankName = ""): string {
  let c = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase(); if (!c) return "";
  if (/^IP[O0]S/.test(c) || /india\s*post|post\s*office|\bippb\b/i.test(bankName) && !/^[A-Z]{4}0/.test(c)) return /D[O0]P$/.test(c) || /post\s*office\s*sav|\bposb\b|department of post/i.test(bankName) ? "IPOS0000DOP" : "IPOS0000001";
  if (c.length === 11 && c[4] === "O") c = c.slice(0, 4) + "0" + c.slice(5);
  return c;
}
/** Close spellings of an IFSC that was not found: the letter O / digit 0 and I / 1 swapped in the branch part (Bank of Baroda's branch codes are letters). */
export function ifscVariants(c: string, max = 24): string[] {
  if (!ifscValid(c)) return [];
  const swap: Record<string, string> = { O: "0", "0": "O", I: "1", "1": "I" };
  const spots = [...c.slice(5)].map((ch, i) => (swap[ch] ? i + 5 : -1)).filter((i) => i >= 0);
  const out: string[] = [];
  for (let m = 1; m < 1 << Math.min(spots.length, 5) && out.length < max; m++) {
    const a = c.split(""); spots.forEach((p, k) => { if (m & (1 << k)) a[p] = swap[a[p]]; }); out.push(a.join(""));
  }
  return out;
}

/** Names compared the way they differ on Indian documents: order, dots, initials ("S A Inamdar" vs "Shakil Ahmed Inamdar"). */
const words = (s: string) => s.toUpperCase().replace(/[^A-Z ]+/g, " ").split(/\s+/).filter((w) => w && !["MR", "MRS", "MS", "SHRI", "SMT", "KUMARI"].includes(w));
export function nameMatch(a: string, b: string): "same" | "close" | "different" | "" {
  const x = words(a), y = words(b); if (!x.length || !y.length) return "";
  if ([...x].sort().join(" ") === [...y].sort().join(" ")) return "same";
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]; const left = [...long];
  for (const w of short) {
    let i = left.indexOf(w); if (i < 0) i = left.findIndex((l) => (w.length === 1 && l[0] === w) || (l.length === 1 && w[0] === l));
    if (i < 0) return "different"; left.splice(i, 1);
  }
  return "close";
}

export type Check = { level: "ok" | "warn" | "bad"; text: string };
/** What to look at before applying: numbers that fail their checks, and names / dates of birth that differ between the documents or from the record. */
export function idChecks(r: IdRead, current?: { full_name?: string | null; dob?: string | null }): Check[] {
  const out: Check[] = []; const a = r.aadhaar, p = r.pan, b = r.bank, e = r.esic ?? { name: "", father_name: "", dob: "", number: "", registered_on: "" };
  if (a.number) out.push(aadhaarValid(a.number) ? { level: "ok", text: "Aadhaar number passes its check digit." } : { level: "bad", text: `Aadhaar number ${a.number} fails its check digit: a digit is probably misread. Compare it with the card.` });
  if (p.number) out.push(panValid(p.number) ? (p.number[3] === "P" ? { level: "ok", text: "PAN is in the right format." } : { level: "warn", text: `PAN ${p.number} is not a person's PAN (4th letter should be P). Check it.` }) : { level: "bad", text: `PAN ${p.number} is not in the PAN format (5 letters, 4 digits, 1 letter).` });
  if (b.ifsc) out.push(!ifscValid(b.ifsc) ? { level: "bad", text: `IFSC ${b.ifsc} is not in the IFSC format.` } : r.ifsc ? { level: r.ifscFrom ? "warn" : "ok", text: r.ifscFrom ? `IFSC corrected from ${r.ifscFrom} to ${b.ifsc} (${r.ifsc.bank}, ${r.ifsc.branch}): check it on the passbook.` : `IFSC belongs to ${r.ifsc.bank}, ${r.ifsc.branch}.` } : r.ifsc === null ? { level: "warn", text: `IFSC ${b.ifsc} was not found in the IFSC list: probably misread.` } : { level: "ok", text: "IFSC is in the right format." });
  if (e.number) out.push(esicValid(e.number) ? { level: "ok", text: "ESIC Insurance Number has 10 digits." } : { level: "bad", text: `ESIC Insurance Number ${e.number} has ${e.number.length} digits; it should have 10. Compare it with the card.` });
  if (b.account_no && !/^\d{9,18}$/.test(b.account_no)) out.push({ level: "warn", text: `Account number ${b.account_no} has ${b.account_no.length} digits; bank accounts have 9 to 18.` });
  const names: [string, string][] = ([["Aadhaar", a.name], ["PAN", p.name], ["Bank", b.holder], ["ESIC card", e.name], ["Record", current?.full_name ?? ""]] as [string, string][]).filter(([, n]) => n.trim());
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const m = nameMatch(names[i][1], names[j][1]);
    if (m === "different") out.push({ level: "bad", text: `Name differs: ${names[i][0]} "${names[i][1]}", ${names[j][0]} "${names[j][1]}". PF and bank payments fail when names don't match.` });
    else if (m === "close") out.push({ level: "warn", text: `Name written differently: ${names[i][0]} "${names[i][1]}", ${names[j][0]} "${names[j][1]}".` });
  }
  if (names.length > 1 && !out.some((c) => c.text.startsWith("Name"))) out.push({ level: "ok", text: "Name matches on every document." });
  const dobs = ([["Aadhaar", a.dob], ["PAN", p.dob], ["ESIC card", e.dob], ["Record", current?.dob ?? ""]] as [string, string][]).filter(([, d]) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  for (let i = 0; i < dobs.length; i++) for (let j = i + 1; j < dobs.length; j++) if (dobs[i][1] !== dobs[j][1]) out.push({ level: "bad", text: `Date of birth differs: ${dobs[i][0]} ${dobs[i][1]}, ${dobs[j][0]} ${dobs[j][1]}.` });
  if (/^\d{4}$/.test(a.dob)) out.push({ level: "warn", text: `The Aadhaar shows only the year of birth (${a.dob}).` });
  return out;
}

/** The record's fields that the documents fill, with where each comes from. */
export type Fill = { key: string; label: string; value: string; from: string };
export function idFills(r: IdRead): Fill[] {
  const a = r.aadhaar, p = r.pan, b = r.bank; const out: Fill[] = [];
  const add = (key: string, label: string, value: string, from: string) => { if (value) out.push({ key, label, value, from }); };
  add("full_name", "Full name", a.name || p.name, a.name ? "Aadhaar" : "PAN");
  add("dob", "Date of birth", /^\d{4}-\d{2}-\d{2}$/.test(a.dob) ? a.dob : p.dob, /^\d{4}-\d{2}-\d{2}$/.test(a.dob) ? "Aadhaar" : "PAN");
  add("gender", "Gender", a.gender, "Aadhaar");
  // father's / spouse's name: the PAN's father's name, else the Aadhaar's S/O, D/O (father) or W/O (spouse) line
  const rel = a.relation.match(/^\s*(S|D|W|C)\s*[/.]?\s*O\s*[:.,-]?\s*(.+)$/i);
  if (p.father_name) { add("father_spouse_name", "Father's / spouse's name", p.father_name, "PAN"); add("father_spouse_type", "Relation", "Father", "PAN"); }
  else if (rel && rel[1].toUpperCase() !== "C") { add("father_spouse_name", "Father's / spouse's name", rel[2].trim(), "Aadhaar"); add("father_spouse_type", "Relation", rel[1].toUpperCase() === "W" ? "Spouse" : "Father", "Aadhaar"); }
  add("aadhaar", "Aadhaar number", a.number, "Aadhaar");
  add("permanent_address", "Permanent address", a.address, "Aadhaar");
  add("pin", "PIN", a.pin, "Aadhaar"); add("state", "State", a.state, "Aadhaar"); add("district", "District", a.district, "Aadhaar"); add("city", "City", a.city, "Aadhaar");
  add("pan", "PAN", p.number, "PAN");
  add("account_no", "Account number", b.account_no, "Bank");
  add("ifsc", "IFSC", b.ifsc, "Bank");
  add("bank_name", "Bank name", r.ifsc?.bank || b.bank_name, r.ifsc?.bank ? "IFSC list" : "Bank");
  add("bank_branch", "Branch", r.ifsc?.branch || b.branch, r.ifsc?.branch ? "IFSC list" : "Bank");
  add("esic_no", "ESIC Insurance Number (IP)", r.esic?.number ?? "", "ESIC card");
  return out;
}
