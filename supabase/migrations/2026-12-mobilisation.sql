-- Mobilisation: travel to and from site (train / bus / flight tickets, auto and cab fares, food on the journey), for one person or a group travelling together.
-- Not the local transport (pickups and drops): that stays in Transport.
-- A journey has its people and its cost lines; a line is for the group (split equally) or for one person, and was paid by the company or by a person
-- (who is then reimbursed with their salary, or paid directly). Each journey is one project expense (category "Mobilisation").
-- Admin and Operations only. Run AFTER 2026-11-salary-revisions.sql (payroll adjustments). Safe to run again.

create table if not exists public.mobilisations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  direction text not null check (direction in ('to_site', 'from_site', 'between_sites')),
  from_place text not null default '',
  to_place text not null default '',
  travel_on date not null,
  note text not null default '',
  voided_at timestamptz, void_reason text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists mobilisations_project_idx on public.mobilisations (project_id, travel_on);

create table if not exists public.mobilisation_people (
  mobilisation_id uuid not null references public.mobilisations(id) on delete cascade,
  employee_id uuid not null references public.employees(id),
  primary key (mobilisation_id, employee_id)
);
create index if not exists mobilisation_people_emp_idx on public.mobilisation_people (employee_id);

create table if not exists public.mobilisation_lines (
  id uuid primary key default gen_random_uuid(),
  mobilisation_id uuid not null references public.mobilisations(id) on delete cascade,
  kind text not null check (kind in ('ticket', 'local', 'food', 'other')),
  description text not null default '',
  amount numeric(12,2) not null check (amount > 0),
  employee_id uuid references public.employees(id),            -- the person it was for; null = the whole group (split equally)
  paid_by uuid references public.employees(id),                -- null = the company paid; else the person who paid and is owed it
  settle text check (settle in ('salary', 'direct')),           -- how that person is reimbursed
  adjustment_id uuid references public.payroll_adjustments(id), -- the salary addition, when settled with salary
  reimbursed_on date, reimbursed_mode text, reimbursed_ref text not null default '',   -- when paid directly
  bill_path text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((paid_by is null and settle is null) or (paid_by is not null and settle is not null))
);
create index if not exists mobilisation_lines_journey_idx on public.mobilisation_lines (mobilisation_id);

alter table public.mobilisations enable row level security;
alter table public.mobilisation_people enable row level security;
alter table public.mobilisation_lines enable row level security;
do $$ declare t text; begin
  foreach t in array array['mobilisations', 'mobilisation_people', 'mobilisation_lines'] loop
    execute format('drop policy if exists "staff all" on public.%I', t);
    execute format('create policy "staff all" on public.%I for all to authenticated using (public.is_staff()) with check (public.is_staff())', t);
  end loop;
end $$;
grant select, insert, update, delete on public.mobilisations, public.mobilisation_people, public.mobilisation_lines to authenticated;

-- ---------- the journey's single project expense: the total of its lines, under "Mobilisation" ----------
create or replace function public.mobilisation_post(p_journey uuid) returns void language plpgsql security definer set search_path = public as $$
declare j public.mobilisations; total numeric; n int; cat uuid; bill text;
begin
  select * into j from public.mobilisations where id = p_journey;
  perform set_config('app.posting', '1', true);
  if j.id is null or j.voided_at is not null then
    delete from public.project_expenses where source = 'mobilisation' and source_id = p_journey;
  else
    select coalesce(sum(amount), 0), (array_agg(bill_path) filter (where bill_path is not null))[1] into total, bill from public.mobilisation_lines where mobilisation_id = j.id;
    select count(*) into n from public.mobilisation_people where mobilisation_id = j.id;
    if total <= 0 then delete from public.project_expenses where source = 'mobilisation' and source_id = j.id;
    else
      select id into cat from public.expense_categories where lower(btrim(name)) = 'mobilisation' limit 1;
      if cat is null then insert into public.expense_categories (name) values ('Mobilisation') returning id into cat; end if;
      insert into public.project_expenses (project_id, category_id, expense_date, amount, description, source, source_id, created_by, bill_path)
      values (j.project_id, cat, j.travel_on, total,
              'Mobilisation (' || case j.direction when 'to_site' then 'to site' when 'from_site' then 'from site' else 'between sites' end || ')'
                || coalesce(': ' || nullif(btrim(j.from_place || case when j.from_place <> '' and j.to_place <> '' then ' → ' else '' end || j.to_place), ''), '')
                || ' · ' || n || case when n = 1 then ' person' else ' people' end,
              'mobilisation', j.id, auth.uid(), bill)
      on conflict (source, source_id) where source is not null do update set project_id = excluded.project_id, amount = excluded.amount, expense_date = excluded.expense_date, description = excluded.description, bill_path = excluded.bill_path;
    end if;
  end if;
  perform set_config('app.posting', '', true);
