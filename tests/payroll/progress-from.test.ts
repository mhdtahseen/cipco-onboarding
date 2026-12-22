// Progress "tracking from" date (src/lib/progress.ts; 2026-12-progress-from.sql): days before the date, or with no date, are "not tracked", never missing,
// and are left out of the week's on time / late / missing; before the migration (no date known) everything works as it did.
// Run with `npx tsx tests/payroll/progress-from.test.ts`, or `npm test`.
import { dayState, discipline } from "../../src/lib/progress";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const today = "2026-12-23";   // a Wednesday
ok(dayState("2026-12-19", today, undefined, false, "2026-12-21") === "before", "Saturday 19 Dec, before tracking from the 21st: not tracked");
ok(dayState("2026-12-21", today, undefined, false, "2026-12-21") === "missing", "Monday 21 Dec, the first day, nothing sent: missing");
ok(dayState("2026-12-23", today, undefined, false, "2026-12-21") === "none", "today: not started");
ok(dayState("2026-12-20", today, undefined, false, "2026-12-21") === "before", "a Sunday before tracking: not tracked");
ok(dayState("2026-12-19", today, { status: "submitted" }, false, "2026-12-21") === "submitted", "a report sent anyway before the date still shows");
ok(dayState("2026-12-19", today, { status: "draft" }, false, "2026-12-21") === "draft", "a draft before the date shows as a draft");
ok(dayState("2026-12-22", today, undefined, false, null) === "before", "no date: not tracked, never missing");
ok(dayState("2026-12-19", today, undefined, false) === "missing", "before the migration (date unknown): as before, missing");
ok(dayState("2026-12-22", today, undefined, true, "2026-12-21") === "off", "a holiday after the date is off");

const week = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"].map((d) => ({ date: d, state: dayState(d, today, undefined, false, "2026-12-21"), late: false }));
const disc = discipline(week);
ok(disc.working === 0 && disc.missing === 0, "the week before tracking: nothing expected, nothing missing");
const half = [{ date: "2026-12-21", state: dayState("2026-12-21", today, undefined, false, "2026-12-21"), late: false },
  { date: "2026-12-22", state: dayState("2026-12-22", today, { status: "submitted" }, false, "2026-12-21"), late: true },
  { date: "2026-12-23", state: dayState("2026-12-23", today, undefined, false, "2026-12-21"), late: false }];
const d2 = discipline(half);
ok(d2.working === 2 && d2.missing === 1 && d2.late === 1, "from the date: 2 working days so far, 1 missing, 1 late (today not counted yet)");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
