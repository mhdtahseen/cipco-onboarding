-- Overtime, step 3: comp-off. Run AFTER 2026-12-overtime.sql. Safe to run again.
-- A weekly off worked that the Admin granted as comp-off (offday_work.decision = 'compoff', from ot_policy.compoff_from) earns 1 day (½ for a half-day),
-- to be used within ot_policy.compoff_days (30). An absence uses comp-off first (it expires sooner; the oldest first, earned before that day), then leave;
-- unused comp-off lapses. Daily-wage workers get comp-off too (they earn no leave). It is worked out inside leave_run and frozen with the payroll like leave.
-- leave_run events: open · lapse · credit · adjust · co_earn · co_used · co_lapse · used · lop · close. `balance` is the leave balance after each event;
-- a 'close' row's note carries the comp-off still to use at that point (JSON), which freezing keeps.

alter table public.leave_months add column if not exists co_earned numeric(6,1) not null default 0;
alter table public.leave_months add column if not exists co_used numeric(6,1) not null default 0;
alter table public.leave_months add column if not exists co_lapsed numeric(6,1) not null default 0;
alter table public.leave_months add column if not exists co jsonb not null default '[]';   -- comp-off still to use at the month end

create or replace function public.leave_run(p_employee uuid, p_upto date)
returns table (on_date date, kind text, days numeric, balance numeric, note text)
language plpgsql stable security definer set search_path = public as $$
declare pol public.leave_policy; e public.employees; m date; mend date; stop date; bal numeric := 0; cr numeric; ex numeric; fr public.leave_months; rec record;
  elig boolean; need numeric; cov numeric; k text; v jsonb; co_days int; co_from date;
  lots jsonb := '[]'::jsonb;   -- comp-off still to use: [{ "e": earned, "x": last day to use it, "r": days left }], oldest first
  lot jsonb; i int; take numeric; coc numeric; keep boolean;
