-- Hired machines, step 4 of 4 (docs/HIRED_MACHINES.md): what we give a vendor's machine operator. Run AFTER 2026-12-machines-hire.sql. Safe to run again.
-- Each of these is optional and set per operator stint (the same operator on another hire can have other terms):
--   * we pay his salary: equipment_operator_pay (per month or per day; Operations / Admin only) and equipment_operator_payments (each payment, with proof),
--     posted to the project's expenses, category "Machine operators". Never through Payroll: he is the vendor's man, not our employee.
--   * we give him a room: the stint names one of the project's rooms (Accommodation shows him in it; room rent is per room, so nothing is added).
--   * we give him food: his meals are marked on the Attendance page in a block of its own, "Machine operators (not on payroll)", and are billed to the
--     food vendor at the same price as everyone's (the Meals page, the vendor statement and Payments due count them).
--   A stint with a room or food shows on Attendance, where he is marked present / absent. These rows never touch the attendance table, so payroll,
--   PF / ESI and the compliance pack cannot pick him up.

alter table public.equipment_operator_stints add column if not exists pay_by_us boolean not null default false;
alter table public.equipment_operator_stints add column if not exists room_id uuid references public.accommodation_rooms(id) on delete set null;
alter table public.equipment_operator_stints add column if not exists food boolean not null default false;

