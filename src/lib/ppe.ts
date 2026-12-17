// PPE register (2026-12-ppe.sql): the calculations behind the PPE page, kept pure so they can be tested.
//   lasted        how long each item lasted before it was replaced (worn out, damaged or lost)
//   flagOf        early reissue: shorter than the norm (amber), shorter than early_pct of it (red)
//   monthNorm     how many a person should need in a month (30 ÷ life, at least 1)
//   personMonths  per person and item: issued in a month against the norm
//   forecast      use per week over the last 4 weeks, weeks of stock left, how many to reorder for 4 weeks
//   kitFor        the joining kit for a designation (everyone + welder + work at height)

export type PpeItem = { item_id: string; label: string; life_days: number; returnable: boolean; exchange: boolean; sized: boolean; default_cost: number; active: boolean; sort_order: number };
export type PpeIssue = {
  id: string; project_id: string; employee_id: string; item_id: string; qty: number; size: string; reason: "kit" | "worn" | "damaged" | "lost" | "extra";
  old_returned: boolean | null; issued_on: string; unit_cost: number; note: string; issued_by: string | null; created_at: string;
  returned_on: string | null; returned_condition: string | null; lost_on: string | null; recovery_adj_id: string | null; voided_at: string | null;
};
export type PpePolicy = { welder_pattern: string; height_pattern: string; low_weeks: number; early_pct: number };
export type PpeKit = { kit: "all" | "welder" | "height"; item_id: string; qty: number };
export const REASON: Record<PpeIssue["reason"], string> = { kit: "Joining kit", worn: "Worn out", damaged: "Damaged", lost: "Lost", extra: "Extra" };
export const REPLACES = (r: PpeIssue["reason"]) => r === "worn" || r === "damaged" || r === "lost";

const day = (iso: string) => Math.round(new Date(iso + "T00:00:00Z").getTime() / 86400000);
export const daysBetween = (a: string, b: string) => day(b) - day(a);
export const monthNorm = (life: number) => Math.max(1, Math.ceil(30 / Math.max(1, life)));
export const cost = (i: Pick<PpeIssue, "qty" | "unit_cost">) => Math.round(Number(i.qty) * Number(i.unit_cost) * 100) / 100;

/** For each issue that was replaced: the replacing issue's date and how many days it lasted. Issues still in use are not in the map. */
export function lasted(issues: PpeIssue[]): Map<string, { until: string; days: number; by: PpeIssue }> {
  const out = new Map<string, { until: string; days: number; by: PpeIssue }>();
  const live = issues.filter((i) => !i.voided_at).sort((a, b) => a.issued_on.localeCompare(b.issued_on) || a.created_at.localeCompare(b.created_at));
  const byKey = new Map<string, PpeIssue[]>(); live.forEach((i) => { const k = `${i.employee_id}|${i.item_id}`; (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(i); });
  for (const list of byKey.values()) for (let n = 0; n < list.length; n++) {
    const next = list.slice(n + 1).find((x) => REPLACES(x.reason)); if (!next || list[n].returned_on) continue;
    out.set(list[n].id, { until: next.issued_on, days: daysBetween(list[n].issued_on, next.issued_on), by: next });
  }
  return out;
}

/** An issue that replaced an earlier one too soon: "amber" (shorter than the norm) or "red" (shorter than early_pct of it). */
export function flagOf(prevDays: number | null, life: number, earlyPct: number): "red" | "amber" | null {
  if (prevDays === null) return null; if (prevDays < life * earlyPct) return "red"; if (prevDays < life) return "amber"; return null;
}

/** The replacement issues with how long the item before them lasted, and the flag. */
export function reissues(issues: PpeIssue[], items: Map<string, PpeItem>, earlyPct: number) {
  const l = lasted(issues); const out: { issue: PpeIssue; prev: PpeIssue; days: number; flag: "red" | "amber" | null }[] = [];
  for (const [prevId, v] of l) { const prev = issues.find((i) => i.id === prevId)!; const it = items.get(v.by.item_id); out.push({ issue: v.by, prev, days: v.days, flag: it ? flagOf(v.days, it.life_days, earlyPct) : null }); }
  return out.sort((a, b) => b.issue.issued_on.localeCompare(a.issue.issued_on));
}

/** Per person and item in a month (YYYY-MM): issued (not counting the joining kit), the norm, and the cost. */
export function personMonths(issues: PpeIssue[], items: Map<string, PpeItem>, ym: string) {
  const m = new Map<string, { employee_id: string; item_id: string; qty: number; norm: number; cost: number }>();
  issues.filter((i) => !i.voided_at && i.issued_on.slice(0, 7) === ym && i.reason !== "kit").forEach((i) => {
    const k = `${i.employee_id}|${i.item_id}`; const it = items.get(i.item_id); const x = m.get(k) ?? { employee_id: i.employee_id, item_id: i.item_id, qty: 0, norm: it ? monthNorm(it.life_days) : 1, cost: 0 };
    x.qty += Number(i.qty); x.cost += cost(i); m.set(k, x);
  });
  return [...m.values()].map((x) => ({ ...x, over: x.qty > x.norm }));
}

/** Use per week over the 28 days before `today`, weeks of stock left, and how many to reorder for 4 weeks. */
export function forecast(issues: PpeIssue[], itemId: string, stock: number, today: string) {
  const used = issues.filter((i) => !i.voided_at && i.item_id === itemId && daysBetween(i.issued_on, today) < 28 && daysBetween(i.issued_on, today) >= 0).reduce((t, i) => t + Number(i.qty), 0);
  const perWeek = used / 4; const weeksLeft = perWeek > 0 ? stock / perWeek : null;
  return { perWeek: Math.round(perWeek * 10) / 10, weeksLeft: weeksLeft === null ? null : Math.round(weeksLeft * 10) / 10, reorder: perWeek > 0 ? Math.max(0, Math.ceil(perWeek * 4 - stock)) : 0 };
}

/** The joining kit for a designation: everyone's, plus the welder's and / or the work-at-height kit when the designation matches. */
export function kitFor(designation: string | null | undefined, kits: PpeKit[], pol: Pick<PpePolicy, "welder_pattern" | "height_pattern">) {
  const d = designation ?? ""; const test = (p: string) => { try { return !!p && new RegExp(p, "i").test(d); } catch { return false; } };
  const want = new Set<PpeKit["kit"]>(["all"]); if (test(pol.welder_pattern)) want.add("welder"); if (test(pol.height_pattern)) want.add("height");
  const m = new Map<string, number>(); kits.filter((k) => want.has(k.kit)).forEach((k) => m.set(k.item_id, (m.get(k.item_id) ?? 0) + Number(k.qty)));
  return [...m.entries()].map(([item_id, qty]) => ({ item_id, qty }));
}
