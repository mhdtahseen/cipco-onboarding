-- Statutory bonus (advance): one row per person per wage month (docs/BONUS.md). Payroll → Statutory → Statutory bonus. Safe to run again.
-- The client (JSL) wants the 8.33% statutory bonus paid month by month, with the payment proof and the Bonus Register (Form C) in each bill's compliance pack.
-- A row is the bonus for one person's wages of one month: the basic it is worked on, the rate, the amount. It is paid outside the payroll (a bank transfer),
-- and the payment (date, mode, UTR, proof) is recorded on the row afterwards. The compliance pack (items 11 and 13) reads these rows.
--   * one live row per person per wage month; a wrong one is voided and entered again (never deleted, its amount never edited)
--   * the payment can be recorded once, and its proof added or replaced, until the row is voided
create table if not exists public.bonus_payments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  employee_id uuid not null references public.employees(id),
  wage_month date not null,
  paid_days numeric not null default 0,
  basic numeric not null check (basic >= 0),
  rate numeric not null default 8.33 check (rate > 0 and rate <= 20),
  amount numeric not null check (amount >= 0),
  paid_on date,
  mode text check (mode in ('bank', 'upi', 'cheque', 'cash')),
  reference text not null default '',
  proof_path text check (proof_path is null or proof_path ~ '^bonus/[0-9a-f-]{36}/'),
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid
);
create unique index if not exists bonus_payments_one on public.bonus_payments (employee_id, wage_month) where voided_at is null;
create index if not exists bonus_payments_project_month on public.bonus_payments (project_id, wage_month);

create or replace function public.bonus_payment_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A bonus line is never deleted. Void it and enter the right one.'; end if;
  if tg_op = 'INSERT' then
    new.wage_month := date_trunc('month', new.wage_month)::date; new.created_by := auth.uid(); new.created_at := now(); new.voided_at := null; new.voided_by := null;
    if new.paid_on is not null and new.mode is null then raise exception 'Say how the bonus was paid.'; end if;
    return new;
  end if;
  if old.voided_at is not null then raise exception 'This bonus line is voided.'; end if;
  -- what was worked out stays as it is
  if (new.project_id, new.employee_id, new.wage_month, new.paid_days, new.basic, new.rate, new.amount, new.created_by, new.created_at)
     is distinct from (old.project_id, old.employee_id, old.wage_month, old.paid_days, old.basic, old.rate, old.amount, old.created_by, old.created_at) then
    raise exception 'A bonus line''s amount cannot be edited. Void it and enter the right one.'; end if;
  if new.voided_at is not null then new.voided_by := auth.uid(); new.voided_at := now(); return new; end if;
  -- the payment is recorded once; after that only its proof (and the note) can change
  if old.paid_on is not null and (new.paid_on, new.mode, new.reference) is distinct from (old.paid_on, old.mode, old.reference) then
    raise exception 'This bonus is already recorded as paid. Void the line and enter it again to change the payment.'; end if;
  if new.paid_on is not null and new.mode is null then raise exception 'Say how the bonus was paid.'; end if;
  if new.paid_on is null and new.proof_path is not null then raise exception 'Record the payment before adding its proof.'; end if;
  return new;
end $$;
drop trigger if exists bonus_payment_guard_trg on public.bonus_payments;
create trigger bonus_payment_guard_trg before insert or update or delete on public.bonus_payments for each row execute function public.bonus_payment_guard();
revoke all on function public.bonus_payment_guard() from public, anon, authenticated;

alter table public.bonus_payments enable row level security;
drop policy if exists "perm read" on public.bonus_payments;
create policy "perm read" on public.bonus_payments for select to authenticated using (public.perm_open_rank('payroll') >= 1 or public.is_viewer());
drop policy if exists "perm insert" on public.bonus_payments;
create policy "perm insert" on public.bonus_payments for insert to authenticated with check (public.perm_open_rank('payroll') >= 2);
drop policy if exists "perm update" on public.bonus_payments;
create policy "perm update" on public.bonus_payments for update to authenticated using (public.perm_open_rank('payroll') >= 2) with check (public.perm_open_rank('payroll') >= 2);
