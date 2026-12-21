-- On-call people: onboarded, but on site only for visits. Run AFTER 2026-12-gate-pass.sql. Safe to run again.
--
-- Some people come to a site to fix a problem, stay a few days or weeks, go home and may be called back. Offboarding them each time would
-- complicate the client's compliance records; leaving them on the rolls as usual fills the attendance sheet with blank days and pays them wrongly.
--   · employees.engagement: 'regular' (everyone until now) or 'on_call'. An on-call person stays ONBOARDED, keeps their original joining date and is
--     never marked as having left.
--   · employee_visits: each stay on a site. arrived_on .. left_site_on is when they are on site (meals, accommodation); from_date .. to_date are the
--     working days (attendance and pay). A visit can be open (no last working day yet).
--   · their site posting (employees.project_id) follows the visits: the project while on site, nothing in between (visits_sync, also run by the day
--     check so a visit that starts or ends today takes effect by itself). Everything that goes by the posting therefore leaves them out between visits.
--   · the attendance sheet, its guard and the day check use the visit dates; payroll pays only the days marked present inside a visit (src/lib/payroll.ts).
--   · no leave is earned. A weekly off or holiday worked is paid as a normal day; the Admin can make it overtime (Payroll → Overtime), never comp-off.
--   · the pay for a visit can be handed over when it ends (visit_pay, with its proof): recorded on the visit, and the month's payroll deducts it.
-- Only Admin and Operations start, change and end visits.

alter table public.employees add column if not exists engagement text not null default 'regular';
alter table public.employees drop constraint if exists employees_engagement_chk;
alter table public.employees add constraint employees_engagement_chk check (engagement in ('regular', 'on_call'));

create table if not exists public.employee_visits (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid not null references public.projects(id),
  arrived_on date,                                    -- on site from (blank = the first working day)
  from_date date not null,                            -- first working day
  to_date date,                                       -- last working day (blank = still here)
  left_site_on date,                                  -- left the site on (blank = the last working day)
  note text not null default '',
  -- the pay handed over when the visit ended, for one payroll month (visit_pay)
  pay_month date, pay_amount numeric(12, 2), paid_on date, pay_mode text check (pay_mode in ('bank', 'upi', 'cash')), pay_ref text not null default '', pay_proof_path text,
  paid_by uuid, paid_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint employee_visits_dates_chk check ((arrived_on is null or arrived_on <= from_date) and (to_date is null or to_date >= from_date)
    and (left_site_on is null or (to_date is not null and left_site_on >= to_date)))
);
create index if not exists employee_visits_employee on public.employee_visits (employee_id, from_date);
create index if not exists employee_visits_project on public.employee_visits (project_id, from_date);
alter table public.employee_visits enable row level security;
drop policy if exists "office reads visits" on public.employee_visits;
create policy "office reads visits" on public.employee_visits for select to authenticated using (public.is_staff() or public.is_viewer());

create or replace function public.oc_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- on site that day (arrived, not yet left the site) / on duty that day (a working day of the visit)
create or replace function public.visit_on_site(p_employee uuid, p_project uuid, p_date date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.employee_visits v where v.employee_id = p_employee and v.project_id = p_project
    and coalesce(v.arrived_on, v.from_date) <= p_date and coalesce(v.left_site_on, v.to_date, 'infinity'::date) >= p_date) $$;
create or replace function public.visit_on_duty(p_employee uuid, p_project uuid, p_date date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.employee_visits v where v.employee_id = p_employee and v.project_id = p_project
    and v.from_date <= p_date and coalesce(v.to_date, 'infinity'::date) >= p_date) $$;

-- the posting of on-call people follows their visits: the project of the visit they are on site for today, else none
create or replace function public.visits_sync(p_employee uuid default null) returns int language plpgsql security definer set search_path = public as $$
declare n int; d date := public.oc_today();
begin
  with want as (
    select e.id, (select v.project_id from public.employee_visits v where v.employee_id = e.id
                   and coalesce(v.arrived_on, v.from_date) <= d and coalesce(v.left_site_on, v.to_date, 'infinity'::date) >= d order by v.from_date desc limit 1) pid
    from public.employees e where e.engagement = 'on_call' and (p_employee is null or e.id = p_employee))
  update public.employees e set project_id = w.pid, project = coalesce((select p.name from public.projects p where p.id = w.pid), e.project), updated_at = now()
    from want w where e.id = w.id and e.project_id is distinct from w.pid;
  get diagnostics n = row_count; return n;
