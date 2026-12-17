-- Overtime, step 1: the settings, and work on a holiday or on the weekly off. Run AFTER 2026-12-leave-start.sql. Safe to run again.
--
-- The rules (agreed 2026-12-17; the numbers live in ot_policy and the Admin can change them on Payroll → Overtime settings):
--   * worked on a holiday: paid 2× in total for that day, automatically (salaried: one extra day; daily wage: twice the daily rate)
--   * worked on the weekly off (Sunday): the Admin decides each one: a comp-off (from 1 Jan 2027, used within 30 days; step 3), or OT pay
--     (2× in total, like a holiday), or nothing extra. Until decided, nothing extra is paid. December 2026 offers OT or nothing.
--   * a day's rate: salaried monthly gross ÷ 30, daily wage their daily rate; an hour is the day ÷ 8 (extended hours, step 2)
-- The pay itself is worked out by payroll (src/lib/payroll.ts) from these settings and decisions. A month whose payroll is approved is not changed.

create table if not exists public.ot_policy (
  id int primary key default 1 check (id = 1),
  holiday_pay boolean not null default true,                  -- pay extra for work on a holiday
  multiplier numeric(4,2) not null default 2 check (multiplier >= 1 and multiplier <= 4),   -- total pay for a day (or hour) of overtime, in day rates
  day_divisor numeric(4,1) not null default 30 check (day_divisor between 20 and 31),     -- salaried: monthly gross ÷ this = a day
  hour_divisor numeric(4,1) not null default 8 check (hour_divisor between 6 and 12),     -- a day ÷ this = an hour
  compoff_from date not null default '2027-01-01',
  compoff_days int not null default 30 check (compoff_days between 1 and 365),
  updated_by uuid, updated_at timestamptz
);
insert into public.ot_policy (id) values (1) on conflict (id) do nothing;
alter table public.ot_policy enable row level security;
drop policy if exists "read ot policy" on public.ot_policy;
create policy "read ot policy" on public.ot_policy for select to authenticated using (true);

create table if not exists public.offday_work (                  -- the Admin's decision on one day worked on the weekly off
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  decision text not null check (decision in ('ot', 'compoff', 'none')),
  note text not null default '',
  decided_by uuid default auth.uid(), decided_at timestamptz not null default now(),
  primary key (employee_id, work_date)
);
alter table public.offday_work enable row level security;
drop policy if exists "read offday work" on public.offday_work;
create policy "read offday work" on public.offday_work for select to authenticated using (public.is_staff() or public.is_viewer());

-- days worked on the weekly off on a project in a window, with the decision (null: not decided yet)
create or replace function public.offday_list(p_project uuid, p_from date, p_to date)
returns table (employee_id uuid, full_name text, emp_no text, basis text, work_date date, status text, decision text, note text, decided_at timestamptz, compoff_allowed boolean, locked boolean)
language sql stable security definer set search_path = public as $$
  select a.employee_id, e.full_name, e.emp_no, coalesce(e.salary ->> 'basis', 'monthly'), a.work_date, a.status, w.decision, coalesce(w.note, ''), w.decided_at,
    a.work_date >= (select compoff_from from public.ot_policy where id = 1),
    exists (select 1 from public.payroll_runs r where r.project_id = a.project_id and r.pay_month = date_trunc('month', a.work_date)::date and r.status = 'approved')
  from public.attendance a join public.employees e on e.id = a.employee_id
  left join public.offday_work w on w.employee_id = a.employee_id and w.work_date = a.work_date
  where (public.is_staff() or public.is_viewer()) and a.project_id = p_project and a.work_date between p_from and p_to
    and a.status in ('present', 'half') and e.week_off is not null and to_char(a.work_date, 'FMDay') = e.week_off
  order by a.work_date, e.full_name $$;

