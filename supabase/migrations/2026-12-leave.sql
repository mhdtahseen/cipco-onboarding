-- Leave (L). Run AFTER 2026-12-holidays.sql. Safe to run again.
--
-- The rules (agreed 2026-12-17; the numbers live in leave_policy):
--   * from 1 Dec 2026, everyone starting at 0; salaried staff only (site and head office): daily-wage workers earn no leave (leave_policy.daily_wage)
--   * 1.5 days credited at the start of each month, usable that month. Joining month by the joining day: 1–5 → 1.5, 6–20 → 1, after the 20th → 0.5.
--     The exit month by the last working day: 1–10 → 0.5, 11–25 → 1, after the 25th → 1.5 (the smaller of the two if someone joins and leaves in one month)
--   * an absence is covered by leave automatically, in date order, half a day at a time: with 1.5 left and two absences the first is L, the second ½L + ½ LOP;
--     the absent half of a half-day is covered by 0.5. With nothing left an absence is LOP. An Admin can mark one absence "LOP, keep balance" (leave_keep)
--   * on 1 January anything above 30 days lapses; the Admin can adjust a balance up or down with a reason (leave_adjustments)
--   * unused leave is paid in the full and final settlement (step 3)
-- Attendance stays as marked ("absent"); L is worked out from it (leave_run). When a month's payroll is approved, that month's leave is frozen
-- (leave_months), so a later change to attendance never moves leave that was already paid; reopening that payroll unfreezes it.

create table if not exists public.leave_policy (
  id int primary key default 1 check (id = 1),
  start_date date not null default '2026-12-01',
  monthly numeric(4,1) not null default 1.5,
  carry_cap numeric(5,1) not null default 30,
  daily_wage boolean not null default false          -- daily-wage workers earn leave too (off)
);
insert into public.leave_policy (id) values (1) on conflict (id) do nothing;
alter table public.leave_policy enable row level security;
drop policy if exists "read leave policy" on public.leave_policy;
create policy "read leave policy" on public.leave_policy for select to authenticated using (true);

create table if not exists public.leave_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  on_date date not null,
  days numeric(5,1) not null check (days <> 0 and days * 2 = round(days * 2)),   -- half days only
  reason text not null check (length(btrim(reason)) >= 3),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  voided_at timestamptz, voided_by uuid
);
create index if not exists leave_adjustments_emp on public.leave_adjustments (employee_id, on_date);

create table if not exists public.leave_keep (                      -- this absence is LOP and does not use leave
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  reason text not null check (length(btrim(reason)) >= 3),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  primary key (employee_id, work_date)
);

create table if not exists public.leave_months (                    -- a month frozen when its payroll was approved
  employee_id uuid not null references public.employees(id) on delete cascade,
  month date not null,
  run_id uuid,
  opening numeric(6,1) not null, credit numeric(6,1) not null, lapsed numeric(6,1) not null, adjusted numeric(6,1) not null,
  used numeric(6,1) not null, lop numeric(6,1) not null, closing numeric(6,1) not null,
  days jsonb not null default '{}',                                -- { "YYYY-MM-DD": { "used": 1, "lop": 0 } }
  frozen_at timestamptz not null default now(),
  primary key (employee_id, month)
);
create index if not exists leave_months_run on public.leave_months (run_id);

alter table public.leave_adjustments enable row level security;
alter table public.leave_keep enable row level security;
alter table public.leave_months enable row level security;
drop policy if exists "staff read leave adjustments" on public.leave_adjustments;
create policy "staff read leave adjustments" on public.leave_adjustments for select to authenticated using (public.is_staff() or public.is_viewer());
drop policy if exists "staff read leave keep" on public.leave_keep;
create policy "staff read leave keep" on public.leave_keep for select to authenticated using (public.is_staff() or public.is_viewer());
drop policy if exists "staff read leave months" on public.leave_months;
create policy "staff read leave months" on public.leave_months for select to authenticated using (public.is_staff() or public.is_viewer());

-- does this person earn and use leave on this day? (salaried, or daily wage when the policy says so). Mirrors payroll.ts cfgOn: the latest live
-- revision on or before the day, else the earliest revision, else the salary on the record.
create or replace function public.leave_eligible_on(p_employee uuid, p_date date) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select daily_wage from public.leave_policy where id = 1), false) or coalesce(
    (select h.salary ->> 'basis' from public.salary_history h where h.employee_id = p_employee and h.superseded_at is null and h.effective_from <= p_date order by h.effective_from desc, h.created_at desc limit 1),
    (select h.salary ->> 'basis' from public.salary_history h where h.employee_id = p_employee and h.superseded_at is null order by h.effective_from, h.created_at limit 1),
    (select e.salary ->> 'basis' from public.employees e where e.id = p_employee), 'monthly') <> 'daily' $$;

