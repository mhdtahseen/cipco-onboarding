// ESIC e-Pehchan cards in "Fill in from documents" (src/lib/idRead.ts): the Insurance Number tidied, checked (10 digits), offered as a fill, and the
// card's name and date of birth compared with the other documents and the record. (The automatic save on upload, src/lib/esicRead.ts, uses the same checks.)
// Run with `npx tsx tests/payroll/id-read-esic.test.ts`, or `npm test`.
import { esicValid, idChecks, idFills, nameMatch, tidyIds } from "../../src/lib/idRead";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };

const r = tidyIds({ files: [{ index: 0, kind: "esic" }, { index: 1, kind: "odd" }], esic: { name: " Ramesh  Kumar ", father_name: "Suresh", dob: "05/03/1994", number: "31 0012 3456", registered_on: "2026-11-02" } });
ok(r.esic?.number === "3100123456" && r.esic?.dob === "1994-03-05" && r.esic?.name === "Ramesh Kumar", "the card's number keeps only digits, the date becomes YYYY-MM-DD, spaces tidied");
ok(r.files[0].kind === "esic" && r.files[1].kind === "other", "a file is recognised as an ESIC card; an unknown kind is 'other'");
ok(esicValid("3100123456") && !esicValid("310012345") && !esicValid("31001234567") && !esicValid("31001234AB"), "an Insurance Number has exactly 10 digits");

const f = idFills(r).find((x) => x.key === "esic_no");
ok(f?.value === "3100123456" && f.from === "ESIC card", "the number is offered for the record's ESIC field, from the ESIC card");
ok(!idFills(tidyIds({})).some((x) => x.key === "esic_no"), "no card read: nothing offered");

const c = idChecks(r, { full_name: "Ramesh Kumar", dob: "1994-03-05" });
ok(c.some((x) => x.level === "ok" && /ESIC Insurance Number has 10 digits/.test(x.text)), "a 10-digit number passes");
ok(!c.some((x) => x.level === "bad"), "same name and date of birth as the record: nothing flagged");
const bad = idChecks(tidyIds({ esic: { name: "Mahesh Patel", dob: "1990-01-01", number: "31001234" } }), { full_name: "Ramesh Kumar", dob: "1994-03-05" });
ok(bad.some((x) => x.level === "bad" && /has 8 digits/.test(x.text)), "a short number is flagged");
ok(bad.some((x) => x.level === "bad" && /ESIC card "Mahesh Patel"/.test(x.text)), "a different name on the card is flagged");
ok(bad.some((x) => x.level === "bad" && /ESIC card 1990-01-01/.test(x.text)), "a different date of birth on the card is flagged");

// the automatic save's name rule: saved for the same name or one written a little differently, never for a different one
ok(nameMatch("R Kumar", "Ramesh Kumar") === "close" && nameMatch("KUMAR RAMESH", "Ramesh Kumar") === "same" && nameMatch("Mahesh Patel", "Ramesh Kumar") === "different" && nameMatch("", "Ramesh Kumar") === "", "names: initials and order allowed, a different name not");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
