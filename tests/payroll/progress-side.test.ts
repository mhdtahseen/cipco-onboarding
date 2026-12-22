// Hold-up responsibility in the progress report (src/lib/progress.ts; 2026-12-progress-side.sql): the side each kind starts on (the same as the database's
// progress_side_default), hours per side for the weekly summary, and the side in the WhatsApp text.
// Run with `npx tsx tests/payroll/progress-side.test.ts`, or `npm test`.
import { HOLDUPS, shareText, sideDefault, sideSummary, type Holdup } from "../../src/lib/progress";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
let n = 0;
const h = (kind: Holdup["kind"], hours: number, side: Holdup["side"], note: string | null = null): Holdup => ({ id: `h${++n}`, report_id: "r", kind, hours, note, side });

ok(["permit", "clearance", "material", "shutdown"].every((k) => sideDefault(k as Holdup["kind"]) === "client"), "permit, clearance, material (client-supplied) and shutdown start on the client's side");
ok(sideDefault("rain") === "neither", "rain starts as neither");
ok(sideDefault("other") === "", "Other has no side until chosen");
ok(HOLDUPS.length === 6, "every kind of hold-up has a default rule");

const s = sideSummary([h("permit", 2, "client"), h("material", 1.5, "client"), h("other", 3, "ours", "welder sick"), h("rain", 1, "neither"), h("other", 1, null, "old")]);
const by = Object.fromEntries(s.map((x) => [x.side, x]));
ok(by.client.hours === 3.5 && by.client.count === 2, "client's side: 3.5 h from 2 hold-ups");
ok(by.ours.hours === 3 && by.neither.hours === 1, "ours 3 h, weather 1 h");
ok(by.unset.hours === 1, "an old Other without a side is shown as not set, not dropped");
ok(sideSummary([h("permit", "2" as unknown as number, "client")])[0].hours === 2, "hours stored as text still add up");
ok(sideSummary([]).length === 0, "no hold-ups: nothing to show");

const text = shareText({ project: "JSL", date: "2026-12-22", report: null, crew: [], lines: [], holdups: [h("permit", 2, "client", "came at 11:30"), h("rain", 1, "neither"), h("other", 1, "ours", "x")] });
ok(text.includes("• Permit: 2 h (client), came at 11:30") && text.includes("Rain / weather: 1 h (weather)") && text.includes("Other: 1 h (ours)"), "the WhatsApp text says whose side");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