-- the Admin's decision: 'ot' (OT pay), 'compoff' (from compoff_from), 'none' (nothing extra), or null (undecided again)
create or replace function public.offday_decide(p_employee uuid, p_date date, p_decision text, p_note text default '') returns void language plpgsql security definer set search_path = public as $$
declare pid uuid; wo text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can decide on work on the weekly off.'; end if;
  select a.project_id, e.week_off into pid, wo from public.attendance a join public.employees e on e.id = a.employee_id
   where a.employee_id = p_employee and a.work_date = p_date and a.status in ('present', 'half');
  if pid is null then raise exception 'They are not marked present that day.'; end if;
  if wo is distinct from to_char(p_date, 'FMDay') then raise exception 'That day is not their weekly off.'; end if;
  if exists (select 1 from public.payroll_runs r where r.project_id = pid and r.pay_month = date_trunc('month', p_date)::date and r.status = 'approved') then
    raise exception 'The % payroll is approved. Reopen it first.', to_char(p_date, 'FMMonth YYYY'); end if;
  if p_decision is null then delete from public.offday_work where employee_id = p_employee and work_date = p_date; return; end if;
  if p_decision not in ('ot', 'compoff', 'none') then raise exception 'Choose OT, comp-off or nothing extra.'; end if;
  if p_decision = 'compoff' and p_date < (select compoff_from from public.ot_policy where id = 1) then
    raise exception 'Comp-off starts on %. Choose OT or nothing extra.', to_char((select compoff_from from public.ot_policy where id = 1), 'DD Mon YYYY'); end if;
  insert into public.offday_work (employee_id, work_date, decision, note) values (p_employee, p_date, p_decision, btrim(coalesce(p_note, '')))
    on conflict (employee_id, work_date) do update set decision = excluded.decision, note = excluded.note, decided_by = auth.uid(), decided_at = now();
end $$;

revoke all on function public.offday_list(uuid, date, date), public.offday_decide(uuid, date, text, text) from public, anon;
grant execute on function public.offday_list(uuid, date, date), public.offday_decide(uuid, date, text, text) to authenticated;

-- ======================================================================================================================================
-- Overtime, step 2: extended hours. Supervisors do not track hours: a Site Engineer or an Admin declares "extended hours" for a project and day
-- (e.g. +3 h, 9 → 12 h, with the reason), for everyone present or for chosen people. A Site Engineer's declaration waits for an Admin's approval;
-- an Admin's is approved at once. Only people marked present that day get it; the site can take someone off it ("left at the normal time").
-- Paid as hours × (day rate ÷ ot_policy.hour_divisor) × ot_policy.multiplier, once approved.
-- ======================================================================================================================================
alter table public.ot_policy add column if not exists max_hours_day numeric(3,1) not null default 3 check (max_hours_day between 0.5 and 6);
alter table public.ot_policy add column if not exists quarter_cap numeric(6,1) not null default 125 check (quarter_cap > 0);   -- overtime hours in a quarter: a warning above it