begin
  select * into pol from public.leave_policy where id = 1; if not found then return; end if;
  select * into e from public.employees where id = p_employee; if not found or e.join_date is null then return; end if;
  select compoff_days, compoff_from into co_days, co_from from public.ot_policy where id = 1; co_days := coalesce(co_days, 30); co_from := coalesce(co_from, '2027-01-01');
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
        if coalesce((v ->> 'co')::numeric, 0) > 0 then on_date := k::date; kind := 'co_used'; days := -(v ->> 'co')::numeric; balance := null; note := null; return next; end if;
        if (v ->> 'used')::numeric > 0 then on_date := k::date; kind := 'used'; days := -(v ->> 'used')::numeric; balance := null; note := null; return next; end if;
        if (v ->> 'lop')::numeric > 0 then on_date := k::date; kind := 'lop'; days := (v ->> 'lop')::numeric; balance := null; note := case when v ? 'kept' then 'LOP, balance kept' end; return next; end if;
      end loop;
      if fr.co_earned > 0 then on_date := m; kind := 'co_earn'; days := fr.co_earned; balance := null; note := 'comp-off earned this month'; return next; end if;
      if fr.co_lapsed > 0 then on_date := m; kind := 'co_lapse'; days := -fr.co_lapsed; balance := null; note := 'comp-off not used in time'; return next; end if;
      lots := coalesce(fr.co, '[]'::jsonb);
      bal := fr.closing; on_date := least(mend, stop); kind := 'close'; days := null; balance := bal; note := lots::text; return next;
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
      select w.work_date d, -1 o, 'co_earn'::text t, case t2.status when 'half' then 0.5 else 1 end n, null::text r
        from public.offday_work w join public.attendance t2 on t2.employee_id = w.employee_id and t2.work_date = w.work_date and t2.status in ('present', 'half')
       where w.employee_id = p_employee and w.decision = 'compoff' and w.work_date between greatest(m, e.join_date) and least(mend, stop) and w.work_date >= co_from
      union all
      select a.on_date d, 0 o, 'adjust'::text t, a.days n, a.reason r from public.leave_adjustments a where a.employee_id = p_employee and a.voided_at is null and a.on_date between m and least(mend, stop)
      union all
      select t.work_date, 1, t.status, case t.status when 'absent' then 1 else 0.5 end, null from public.attendance t
       where t.employee_id = p_employee and t.status in ('absent', 'half') and t.work_date between greatest(m, e.join_date) and least(mend, stop)
         and public.holiday_on(t.project_id, t.work_date) is null   -- a half-day worked on a holiday: the other half is the holiday, not leave
      order by 1, 2
    loop
      -- comp-off past its last day lapses first
      for on_date, kind, days, balance, note in select (l ->> 'x')::date + 1, 'co_lapse', -(l ->> 'r')::numeric, bal, 'comp-off of ' || to_char((l ->> 'e')::date, 'DD Mon') || ' not used in time'
          from jsonb_array_elements(lots) l where (l ->> 'x')::date < rec.d and (l ->> 'r')::numeric > 0 order by (l ->> 'x') loop return next; end loop;
      select coalesce(jsonb_agg(l order by l ->> 'x'), '[]'::jsonb) into lots from jsonb_array_elements(lots) l where (l ->> 'x')::date >= rec.d and (l ->> 'r')::numeric > 0;
      if rec.t = 'co_earn' then
        lots := lots || jsonb_build_array(jsonb_build_object('e', rec.d, 'x', rec.d + co_days, 'r', rec.n));
        on_date := rec.d; kind := 'co_earn'; days := rec.n; balance := bal; note := 'comp-off for the weekly off worked, use by ' || to_char(rec.d + co_days, 'DD Mon'); return next; continue;
      end if;
      if rec.t = 'adjust' then bal := bal + rec.n; on_date := rec.d; kind := 'adjust'; days := rec.n; balance := bal; note := rec.r; return next; continue; end if;
      need := rec.n; elig := public.leave_eligible_on(p_employee, rec.d);
      keep := exists (select 1 from public.leave_keep lk where lk.employee_id = p_employee and lk.work_date = rec.d);
      if keep then
        if elig or jsonb_array_length(lots) > 0 then on_date := rec.d; kind := 'lop'; days := need; balance := bal; note := 'LOP, balance kept'; return next; end if;
        continue;
      end if;
      -- comp-off first (it expires sooner), oldest first, earned before this day; then leave
      coc := 0;
      for i in 0 .. jsonb_array_length(lots) - 1 loop
        exit when need - coc <= 0; lot := lots -> i;
        if (lot ->> 'e')::date < rec.d and (lot ->> 'r')::numeric > 0 then
          take := least(need - coc, (lot ->> 'r')::numeric); coc := coc + take;
          lots := jsonb_set(lots, array[i::text, 'r'], to_jsonb((lot ->> 'r')::numeric - take));
        end if;
      end loop;
      if coc > 0 then on_date := rec.d; kind := 'co_used'; days := -coc; balance := bal; note := null; return next; end if;
      if not elig then continue; end if;   -- no leave for this pay basis: payroll treats the rest as it always has
      cov := least(need - coc, greatest(0, floor(bal * 2) / 2));
      if cov > 0 then bal := bal - cov; on_date := rec.d; kind := 'used'; days := -cov; balance := bal; note := null; return next; end if;
      if need - coc - cov > 0 then on_date := rec.d; kind := 'lop'; days := need - coc - cov; balance := bal; note := null; return next; end if;
    end loop;
    for on_date, kind, days, balance, note in select (l ->> 'x')::date + 1, 'co_lapse', -(l ->> 'r')::numeric, bal, 'comp-off of ' || to_char((l ->> 'e')::date, 'DD Mon') || ' not used in time'
        from jsonb_array_elements(lots) l where (l ->> 'x')::date < least(mend, stop) and (l ->> 'r')::numeric > 0 order by (l ->> 'x') loop return next; end loop;
    select coalesce(jsonb_agg(l order by l ->> 'x'), '[]'::jsonb) into lots from jsonb_array_elements(lots) l where (l ->> 'x')::date >= least(mend, stop) and (l ->> 'r')::numeric > 0;
    on_date := least(mend, stop); kind := 'close'; days := null; balance := bal; note := lots::text; return next;   -- the note carries the comp-off still to use (for freezing)
    m := (m + interval '1 month')::date;
  end loop;
end $$;

