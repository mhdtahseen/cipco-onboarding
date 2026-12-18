-- Hired machines, step 2 of 4 (docs/HIRED_MACHINES.md): monthly hire terms and hour-meter readings. Run AFTER 2026-12-machines-hire.sql. Safe to run again.
--   * equipment_hire_terms: one row per monthly hire, Operations / Admin only (money). Every field may be left empty and filled in later: the app checks only
--     what is filled in (no rent = "rent not entered yet" on the bill check; no included hours = no overtime worked out; no breakdown allowance = no deduction).
--   * equipment_logs.hmr_start / hmr_end: the machine's hour meter at Start and Stop, with a photo of the meter (optional; asked for on monthly machines).

create table if not exists public.equipment_hire_terms (
  hire_id uuid primary key references public.equipment_hires(id) on delete cascade,
  rent_month numeric(12,2) check (rent_month is null or rent_month >= 0),        -- per calendar month, before GST
  gst_pct numeric(5,2) not null default 18 check (gst_pct between 0 and 28),
  cycle text not null default 'month_end' check (cycle in ('month_end', 'month_advance', 'days30')),
  hours_day numeric(5,2) check (hours_day is null or hours_day between 1 and 24),   -- included hours a day; beyond = overtime
  ot_rate numeric(12,2) check (ot_rate is null or ot_rate >= 0),                  -- per overtime hour
  sundays text check (sundays is null or sundays in ('included', 'extra')),       -- Sunday work: covered by the rent, or paid extra per Sunday worked
  sunday_rate numeric(12,2) check (sunday_rate is null or sunday_rate >= 0),
  breakdown_free_hours numeric(6,2) check (breakdown_free_hours is null or breakdown_free_hours >= 0),   -- breakdown hours in a month allowed before rent is cut
  terms_text text not null default '',
  quotation_path text check (quotation_path is null or quotation_path ~ '^machines/[0-9a-f-]{36}/'),
  quotation_name text not null default '',
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.equipment_hire_terms enable row level security;
drop policy if exists "terms staff" on public.equipment_hire_terms;
create policy "terms staff" on public.equipment_hire_terms for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists "terms viewer" on public.equipment_hire_terms;
create policy "terms viewer" on public.equipment_hire_terms for select to authenticated using (public.is_viewer());

alter table public.equipment_logs add column if not exists hmr_start numeric(10,1);
alter table public.equipment_logs add column if not exists hmr_end numeric(10,1);
alter table public.equipment_logs add column if not exists hmr_start_path text;
alter table public.equipment_logs add column if not exists hmr_end_path text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'equipment_logs_hmr_check') then
    alter table public.equipment_logs add constraint equipment_logs_hmr_check check ((hmr_start is null or hmr_start >= 0) and (hmr_end is null or hmr_start is null or hmr_end >= hmr_start)
      and (hmr_start_path is null or hmr_start_path ~ '^machines/[0-9a-f-]{36}/') and (hmr_end_path is null or hmr_end_path ~ '^machines/[0-9a-f-]{36}/'));
  end if;
end $$;

-- the log trigger from step 1, now also guarding the meter readings: the closing reading comes with the Stop (anyone on the site);
-- changing a reading afterwards is for the Site Engineer and above, or the Supervisor who made the entry within 24 hours
create or replace function public.equipment_log_hire() returns trigger language plpgsql security definer set search_path = public as $$
declare hid uuid; r text := public.app_role(); stopping boolean;
begin
  if tg_op = 'UPDATE' and (new.hmr_start, new.hmr_end, new.hmr_start_path, new.hmr_end_path) is distinct from (old.hmr_start, old.hmr_end, old.hmr_start_path, old.hmr_end_path) then
    stopping := old.end_at is null and new.end_at is not null and new.hmr_start is not distinct from old.hmr_start and new.hmr_start_path is not distinct from old.hmr_start_path;
    if not stopping and not (r in ('site_engineer', 'staff', 'admin') or (r = 'supervisor' and old.entered_by = auth.uid() and now() - old.created_at < interval '24 hours')) then
      raise exception 'A Supervisor can correct their own meter reading for 24 hours. Ask the Site Engineer.'; end if;
  end if;
  if tg_op = 'UPDATE' and new.work_date is not distinct from old.work_date then return new; end if;
  select hr.id into hid from public.equipment_hires hr join public.equipment_hire_units u on u.hire_id = hr.id
   where hr.project_id = new.project_id and u.item_id = new.item_id and hr.voided_at is null
     and new.work_date between hr.on_hire and coalesce(hr.off_hire, 'infinity'::date) and new.work_date between u.from_date and coalesce(u.to_date, 'infinity'::date) limit 1;
  if tg_op = 'INSERT' then
    if hid is null then raise exception 'This machine is not on a hire on this project on %. Operations puts machines on a hire under Hires.', to_char(new.work_date, 'FMDD Mon'); end if;
    new.docs_warning := nullif(array_to_string(public.machine_doc_issues(new.project_id, new.item_id, new.work_date), ' · '), '');
  end if;
  if hid is not null then new.hire_id := hid; end if;
  return new;
end $$;
revoke all on function public.equipment_log_hire() from public, anon, authenticated;
