-- The full and final settlement, paid on the day (an instant termination, say), with its proof of payment. Admin only (payroll is Admin only).
-- Run AFTER 2026-11-offboarding.sql and 2026-12-termination.sql. Safe to run again.
--
-- fnf_pay records the payment of an issued settlement letter (exit_settlements), and ties it to payroll so nothing is paid twice:
--   * a salary already approved and not fully paid (the letter's 'due:<line>' rows): a salary payment is recorded on that line now (reference "F&F …");
--   * a month not approved yet (the 'est:<YYYY-MM>' rows, worked out from attendance): the amount waits in the settlement (pending_amount). When that month's
--     payroll is approved, its line for the person is paid from it, up to the line's net (fnf_apply_run). If the figures differ, the line shows the rest as due,
--     or the settlement shows what was not matched;
--   * notice pay and recoveries (unreturned items, meals, travel… any other row): a payroll adjustment (earning or deduction) in the last of those months, so the
--     final salary slip and Form I show them. The outstanding advance is recovered in full by that month's payroll (src/lib/payroll.ts, a leaver's last month).
-- The proof (bank screenshot / transfer confirmation) and the signed acknowledgement can be added then or later (fnf_files). Voiding undoes all of it.

create table if not exists public.exit_settlements (
  id uuid primary key default gen_random_uuid(),
  exit_id uuid not null references public.employee_exits(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid references public.projects(id),
  letter_id uuid references public.letters(id) on delete set null,
  amount numeric(12,2) not null check (amount > 0),          -- what was paid to them
  mode text not null check (mode in ('bank', 'upi', 'cash')),
  paid_on date not null,
  reference text not null default '',
  proof_path text, ack_path text,
  payment_ids uuid[] not null default '{}',                  -- salary payments recorded from it
  adjustment_ids uuid[] not null default '{}',               -- notice pay / recoveries put in payroll
  pending_months date[] not null default '{}',               -- months not approved when it was paid
  pending_amount numeric(12,2) not null default 0,           -- the part of the payment for those months
  allocated numeric(12,2) not null default 0,                -- of which already matched to their approved payroll lines
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  voided_at timestamptz, voided_by uuid, void_reason text not null default ''
);
create unique index if not exists exit_settlements_one on public.exit_settlements (exit_id) where voided_at is null;
create index if not exists exit_settlements_emp on public.exit_settlements (employee_id);
alter table public.exit_settlements enable row level security;
drop policy if exists "admin read settlements" on public.exit_settlements;
create policy "admin read settlements" on public.exit_settlements for select to authenticated using (public.is_admin());

-- match what waits in settlements to a newly approved run's lines
create or replace function public.fnf_apply_run(p_run uuid) returns void language plpgsql security definer set search_path = public as $$
declare r public.payroll_runs; s public.exit_settlements; ln public.payroll_lines; paid numeric; amt numeric; pid uuid;
begin
  select * into r from public.payroll_runs where id = p_run; if not found or r.status <> 'approved' then return; end if;
  for s in select * from public.exit_settlements where voided_at is null and r.pay_month = any(pending_months) and pending_amount - allocated > 0.004 for update loop
    select * into ln from public.payroll_lines where run_id = p_run and employee_id = s.employee_id; if not found or ln.held then continue; end if;
    if exists (select 1 from public.payroll_payments p where p.line_id = ln.id and p.voided_at is null and p.id = any(s.payment_ids)) then continue; end if;
    select coalesce(sum(amount), 0) into paid from public.payroll_payments where line_id = ln.id and voided_at is null;
    amt := round(least(s.pending_amount - s.allocated, ln.net - paid), 2); if amt <= 0 then continue; end if;
    insert into public.payroll_payments (line_id, amount, mode, paid_on, reference) values (ln.id, amt, s.mode, s.paid_on, left('F&F' || coalesce(nullif(' ' || btrim(s.reference), ' '), ''), 200)) returning id into pid;
    update public.exit_settlements set payment_ids = payment_ids || pid, allocated = allocated + amt where id = s.id;
  end loop;
end $$;

create or replace function public.fnf_on_approve() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then perform public.fnf_apply_run(new.id); end if;
  return null;
end $$;
drop trigger if exists zz_fnf_on_approve on public.payroll_runs;
create trigger zz_fnf_on_approve after update on public.payroll_runs for each row execute function public.fnf_on_approve();

-- a payment voided by hand (Payroll → Pay) frees its amount in the settlement again
create or replace function public.fnf_payment_voided() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.voided_at is not null and old.voided_at is null then
    update public.exit_settlements set allocated = greatest(0, allocated - new.amount) where voided_at is null and new.id = any(payment_ids) and new.line_id in (
      select l.id from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.pay_month = any(pending_months));
  end if;
  return null;
end $$;
drop trigger if exists zz_fnf_payment_voided on public.payroll_payments;
create trigger zz_fnf_payment_voided after update on public.payroll_payments for each row execute function public.fnf_payment_voided();

create or replace function public.fnf_pay(p_exit uuid, p_letter uuid, p_paid_on date, p_mode text, p_reference text default '', p_proof text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare x public.employee_exits; lt public.letters; e public.employees; rows jsonb; rw jsonb; tag text; amt numeric; total numeric := 0; proj uuid; last_m date; months date[] := '{}';
  pend numeric := 0; pids uuid[] := '{}'; aids uuid[] := '{}'; ln public.payroll_lines; st text; paid numeric; nid uuid; pid uuid; lbl text; refx text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can record the full and final payment.'; end if;
  select * into x from public.employee_exits where id = p_exit; if not found or x.status = 'cancelled' then raise exception 'Exit not found.'; end if;
  if exists (select 1 from public.exit_settlements where exit_id = p_exit and voided_at is null) then raise exception 'The full and final payment is already recorded. Void it first to record it again.'; end if;
  select * into lt from public.letters where id = p_letter and employee_id = x.employee_id and kind = 'settlement'; if not found then raise exception 'Issue the full and final settlement letter first.'; end if;
  select * into e from public.employees where id = x.employee_id; proj := coalesce(x.project_id, e.project_id);
  if p_mode not in ('bank', 'upi', 'cash') then raise exception 'Choose how it was paid.'; end if;
  if p_paid_on is null then raise exception 'Enter the day it was paid.'; end if;
  if p_paid_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date is in the future.'; end if;
  begin rows := coalesce(nullif(lt.vars ->> 'rows', '')::jsonb, '[]'::jsonb); exception when others then rows := '[]'::jsonb; end;
  select coalesce(sum((v ->> 'amount')::numeric), 0) into total from jsonb_array_elements(rows) v;
  if total <= 0 then raise exception 'Nothing is payable to them in this settlement (net ₹%).', total; end if;
  -- the months still to be paid through payroll
  select coalesce(array_agg(distinct (substr(v ->> 'tag', 5) || '-01')::date), '{}') into months from jsonb_array_elements(rows) v where v ->> 'tag' ~ '^est:\d{4}-\d{2}$' and (v ->> 'amount')::numeric <> 0;
  select max(m) into last_m from unnest(months) m;
  if exists (select 1 from public.payroll_runs r where r.project_id = proj and r.pay_month = any(months) and r.status = 'approved') then
    raise exception 'A month in this settlement has had its payroll approved since the letter was issued. Issue the settlement letter again.'; end if;
  if last_m is null and exists (select 1 from jsonb_array_elements(rows) v where coalesce(v ->> 'tag', '') !~ '^due:' and (v ->> 'amount')::numeric <> 0) then
    raise exception 'Every month of their salary is already approved, so the notice pay and recoveries cannot go into a payroll. Record this settlement in Payroll → Pay instead.'; end if;
  refx := left('F&F' || coalesce(nullif(' ' || btrim(coalesce(p_reference, '')), ' '), ''), 200);
  insert into public.exit_settlements (exit_id, employee_id, project_id, letter_id, amount, mode, paid_on, reference, proof_path)
    values (p_exit, x.employee_id, proj, p_letter, round(total, 2), p_mode, p_paid_on, btrim(coalesce(p_reference, '')), nullif(p_proof, '')) returning id into nid;
  for rw in select * from jsonb_array_elements(rows) loop
    tag := coalesce(rw ->> 'tag', ''); amt := round(coalesce((rw ->> 'amount')::numeric, 0), 2); if amt = 0 then continue; end if;
    if tag ~ '^due:[0-9a-f-]{36}$' then
      select * into ln from public.payroll_lines where id = substr(tag, 5)::uuid and employee_id = x.employee_id; if not found then raise exception 'A salary in this settlement is no longer in payroll. Issue the settlement letter again.'; end if;
      select status into st from public.payroll_runs where id = ln.run_id; if st <> 'approved' then raise exception 'A salary in this settlement is no longer approved. Issue the settlement letter again.'; end if;
      if ln.held then raise exception 'Their salary is on hold (%). Release it in Payroll → Pay, or change Salary on the exit to Pay, first.', coalesce(nullif(ln.hold_reason, ''), 'no reason'); end if;
      select coalesce(sum(amount), 0) into paid from public.payroll_payments where line_id = ln.id and voided_at is null;
      if amt > ln.net - paid + 0.005 then raise exception 'A salary line in the settlement (₹%) is more than what is unpaid on it (₹%). Issue the settlement letter again.', amt, ln.net - paid; end if;
      insert into public.payroll_payments (line_id, amount, mode, paid_on, reference) values (ln.id, amt, p_mode, p_paid_on, refx) returning id into pid; pids := pids || pid;
    elsif tag ~ '^est:' or tag = 'advance' then
      pend := pend + amt;                                    -- salary of a month to come; the advance comes off that month's payroll
    else
      lbl := btrim(regexp_replace(coalesce(rw ->> 'label', ''), '^\s*Less:\s*', '', 'i')); if lbl = '' then lbl := 'Full and final settlement'; end if;
      insert into public.payroll_adjustments (project_id, employee_id, pay_month, kind, label, amount, reason)
        values (proj, x.employee_id, last_m, case when amt > 0 then 'earning' else 'deduction' end, left(lbl, 200), abs(amt), 'Full and final settlement') returning id into pid;
      aids := aids || pid; pend := pend + amt;
    end if;
  end loop;
  update public.exit_settlements set payment_ids = pids, adjustment_ids = aids, pending_months = months, pending_amount = greatest(0, pend) where id = nid;
  return nid;
end $$;

-- add or replace the proof of payment / the signed acknowledgement afterwards
create or replace function public.fnf_files(p_id uuid, p_proof text default null, p_ack text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change this.'; end if;
  update public.exit_settlements set proof_path = coalesce(nullif(p_proof, ''), proof_path), ack_path = coalesce(nullif(p_ack, ''), ack_path) where id = p_id and voided_at is null;
  if not found then raise exception 'Not found, or voided.'; end if;
end $$;

-- undo it: its salary payments and payroll adjustments are voided (a month whose payroll is approved must be reopened first, which needs its payments voided)
create or replace function public.fnf_void(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare s public.exit_settlements;
begin
  if not public.is_admin() then raise exception 'Only an Admin can void it.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for voiding it.'; end if;
  select * into s from public.exit_settlements where id = p_id and voided_at is null for update; if not found then raise exception 'Not found, or already voided.'; end if;
  if exists (select 1 from public.payroll_adjustments a join public.payroll_runs r on r.project_id = a.project_id and r.pay_month = a.pay_month and r.status = 'approved' where a.id = any(s.adjustment_ids) and a.voided_at is null) then
    raise exception 'The month with its notice pay and recoveries has been approved in payroll. On Payroll → Pay, void the F&F payment of that month, reopen that payroll, then void this.'; end if;
  update public.payroll_payments set voided_at = now() where id = any(s.payment_ids) and voided_at is null;
  update public.payroll_adjustments set voided_at = now() where id = any(s.adjustment_ids) and voided_at is null;
  update public.exit_settlements set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = p_id;
end $$;

revoke all on function public.fnf_apply_run(uuid), public.fnf_on_approve(), public.fnf_payment_voided() from public, anon, authenticated;
revoke all on function public.fnf_pay(uuid, uuid, date, text, text, text), public.fnf_files(uuid, text, text), public.fnf_void(uuid, text) from public, anon;
grant execute on function public.fnf_pay(uuid, uuid, date, text, text, text), public.fnf_files(uuid, text, text), public.fnf_void(uuid, text) to authenticated;
