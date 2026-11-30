-- Tea settings per project (after 2026-11-tea.sql): the default tea vendor, and which rounds are served (morning, evening, both, or none = tea off).
-- Set under Meals → Vendors & prices. The Attendance Tea card starts with the default vendor and shows only the rounds served
-- (a round switched off still shows on a day that already has a count for it, so it can be corrected; counts already entered are still billed).

alter table public.projects add column if not exists tea_vendor_id uuid references public.food_vendors(id) on delete set null;
alter table public.projects add column if not exists tea_rounds text[] not null default array['morning', 'evening']::text[];
alter table public.projects drop constraint if exists projects_tea_rounds_check;
alter table public.projects add constraint projects_tea_rounds_check check (tea_rounds <@ array['morning', 'evening']::text[]);

-- the default tea vendor must be one of the project's vendors
create or replace function public.projects_tea_vendor_check() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.tea_vendor_id is not null and new.tea_vendor_id is distinct from old.tea_vendor_id
     and not exists (select 1 from public.food_vendors f where f.id = new.tea_vendor_id and f.project_id = new.id) then
    raise exception 'That vendor is not set up for this project.';
  end if;
  return new;
end $$;
drop trigger if exists projects_tea_vendor_check_trg on public.projects;
create trigger projects_tea_vendor_check_trg before update of tea_vendor_id on public.projects for each row execute function public.projects_tea_vendor_check();