-- the leave of one person up to a day, as events in order:
--   open (balance at the month start) · lapse · credit · adjust · used (an absence covered, days = 0.5 or 1) · lop (the part not covered) · close (month end)
-- `balance` is the balance after each event. Frozen months are read from leave_months.
create or replace function public.leave_run(p_employee uuid, p_upto date)
returns table (on_date date, kind text, days numeric, balance numeric, note text)
language plpgsql stable security definer set search_path = public as $$
declare pol public.leave_policy; e public.employees; m date; mend date; stop date; bal numeric := 0; cr numeric; ex numeric; fr public.leave_months; rec record;
  elig boolean; need numeric; cov numeric; k text; v jsonb;
begin
  select * into pol from public.leave_policy where id = 1; if not found then return; end if;
  select * into e from public.employees where id = p_employee; if not found or e.join_date is null then return; end if;
  stop := least(p_upto, coalesce(e.left_on, p_upto)); m := date_trunc('month', greatest(pol.start_date, e.join_date))::date;
  while m <= stop loop
    mend := (m + interval '1 month - 1 day')::date;
    select * into fr from public.leave_months lm where lm.employee_id = p_employee and lm.month = m;
    if found then                                                   -- frozen with the approved payroll
      on_date := m; kind := 'open'; days := null; balance := fr.opening; note := 'frozen'; return next;
      if fr.lapsed > 0 then on_date := m; kind := 'lapse'; days := -fr.lapsed; balance := fr.opening - fr.lapsed; note := 'above ' || pol.carry_cap || ' days at the year end'; return next; end if;
      if fr.credit > 0 then on_date := m; kind := 'credit'; days := fr.credit; balance := fr.opening - fr.lapsed + fr.credit; note := null; return next; end if;
      if fr.adjusted <> 0 then on_date := m; kind := 'adjust'; days := fr.adjusted; balance := null; note := 'adjustments this month'; return next; end if;
      for k, v in select * from jsonb_each(fr.days) order by 1 loop
        if (v ->> 'used')::numeric > 0 then on_date := k::date; kind := 'used'; days := -(v ->> 'used')::numeric; balance := null; note := null; return next; end if;
        if (v ->> 'lop')::numeric > 0 then on_date := k::date; kind := 'lop'; days := (v ->> 'lop')::numeric; balance := null; note := case when v ? 'kept' then 'LOP, balance kept' end; return next; end if;
      end loop;
      bal := fr.closing; on_date := least(mend, stop); kind := 'close'; days := null; balance := bal; note := 'frozen'; return next;
      m := (m + interval '1 month')::date; continue;
    end if;
    on_date := m; kind := 'open'; days := null; balance := bal; note := null; return next;
    -- the year end: what is above the cap lapses on 1 January
    if extract(month from m) = 1 and m > date_trunc('month', greatest(pol.start_date, e.join_date)) and bal > pol.carry_cap then
      on_date := m; kind := 'lapse'; days := -(bal - pol.carry_cap); bal := pol.carry_cap; balance := bal; note := 'above ' || pol.carry_cap || ' days at the year end'; return next;
    end if;
    -- the month's credit, at the start of the month (or the joining day), usable straight away
    elig := public.leave_eligible_on(p_employee, greatest(m, e.join_date));
    if elig then
      cr := pol.monthly;
      if date_trunc('month', e.join_date) = m then cr := case when extract(day from e.join_date) <= 5 then 1.5 when extract(day from e.join_date) <= 20 then 1 else 0.5 end * pol.monthly / 1.5; end if;
      if e.left_on is not null and date_trunc('month', e.left_on) = m then
        ex := case when extract(day from e.left_on) <= 10 then 0.5 when extract(day from e.left_on) <= 25 then 1 else 1.5 end * pol.monthly / 1.5; cr := least(cr, ex);
      end if;
      cr := floor(cr * 2) / 2;
      if cr > 0 then bal := bal + cr; on_date := greatest(m, e.join_date); kind := 'credit'; days := cr; balance := bal; note := null; return next; end if;
    end if;
    -- the month's adjustments and absences, in date order (an adjustment first on the same day)
    for rec in
      select a.on_date d, 0 o, 'adjust'::text t, a.days n, a.reason r from public.leave_adjustments a where a.employee_id = p_employee and a.voided_at is null and a.on_date between m and least(mend, stop)
      union all
      select t.work_date, 1, t.status, case t.status when 'absent' then 1 else 0.5 end, null from public.attendance t
       where t.employee_id = p_employee and t.status in ('absent', 'half') and t.work_date between greatest(m, e.join_date) and least(mend, stop)
         and public.holiday_on(t.project_id, t.work_date) is null   -- a half-day worked on a holiday: the other half is the holiday, not leave
      order by 1, 2
    loop
      if rec.t = 'adjust' then bal := bal + rec.n; on_date := rec.d; kind := 'adjust'; days := rec.n; balance := bal; note := rec.r; return next; continue; end if;
      need := rec.n;
      if not public.leave_eligible_on(p_employee, rec.d) then continue; end if;   -- no leave for this pay basis: payroll treats it as it always has
      if exists (select 1 from public.leave_keep lk where lk.employee_id = p_employee and lk.work_date = rec.d) then
        on_date := rec.d; kind := 'lop'; days := need; balance := bal; note := 'LOP, balance kept'; return next; continue;
      end if;
      cov := least(need, greatest(0, floor(bal * 2) / 2));
      if cov > 0 then bal := bal - cov; on_date := rec.d; kind := 'used'; days := -cov; balance := bal; note := null; return next; end if;
      if need - cov > 0 then on_date := rec.d; kind := 'lop'; days := need - cov; balance := bal; note := null; return next; end if;
    end loop;
    on_date := least(mend, stop); kind := 'close'; days := null; balance := bal; note := null; return next;
    m := (m + interval '1 month')::date;
  end loop;
