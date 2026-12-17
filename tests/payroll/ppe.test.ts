// PPE calculations (src/lib/ppe.ts): how long each item lasted, the early-reissue flag, use against the monthly norm, the reorder forecast, kits by role.
// Run with `npx tsx tests/payroll/ppe.test.ts`, or `npm test`.
import { flagOf, forecast, kitFor, lasted, monthNorm, personMonths, reissues, type PpeIssue, type PpeItem, type PpeKit } from "../../src/lib/ppe";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string) => { if (c) pass++; else fail++; console.log(c ? "PASS" : "FAIL", m); };
const items = new Map<string, PpeItem>([["g", { item_id: "g", label: "Gloves", life_days: 7, returnable: false, exchange: true, sized: false, default_cost: 30, active: true, sort_order: 1 }],
  ["h", { item_id: "h", label: "Helmet", life_days: 365, returnable: true, exchange: true, sized: false, default_cost: 230, active: true, sort_order: 2 }]]);
let n = 0;
const iss = (emp: string, item: string, on: string, reason: PpeIssue["reason"] = "worn", qty = 1): PpeIssue => ({ id: `i${++n}`, project_id: "p", employee_id: emp, item_id: item, qty, size: "", reason, old_returned: null,
  issued_on: on, unit_cost: 30, note: "", issued_by: "u", created_at: `2026-12-01T00:00:${String(n).padStart(2, "0")}Z`, returned_on: null, returned_condition: null, lost_on: null, recovery_adj_id: null, voided_at: null });

const list = [iss("a", "g", "2026-12-01", "kit", 2), iss("a", "g", "2026-12-04"), iss("a", "g", "2026-12-12"), iss("a", "h", "2026-12-01", "kit"), iss("a", "g", "2026-12-12", "extra")];
const l = lasted(list);
ok(l.get("i1")?.days === 3 && l.get("i2")?.days === 8, "gloves lasted 3 days, then 8");
ok(!l.has("i4") && !l.has("i3"), "the helmet and the latest gloves are still in use");
ok(!l.has("i5"), "an extra pair does not replace anything");
ok(flagOf(3, 7, 0.5) === "red" && flagOf(5, 7, 0.5) === "amber" && flagOf(8, 7, 0.5) === null && flagOf(null, 7, 0.5) === null, "flags: 3 of 7 days red, 5 amber, 8 fine");
const re = reissues(list, items, 0.5);
ok(re.length === 2 && re.find((x) => x.issue.id === "i2")?.flag === "red" && re.find((x) => x.issue.id === "i3")?.flag === null, "reissues: the 4 Dec pair was early (red), the 12 Dec pair fine");
ok(monthNorm(7) === 5 && monthNorm(365) === 1 && monthNorm(1) === 30, "monthly norm: gloves 5, helmet 1, earplugs 30");
const pm = personMonths(list, items, "2026-12").find((x) => x.item_id === "g")!;
ok(pm.qty === 3 && pm.norm === 5 && !pm.over && pm.cost === 90, "December gloves (kit not counted): 3 of a norm of 5, ₹90");

// forecast: 40 pairs in the last 4 weeks, 18 left
const used = Array.from({ length: 40 }, (_, i) => iss(`t${i % 10}`, "g", `2026-12-${String(10 + Math.floor(i / 10)).padStart(2, "0")}`));
const f = forecast(used, "g", 18, "2026-12-17");
ok(f.perWeek === 10 && f.weeksLeft === 1.8 && f.reorder === 22, `forecast: 10 a week, 1.8 weeks left, reorder 22 for 4 weeks (${JSON.stringify(f)})`);
ok(forecast([], "g", 5, "2026-12-17").weeksLeft === null, "no use yet: no forecast");

const kits: PpeKit[] = [{ kit: "all", item_id: "h", qty: 1 }, { kit: "all", item_id: "g", qty: 2 }, { kit: "welder", item_id: "m", qty: 1 }, { kit: "height", item_id: "hn", qty: 1 }];
const pol = { welder_pattern: "weld", height_pattern: "rigg|scaffold|height|erect|fitter" };
ok(kitFor("Helper", kits, pol).length === 2, "a helper: everyone's kit");
ok(kitFor("Welder", kits, pol).some((x) => x.item_id === "m") && !kitFor("Welder", kits, pol).some((x) => x.item_id === "hn"), "a welder: + welding mask");
ok(kitFor("Rigger/Helper", kits, pol).some((x) => x.item_id === "hn"), "a rigger: + harness");

console.log(`${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
