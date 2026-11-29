-- Salary revisions: the employee Salary tab, revision types, replaced revisions kept, and opt-in arrears on the payroll run.
-- Safe to run more than once. Nothing here removes data. Run AFTER 2026-11-payroll-no-pay.sql and 2026-11-role-permissions.sql.
--
-- 1. salary_history gets a type (initial / appraisal / promotion / correction / revision / other), a reason, and "replaced" marks.
--    A revision applies from its date onwards, so saving one replaces the live revisions dated on or after it: they are kept, marked as
--    replaced (and by which revision), and payroll ignores them. Only one live revision per person and date.
-- 2. Salaries are changed only through salary_revise() (needs Edit on Payroll, the date can't be before joining), which also updates the
--    salary on the employee record. salary_revision_remove() takes back the latest revision and brings back what it replaced (needs Full on Payroll).
-- 3. Payroll adjustments get a 'rev_arrears' tick: on a run, it pays that person the arrears from a salary revision dated in a month
--    that was already approved. It carries no amount; the run works the arrears out.

-- ---------- 1. salary_history ----------
alter table public.salary_history add column if not exists kind text not null default 'revision';
alter table public.salary_history add column if not exists reason text not null default '';
alter table public.salary_history add column if not exists superseded_at timestamptz;
alter table public.salary_history add column if not exists superseded_by uuid;
alter table public.salary_history add column if not exists superseded_by_rev uuid;   -- the revision that replaced it (no foreign key: it is set just before that revision is inserted)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'salary_history_kind_check') then
    alter table public.salary_history add constraint salary_history_kind_check check (kind in ('initial', 'appraisal', 'promotion', 'correction', 'revision', 'other'));
  end if;
end $$;
update public.salary_history set kind = 'initial' where kind = 'revision' and note = 'Salary before the first revision';

-- one live revision per person and date (replaced ones may share a date)
alter table public.salary_history drop constraint if exists salary_history_employee_id_effective_from_key;
create unique index if not exists salary_history_one_live on public.salary_history (employee_id, effective_from) where superseded_at is null;

-- read as before (staff, and the viewer policy already there); writes only through the functions below
drop policy if exists "staff all" on public.salary_history;
drop policy if exists "staff read" on public.salary_history;
create policy "staff read" on public.salary_history for select to authenticated using (public.is_staff() or public.perm_open_rank('payroll') >= 1);

