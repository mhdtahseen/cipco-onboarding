import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { adminClient } from "@/lib/supabase/admin";
import { sendPush } from "@/lib/push";
import { disableLeavers } from "@/lib/loginAccess";
import { jslAutoSend } from "@/lib/jslAuto";
import { companyDocReminders } from "@/lib/companyReminders";
import { catchupNotices } from "@/lib/catchupNotices";
import { dispatchPush } from "@/lib/pushDispatch";
import { decideNotices, istDate, istMinutes, WATCH_FROM, WATCH_UNTIL, type Snapshot } from "@/lib/reminders";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Called every 5 minutes by the database's scheduled job (see 2026-10-push-and-reminders.sql), with the shared secret. It looks at today's state of every active
// project, decides who is due a reminder (src/lib/reminders.ts), records each one so it is sent only once, and delivers it.
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET || ""; const got = req.headers.get("x-cron-secret") || "";
  const a = Buffer.from(secret), b = Buffer.from(got);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  const now = new Date(), minutes = istMinutes(now), date = istDate(now);
  let db: ReturnType<typeof adminClient>; try { db = adminClient(); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
  // at any hour: the logins of people whose last working day is over are disabled (src/lib/loginAccess.ts), so this runs just after midnight
  const leavers = await disableLeavers(db);
  if (leavers.failed.length) console.error("day-watch: could not disable", leavers.failed);
  await db.rpc("visits_sync").then(() => {}, () => {});   // on-call people: a visit that starts or ends today moves their posting (2026-12-on-call.sql)
  await db.rpc("usage_prune").then(() => {}, () => {});
  await db.rpc("notif_prune").then(() => {}, () => {});   // read notifications older than 90 days (2026-12-notifications.sql)
  // updates not yet on phones (normally sent the moment they are saved; this catches any missed, and what waited through quiet hours): src/lib/pushDispatch.ts
  const pushed = await dispatchPush(db).catch((e) => ({ error: (e as Error).message }));
  if ("error" in pushed) console.error("day-watch: notifications to phones", pushed.error);   // app activity older than a month is deleted (2026-11-usage-activity.sql)
  // from 08:30 (not Sundays): bills authorized for the JSL portal and not sent go out one at a time (src/lib/jslAuto.ts; the database checks the time)
  const jsl = await jslAutoSend(db).catch((e) => ({ error: (e as Error).message }));
  if ("error" in jsl) console.error("day-watch: JSL automatic send", jsl.error);
  if (minutes < WATCH_FROM || minutes > WATCH_UNTIL) return NextResponse.json({ ok: true, skipped: "outside 08:00 to 23:30 India time", logins_disabled: leavers.disabled, jsl });
  // company documents about to expire: a push to the Admins 30 days before, 7 days before and on the day (src/lib/companyReminders.ts)
  const docs = await companyDocReminders(db).catch((e) => ({ error: (e as Error).message }));
  if ("error" in docs) console.error("day-watch: company document reminders", docs.error);
  // a new person's catch-up opened (or closes within a day with days blank): the site's Supervisors and Site Engineers are told (src/lib/catchupNotices.ts)
  const catchups = await catchupNotices(db).catch((e) => ({ error: (e as Error).message }));
  if ("error" in catchups) console.error("day-watch: catch-up notices", catchups.error);
  // the daily progress report: 5:30 pm and 6:30 pm to the Site Engineer, 7:00 pm late (2026-12-progress.sql; it sends through the notifications, once per project per day)
  const progress = await db.rpc("progress_reminders").then(({ data, error }) => (error ? (/progress_reminders|PGRST202|42883/.test(`${error.code} ${error.message}`) ? "not set up" : error.message) : data), (e) => (e as Error).message);
  // hired machines: documents of machines and operators on an outside hire expiring in 30 / 7 days or today (2026-12-machines-hire.sql; 9 am to 9 pm, once each)
  const machineDocs = await db.rpc("machine_doc_reminders").then(({ data, error }) => (error ? (/machine_doc_reminders|PGRST202|42883/.test(`${error.code} ${error.message}`) ? "not set up" : error.message) : data), (e) => (e as Error).message);
  // gate passes: a temporary pass running out in 2 days, or run out, with the file not submitted (2026-12-gate-pass.sql; 9 am to 9 pm, once each)
  const gatePasses = await db.rpc("gate_pass_reminders").then(({ data, error }) => (error ? (/gate_pass_reminders|PGRST202|42883/.test(`${error.code} ${error.message}`) ? "not set up" : error.message) : data), (e) => (e as Error).message);
  const { data, error } = await db.rpc("day_watch_snapshot", { p_date: date });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const sent: { project: string; kind: string; devices: number }[] = [];
  for (const n of decideNotices(minutes, data as Snapshot)) {
    // record first: the unique rule means two overlapping runs can never both send the same reminder
    const { error: e } = await db.from("day_notices").insert({ project_id: n.project_id, work_date: date, kind: n.kind, sent_for: n.sent_for, recipients: n.messages.flatMap((m) => m.to), detail: n.detail });
    if (e) { if (e.code !== "23505") console.error("day-watch: could not record", n.kind, e.message); continue; }
    let devices = 0;
    for (const m of n.messages) { const r = await sendPush(m.to, { title: m.title, body: m.body, url: n.url, tag: `${n.kind}-${n.project_id}` }); devices += Object.values(r.devices).reduce((s, x) => s + x, 0); }
    sent.push({ project: n.project_id, kind: n.kind, devices });
  }
  return NextResponse.json({ ok: true, date, minutes, sent, logins_disabled: leavers.disabled, jsl, company_docs: docs, catchups, progress, machine_docs: machineDocs, gate_passes: gatePasses });
}
