-- Catch-up notifications for the site. When a new person's catch-up opens (a joiner approved after joining, or someone the office onboards with a past
-- joining date: see 2026-12-new-joiners.sql and 2026-12-catchup-onboarded.sql), the project's Supervisors and Site Engineers get a phone notification,
-- and one more on the catch-up's last day if days are still not filled. The Attendance page lists the open catch-ups (catchup_list).
-- Sent by the 5-minute scheduled job (/api/cron/day-watch), between 08:00 and 23:30. Run AFTER 2026-12-new-joiners.sql. Safe to run again.

alter table public.attendance_catchups add column if not exists notified_at timestamptz;   -- the "catch-up open" notification was sent (or skipped: nothing to fill)
alter table public.attendance_catchups add column if not exists reminded_at timestamptz;   -- the "last day" reminder was sent (or skipped)

-- The days of a catch-up that still need attendance: from the joining date (days before it, on site already, are meals only), not the weekly off.
create or replace function public.catchup_blanks(p_catchup uuid) returns table (blank int, first_blank date) language sql stable security definer set search_path = public as $$
  select count(d)::int, min(d)::date
  from public.attendance_catchups c join public.employees e on e.id = c.employee_id
  cross join lateral generate_series(greatest(c.from_date, coalesce(e.join_date, c.from_date)), c.to_date, interval '1 day') d
  where c.id = p_catchup
    and not exists (select 1 from public.attendance a where a.employee_id = e.id and a.work_date = d::date and a.status is not null)
    and to_char(d, 'FMDay') is distinct from e.week_off $$;
revoke all on function public.catchup_blanks(uuid) from public, anon, authenticated;

-- The open catch-ups of a project, for the site's Attendance page: who, which days, until when, and how many days are still blank.
-- The site never reads employees directly, so this gives only the name.
create or replace function public.catchup_list(p_project uuid) returns table (employee_id uuid, name text, from_date date, to_date date, open_until timestamptz, blank int, first_blank date)
language sql stable security definer set search_path = public as $$
  select c.employee_id, e.full_name, c.from_date, c.to_date, c.open_until, b.blank, b.first_blank
  from public.attendance_catchups c join public.employees e on e.id = c.employee_id cross join lateral public.catchup_blanks(c.id) b
  where c.project_id = p_project and c.open_until > now()
    and (coalesce(public.can_attend(p_project), false) or coalesce(public.is_staff(), false) or coalesce(public.is_viewer(), false))
  order by c.open_until, e.full_name $$;
revoke all on function public.catchup_list(uuid) from public, anon;
grant execute on function public.catchup_list(uuid) to authenticated;

-- For the scheduled job only: takes the notifications that are due and marks them sent in the same step, so two overlapping runs never send one twice.
--  open:     a catch-up that is open and not announced yet
--  last_day: open, closing within 24 hours, announced at least 12 hours ago, days still blank, not reminded yet
-- Each comes with the project's Supervisors and Site Engineers. Nothing to fill (blank = 0) is marked done without a notification (to = empty).
create or replace function public.catchup_take_notices() returns table (id uuid, kind text, project_id uuid, project text, name text, from_date date, to_date date,
  open_until timestamptz, blank int, first_blank date, recipients uuid[])
language plpgsql volatile security definer set search_path = public as $$
begin
  return query
  with opened as (
    update public.attendance_catchups c set notified_at = now()
    where c.notified_at is null and c.open_until > now()
    returning c.id, 'open'::text as kind
  ), reminded as (
    update public.attendance_catchups c set reminded_at = now()
    where c.reminded_at is null and c.notified_at is not null and c.open_until > now() and c.open_until <= now() + interval '24 hours'
      and c.notified_at <= now() - interval '12 hours' and (select b.blank from public.catchup_blanks(c.id) b) > 0
    returning c.id, 'last_day'::text as kind
  ), due as (select * from opened union all select * from reminded)
  select c.id, d.kind, c.project_id, p.name, e.full_name, c.from_date, c.to_date, c.open_until, b.blank, b.first_blank,
    case when b.blank > 0 then (select coalesce(array_agg(distinct up.user_id), '{}') from public.user_projects up join public.user_roles ur on ur.user_id = up.user_id
      where up.project_id = c.project_id and ur.role in ('supervisor', 'attendance', 'site_engineer')) else '{}'::uuid[] end
  from due d join public.attendance_catchups c on c.id = d.id join public.employees e on e.id = c.employee_id join public.projects p on p.id = c.project_id
  cross join lateral public.catchup_blanks(c.id) b;
end $$;
revoke all on function public.catchup_take_notices() from public, anon, authenticated;
grant execute on function public.catchup_take_notices() to service_role;