create or replace function public.leave_freeze(p_employee uuid, p_month date, p_run uuid) returns void language plpgsql security definer set search_path = public as $$
declare mend date := (p_month + interval '1 month - 1 day')::date; op numeric; cr numeric; la numeric; ad numeric; us numeric; lo numeric; cl numeric; dj jsonb; n int; ce numeric; cu numeric; cx numeric; lots text;
begin
  if exists (select 1 from public.leave_months where employee_id = p_employee and month = p_month) then return; end if;
  select count(*), coalesce(max(r.balance) filter (where r.kind = 'open'), 0), coalesce(sum(r.days) filter (where r.kind = 'credit'), 0), coalesce(-sum(r.days) filter (where r.kind = 'lapse'), 0),
         coalesce(sum(r.days) filter (where r.kind = 'adjust'), 0), coalesce(-sum(r.days) filter (where r.kind = 'used'), 0), coalesce(sum(r.days) filter (where r.kind = 'lop'), 0),
         coalesce(sum(r.days) filter (where r.kind = 'co_earn'), 0), coalesce(-sum(r.days) filter (where r.kind = 'co_used'), 0), coalesce(-sum(r.days) filter (where r.kind = 'co_lapse'), 0)
    into n, op, cr, la, ad, us, lo, ce, cu, cx from public.leave_run(p_employee, mend) r where r.on_date between p_month and mend;
  if n = 0 then return; end if;   -- not in the leave period (before the start, or not joined yet)
  select r.balance, r.note into cl, lots from public.leave_run(p_employee, mend) with ordinality r where r.kind = 'close' and r.on_date between p_month and mend order by r.ordinality desc limit 1;
  select coalesce(jsonb_object_agg(d, jsonb_build_object('used', u, 'lop', l, 'co', c) || case when kept then '{"kept": true}'::jsonb else '{}'::jsonb end), '{}') into dj
    from (select r.on_date::text d, coalesce(-sum(r.days) filter (where r.kind = 'used'), 0) u, coalesce(sum(r.days) filter (where r.kind = 'lop'), 0) l, coalesce(-sum(r.days) filter (where r.kind = 'co_used'), 0) c, coalesce(bool_or(r.note = 'LOP, balance kept'), false) kept
          from public.leave_run(p_employee, mend) r where r.kind in ('used', 'lop', 'co_used') and r.on_date between p_month and mend group by r.on_date) z;
  insert into public.leave_months (employee_id, month, run_id, opening, credit, lapsed, adjusted, used, lop, closing, days, co_earned, co_used, co_lapsed, co)
    values (p_employee, p_month, p_run, op, cr, la, ad, us, lo, coalesce(cl, op), dj, ce, cu, cx, coalesce(nullif(lots, '')::jsonb, '[]'::jsonb));
end $$;


-- per person and day: how much leave and comp-off cover (covered includes co), and the LOP (payroll, the sheets, the register)
drop function if exists public.leave_days(uuid[], date, date);
create function public.leave_days(p_employees uuid[], p_from date, p_to date)
returns table (employee_id uuid, on_date date, covered numeric, lop numeric, co numeric)
language sql stable security definer set search_path = public as $$
  select x.id, r.on_date, sum(case when r.kind in ('used', 'co_used') then -r.days else 0 end), sum(case when r.kind = 'lop' then r.days else 0 end), sum(case when r.kind = 'co_used' then -r.days else 0 end)
  from unnest(p_employees) x(id) cross join lateral public.leave_run(x.id, p_to) r
  where public.leave_can_see(x.id) and r.kind in ('used', 'co_used', 'lop') and r.on_date between p_from and p_to
  group by x.id, r.on_date $$;

-- per person: the leave balance after a day, whether they earn leave, and the comp-off still to use
drop function if exists public.leave_balances(uuid[], date);
create function public.leave_balances(p_employees uuid[], p_on date)
returns table (employee_id uuid, balance numeric, eligible boolean, co_balance numeric)
language sql stable security definer set search_path = public as $$
  select x.id, coalesce((select r.balance from public.leave_run(x.id, p_on) with ordinality r where r.balance is not null order by r.ordinality desc limit 1), 0),
    public.leave_eligible_on(x.id, p_on),
    greatest(0, coalesce((select sum(r.days) from public.leave_run(x.id, p_on) r where r.kind in ('co_earn', 'co_used', 'co_lapse') and r.on_date <= p_on), 0))
  from unnest(p_employees) x(id) where public.leave_can_see(x.id) $$;

revoke all on function public.leave_days(uuid[], date, date), public.leave_balances(uuid[], date) from public, anon;
grant execute on function public.leave_days(uuid[], date, date), public.leave_balances(uuid[], date) to authenticated;
