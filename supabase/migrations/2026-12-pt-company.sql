-- Professional tax the company pays itself, without deducting it from the person (October 2026: PT was not deducted that month and the company bears it).
-- One row per person and month. It adds to the month's Professional tax due (Payroll → Statutory, Payments due) and never to the person's pay or slip;
-- the approved payroll lines are not touched. Payroll is Admin only, so this is too. Safe to run again.
create table if not exists public.payroll_pt_company (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  pay_month date not null,
  employee_id uuid not null references public.employees(id),
  amount numeric(12,2) not null check (amount > 0),
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (project_id, pay_month, employee_id)
);
alter table public.payroll_pt_company enable row level security;
drop policy if exists "admin all" on public.payroll_pt_company;
create policy "admin all" on public.payroll_pt_company for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.payroll_pt_company to authenticated;
