-- Catch-up fixes. Run AFTER 2026-12-catchup-notify.sql. Safe to run again.
-- * The Admin's "Catch-up closed with days not filled" reminder counted the days before the joining date (on site, meals only: no work status can be
--   marked then, and payroll pays from the joining date) and the days after the last working day. It now counts exactly what the site's catch-up list counts.
-- * Reopen: an Admin reopens one or more closed catch-ups for 1 to 3 days. Only those people's blank days unlock again (as before), and the site's
--   Supervisors and Site Engineers are told again, on their phones and in the catch-up list on Attendance.

alter table public.attendance_catchups add column if not exists reopened_at timestamptz;
alter table public.attendance_catchups add column if not exists reopened_by uuid;

-- the days still to fill: from the joining date to the last working day, not the weekly off
create or replace function public.catchup_blanks(p_catchup uuid) returns table (blank int, first_blank date) language sql stable security definer set search_path = public as $$
  select count(d)::int, min(d)::date
  from public.attendance_catchups c join public.employees e on e.id = c.employee_id
  cross join lateral generate_series(greatest(c.from_date, coalesce(e.join_date, c.from_date)), least(c.to_date, coalesce(e.left_on, c.to_date)), interval '1 day') d
  where c.id = p_catchup
    and not exists (select 1 from public.attendance a where a.employee_id = e.id and a.work_date = d::date and a.status is not null)
    and to_char(d, 'FMDay') is distinct from e.week_off $$;
revoke all on function public.catchup_blanks(uuid) from public, anon, authenticated;

-- the Admin's reminder: catch-ups closed in the last 30 days with days still to fill (and no open catch-up for that person on that project)
drop function if exists public.catchup_gaps();
create function public.catchup_gaps() returns table (id uuid, employee_id uuid, name text, project_id uuid, project text, from_date date, to_date date, closed timestamptz, blank int, first_blank date)
language sql stable security definer set search_path = public as $$
  select c.id, e.id, e.full_name, p.id, p.name, c.from_date, c.to_date, c.open_until, b.blank, b.first_blank
  from public.attendance_catchups c join public.employees e on e.id = c.employee_id join public.projects p on p.id = c.project_id
  cross join lateral public.catchup_blanks(c.id) b
  where (public.is_staff() or public.is_viewer()) and c.open_until <= now() and c.open_until > now() - interval '30 days' and b.blank > 0
    and not exists (select 1 from public.attendance_catchups o where o.employee_id = c.employee_id and o.project_id = c.project_id and o.open_until > now())
  order by c.open_until desc $$;
revoke all on function public.catchup_gaps() from public, anon;
grant execute on function public.catchup_gaps() to authenticated;

-- reopen closed catch-ups (Admin only, like "Let someone edit this day"); returns how many were reopened
create or replace function public.catchup_reopen(p_ids uuid[], p_days int) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Only an Admin can reopen a catch-up.'; end if;
  if p_days is null or p_days not between 1 and 3 then raise exception 'Reopen for 1 to 3 days.'; end if;
  update public.attendance_catchups c set open_until = now() + make_interval(days => p_days), reopened_at = now(), reopened_by = auth.uid(), notified_at = null, reminded_at = null
  where c.id = any(p_ids) and c.open_until <= now() and (select b.blank from public.catchup_blanks(c.id) b) > 0;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.catchup_reopen(uuid[], int) from public, anon;
grant execute on function public.catchup_reopen(uuid[], int) to authenticated;

-- the notices: a reopened catch-up is announced as reopened
create or replace function public.catchup_take_notices() returns table (id uuid, kind text, project_id uuid, project text, name text, from_date date, to_date date,
  open_until timestamptz, blank int, first_blank date, recipients uuid[])
language plpgsql volatile security definer set search_path = public as $$
begin
  return query
  with opened as (
    update public.attendance_catchups c set notified_at = now()
    where c.notified_at is null and c.open_until > now()
    returning c.id, (case when c.reopened_at is not null then 'reopened' else 'open' end)::text as kind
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
