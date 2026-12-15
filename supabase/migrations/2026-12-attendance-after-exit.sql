-- Work marks after a person's last working day (or before their joining date) are cleared when those dates are set or moved, e.g. when an exit is recorded
-- a few days late and the supervisor had kept marking them absent. The person then drops off the daily sheet for those days.
-- Meals stay: a row with a meal keeps it and only loses its work status; a row with nothing else is removed. Each change is in the activity log.
-- Also clears the marks that are already there. Run AFTER 2026-12-site-dates.sql. Safe to run again.

-- ---------- 1. the guard lets the tidy-up through (only for clearing a work status, nothing else) ----------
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

-- ---------- 2. the activity log says why, and a submitted day is not sent back for it ----------
create or replace function public.attendance_audit() returns trigger language plpgsql security definer set search_path = public as $function$
declare pid uuid; d date; eid uuid; over text;
begin
  if current_setting('app.att_tidy', true) = '1' then
    pid := coalesce(new.project_id, old.project_id); d := coalesce(new.work_date, old.work_date); eid := coalesce(new.employee_id, old.employee_id);
    if old.status is not null and (tg_op = 'DELETE' or new.status is null) then
      insert into public.attendance_log (user_id, user_name, user_role, project_id, work_date, employee_id, employee_name, field, old_value, new_value, action)
      values (auth.uid(), coalesce(public.user_label(auth.uid()), 'System') || ' (not on duty: after the last working day or before joining)', public.app_role(), pid, d, eid,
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

-- ---------- 3. the tidy-up ----------
create or replace function public.attendance_tidy_duty(p_employee uuid) returns int language plpgsql security definer set search_path = public as $$
declare e public.employees; n int := 0; k int;
begin
  select * into e from public.employees where id = p_employee; if e.id is null then return 0; end if;
  perform set_config('app.att_tidy', '1', true);
  delete from public.attendance a where a.employee_id = e.id and a.status is not null
    and a.breakfast_vendor_id is null and a.lunch_vendor_id is null and a.dinner_vendor_id is null
    and ((e.left_on is not null and a.work_date > e.left_on) or (e.join_date is not null and a.work_date < e.join_date));
  get diagnostics k = row_count; n := n + k;
  update public.attendance a set status = null where a.employee_id = e.id and a.status is not null
    and ((e.left_on is not null and a.work_date > e.left_on) or (e.join_date is not null and a.work_date < e.join_date));
  get diagnostics k = row_count; n := n + k;
  perform set_config('app.att_tidy', '', true);
  return n;
end $$;
revoke all on function public.attendance_tidy_duty(uuid) from public, anon, authenticated;

-- when the last working day or the joining date is set or moved (recording an exit sets the last working day)
create or replace function public.attendance_tidy_on_dates() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.attendance_tidy_duty(new.id);
  return new;
end $$;
drop trigger if exists attendance_tidy_on_dates_trg on public.employees;
create trigger attendance_tidy_on_dates_trg after update of left_on, join_date on public.employees for each row
  when ((new.left_on is not null and new.left_on is distinct from old.left_on) or (new.join_date is not null and new.join_date is distinct from old.join_date))
  execute function public.attendance_tidy_on_dates();

-- ---------- 4. the marks already there ----------
select public.attendance_tidy_duty(x.employee_id) from (
  select distinct a.employee_id from public.attendance a join public.employees e on e.id = a.employee_id
  where a.status is not null and ((e.left_on is not null and a.work_date > e.left_on) or (e.join_date is not null and a.work_date < e.join_date))) x;