-- ---------- 2. revise / remove ----------
create or replace function public.salary_revise(p_employee uuid, p_from date, p_salary jsonb, p_ctc numeric, p_kind text, p_reason text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare e record; rid uuid; live int;
begin
  if public.perm_open_rank('payroll') < 3 then raise exception 'You need Edit on Payroll to change a salary.'; end if;
  if p_kind not in ('initial', 'appraisal', 'promotion', 'correction', 'revision', 'other') then raise exception 'Unknown revision type.'; end if;
  if p_from is null then raise exception 'Choose the date the salary applies from.'; end if;
  if coalesce((p_salary ->> 'amount')::numeric, 0) <= 0 then raise exception 'Enter the salary amount.'; end if;
  select id, join_date, salary, monthly_ctc into e from public.employees where id = p_employee for update;
  if not found then raise exception 'Employee not found.'; end if;
  if e.join_date is not null and p_from < e.join_date then raise exception 'The salary can''t start before the joining date (%).', to_char(e.join_date, 'DD Mon YYYY'); end if;

  -- the first revision: keep the salary they had until now, from joining
  select count(*) into live from public.salary_history where employee_id = p_employee and superseded_at is null;
  if live = 0 and coalesce((e.salary ->> 'amount')::numeric, 0) > 0 and coalesce(e.join_date, date '2000-01-01') < p_from then
    insert into public.salary_history (employee_id, effective_from, salary, monthly_ctc, kind, note)
    values (p_employee, coalesce(e.join_date, date '2000-01-01'), e.salary, e.monthly_ctc, 'initial', 'Salary before the first revision');
  end if;

  rid := gen_random_uuid();
  -- it applies from p_from onwards: live revisions on or after that date are replaced (kept, marked)
  update public.salary_history set superseded_at = now(), superseded_by = auth.uid(), superseded_by_rev = rid
   where employee_id = p_employee and superseded_at is null and effective_from >= p_from;
  insert into public.salary_history (id, employee_id, effective_from, salary, monthly_ctc, kind, reason, note, created_by)
  values (rid, p_employee, p_from, p_salary, p_ctc, p_kind, coalesce(btrim(p_reason), ''), '', auth.uid());
  update public.employees set salary = p_salary, monthly_ctc = p_ctc where id = p_employee;
  return rid;
end $$;

create or replace function public.salary_revision_remove(p_rev uuid) returns void language plpgsql security definer set search_path = public as $$
declare r record; latest record;
begin
  if public.perm_open_rank('payroll') < 4 then raise exception 'You need Full on Payroll to take back a salary revision.'; end if;
  select * into r from public.salary_history where id = p_rev for update;
  if not found then raise exception 'Revision not found.'; end if;
  if r.superseded_at is not null then raise exception 'This revision is already replaced.'; end if;
  if exists (select 1 from public.salary_history where employee_id = r.employee_id and superseded_at is null and effective_from > r.effective_from) then raise exception 'Only the latest revision can be taken back.'; end if;
  if not exists (select 1 from public.salary_history where employee_id = r.employee_id and superseded_at is null and id <> r.id)
     and not exists (select 1 from public.salary_history where superseded_by_rev = r.id) then raise exception 'This is the only salary on record. Revise it instead.'; end if;
  update public.salary_history set superseded_at = now(), superseded_by = auth.uid() where id = r.id;
  -- bring back what it replaced, unless a live revision now holds that date
  update public.salary_history h set superseded_at = null, superseded_by = null, superseded_by_rev = null
   where h.superseded_by_rev = r.id and not exists (select 1 from public.salary_history x where x.employee_id = h.employee_id and x.superseded_at is null and x.effective_from = h.effective_from);
  select salary, monthly_ctc into latest from public.salary_history where employee_id = r.employee_id and superseded_at is null order by effective_from desc limit 1;
  if found then update public.employees set salary = latest.salary, monthly_ctc = latest.monthly_ctc where id = r.employee_id; end if;
end $$;

revoke execute on function public.salary_revise(uuid, date, jsonb, numeric, text, text), public.salary_revision_remove(uuid) from public, anon;
grant execute on function public.salary_revise(uuid, date, jsonb, numeric, text, text), public.salary_revision_remove(uuid) to authenticated;

-- ---------- 3. the arrears tick on a payroll run ----------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.payroll_adjustments'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%lop_waiver%' loop
    execute format('alter table public.payroll_adjustments drop constraint %I', c);
  end loop;
  alter table public.payroll_adjustments add constraint payroll_adjustments_kind_check check (kind in ('earning', 'deduction', 'lop_waiver', 'off_lop', 'no_pay', 'rev_arrears'));
end $$;
create unique index if not exists payroll_adjustments_one_rev_arrears on public.payroll_adjustments (employee_id, pay_month) where kind = 'rev_arrears' and voided_at is null;

-- the same guard as 2026-11-payroll-no-pay.sql, except that a 'rev_arrears' tick needs no amount either
create or replace function public.payroll_adjustment_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare approved boolean;
begin
  if tg_op = 'DELETE' then raise exception 'This is never deleted. Void it instead.'; end if;
  select exists (select 1 from public.payroll_runs r where r.project_id = coalesce(new.project_id, old.project_id) and r.pay_month = date_trunc('month', coalesce(new.pay_month, old.pay_month))::date and r.status = 'approved') into approved;
  if approved then raise exception 'That month''s payroll is approved. Reopen it to change adjustments.'; end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) - 'voided_at' - 'voided_by' is distinct from to_jsonb(old) - 'voided_at' - 'voided_by' then raise exception 'This cannot be edited. Void it and enter it again.'; end if;
    if old.voided_at is not null then raise exception 'This is already voided.'; end if;
    if new.voided_at is not null then new.voided_by := auth.uid(); end if; return new;
  end if;
  new.pay_month := date_trunc('month', new.pay_month)::date; new.created_by := auth.uid(); new.voided_at := null; new.voided_by := null;
  if new.kind = 'lop_waiver' and new.days is null then raise exception 'Enter the number of days to waive.'; end if;
  if new.kind not in ('lop_waiver', 'off_lop', 'no_pay', 'rev_arrears') and new.amount <= 0 then raise exception 'Enter the amount.'; end if;
  return new;
end $$;