create table if not exists public.ot_declarations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  hours numeric(3,1) not null check (hours > 0 and hours * 2 = round(hours * 2)),
  reason text not null check (length(btrim(reason)) >= 3),
  employee_ids uuid[],                                             -- null: everyone marked present that day
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  declared_by uuid default auth.uid(), declared_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decide_note text not null default ''
);
create index if not exists ot_declarations_day on public.ot_declarations (project_id, work_date);
create table if not exists public.ot_removed (                    -- taken off a declaration by the site (left at the normal time)
  declaration_id uuid not null references public.ot_declarations(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  removed_by uuid default auth.uid(), removed_at timestamptz not null default now(),
  primary key (declaration_id, employee_id)
);
alter table public.ot_declarations enable row level security;
alter table public.ot_removed enable row level security;
drop policy if exists "read ot declarations" on public.ot_declarations;
create policy "read ot declarations" on public.ot_declarations for select to authenticated using (public.is_staff() or public.is_viewer() or public.can_attend(project_id));
drop policy if exists "read ot removed" on public.ot_removed;
create policy "read ot removed" on public.ot_removed for select to authenticated using (exists (select 1 from public.ot_declarations d where d.id = declaration_id and (public.is_staff() or public.is_viewer() or public.can_attend(d.project_id))));

create or replace function public.ot_month_locked(p_project uuid, p_date date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payroll_runs r where r.project_id = p_project and r.pay_month = date_trunc('month', p_date)::date and r.status = 'approved') $$;

create or replace function public.ot_declare(p_project uuid, p_date date, p_hours numeric, p_reason text, p_employees uuid[] default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare r text := public.app_role(); pol public.ot_policy; nid uuid; pname text; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if r is distinct from 'admin' and r is distinct from 'site_engineer' then raise exception 'Only a Site Engineer or an Admin can declare extended hours.'; end if;
  if r = 'site_engineer' and not exists (select 1 from public.user_projects where user_id = auth.uid() and project_id = p_project) then raise exception 'You are not assigned to this project.'; end if;
  select * into pol from public.ot_policy where id = 1;
  if p_date is null or p_date > today + 7 then raise exception 'Choose a day up to a week ahead.'; end if;
  if p_hours is null or p_hours <= 0 or p_hours * 2 <> round(p_hours * 2) or p_hours > pol.max_hours_day then raise exception 'Extended hours are 0.5 to % hours (in half hours).', pol.max_hours_day; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason (e.g. pipe erection deadline).'; end if;
  if public.ot_month_locked(p_project, p_date) then raise exception 'The % payroll is approved for this project.', to_char(p_date, 'FMMonth YYYY'); end if;
  if p_employees is not null and cardinality(p_employees) = 0 then raise exception 'Choose at least one person, or everyone.'; end if;
  insert into public.ot_declarations (project_id, work_date, hours, reason, employee_ids, status, decided_by, decided_at)
    values (p_project, p_date, p_hours, btrim(p_reason), p_employees, case when r = 'admin' then 'approved' else 'pending' end,
            case when r = 'admin' then auth.uid() end, case when r = 'admin' then now() end) returning id into nid;
  if r <> 'admin' then
    select name into pname from public.projects where id = p_project;
    perform public.notify(array(select public.notif_audience('admins')), 'payroll', 'Extended hours to approve: ' || pname || ', ' || to_char(p_date, 'DD Mon'),
      '+' || p_hours || ' h for ' || case when p_employees is null then 'everyone present' else cardinality(p_employees) || ' people' end || ': ' || btrim(p_reason), '/payroll?tab=overtime', p_project, 'otdecl:' || nid);
  end if;
  return nid;
end $$;

create or replace function public.ot_decide(p_id uuid, p_approve boolean, p_note text default '') returns void language plpgsql security definer set search_path = public as $$
declare d public.ot_declarations;
begin
  if not public.is_admin() then raise exception 'Only an Admin can approve extended hours.'; end if;
  select * into d from public.ot_declarations where id = p_id for update; if not found then raise exception 'Not found.'; end if;
  if d.status <> 'pending' then raise exception 'This is already %.', d.status; end if;
  if public.ot_month_locked(d.project_id, d.work_date) then raise exception 'The payroll for that month is approved.'; end if;
  if not p_approve and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Say why it is not approved.'; end if;
  update public.ot_declarations set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decide_note = btrim(coalesce(p_note, '')) where id = p_id;
  if d.declared_by is not null then
    perform public.notify(array[d.declared_by], 'payroll', 'Extended hours ' || case when p_approve then 'approved' else 'not approved' end || ': ' || to_char(d.work_date, 'DD Mon'),
      '+' || d.hours || ' h · ' || d.reason || case when p_approve then '' else ' · ' || btrim(p_note) end, '/attendance?p=' || d.project_id || '&d=' || d.work_date, d.project_id, 'otdec:' || p_id);
  end if;
end $$;

create or replace function public.ot_cancel(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare d public.ot_declarations;
begin
  select * into d from public.ot_declarations where id = p_id for update; if not found then raise exception 'Not found.'; end if;
  if not (public.is_admin() or (d.declared_by = auth.uid() and d.status = 'pending')) then raise exception 'Only an Admin (or whoever declared it, before approval) can cancel it.'; end if;
  if d.status in ('cancelled', 'rejected') then return; end if;
  if public.ot_month_locked(d.project_id, d.work_date) then raise exception 'The payroll for that month is approved.'; end if;
  update public.ot_declarations set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

-- take a person off a declaration (left at the normal time), or put them back; the site (Supervisor, Site Engineer) or an Admin
create or replace function public.ot_remove_person(p_id uuid, p_employee uuid, p_removed boolean) returns void language plpgsql security definer set search_path = public as $$
declare d public.ot_declarations;
begin
  select * into d from public.ot_declarations where id = p_id; if not found then raise exception 'Not found.'; end if;
  if not (public.is_admin() or (public.app_role() in ('supervisor', 'site_engineer', 'attendance') and exists (select 1 from public.user_projects where user_id = auth.uid() and project_id = d.project_id))) then
    raise exception 'Only the site or an Admin can change this.'; end if;
  if public.ot_month_locked(d.project_id, d.work_date) then raise exception 'The payroll for that month is approved.'; end if;
  if p_removed then insert into public.ot_removed (declaration_id, employee_id) values (p_id, p_employee) on conflict do nothing;
  else if not public.is_admin() and public.app_role() not in ('site_engineer') then raise exception 'Only a Site Engineer or an Admin can put someone back.'; end if;
       delete from public.ot_removed where declaration_id = p_id and employee_id = p_employee; end if;
end $$;

-- the extended hours of each person and day: from the live declarations, only people marked present that day (not a half-day), not taken off
create or replace function public.ot_hours(p_employees uuid[], p_from date, p_to date)
returns table (employee_id uuid, work_date date, hours numeric, status text, declaration_id uuid)
language sql stable security definer set search_path = public as $$
  select a.employee_id, d.work_date, d.hours, d.status, d.id
  from public.ot_declarations d
  join public.attendance a on a.project_id = d.project_id and a.work_date = d.work_date and a.status = 'present'
  where d.status in ('pending', 'approved') and d.work_date between p_from and p_to and a.employee_id = any(p_employees)
    and (d.employee_ids is null or a.employee_id = any(d.employee_ids))
    and not exists (select 1 from public.ot_removed x where x.declaration_id = d.id and x.employee_id = a.employee_id)
    and (public.is_staff() or public.is_viewer() or public.can_attend(d.project_id)) $$;

revoke all on function public.ot_month_locked(uuid, date) from public, anon, authenticated;
revoke all on function public.ot_declare(uuid, date, numeric, text, uuid[]), public.ot_decide(uuid, boolean, text), public.ot_cancel(uuid), public.ot_remove_person(uuid, uuid, boolean), public.ot_hours(uuid[], date, date) from public, anon;
grant execute on function public.ot_declare(uuid, date, numeric, text, uuid[]), public.ot_decide(uuid, boolean, text), public.ot_cancel(uuid), public.ot_remove_person(uuid, uuid, boolean), public.ot_hours(uuid[], date, date) to authenticated;

-- the Admin changes the settings (Payroll → Overtime); they apply to months not approved yet
drop function if exists public.ot_policy_set(boolean, numeric, numeric, numeric, date, int);
create or replace function public.ot_policy_set(p_holiday_pay boolean, p_multiplier numeric, p_day_divisor numeric, p_hour_divisor numeric, p_compoff_from date, p_compoff_days int,
  p_max_hours_day numeric default null, p_quarter_cap numeric default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change the overtime settings.'; end if;
  update public.ot_policy set holiday_pay = coalesce(p_holiday_pay, holiday_pay), multiplier = coalesce(p_multiplier, multiplier), day_divisor = coalesce(p_day_divisor, day_divisor),
    hour_divisor = coalesce(p_hour_divisor, hour_divisor), compoff_from = coalesce(p_compoff_from, compoff_from), compoff_days = coalesce(p_compoff_days, compoff_days),
    max_hours_day = coalesce(p_max_hours_day, max_hours_day), quarter_cap = coalesce(p_quarter_cap, quarter_cap), updated_by = auth.uid(), updated_at = now() where id = 1;
end $$;
revoke all on function public.ot_policy_set(boolean, numeric, numeric, numeric, date, int, numeric, numeric) from public, anon;
grant execute on function public.ot_policy_set(boolean, numeric, numeric, numeric, date, int, numeric, numeric) to authenticated;