end $$;

-- who may see a person's leave: Admin, Operations and Viewer; Supervisors and Site Engineers for people on their projects
create or replace function public.leave_can_see(p_employee uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff() or public.is_viewer() or exists (select 1 from public.employees e join public.user_projects up on up.project_id = e.project_id
    where e.id = p_employee and up.user_id = auth.uid()) $$;

-- per person and day in a window: how much of the day leave covers, and how much is LOP (payroll, the month view)
create or replace function public.leave_days(p_employees uuid[], p_from date, p_to date)
returns table (employee_id uuid, on_date date, covered numeric, lop numeric)
language sql stable security definer set search_path = public as $$
  select x.id, r.on_date, sum(case when r.kind = 'used' then -r.days else 0 end), sum(case when r.kind = 'lop' then r.days else 0 end)
  from unnest(p_employees) x(id) cross join lateral public.leave_run(x.id, p_to) r
  where public.leave_can_see(x.id) and r.kind in ('used', 'lop') and r.on_date between p_from and p_to
  group by x.id, r.on_date $$;

-- per person: the balance after a day, and whether they earn leave (the daily sheet, payroll, the Leave tab)
create or replace function public.leave_balances(p_employees uuid[], p_on date)
returns table (employee_id uuid, balance numeric, eligible boolean)
language sql stable security definer set search_path = public as $$
  select x.id, coalesce((select r.balance from public.leave_run(x.id, p_on) with ordinality r where r.balance is not null order by r.ordinality desc limit 1), 0),
    public.leave_eligible_on(x.id, p_on)
  from unnest(p_employees) x(id) where public.leave_can_see(x.id) $$;

-- one person's whole ledger, for the Leave tab
create or replace function public.leave_ledger(p_employee uuid)
returns table (on_date date, kind text, days numeric, balance numeric, note text)
language sql stable security definer set search_path = public as $$
  select r.* from public.leave_run(p_employee, (now() at time zone 'Asia/Kolkata')::date) r where public.leave_can_see(p_employee) $$;

-- ---------- freezing with the payroll ----------
create or replace function public.leave_freeze(p_employee uuid, p_month date, p_run uuid) returns void language plpgsql security definer set search_path = public as $$
declare mend date := (p_month + interval '1 month - 1 day')::date; op numeric; cr numeric; la numeric; ad numeric; us numeric; lo numeric; cl numeric; dj jsonb; n int;
begin
  if exists (select 1 from public.leave_months where employee_id = p_employee and month = p_month) then return; end if;
  select count(*), coalesce(max(r.balance) filter (where r.kind = 'open'), 0), coalesce(sum(r.days) filter (where r.kind = 'credit'), 0), coalesce(-sum(r.days) filter (where r.kind = 'lapse'), 0),
         coalesce(sum(r.days) filter (where r.kind = 'adjust'), 0), coalesce(-sum(r.days) filter (where r.kind = 'used'), 0), coalesce(sum(r.days) filter (where r.kind = 'lop'), 0)
    into n, op, cr, la, ad, us, lo from public.leave_run(p_employee, mend) r where r.on_date between p_month and mend;
  if n = 0 then return; end if;   -- not in the leave period (before the start, or not joined yet)
  select r.balance into cl from public.leave_run(p_employee, mend) with ordinality r where r.kind = 'close' and r.on_date between p_month and mend order by r.ordinality desc limit 1;
  select coalesce(jsonb_object_agg(d, jsonb_build_object('used', u, 'lop', l) || case when kept then '{"kept": true}'::jsonb else '{}'::jsonb end), '{}') into dj
    from (select r.on_date::text d, coalesce(-sum(r.days) filter (where r.kind = 'used'), 0) u, coalesce(sum(r.days) filter (where r.kind = 'lop'), 0) l, coalesce(bool_or(r.note = 'LOP, balance kept'), false) kept
          from public.leave_run(p_employee, mend) r where r.kind in ('used', 'lop') and r.on_date between p_month and mend group by r.on_date) z;
  insert into public.leave_months (employee_id, month, run_id, opening, credit, lapsed, adjusted, used, lop, closing, days)
    values (p_employee, p_month, p_run, op, cr, la, ad, us, lo, coalesce(cl, op), dj);
end $$;

create or replace function public.leave_on_payroll() returns trigger language plpgsql security definer set search_path = public as $$
declare l record;
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    for l in select employee_id, coalesce((nullif(snapshot ->> 'final_for', '') || '-01')::date, new.pay_month) wm from public.payroll_lines where run_id = new.id loop
      perform public.leave_freeze(l.employee_id, l.wm, new.id);
    end loop;
  elsif old.status = 'approved' and new.status is distinct from 'approved' then
    delete from public.leave_months where run_id = new.id;
  end if;
  return null;
end $$;
drop trigger if exists zz_leave_on_payroll on public.payroll_runs;
create trigger zz_leave_on_payroll after update on public.payroll_runs for each row execute function public.leave_on_payroll();

-- ---------- Admin: adjust a balance, or keep the balance on one absence ----------
create or replace function public.leave_month_frozen(p_employee uuid, p_date date) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.leave_months where employee_id = p_employee and month = date_trunc('month', p_date)::date) $$;

