import type { adminClient } from "./supabase/admin";
import { sendPush } from "./push";

// Catch-up notifications (2026-12-catchup-notify.sql): when a new person's catch-up opens, the project's Supervisors and Site Engineers get a push
// saying whose days to fill and until when; on the catch-up's last day, one more if days are still blank. Called by the 5-minute job in the daytime.
// The database takes each notice and marks it sent in one step (catchup_take_notices), so it goes once even if two runs overlap.
type Db = ReturnType<typeof adminClient>;
type Due = { id: string; kind: "open" | "reopened" | "last_day"; project_id: string; project: string; name: string; from_date: string; to_date: string; open_until: string; blank: number; first_blank: string | null; recipients: string[] };

const day = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const until = (ts: string) => new Date(ts).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export async function catchupNotices(db: Db): Promise<{ sent: number; skipped: number } | { off: string } | { error: string }> {
  const { data, error } = await db.rpc("catchup_take_notices");
  if (error) return /catchup_take_notices|schema cache|42883|PGRST202/i.test(`${error.code} ${error.message}`) ? { off: "2026-12-catchup-notify.sql is not run yet" } : { error: error.message };
  let sent = 0, skipped = 0;
  for (const n of (data ?? []) as Due[]) {
    if (!n.recipients?.length || !n.blank) { skipped++; continue; }   // nothing to fill, or nobody on the site to tell
    const span = n.from_date === n.to_date ? day(n.to_date) : `${day(n.from_date)} – ${day(n.to_date)}`;
    const title = n.kind === "open" ? `Catch-up: fill ${n.name}'s past days` : n.kind === "reopened" ? `Catch-up reopened: ${n.name}` : `Last day of the catch-up for ${n.name}`;
    const body = n.kind === "open"
      ? `${n.name} is now on ${n.project}. Mark their attendance and meals for ${span} (${days(n.blank)} not filled). Open until ${until(n.open_until)}.`
      : n.kind === "reopened"
        ? `The office reopened ${n.name}'s past days at ${n.project}: ${days(n.blank)} still not filled${n.first_blank ? `, from ${day(n.first_blank)}` : ""}. Open until ${until(n.open_until)}.`
        : `${days(n.blank)} still not filled for ${n.name} at ${n.project}. The catch-up closes ${until(n.open_until)}: unmarked days count as unpaid.`;
    await sendPush(n.recipients, { title, body, url: `/attendance?p=${n.project_id}${n.first_blank ? `&d=${n.first_blank}` : ""}`, tag: `catchup-${n.id}` });
    sent++;
  }
  return { sent, skipped };
}