-- the room must be one of the hire's project's rooms (re-defines step 1's guard)
create or replace function public.equipment_stint_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare h record;
begin
  select * into h from public.equipment_hires where id = new.hire_id;
  if h.voided_at is not null then raise exception 'That hire is void.'; end if;
  if not public.machines_can_site(h.project_id) then raise exception 'Only the Site Engineer, Operations or the Admin can change the operators on a hire.'; end if;
  if (select vendor_id from public.equipment_operators where id = new.operator_id) is distinct from h.vendor_id then raise exception 'That operator is with another vendor.'; end if;
  if new.from_date < h.on_hire or (h.off_hire is not null and new.from_date > h.off_hire) then raise exception 'The operator must start within the hire''s dates.'; end if;
  if new.room_id is not null and (select project_id from public.accommodation_rooms where id = new.room_id) is distinct from h.project_id then raise exception 'That room is not at this project.'; end if;
  return new;
end $$;
revoke all on function public.equipment_stint_guard() from public, anon, authenticated;

create table if not exists public.equipment_operator_pay (       -- money: Operations / Admin only
  stint_id uuid primary key references public.equipment_operator_stints(id) on delete cascade,
  basis text not null default 'month' check (basis in ('month', 'day')),
  amount numeric(12,2) not null check (amount >= 0),
  note text not null default '',
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
create table if not exists public.equipment_operator_payments (
  id uuid primary key default gen_random_uuid(),
  stint_id uuid not null references public.equipment_operator_stints(id),
  project_id uuid not null references public.projects(id) on delete cascade,
  paid_on date not null,
  period_from date, period_to date,
  amount numeric(12,2) not null check (amount > 0),
  reference text not null default '',
  proof_path text check (proof_path is null or proof_path ~ '^machines/[0-9a-f-]{36}/'),
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  check (period_to is null or period_from is null or period_to >= period_from)
);
create index if not exists equipment_operator_payments_stint on public.equipment_operator_payments (stint_id);

create or replace function public.operator_payment_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.project_id := (select hr.project_id from public.equipment_operator_stints s join public.equipment_hires hr on hr.id = s.hire_id where s.id = new.stint_id);
  if tg_op = 'UPDATE' and new.stint_id <> old.stint_id then raise exception 'Void it and record it again.'; end if;
  if not coalesce((select pay_by_us from public.equipment_operator_stints where id = new.stint_id), false) and tg_op = 'INSERT' then raise exception 'This operator is not paid by us on this hire.'; end if;
  return new;
end $$;
drop trigger if exists operator_payment_guard_trg on public.equipment_operator_payments;
create trigger operator_payment_guard_trg before insert or update on public.equipment_operator_payments for each row execute function public.operator_payment_guard();

create or replace function public.operator_payment_post() returns trigger language plpgsql security definer set search_path = public as $$
declare cat uuid; who text;
begin
  if to_regclass('public.project_expenses') is null then return null; end if;
  perform set_config('app.posting', '1', true);
  delete from public.project_expenses where source = 'operator_payment' and source_id = new.id;
  if new.voided_at is null then
    select id into cat from public.expense_categories where lower(btrim(name)) = 'machine operators' limit 1;
    if cat is null then insert into public.expense_categories (name) values ('Machine operators') returning id into cat; end if;
    select op.name || ' · ' || v.name into who from public.equipment_operator_stints s join public.equipment_operators op on op.id = s.operator_id join public.gas_vendors v on v.id = op.vendor_id where s.id = new.stint_id;
    insert into public.project_expenses (project_id, category_id, expense_date, amount, description, source, source_id, created_by, bill_path)
    values (new.project_id, cat, new.paid_on, new.amount, 'Operator salary · ' || coalesce(who, '') || coalesce(' · ' || nullif(btrim(new.reference), ''), ''), 'operator_payment', new.id, auth.uid(), new.proof_path);
  end if;
  perform set_config('app.posting', '', true);
  return null;
end $$;
drop trigger if exists operator_payment_post_trg on public.equipment_operator_payments;
create trigger operator_payment_post_trg after insert or update on public.equipment_operator_payments for each row execute function public.operator_payment_post();

-- attendance and meals of operators we feed or house
create table if not exists public.operator_days (
  id uuid primary key default gen_random_uuid(),
  stint_id uuid not null references public.equipment_operator_stints(id) on delete cascade,
  operator_id uuid not null references public.equipment_operators(id),
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  status text not null default 'present' check (status in ('present', 'absent')),
  breakfast_vendor_id uuid references public.food_vendors(id),
  lunch_vendor_id uuid references public.food_vendors(id),
  dinner_vendor_id uuid references public.food_vendors(id),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (operator_id, work_date)
);
create index if not exists operator_days_project on public.operator_days (project_id, work_date);

create or replace function public.operator_day_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare s record;
begin
  select st.*, hr.project_id into s from public.equipment_operator_stints st join public.equipment_hires hr on hr.id = st.hire_id where st.id = new.stint_id;
  if not found then raise exception 'That operator is not on a hire.'; end if;
  if new.work_date < s.from_date or (s.to_date is not null and new.work_date > s.to_date) then raise exception 'The operator was not on this hire that day.'; end if;
  if new.work_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'That day is still to come.'; end if;
  new.operator_id := s.operator_id; new.project_id := s.project_id; new.updated_by := auth.uid(); new.updated_at := now();
  if not s.food and (new.breakfast_vendor_id is not null or new.lunch_vendor_id is not null or new.dinner_vendor_id is not null) then raise exception 'We do not give this operator food. Tick "We give food" on his hire first.'; end if;
  return new;
end $$;
drop trigger if exists operator_day_guard_trg on public.operator_days;
create trigger operator_day_guard_trg before insert or update on public.operator_days for each row execute function public.operator_day_guard();
revoke all on function public.operator_payment_guard(), public.operator_payment_post(), public.operator_day_guard() from public, anon, authenticated;

alter table public.equipment_operator_pay enable row level security;
alter table public.equipment_operator_payments enable row level security;
alter table public.operator_days enable row level security;
drop policy if exists "op pay staff" on public.equipment_operator_pay;
create policy "op pay staff" on public.equipment_operator_pay for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "op pay viewer" on public.equipment_operator_pay;
create policy "op pay viewer" on public.equipment_operator_pay for select to authenticated using (public.is_viewer());
drop policy if exists "op payments staff" on public.equipment_operator_payments;
create policy "op payments staff" on public.equipment_operator_payments for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "op payments viewer" on public.equipment_operator_payments;
create policy "op payments viewer" on public.equipment_operator_payments for select to authenticated using (public.is_viewer());
drop policy if exists "op days access" on public.operator_days;
create policy "op days access" on public.operator_days for all to authenticated using (public.can_attend(project_id)) with check (public.can_attend(project_id));
drop policy if exists "op days viewer" on public.operator_days;
create policy "op days viewer" on public.operator_days for select to authenticated using (public.is_viewer());
