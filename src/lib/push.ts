import webpush from "web-push";
import { adminClient } from "./supabase/admin";
import { categoryOfUrl } from "./notifications";

/** Every phone notification is also kept as a notification (2026-12-notifications.sql), in the category of the screen it opens.
 *  Returns who is still to get it on the phone: not those who switched the category off, nor those who chose "here only". Before the migration, everyone. */
async function record(db: ReturnType<typeof adminClient>, userIds: string[], p: PushPayload, pushing: boolean): Promise<string[]> {
  const category = categoryOfUrl(p.url);
  const { data: prefs, error } = await db.from("notification_prefs").select("user_id, mode").eq("category", category).in("user_id", userIds);
  if (error) return userIds;
  const mode = new Map(((prefs || []) as { user_id: string; mode: string }[]).map((x) => [x.user_id, x.mode]));
  const keep = userIds.filter((u) => mode.get(u) !== "off");
  if (keep.length) await db.from("notifications").insert(keep.map((u) => ({ user_id: u, category, title: p.title.slice(0, 160), body: (p.body || "").slice(0, 500), url: p.url || "/", pushed_at: pushing ? new Date().toISOString() : null }))).then(() => {}, () => {});
  return keep.filter((u) => mode.get(u) !== "inapp");
}

export type PushPayload = { title: string; body: string; url: string; tag?: string };
/** devices: for each person, how many of their phones the message was handed to. configured: false when the notification keys are not set up. */
export type PushResult = { configured: boolean; devices: Record<string, number> };

let ready = false;
export const pushConfigured = () => configure();
function configure(): boolean {
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  if (!ready) { webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:info@cipcogroup.com", pub, priv); ready = true; }
  return true;
}

/** Send one notification to every phone these people have switched on. A phone that has gone (uninstalled, permission removed) is forgotten. */
export async function sendPush(userIds: string[], payload: PushPayload, opts: { record?: boolean } = {}): Promise<PushResult> {
  const devices: Record<string, number> = {}; userIds.forEach((u) => { devices[u] = 0; });
  if (!userIds.length) return { configured: true, devices };
  const db = adminClient();
  const sendTo = opts.record === false ? userIds : await record(db, userIds, payload, configure());   // kept under the bell too; people who switched this category off get neither
  if (!configure()) return { configured: false, devices };
  if (!sendTo.length) return { configured: true, devices };
  const sent = await deliverEach(db, sendTo.map((u) => ({ user_id: u, payload })));
  Object.entries(sent).forEach(([u, n]) => { devices[u] = n; });
  return { configured: true, devices };
}

/** Hands each message to every device its person has switched on (phones and desktop browsers). A device that has gone (uninstalled, permission removed)
 *  is forgotten. Returns, for each person, how many devices took it. Used by sendPush and by the notification sender (pushDispatch.ts). */
export async function deliverEach(db: ReturnType<typeof adminClient>, items: { user_id: string; payload: PushPayload }[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {}; if (!items.length || !configure()) return out;
  const users = [...new Set(items.map((i) => i.user_id))];
  const { data: subs } = await db.from("push_subscriptions").select("*").in("user_id", users);
  const byUser = new Map<string, any[]>(); ((subs || []) as any[]).forEach((s) => { const l = byUser.get(s.user_id) ?? []; l.push(s); byUser.set(s.user_id, l); });
  const gone = new Set<string>();
  await Promise.all(items.flatMap((it) => (byUser.get(it.user_id) ?? []).map(async (s) => {
    if (gone.has(s.id)) return;
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(it.payload), { TTL: 3600, urgency: "high" });
      out[it.user_id] = (out[it.user_id] || 0) + 1;
      await db.from("push_subscriptions").update({ last_sent_at: new Date().toISOString(), fail_count: 0 }).eq("id", s.id);
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { gone.add(s.id); await db.from("push_subscriptions").delete().eq("id", s.id); }
      else await db.from("push_subscriptions").update({ fail_count: (s.fail_count || 0) + 1 }).eq("id", s.id);
    }
  })));
  return out;
}