create or replace function public.leave_adjust(p_employee uuid, p_date date, p_days numeric, p_reason text) returns uuid language plpgsql security definer set search_path = public as $$
declare nid uuid;
begin
  if not public.is_admin() then raise exception 'Only an Admin can adjust leave.'; end if;
  if p_days is null or p_days = 0 or p_days * 2 <> round(p_days * 2) then raise exception 'Adjust by half days (e.g. 1, 0.5, -1).'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give the reason.'; end if;
  if p_date < (select start_date from public.leave_policy where id = 1) then raise exception 'Leave starts on %.', to_char((select start_date from public.leave_policy where id = 1), 'DD Mon YYYY'); end if;
  if public.leave_month_frozen(p_employee, p_date) then raise exception 'The payroll for % is approved. Date the adjustment in an open month.', to_char(p_date, 'FMMonth YYYY'); end if;
  insert into public.leave_adjustments (employee_id, on_date, days, reason) values (p_employee, p_date, p_days, btrim(p_reason)) returning id into nid;
  return nid;
end $$;

create or replace function public.leave_adjust_void(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare a public.leave_adjustments;
begin
  if not public.is_admin() then raise exception 'Only an Admin can change leave.'; end if;
  select * into a from public.leave_adjustments where id = p_id and voided_at is null; if not found then raise exception 'Not found, or already undone.'; end if;
  if public.leave_month_frozen(a.employee_id, a.on_date) then raise exception 'The payroll for % is approved; it cannot be undone now.', to_char(a.on_date, 'FMMonth YYYY'); end if;
  update public.leave_adjustments set voided_at = now(), voided_by = auth.uid() where id = p_id;
end $$;

create or replace function public.leave_keep_set(p_employee uuid, p_date date, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this.'; end if;
  if public.leave_month_frozen(p_employee, p_date) then raise exception 'The payroll for % is approved. Reopen it first.', to_char(p_date, 'FMMonth YYYY'); end if;
  if p_reason is null then delete from public.leave_keep where employee_id = p_employee and work_date = p_date; return; end if;   -- undo: leave covers it again
  if length(btrim(p_reason)) < 3 then raise exception 'Give the reason (e.g. unauthorised absence).'; end if;
  insert into public.leave_keep (employee_id, work_date, reason) values (p_employee, p_date, btrim(p_reason))
    on conflict (employee_id, work_date) do update set reason = excluded.reason, created_by = auth.uid(), created_at = now();
end $$;

revoke all on function public.leave_run(uuid, date), public.leave_freeze(uuid, date, uuid), public.leave_on_payroll(), public.leave_eligible_on(uuid, date), public.leave_month_frozen(uuid, date) from public, anon, authenticated;
revoke all on function public.leave_days(uuid[], date, date), public.leave_balances(uuid[], date), public.leave_ledger(uuid), public.leave_can_see(uuid),
  public.leave_adjust(uuid, date, numeric, text), public.leave_adjust_void(uuid), public.leave_keep_set(uuid, date, text) from public, anon;
grant execute on function public.leave_days(uuid[], date, date), public.leave_balances(uuid[], date), public.leave_ledger(uuid), public.leave_can_see(uuid),
  public.leave_adjust(uuid, date, numeric, text), public.leave_adjust_void(uuid), public.leave_keep_set(uuid, date, text) to authenticated;
