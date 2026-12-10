import type { adminClient } from "./supabase/admin";
import { deliverEach, pushConfigured, type PushPayload } from "./push";
import { categoryLabel } from "./notifications";

// The notification sender (2026-12-notif-push.sql): every update saved under the bell that has not gone to phones yet goes now, to each person's phones
// and desktop browsers, unless they chose "here only" or "off" for its category. The database hands each update out once (notif_take_push) and holds back
// all but urgent ones in quiet hours (10 pm to 7 am). Several updates of one kind for one person at once go as one summary instead of a burst.
// Called straight away when updates are saved (/api/cron/push) and by the 5-minute job.
type Db = ReturnType<typeof adminClient>;
type Row = { id: string; user_id: string; category: string; title: string; body: string; url: string; urgent: boolean };
const GROUP_FROM = 4;

/** The screen to open, with the update's id so opening it marks it read (AppShell) */
export const withNid = (url: string, id: string) => `${url || "/"}${(url || "/").includes("?") ? "&" : "?"}nid=${id}`;

export async function dispatchPush(db: Db): Promise<{ sent: number; people: number } | { off: string } | { error: string }> {
  if (!pushConfigured()) return { off: "notification keys not set" };
  const { data, error } = await db.rpc("notif_take_push", { p_limit: 300 });
  if (error) return /notif_take_push/.test(error.message) ? { off: "2026-12-notif-push.sql is not run yet" } : { error: error.message };
  const rows = (data || []) as Row[]; if (!rows.length) return { sent: 0, people: 0 };
  const groups = new Map<string, Row[]>(); rows.forEach((r) => { const k = `${r.user_id}|${r.category}`; const g = groups.get(k) ?? []; g.push(r); groups.set(k, g); });
  const items: { user_id: string; payload: PushPayload }[] = [];
  groups.forEach((g) => {
    if (g.length >= GROUP_FROM && !g.some((r) => r.urgent)) {
      items.push({ user_id: g[0].user_id, payload: { title: `${g.length} updates · ${categoryLabel(g[0].category)}`, body: g.slice(0, 3).map((r) => r.title).join(" · ") + (g.length > 3 ? " …" : ""), url: `/notifications?cat=${g[0].category}`, tag: `sum-${g[0].category}` } });
    } else g.forEach((r) => items.push({ user_id: r.user_id, payload: { title: r.title, body: r.body, url: withNid(r.url, r.id), tag: `n-${r.id}` } }));
  });
  const sent = await deliverEach(db, items);
  return { sent: Object.values(sent).reduce((s, n) => s + n, 0), people: Object.keys(sent).length };
}