end $$;
create or replace function public.visits_sync_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.visits_sync(coalesce(new.employee_id, old.employee_id)); return null; end $$;
drop trigger if exists employee_visits_sync on public.employee_visits;
create trigger employee_visits_sync after insert or update or delete on public.employee_visits for each row execute function public.visits_sync_trg();

-- nobody sets an on-call person's posting by hand (the Details form, a bulk "Assign project"): it is always what their visits say
create or replace function public.employees_oncall_posting() returns trigger language plpgsql security definer set search_path = public as $$
declare d date := public.oc_today(); pid uuid;
begin
  if new.engagement = 'on_call' then
    select v.project_id into pid from public.employee_visits v where v.employee_id = new.id
      and coalesce(v.arrived_on, v.from_date) <= d and coalesce(v.left_site_on, v.to_date, 'infinity'::date) >= d order by v.from_date desc limit 1;
    new.project_id := pid;
  end if;
  return new;
end $$;
drop trigger if exists employees_oncall_posting_trg on public.employees;
create trigger employees_oncall_posting_trg before update of project_id, engagement on public.employees for each row execute function public.employees_oncall_posting();
revoke all on function public.employees_oncall_posting() from public, anon, authenticated;

-- start a visit (p_visit null) or change one. Ending a visit is giving it its last working day.
create or replace function public.visit_save(p_visit uuid, p_employee uuid, p_project uuid, p_from date, p_arrived date default null, p_to date default null, p_left_site date default null, p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.employees; o public.employee_visits; vid uuid; d date := public.oc_today(); s_from date := coalesce(p_arrived, p_from); s_to date := coalesce(p_left_site, p_to); bad text;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can start or change a visit.'; end if;
  if p_visit is not null then select * into o from public.employee_visits where id = p_visit; if o.id is null then raise exception 'Visit not found.'; end if; p_employee := o.employee_id; end if;
  select * into e from public.employees where id = p_employee;
  if e.id is null or e.stage <> 'onboarded' or e.outcome = 'rejected' then raise exception 'Only an onboarded person can have visits.'; end if;
  if e.engagement <> 'on_call' then raise exception '% is not on call. Change them to On-call first.', e.full_name; end if;
  if p_project is null or not exists (select 1 from public.projects where id = p_project) then raise exception 'Choose the project.'; end if;
  if p_from is null then raise exception 'Enter the first working day.'; end if;
  if p_arrived is not null and p_arrived > p_from then raise exception 'They arrive on or before the first working day.'; end if;
  if p_to is not null and p_to < p_from then raise exception 'The last working day is on or after the first.'; end if;
  if p_left_site is not null and (p_to is null or p_left_site < p_to) then raise exception 'They leave the site on or after the last working day (enter that first).'; end if;
  if p_from > d + 60 then raise exception 'A visit can be planned at most 60 days ahead.'; end if;
  if p_to is not null and p_to > d + 60 then raise exception 'The last working day is too far ahead.'; end if;
  if o.id is not null and o.pay_amount is not null and (p_from, p_to, p_project) is distinct from (o.from_date, o.to_date, o.project_id) then
    raise exception 'This visit''s pay is already handed over. Remove that payment first to change its dates.'; end if;
  -- one visit at a time
  if exists (select 1 from public.employee_visits v where v.employee_id = p_employee and v.id is distinct from p_visit
     and coalesce(v.arrived_on, v.from_date) <= coalesce(s_to, 'infinity'::date) and coalesce(v.left_site_on, v.to_date, 'infinity'::date) >= s_from) then
    raise exception 'These dates overlap another visit of %. End that one first.', e.full_name; end if;
  -- what is already marked has to stay inside the visit
  if o.id is not null then
    select string_agg(to_char(a.work_date, 'DD Mon'), ', ' order by a.work_date) into bad from (select a.work_date from public.attendance a
      where a.employee_id = p_employee and a.project_id = o.project_id and a.work_date between coalesce(o.arrived_on, o.from_date) and coalesce(o.left_site_on, o.to_date, d + 60)
        and (p_project <> o.project_id or a.work_date < s_from or a.work_date > coalesce(s_to, 'infinity'::date)
             or (a.status is not null and (a.work_date < p_from or a.work_date > coalesce(p_to, 'infinity'::date)))) order by a.work_date limit 6) a;
    if bad is not null then raise exception 'Attendance or meals are already marked outside these dates (%). Clear those days first, or keep them inside the visit.', bad; end if;
    update public.employee_visits set project_id = p_project, arrived_on = p_arrived, from_date = p_from, to_date = p_to, left_site_on = p_left_site, note = left(btrim(coalesce(p_note, '')), 300), updated_at = now() where id = p_visit;
    return p_visit;
  end if;
  insert into public.employee_visits (employee_id, project_id, arrived_on, from_date, to_date, left_site_on, note) values (p_employee, p_project, p_arrived, p_from, p_to, p_left_site, left(btrim(coalesce(p_note, '')), 300)) returning id into vid;
  return vid;
end $$;

create or replace function public.visit_delete(p_visit uuid) returns void language plpgsql security definer set search_path = public as $$
declare o public.employee_visits;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can remove a visit.'; end if;
  select * into o from public.employee_visits where id = p_visit; if o.id is null then return; end if;
  if o.pay_amount is not null then raise exception 'This visit''s pay is already handed over. Remove that payment first.'; end if;
  if exists (select 1 from public.attendance a where a.employee_id = o.employee_id and a.project_id = o.project_id
     and a.work_date between coalesce(o.arrived_on, o.from_date) and coalesce(o.left_site_on, o.to_date, 'infinity'::date)) then
    raise exception 'Attendance or meals are marked in this visit. It cannot be removed; change its dates instead.'; end if;
  if (select count(*) from public.employee_visits where employee_id = o.employee_id) = 1 then raise exception 'This is their only visit. To stop treating them as on call, change them back to Regular.'; end if;
  delete from public.employee_visits where id = p_visit;
end $$;

-- Regular → On-call: the time so far becomes the first visit (first working day = the joining date, the arrival as recorded);
-- p_to: its last working day when they have already gone, blank while they are still on site
create or replace function public.oncall_convert(p_employee uuid, p_to date default null, p_left_site date default null) returns uuid language plpgsql security definer set search_path = public as $$
declare e public.employees; vid uuid; bad text;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can change someone to On-call.'; end if;
  select * into e from public.employees where id = p_employee;
  if e.id is null or e.stage <> 'onboarded' or e.outcome = 'rejected' then raise exception 'Only an onboarded person can be on call.'; end if;
  if e.engagement = 'on_call' then raise exception '% is already on call.', e.full_name; end if;
  if e.stationed_at = 'head_office' then raise exception 'Head-office people have no site posting, so they cannot be on call.'; end if;
  if e.join_date is null or e.project_id is null then raise exception 'They need a project and a joining date first.'; end if;
  if e.left_on is not null or exists (select 1 from public.employee_exits x where x.employee_id = e.id and x.status <> 'cancelled' and x.rehired_at is null) then
    raise exception '% has an exit on record. Cancel the exit first (or rehire them) to keep them on call instead.', e.full_name; end if;
  if p_to is not null and p_to < e.join_date then raise exception 'The last working day is on or after the joining date.'; end if;
  if p_to is not null and p_to > public.oc_today() then raise exception 'The last working day cannot be in the future. Leave it blank while they are still on site.'; end if;
  if p_left_site is not null and (p_to is null or p_left_site < p_to) then raise exception 'They leave the site on or after the last working day.'; end if;
  if p_to is not null then
    select string_agg(to_char(a.work_date, 'DD Mon'), ', ' order by a.work_date) into bad from (select a.work_date from public.attendance a
      where a.employee_id = e.id and (a.work_date > coalesce(p_left_site, p_to) or (a.status is not null and a.work_date > p_to)) order by a.work_date limit 6) a;
    if bad is not null then raise exception 'Attendance or meals are marked after that last working day (%). Clear those days first, or choose a later day.', bad; end if;
  end if;
  update public.employees set engagement = 'on_call', updated_at = now() where id = e.id;
  insert into public.employee_visits (employee_id, project_id, arrived_on, from_date, to_date, left_site_on, note) values (e.id, e.project_id, e.arrived_on, e.join_date, p_to, p_left_site, 'Their time before becoming on call') returning id into vid;
  return vid;
end $$;

-- On-call → Regular: only while on a visit, which becomes their posting again
create or replace function public.oncall_revert(p_employee uuid) returns void language plpgsql security definer set search_path = public as $$
declare e public.employees;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can change someone back to Regular.'; end if;
  select * into e from public.employees where id = p_employee;
  if e.id is null or e.engagement <> 'on_call' then raise exception 'They are not on call.'; end if;
  if e.project_id is null or not public.visit_on_duty(e.id, e.project_id, public.oc_today()) then raise exception 'They are not on a visit now. Start a visit first: a Regular person is on a site every day.'; end if;
  if (select count(*) from public.employee_visits where employee_id = e.id) > 1 then
    raise exception 'They have had more than one visit, so their attendance has gaps a Regular person cannot have. Keep them on call.'; end if;
  if exists (select 1 from public.employee_visits where employee_id = e.id and pay_amount is not null) then raise exception 'A visit payment is recorded. Remove it first.'; end if;
  update public.employees set engagement = 'regular', updated_at = now() where id = e.id;   -- first, so removing the visit does not clear their posting
  delete from public.employee_visits where employee_id = e.id;
end $$;

-- the pay for a visit handed over when it ends, for the days of one month; the month's payroll deducts it (src/lib/payroll.ts). One payment per visit.
create or replace function public.visit_pay(p_visit uuid, p_month date, p_amount numeric, p_paid_on date, p_mode text, p_ref text default '', p_proof text default null) returns void language plpgsql security definer set search_path = public as $$
declare o public.employee_visits; m date := date_trunc('month', p_month)::date;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can record a visit payment.'; end if;
  select * into o from public.employee_visits where id = p_visit; if o.id is null then raise exception 'Visit not found.'; end if;
  if o.to_date is null then raise exception 'End the visit first (enter its last working day).'; end if;
  if o.pay_amount is not null then raise exception 'A payment is already recorded on this visit. Remove it to record another.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount paid.'; end if;
  if p_paid_on is null or p_paid_on > public.oc_today() then raise exception 'Enter the day it was paid (not in the future).'; end if;
  if p_mode not in ('bank', 'upi', 'cash') then raise exception 'Choose how it was paid.'; end if;
  if m is null or m > date_trunc('month', o.to_date)::date or m < date_trunc('month', o.from_date)::date then raise exception 'The payment is for a month of this visit.'; end if;
  if p_proof is null or p_proof like '%..%' or p_proof not like o.employee_id::text || '/%' then raise exception 'Attach the proof of payment.'; end if;
  if exists (select 1 from public.payroll_runs r where r.project_id = o.project_id and r.pay_month = m and r.status = 'approved') then
    raise exception 'The % payroll is already approved: it pays them itself.', to_char(m, 'FMMonth YYYY'); end if;
  update public.employee_visits set pay_month = m, pay_amount = round(p_amount, 2), paid_on = p_paid_on, pay_mode = p_mode, pay_ref = left(btrim(coalesce(p_ref, '')), 120), pay_proof_path = p_proof,
    paid_by = auth.uid(), paid_at = now(), updated_at = now() where id = p_visit;
end $$;
create or replace function public.visit_pay_void(p_visit uuid) returns void language plpgsql security definer set search_path = public as $$
declare o public.employee_visits;
begin
  if not public.is_admin() then raise exception 'Only an Admin can remove a visit payment.'; end if;
  select * into o from public.employee_visits where id = p_visit; if o.id is null or o.pay_amount is null then return; end if;
  if exists (select 1 from public.payroll_runs r where r.project_id = o.project_id and r.pay_month = o.pay_month and r.status = 'approved') then
    raise exception 'The % payroll is approved and has already deducted it. Reopen the payroll first.', to_char(o.pay_month, 'FMMonth YYYY'); end if;
  update public.employee_visits set pay_month = null, pay_amount = null, paid_on = null, pay_mode = null, pay_ref = '', pay_proof_path = null, paid_by = null, paid_at = null, updated_at = now() where id = p_visit;
end $$;

revoke all on function public.visits_sync(uuid), public.visits_sync_trg() from public, anon, authenticated;
grant execute on function public.visits_sync(uuid) to service_role;
revoke all on function public.visit_on_site(uuid, uuid, date), public.visit_on_duty(uuid, uuid, date), public.visit_save(uuid, uuid, uuid, date, date, date, date, text), public.visit_delete(uuid),
  public.oncall_convert(uuid, date, date), public.oncall_revert(uuid), public.visit_pay(uuid, date, numeric, date, text, text, text), public.visit_pay_void(uuid) from public, anon;
grant execute on function public.visit_on_site(uuid, uuid, date), public.visit_on_duty(uuid, uuid, date), public.visit_save(uuid, uuid, uuid, date, date, date, date, text), public.visit_delete(uuid),
  public.oncall_convert(uuid, date, date), public.oncall_revert(uuid), public.visit_pay(uuid, date, numeric, date, text, text, text), public.visit_pay_void(uuid) to authenticated;

-- ---------- the attendance sheet, its guard and the day check: an on-call person is there only during a visit ----------
drop function if exists public.attendance_roster(uuid, date, date);
create or replace function public.attendance_roster(p_project uuid, p_from date, p_to date)
returns table (employee_id uuid, emp_no text, full_name text, designation text, week_off text, join_date date, duty_to date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_attend(p_project) then raise exception 'Not allowed'; end if;
  return query
    select e.id, e.emp_no, e.full_name, e.designation, e.week_off,
           case when e.engagement = 'on_call' then coalesce(ov.first_from, e.join_date) else e.join_date end,
           case when e.engagement = 'on_call' then ov.last_to else e.left_on end
    from public.employees e
    -- on-call: the visits to this project that touch the window (the sheet shows meals from arriving to leaving the site, work between the working days)
    left join lateral (select min(v.from_date) first_from, case when bool_or(v.to_date is null) then null else max(v.to_date) end last_to, count(*) n
      from public.employee_visits v where v.employee_id = e.id and v.project_id = p_project
        and coalesce(v.arrived_on, v.from_date) <= p_to and coalesce(v.left_site_on, v.to_date, 'infinity'::date) >= p_from) ov on true
    left join lateral (select x.left_site_on from public.employee_exits x where x.employee_id = e.id and x.status <> 'cancelled' and x.rehired_at is null order by x.created_at desc limit 1) xs on true
    where e.stage = 'onboarded'
      and ((e.engagement = 'on_call' and e.outcome <> 'rejected' and ov.n > 0)
       or (e.engagement <> 'on_call' and e.project_id = p_project and e.outcome <> 'rejected' and e.join_date is not null and coalesce(e.arrived_on, e.join_date) <= p_to
            and (e.left_on is null or coalesce(greatest(xs.left_site_on, e.left_on), e.left_on) >= p_from))
       or e.id in (select a.employee_id from public.attendance a where a.project_id = p_project and a.work_date between p_from and p_to))
    order by e.full_name;
end $$;
grant execute on function public.attendance_roster(uuid, date, date) to authenticated;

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
     and exists (select 1 from public.employees e where e.id = new.employee_id and e.engagement <> 'on_call' and ((e.join_date is not null and new.work_date < e.join_date) or (e.left_on is not null and new.work_date > e.left_on))) then
    raise exception 'Not on duty on % (before joining or after the last working day): only meals can be recorded.', to_char(new.work_date, 'DD Mon');
  end if;
  -- on-call people (2026-12-on-call.sql) are on the sheet only during a visit: meals from arriving to leaving the site, a work status on its working days
  if tg_op in ('INSERT','UPDATE') and exists (select 1 from public.employees e where e.id = new.employee_id and e.engagement = 'on_call') then
    if (tg_op = 'INSERT' or (new.project_id, new.work_date) is distinct from (old.project_id, old.work_date)) and not public.visit_on_site(new.employee_id, new.project_id, new.work_date) then
      raise exception 'They are on call and not on a visit to this site on %. Start a visit on their employee page first.', to_char(new.work_date, 'DD Mon');
    end if;
    if new.status is not null and (tg_op = 'INSERT' or new.status is distinct from old.status) and not public.visit_on_duty(new.employee_id, new.project_id, new.work_date) then
      raise exception 'Not on duty on % (outside the working days of their visit): only meals can be recorded.', to_char(new.work_date, 'DD Mon');
    end if;
  end if;
  -- a holiday (2026-12-holidays.sql) is a paid day: it is not marked absent; Present / Half-day only for those who worked
  if tg_op in ('INSERT','UPDATE') and new.status = 'absent' and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and public.holiday_on(new.project_id, new.work_date) is not null then
    raise exception 'It is a holiday on % (%): leave it as H, or mark Present or Half-day if they worked.', to_char(new.work_date, 'DD Mon'), public.holiday_on(new.project_id, new.work_date);
  end if;
  if tg_op in ('INSERT','UPDATE') and r <> 'admin' and not exists (select 1 from public.employees e where e.id = new.employee_id and (e.project_id = new.project_id or (e.engagement = 'on_call' and public.visit_on_site(e.id, new.project_id, new.work_date)))) then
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
    where ((e.project_id = p_project and e.outcome <> 'rejected' and e.join_date is not null and e.join_date <= p_date and (e.left_on is null or e.left_on >= p_date))
       or e.id in (select x.employee_id from public.attendance x where x.project_id = p_project and x.work_date = p_date))
      and (e.engagement <> 'on_call' or public.visit_on_duty(e.id, p_project, p_date))   -- on-call: expected only on the working days of a visit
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

-- ---------- no leave for on-call people ----------
create or replace function public.leave_eligible_on(p_employee uuid, p_date date) returns boolean language sql stable security definer set search_path = public as $$
  select (select e.engagement from public.employees e where e.id = p_employee) is distinct from 'on_call' and (coalesce((select daily_wage from public.leave_policy where id = 1), false) or coalesce(
    (select h.salary ->> 'basis' from public.salary_history h where h.employee_id = p_employee and h.superseded_at is null and h.effective_from <= p_date order by h.effective_from desc, h.created_at desc limit 1),
    (select h.salary ->> 'basis' from public.salary_history h where h.employee_id = p_employee and h.superseded_at is null order by h.effective_from, h.created_at limit 1),
    (select e.salary ->> 'basis' from public.employees e where e.id = p_employee), 'monthly') <> 'daily') $$;

-- ---------- overtime: a weekly off worked is decided as before; for an on-call person so is a holiday worked (never comp-off) ----------
create or replace function public.offday_list(p_project uuid, p_from date, p_to date)
returns table (employee_id uuid, full_name text, emp_no text, basis text, work_date date, status text, decision text, note text, decided_at timestamptz, compoff_allowed boolean, locked boolean)
language sql stable security definer set search_path = public as $$
  select a.employee_id, e.full_name, e.emp_no, coalesce(e.salary ->> 'basis', 'monthly'), a.work_date, a.status, w.decision, coalesce(w.note, ''), w.decided_at,
    e.engagement <> 'on_call' and a.work_date >= (select compoff_from from public.ot_policy where id = 1),
    exists (select 1 from public.payroll_runs r where r.project_id = a.project_id and r.pay_month = date_trunc('month', a.work_date)::date and r.status = 'approved')
  from public.attendance a join public.employees e on e.id = a.employee_id
  left join public.offday_work w on w.employee_id = a.employee_id and w.work_date = a.work_date
  where (public.is_staff() or public.is_viewer()) and a.project_id = p_project and a.work_date between p_from and p_to
    and a.status in ('present', 'half')
    and ((e.week_off is not null and to_char(a.work_date, 'FMDay') = e.week_off) or (e.engagement = 'on_call' and public.holiday_on(a.project_id, a.work_date) is not null))
  order by a.work_date, e.full_name $$;

create or replace function public.offday_decide(p_employee uuid, p_date date, p_decision text, p_note text default '') returns void language plpgsql security definer set search_path = public as $$
declare pid uuid; wo text; oc boolean;
begin
  if not public.is_admin() then raise exception 'Only an Admin can decide on work on the weekly off.'; end if;
  select a.project_id, e.week_off, e.engagement = 'on_call' into pid, wo, oc from public.attendance a join public.employees e on e.id = a.employee_id
   where a.employee_id = p_employee and a.work_date = p_date and a.status in ('present', 'half');
  if pid is null then raise exception 'They are not marked present that day.'; end if;
  if wo is distinct from to_char(p_date, 'FMDay') and not (oc and public.holiday_on(pid, p_date) is not null) then raise exception 'That day is not their weekly off.'; end if;
  if oc and p_decision = 'compoff' then raise exception 'On-call people do not get comp-off. Choose OT or nothing extra.'; end if;
  if exists (select 1 from public.payroll_runs r where r.project_id = pid and r.pay_month = date_trunc('month', p_date)::date and r.status = 'approved') then
    raise exception 'The % payroll is approved. Reopen it first.', to_char(p_date, 'FMMonth YYYY'); end if;
  if p_decision is null then delete from public.offday_work where employee_id = p_employee and work_date = p_date; return; end if;
  if p_decision not in ('ot', 'compoff', 'none') then raise exception 'Choose OT, comp-off or nothing extra.'; end if;
  if p_decision = 'compoff' and p_date < (select compoff_from from public.ot_policy where id = 1) then
    raise exception 'Comp-off starts on %. Choose OT or nothing extra.', to_char((select compoff_from from public.ot_policy where id = 1), 'DD Mon YYYY'); end if;
  insert into public.offday_work (employee_id, work_date, decision, note) values (p_employee, p_date, p_decision, btrim(coalesce(p_note, '')))
    on conflict (employee_id, work_date) do update set decision = excluded.decision, note = excluded.note, decided_by = auth.uid(), decided_at = now();
end $$;

notify pgrst, 'reload schema';
