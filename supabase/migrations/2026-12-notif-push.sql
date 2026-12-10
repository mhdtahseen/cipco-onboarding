-- Phone and desktop notifications for every update (the step after 2026-12-notifications.sql).
-- A new update not yet sent (pushed_at null) is taken by the app's sender (/api/cron/push), which is called straight away when updates are saved
-- and again by the 5-minute job as a backup. Taking marks it sent, so it goes once even if two runs overlap.
-- Quiet hours: 10 pm to 7 am India time nothing goes to phones except urgent updates; what waited goes at 7 am (up to 18 hours old).
-- A person who chose "here only" or "off" for the category gets no phone notification. Run AFTER 2026-12-notifications.sql. Safe to run again.

create or replace function public.notif_take_push(p_limit int default 300) returns setof public.notifications
language plpgsql security definer set search_path = public as $$
declare h int := extract(hour from (now() at time zone 'Asia/Kolkata'))::int; quiet boolean := h >= 22 or h < 7;
begin
  return query
  update public.notifications n set pushed_at = now()
   where n.id in (
     select x.id from public.notifications x
      where x.pushed_at is null and x.read_at is null and x.created_at > now() - interval '18 hours'
        and (x.urgent or not quiet)
        and not exists (select 1 from public.notification_prefs p where p.user_id = x.user_id and p.category = x.category and p.mode in ('inapp', 'off'))
      order by x.created_at
      limit greatest(1, least(p_limit, 1000))
      for update skip locked)
  returning n.*;
end $$;
revoke all on function public.notif_take_push(int) from public, anon, authenticated;

-- call the sender as soon as updates are saved (pg_net: the request goes after the saving transaction, and never holds it up)
create or replace function public.notif_kick() returns trigger language plpgsql security definer set search_path = public as $$
declare u text; s text;
begin
  if not exists (select 1 from ins where pushed_at is null) then return null; end if;
  select value into u from public.app_settings where key = 'cron_url'; select value into s from public.app_settings where key = 'cron_secret';
  if coalesce(btrim(u), '') = '' or position('/api/cron/day-watch' in u) = 0 then return null; end if;
  begin
    perform net.http_post(url := replace(u, '/api/cron/day-watch', '/api/cron/push'), headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s), body := '{}'::jsonb);
  exception when others then null;   -- no pg_net: the 5-minute job sends them
  end;
  return null;
end $$;
revoke all on function public.notif_kick() from public, anon, authenticated;
drop trigger if exists notif_kick_trg on public.notifications;
create trigger notif_kick_trg after insert on public.notifications referencing new table as ins for each statement execute function public.notif_kick();

-- updates saved before this was switched on stay under the bell only (no burst of old updates to phones)
update public.notifications set pushed_at = created_at where pushed_at is null and created_at < now();
