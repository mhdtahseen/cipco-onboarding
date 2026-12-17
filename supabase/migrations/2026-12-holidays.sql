-- Holidays (Attendance → Holidays, Admin). Run AFTER 2026-12-attendance-after-exit.sql. Safe to run again.
-- A holiday is a date, for every project or for one. Like the weekly off it is worked out, never written on each row: a day with no work mark shows H.
--   * Declaring one clears the absent marks of that date on the projects it covers (meals kept, each change in the activity log, the day is not sent
--     back for submitting again). Present and half-day marks stay: they worked on the holiday. The weekly off stays the weekly off.
--   * A holiday is paid: salaried as usual, daily wage at their daily rate unless it is their weekly off (src/lib/payroll.ts).
--   * A month whose payroll is approved is not changed: declaring or removing a holiday in it is refused until that payroll is reopened.
--   * The sites (Supervisors and Site Engineers) are told. Absent cannot be marked on a holiday; the day checks and the catch-ups count H as filled.

create table if not exists public.holidays (
  id uuid primary key default gen_random_uuid(),
  on_date date not null,
  name text not null check (length(btrim(name)) between 2 and 80),
  project_id uuid references public.projects(id) on delete cascade,      -- null: every project
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create unique index if not exists holidays_one on public.holidays (on_date, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.holidays enable row level security;
drop policy if exists "read holidays" on public.holidays;
create policy "read holidays" on public.holidays for select to authenticated using (true);   -- changed only through holiday_add / holiday_remove

-- the holiday's name on that date for that project, or null
create or replace function public.holiday_on(p_project uuid, p_date date) returns text language sql stable security definer set search_path = public as $$
  select h.name from public.holidays h where h.on_date = p_date and (h.project_id is null or h.project_id = p_project) order by h.project_id nulls last limit 1 $$;

-- the projects a holiday covers whose payroll for that month is approved (names), for the refusal message
create or replace function public.holiday_locked(p_project uuid, p_date date) returns text language sql stable security definer set search_path = public as $$
  select string_agg(p.name, ', ' order by p.name) from public.payroll_runs r join public.projects p on p.id = r.project_id
  where r.status = 'approved' and r.pay_month = date_trunc('month', p_date)::date and (p_project is null or r.project_id = p_project) $$;

-- clear the absent marks of that date on the covered projects: a row with meals keeps them, a row with nothing else is removed (logged)
create or replace function public.holiday_tidy(p_project uuid, p_date date, p_name text) returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int;
begin
  perform set_config('app.att_tidy', '1', true); perform set_config('app.att_tidy_why', 'holiday: ' || p_name, true);
  delete from public.attendance a where a.work_date = p_date and a.status = 'absent' and (p_project is null or a.project_id = p_project)
    and a.breakfast_vendor_id is null and a.lunch_vendor_id is null and a.dinner_vendor_id is null;
  get diagnostics k = row_count; n := n + k;
  update public.attendance a set status = null where a.work_date = p_date and a.status = 'absent' and (p_project is null or a.project_id = p_project);
  get diagnostics k = row_count; n := n + k;
  perform set_config('app.att_tidy', '', true); perform set_config('app.att_tidy_why', '', true);
  return n;
end $$;

-- tell the sites
create or replace function public.holiday_tell(p_project uuid, p_date date, p_title text, p_body text) returns void language plpgsql security definer set search_path = public as $$
declare pr record;
begin
  for pr in select id from public.projects where (p_project is null or id = p_project) loop
    perform public.notify(array(select public.notif_audience('site', null, pr.id)), 'attendance', p_title, p_body,
      '/attendance?p=' || pr.id || '&d=' || to_char(p_date, 'YYYY-MM-DD'), pr.id, 'holiday:' || pr.id || ':' || p_date || ':' || md5(p_title));
  end loop;
end $$;

create or replace function public.holiday_add(p_date date, p_name text, p_project uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare nm text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); locked text; nid uuid; dd text := to_char(p_date, 'FMDD Mon YYYY');
begin
  if not public.is_admin() then raise exception 'Only an Admin can set holidays.'; end if;
  if p_date is null then raise exception 'Choose the date.'; end if;
  if length(nm) < 2 then raise exception 'Give the holiday a name (e.g. Republic Day).'; end if;
  if p_project is not null and not exists (select 1 from public.projects where id = p_project) then raise exception 'Project not found.'; end if;
  if exists (select 1 from public.holidays where on_date = p_date and (project_id is null or p_project is null or project_id = p_project)) then
    raise exception '% is already a holiday%.', dd, case when p_project is null then ' on a project (remove it first to make it company-wide)' else '' end; end if;
  locked := public.holiday_locked(p_project, p_date);
  if locked is not null then raise exception 'The % payroll is approved for %. Reopen it first to add a holiday in that month.', to_char(p_date, 'FMMonth YYYY'), locked; end if;
  insert into public.holidays (on_date, name, project_id) values (p_date, left(nm, 80), p_project) returning id into nid;
  perform public.holiday_tidy(p_project, p_date, nm);
  perform public.holiday_tell(p_project, p_date, 'Holiday on ' || dd || ': ' || nm,
    'No attendance marking needed that day (it shows H). Mark Present or Half-day only for anyone who works.');
  return nid;
end $$;

create or replace function public.holiday_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare h public.holidays; locked text; dd text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can change holidays.'; end if;
  select * into h from public.holidays where id = p_id; if not found then raise exception 'Holiday not found.'; end if;
  locked := public.holiday_locked(h.project_id, h.on_date);
  if locked is not null then raise exception 'The % payroll is approved for %. Reopen it first to remove a holiday in that month.', to_char(h.on_date, 'FMMonth YYYY'), locked; end if;
  delete from public.holidays where id = p_id; dd := to_char(h.on_date, 'FMDD Mon YYYY');
  if h.on_date <= (now() at time zone 'Asia/Kolkata')::date + 60 then
    perform public.holiday_tell(h.project_id, h.on_date, dd || ' is no longer a holiday', 'Mark attendance for that day as usual.');
  end if;
end $$;

revoke all on function public.holiday_tidy(uuid, date, text), public.holiday_tell(uuid, date, text, text), public.holiday_locked(uuid, date) from public, anon, authenticated;
revoke all on function public.holiday_add(date, text, uuid), public.holiday_remove(uuid), public.holiday_on(uuid, date) from public, anon;
grant execute on function public.holiday_add(date, text, uuid), public.holiday_remove(uuid), public.holiday_on(uuid, date) to authenticated;

-- ---------- the attendance guard: no absent on a holiday ----------
create or replace function public.attendance_guard() returns trigger language plpgsql security definer set search_path = public as $function$
declare r text := public.app_role(); rk int := public.role_rank(r);
begin
  if current_setting('app.att_tidy', true) = '1' and (tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.status is null
     and (new.employee_id, new.project_id, new.work_date, new.breakfast_vendor_id, new.lunch_vendor_id, new.dinner_vendor_id)
         is not distinct from (old.employee_id, old.project_id, old.work_date, old.breakfast_vendor_id, old.lunch_vendor_id, old.dinner_vendor_id))) then
    if tg_op = 'DELETE' then return old; end if;
    new.updated_by := auth.uid(); new.updated_at := now(); return new;
  end if;
  if r is null then raise exception 'You do not have access to attendance.'; end if;
  if tg_op in ('UPDATE','DELETE') then perform public.check_write_person(old.employee_id, old.project_id, old.work_date); end if;
  if tg_op in ('INSERT','UPDATE') then perform public.check_write_person(new.employee_id, new.project_id, new.work_date); end if;
  -- before the joining date or after the last working day the person is on site but not on duty: meals only, no work status
  if tg_op in ('INSERT','UPDATE') and new.status is not null and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and exists (select 1 from public.employees e where e.id = new.employee_id and ((e.join_date is not null and new.work_date < e.join_date) or (e.left_on is not null and new.work_date > e.left_on))) then
    raise exception 'Not on duty on % (before joining or after the last working day): only meals can be recorded.', to_char(new.work_date, 'DD Mon');
  end if;
  -- a holiday (2026-12-holidays.sql) is a paid day: it is not marked absent; Present / Half-day only for those who worked
  if tg_op in ('INSERT','UPDATE') and new.status = 'absent' and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and public.holiday_on(new.project_id, new.work_date) is not null then
    raise exception 'It is a holiday on % (%): leave it as H, or mark Present or Half-day if they worked.', to_char(new.work_date, 'DD Mon'), public.holiday_on(new.project_id, new.work_date);
  end if;
  if tg_op in ('INSERT','UPDATE') and r <> 'admin' and not exists (select 1 from public.employees e where e.id = new.employee_id and e.project_id = new.project_id) then
    raise exception 'That person is not on this project.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if (new.breakfast_vendor_id is not null and (tg_op = 'INSERT' or new.breakfast_vendor_id is distinct from old.breakfast_vendor_id) and not exists (select 1 from public.food_vendors f where f.id = new.breakfast_vendor_id and f.project_id = new.project_id))
  or (new.lunch_vendor_id is not null and (tg_op = 'INSERT' or new.lunch_vendor_id is distinct from old.lunch_vendor_id) and not exists (select 1 from public.food_vendors f where f.id = new.lunch_vendor_id and f.project_id = new.project_id))
  or (new.dinner_vendor_id is not null and (tg_op = 'INSERT' or new.dinner_vendor_id is distinct from old.dinner_vendor_id) and not exists (select 1 from public.food_vendors f where f.id = new.dinner_vendor_id and f.project_id = new.project_id)) then
    raise exception 'That vendor is not set up for this project.';
  end if;
  new.rank := greatest(case when tg_op = 'UPDATE' then old.rank else 1 end, rk, 1)::smallint;
  new.set_by_role := r; new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $function$;

-- ---------- the activity log says why a mark was cleared (after the last working day, or a holiday) ----------
create or replace function public.attendance_audit() returns trigger language plpgsql security definer set search_path = public as $function$
declare pid uuid; d date; eid uuid; over text;
begin
  if current_setting('app.att_tidy', true) = '1' then
    pid := coalesce(new.project_id, old.project_id); d := coalesce(new.work_date, old.work_date); eid := coalesce(new.employee_id, old.employee_id);
    if old.status is not null and (tg_op = 'DELETE' or new.status is null) then
      insert into public.attendance_log (user_id, user_name, user_role, project_id, work_date, employee_id, employee_name, field, old_value, new_value, action)
      values (auth.uid(), coalesce(public.user_label(auth.uid()), 'System') || ' (' || coalesce(nullif(current_setting('app.att_tidy_why', true), ''), 'not on duty: after the last working day or before joining') || ')', public.app_role(), pid, d, eid,
              (select full_name from public.employees where id = eid), 'status', old.status, null, 'delete');
    end if;
    if tg_op = 'DELETE' then return old; end if; return new;
  end if;
  if tg_op = 'DELETE' then pid := old.project_id; d := old.work_date; eid := old.employee_id;
    if old.status is not null then perform public.log_change(pid, d, eid, 'status', old.status, null, 'delete'); end if;
    perform public.touch_day(pid, d); return old;
  end if;
  pid := new.project_id; d := new.work_date; eid := new.employee_id;
  if tg_op = 'INSERT' then
    if new.status is not null then perform public.log_change(pid, d, eid, 'status', null, new.status, 'create'); end if;
    if new.breakfast_vendor_id is not null then perform public.log_change(pid, d, eid, 'breakfast', null, public.vendor_name(new.breakfast_vendor_id), 'create'); end if;
    if new.lunch_vendor_id is not null then perform public.log_change(pid, d, eid, 'lunch', null, public.vendor_name(new.lunch_vendor_id), 'create'); end if;
    if new.dinner_vendor_id is not null then perform public.log_change(pid, d, eid, 'dinner', null, public.vendor_name(new.dinner_vendor_id), 'create'); end if;
  else
    over := case when old.rank < new.rank then public.rank_name(old.rank) end;
    if new.status is distinct from old.status then perform public.log_change(pid, d, eid, 'status', old.status, new.status, 'change', over); end if;
    if new.breakfast_vendor_id is distinct from old.breakfast_vendor_id then perform public.log_change(pid, d, eid, 'breakfast', public.vendor_name(old.breakfast_vendor_id), public.vendor_name(new.breakfast_vendor_id), 'change', over); end if;
    if new.lunch_vendor_id is distinct from old.lunch_vendor_id then perform public.log_change(pid, d, eid, 'lunch', public.vendor_name(old.lunch_vendor_id), public.vendor_name(new.lunch_vendor_id), 'change', over); end if;
    if new.dinner_vendor_id is distinct from old.dinner_vendor_id then perform public.log_change(pid, d, eid, 'dinner', public.vendor_name(old.dinner_vendor_id), public.vendor_name(new.dinner_vendor_id), 'change', over); end if;
  end if;
  perform public.touch_day(pid, d);
  return new;
end $function$;

-- ---------- a complete day: H counts as marked ----------
create or replace function public.day_readiness_core(p_project uuid, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  dn text := to_char(p_date, 'FMDay');
  people int; marked int; worked int; wd boolean;
  vehicles int; pickup_missing int := 0; drop_missing int := 0;
  mb int; ml int; md int; has_sup boolean;
  miss text[] := '{}'; unmarked_names text; legs text;
begin
  -- the people on the sheet: the same roster the attendance screen shows, and what each one's day counts as (a saved status, else weekly off on their off day, else nothing yet)
  with eff as (
    select e.id, e.full_name, coalesce(a.status, case when e.week_off is not null and e.week_off = dn then 'off' end, case when public.holiday_on(p_project, p_date) is not null then 'holiday' end) as st
    from public.employees e left join public.attendance a on a.employee_id = e.id and a.work_date = p_date
    where (e.project_id = p_project and e.outcome <> 'rejected' and e.join_date is not null and e.join_date <= p_date and (e.left_on is null or e.left_on >= p_date))
       or e.id in (select x.employee_id from public.attendance x where x.project_id = p_project and x.work_date = p_date)
  )
  select count(*), count(*) filter (where st is not null), count(*) filter (where st in ('present', 'half')),
         (select string_agg(n.full_name, ', ' order by n.full_name) from (select full_name from eff where st is null order by full_name limit 3) n)
    into people, marked, worked, unmarked_names from eff;
  wd := worked > 0;
  if people - marked > 0 then miss := miss || ('Attendance: ' || (people - marked) || ' not marked' || case when unmarked_names is not null then ' (' || unmarked_names || case when people - marked > 3 then ' and more' else '' end || ')' else '' end); end if;

  -- transport: only on a day somebody worked; each active vehicle used for employee transport needs its pickup and its drop
  select count(*) into vehicles from public.transport_vehicles v where v.project_id = p_project and v.active and v.staff_transport;
  if wd then
    select count(*) filter (where not exists (select 1 from public.transport_runs r where r.vehicle_id = v.id and r.work_date = p_date and r.leg = 'pickup')),
           count(*) filter (where not exists (select 1 from public.transport_runs r where r.vehicle_id = v.id and r.work_date = p_date and r.leg = 'drop'))
      into pickup_missing, drop_missing from public.transport_vehicles v where v.project_id = p_project and v.active and v.staff_transport;
    select string_agg(x.name || ' ' || x.leg, ', ' order by x.name, x.leg) into legs from (
      select v.name, l.leg from public.transport_vehicles v cross join (values ('pickup'), ('drop')) as l(leg)
      where v.project_id = p_project and v.active and v.staff_transport and not exists (select 1 from public.transport_runs r where r.vehicle_id = v.id and r.work_date = p_date and r.leg = l.leg)) x;
    if legs is not null then miss := miss || ('Transport: ' || legs); end if;
  end if;

  -- meals are only counted (watched, never required)
  select count(*) filter (where breakfast_vendor_id is not null), count(*) filter (where lunch_vendor_id is not null), count(*) filter (where dinner_vendor_id is not null)
    into mb, ml, md from public.attendance where project_id = p_project and work_date = p_date;
  has_sup := exists (select 1 from public.user_projects up join public.user_roles ur on ur.user_id = up.user_id where up.project_id = p_project and ur.role in ('supervisor', 'attendance'));

  return jsonb_build_object(
    'people', people, 'marked', marked, 'unmarked', people - marked, 'worked', worked, 'work_day', wd,
    'vehicles', vehicles, 'legs_expected', case when wd then vehicles * 2 else 0 end, 'pickup_missing', pickup_missing, 'drop_missing', drop_missing,
    'legs_recorded', case when wd then vehicles * 2 - pickup_missing - drop_missing else 0 end,
    'meals', jsonb_build_object('breakfast', mb, 'lunch', ml, 'dinner', md),
    'has_supervisor', has_sup, 'complete', (people = marked and pickup_missing = 0 and drop_missing = 0), 'missing', to_jsonb(miss));
end $function$;

-- ---------- catch-ups: a holiday is not a day to fill ----------
create or replace function public.catchup_blanks(p_catchup uuid) returns table (blank int, first_blank date) language sql stable security definer set search_path = public as $$
  select count(d)::int, min(d)::date
  from public.attendance_catchups c join public.employees e on e.id = c.employee_id
  cross join lateral generate_series(greatest(c.from_date, coalesce(e.join_date, c.from_date)), least(c.to_date, coalesce(e.left_on, c.to_date)), interval '1 day') d
  where c.id = p_catchup
    and not exists (select 1 from public.attendance a where a.employee_id = e.id and a.work_date = d::date and a.status is not null)
    and to_char(d, 'FMDay') is distinct from e.week_off
    and public.holiday_on(c.project_id, d::date) is null $$;
