-- Tea: food vendors sometimes serve tea. It is counted by the cup, per round (morning, evening), not per person, on the Attendance page,
-- and billed to the vendor at their tea price (a dated price like the meals). It joins the vendor's meal cost, bills check, Payments due and forecasts.
-- * meal_rates.meal may now be 'tea' (price per cup).
-- * tea_counts: one row per project, day and round: the vendor and the cups. Written under the same day lock as attendance (check_write: 11 PM,
--   Admin, unlock grants). A day covered by an approved bill of the vendor cannot change (reopen or void the bill first).

alter table public.meal_rates drop constraint if exists meal_rates_meal_check;
alter table public.meal_rates add constraint meal_rates_meal_check check (meal in ('breakfast', 'lunch', 'dinner', 'tea'));

create table if not exists public.tea_counts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  round text not null check (round in ('morning', 'evening')),
  vendor_id uuid not null references public.food_vendors(id),
  cups int not null check (cups between 0 and 5000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (project_id, work_date, round)
);
create index if not exists tea_counts_vendor on public.tea_counts (vendor_id, work_date);
alter table public.tea_counts enable row level security;
drop policy if exists "tea access" on public.tea_counts; drop policy if exists "viewer read" on public.tea_counts;
create policy "tea access" on public.tea_counts for all to authenticated using (public.can_attend(project_id)) with check (public.can_attend(project_id));
create policy "viewer read" on public.tea_counts for select to authenticated using (public.is_viewer());
grant select, insert, update, delete on public.tea_counts to authenticated;

create or replace function public.tea_counts_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := public.app_role();
begin
  if r is null then raise exception 'You do not have access to attendance.'; end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.check_write(old.project_id, old.work_date);
    if exists (select 1 from public.vendor_bills b where b.vendor_id = old.vendor_id and b.status = 'approved' and b.voided_at is null and old.work_date between coalesce(b.bill_from, b.bill_month) and coalesce(b.bill_to, (date_trunc('month', b.bill_month) + interval '1 month - 1 day')::date)) then
      raise exception 'Tea on % is in an approved bill of that vendor. Reopen or void the bill first.', to_char(old.work_date, 'DD Mon');
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  perform public.check_write(new.project_id, new.work_date);
  if not exists (select 1 from public.food_vendors f where f.id = new.vendor_id and f.project_id = new.project_id) then raise exception 'That vendor is not set up for this project.'; end if;
  if exists (select 1 from public.vendor_bills b where b.vendor_id = new.vendor_id and b.status = 'approved' and b.voided_at is null and new.work_date between coalesce(b.bill_from, b.bill_month) and coalesce(b.bill_to, (date_trunc('month', b.bill_month) + interval '1 month - 1 day')::date)) then
    raise exception 'Tea on % is in an approved bill of that vendor. Reopen or void the bill first.', to_char(new.work_date, 'DD Mon');
  end if;
  new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists tea_counts_guard_trg on public.tea_counts;
create trigger tea_counts_guard_trg before insert or update or delete on public.tea_counts for each row execute function public.tea_counts_guard();