end $$;
revoke all on function public.mobilisation_post(uuid) from public, anon, authenticated;

create or replace function public.mobilisation_after() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'mobilisations' then perform public.mobilisation_post(new.id);
  else perform public.mobilisation_post(coalesce(new.mobilisation_id, old.mobilisation_id)); end if;
  if tg_op = 'DELETE' then return old; end if; return new;
end $$;
drop trigger if exists mobilisation_after_trg on public.mobilisations;
create trigger mobilisation_after_trg after update on public.mobilisations for each row execute function public.mobilisation_after();
drop trigger if exists mobilisation_after_trg on public.mobilisation_lines;
create trigger mobilisation_after_trg after insert or update or delete on public.mobilisation_lines for each row execute function public.mobilisation_after();
drop trigger if exists mobilisation_after_trg on public.mobilisation_people;
create trigger mobilisation_after_trg after insert or delete on public.mobilisation_people for each row execute function public.mobilisation_after();

-- ---------- a line: who paid, and the salary addition when a person is reimbursed with their salary ----------
create or replace function public.mobilisation_line_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare j public.mobilisations; e public.employees; m date; adj uuid; ok boolean;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.adjustment_id is not null then
    -- an amount already added to a salary: only while that month's payroll is not approved can it change (the addition is voided)
    if tg_op = 'DELETE' or new.amount <> old.amount or new.paid_by is distinct from old.paid_by or new.settle is distinct from old.settle then
      select not exists (select 1 from public.payroll_adjustments a join public.payroll_runs r on r.project_id = a.project_id and r.pay_month = a.pay_month and r.status = 'approved' where a.id = old.adjustment_id) into ok;
      if not ok then raise exception 'This was already paid with an approved salary, so it cannot be changed.'; end if;
      update public.payroll_adjustments set voided_at = now() where id = old.adjustment_id and voided_at is null;
      if tg_op = 'UPDATE' then new.adjustment_id := null; end if;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  select * into j from public.mobilisations where id = new.mobilisation_id;
  if j.voided_at is not null then raise exception 'This journey is voided.'; end if;
  if new.paid_by is null then new.settle := null; new.reimbursed_on := null; new.reimbursed_mode := null; new.reimbursed_ref := '';
  elsif new.settle = 'salary' then new.reimbursed_on := null; new.reimbursed_mode := null; new.reimbursed_ref := ''; end if;
  if new.paid_by is not null and new.settle = 'salary' and new.adjustment_id is null then
    -- added to the person's salary in the first month (from this one) whose payroll on their project is not approved yet
    select * into e from public.employees where id = new.paid_by;
    m := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
    while exists (select 1 from public.payroll_runs r where r.project_id = coalesce(e.project_id, j.project_id) and r.pay_month = m and r.status = 'approved') loop m := (m + interval '1 month')::date; end loop;
    insert into public.payroll_adjustments (project_id, employee_id, pay_month, kind, label, amount, reason)
      values (coalesce(e.project_id, j.project_id), new.paid_by, m, 'earning', 'Travel reimbursement (mobilisation)', new.amount,
              'Paid by them: ' || case new.kind when 'ticket' then 'ticket' when 'local' then 'local fare' when 'food' then 'food on the journey' else 'travel' end
                || coalesce(', ' || nullif(btrim(new.description), ''), '') || ' (' || to_char(j.travel_on, 'DD Mon YYYY') || ')')
      returning id into adj;
    new.adjustment_id := adj;
  end if;
  return new;
end $$;
drop trigger if exists mobilisation_line_guard_trg on public.mobilisation_lines;
create trigger mobilisation_line_guard_trg before insert or update or delete on public.mobilisation_lines for each row execute function public.mobilisation_line_guard();

-- a journey is voided, never deleted (its salary additions are voided with it while their payroll is open)
create or replace function public.mobilisation_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare l record;
begin
  if tg_op = 'DELETE' then raise exception 'A journey is not deleted. Void it.'; end if;
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.voided_at := null; return new; end if;
  if old.voided_at is not null then raise exception 'This journey is voided.'; end if;
  if new.voided_at is not null then
    if btrim(new.void_reason) = '' then raise exception 'Give the reason for voiding it.'; end if;
    for l in select * from public.mobilisation_lines where mobilisation_id = old.id and adjustment_id is not null loop
      if exists (select 1 from public.payroll_adjustments a join public.payroll_runs r on r.project_id = a.project_id and r.pay_month = a.pay_month and r.status = 'approved' where a.id = l.adjustment_id) then
        raise exception 'Part of this journey was already paid with an approved salary, so it cannot be voided.';
      end if;
      update public.payroll_adjustments set voided_at = now() where id = l.adjustment_id and voided_at is null;
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists mobilisation_guard_trg on public.mobilisations;
create trigger mobilisation_guard_trg before insert or update or delete on public.mobilisations for each row execute function public.mobilisation_guard();
