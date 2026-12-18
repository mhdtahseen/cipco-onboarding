-- Hired machines, step 3 of 4 (docs/HIRED_MACHINES.md): diesel we buy at a pump for hired machines. Run AFTER 2026-12-machines-hire.sql. Safe to run again.
--   * diesel_purchases: cans filled at a pump: litres, amount, the pump's bill, and what ferrying the cans cost (an auto, a tempo...). Entered by anyone on the
--     site; Operations / Admin approve it (their own entries are approved as they are saved). Approved = posted to the project's expenses, category "Diesel":
--     one line for the diesel and one for the ferrying. Changing an approved purchase moves its expenses with it; voiding it removes them.
--   * diesel_fills: litres poured from the cans into a machine, with the hour meter if it can be read. Bought − poured = what is in the cans at the site.
--     Litres per hour per machine is worked out on the screen from the fills and the hours logged.

create table if not exists public.diesel_purchases (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  bought_on date not null,
  pump text not null default '',
  litres numeric(10,2) not null check (litres > 0),
  amount numeric(12,2) not null check (amount > 0),
  bill_path text check (bill_path is null or bill_path ~ '^machines/[0-9a-f-]{36}/'),
  transport_amount numeric(12,2) not null default 0 check (transport_amount >= 0),
  transport_note text not null default '',               -- e.g. "auto, 2 trips"
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved')),
  approved_by uuid, approved_at timestamptz,
  entered_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
create index if not exists diesel_purchases_project on public.diesel_purchases (project_id, bought_on desc);

create table if not exists public.diesel_fills (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  item_id uuid not null references public.equipment_items(id),
  hire_id uuid references public.equipment_hires(id),
  filled_at timestamptz not null default now(),
  work_date date,
  litres numeric(8,2) not null check (litres > 0),
  hmr numeric(10,1) check (hmr is null or hmr >= 0),
  note text not null default '',
  entered_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz
);
create index if not exists diesel_fills_project on public.diesel_fills (project_id, work_date desc);

create or replace function public.diesel_purchase_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare staff boolean := public.is_staff();
begin
  if tg_op = 'INSERT' then
    new.entered_by := auth.uid(); new.voided_at := null;
    if staff then new.status := 'approved'; new.approved_by := auth.uid(); new.approved_at := now(); else new.status := 'pending'; new.approved_by := null; new.approved_at := null; end if;
  else
    if new.project_id <> old.project_id or new.entered_by is distinct from old.entered_by then raise exception 'Void it and enter it again.'; end if;
    if not staff then
      if old.status <> 'pending' or old.entered_by is distinct from auth.uid() then raise exception 'Only Operations or the Admin can change an approved purchase, or someone else''s.'; end if;
      if new.status <> old.status then raise exception 'Only Operations or the Admin approve diesel purchases.'; end if;
    elsif new.status = 'approved' and old.status = 'pending' then new.approved_by := auth.uid(); new.approved_at := now();
    elsif new.status = 'pending' and old.status = 'approved' then new.approved_by := null; new.approved_at := null;
    end if;
  end if;
  if new.bought_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date is still to come.'; end if;
  return new;
end $$;
drop trigger if exists diesel_purchase_guard_trg on public.diesel_purchases;
create trigger diesel_purchase_guard_trg before insert or update on public.diesel_purchases for each row execute function public.diesel_purchase_guard();

-- an approved, live purchase = its expense lines; anything else = none
create or replace function public.diesel_purchase_post() returns trigger language plpgsql security definer set search_path = public as $$
declare cat uuid; live boolean := new.status = 'approved' and new.voided_at is null;
begin
  if to_regclass('public.project_expenses') is null then return null; end if;
  perform set_config('app.posting', '1', true);
  delete from public.project_expenses where source in ('diesel', 'diesel_transport') and source_id = new.id;
  if live then
    select id into cat from public.expense_categories where lower(btrim(name)) = 'diesel' limit 1;
    if cat is null then insert into public.expense_categories (name) values ('Diesel') returning id into cat; end if;
    insert into public.project_expenses (project_id, category_id, expense_date, amount, description, source, source_id, created_by, bill_path)
    values (new.project_id, cat, new.bought_on, new.amount, 'Diesel · ' || trim(to_char(new.litres, 'FM999990.##')) || ' L' || coalesce(' · ' || nullif(btrim(new.pump), ''), ''), 'diesel', new.id, auth.uid(), new.bill_path);
    if new.transport_amount > 0 then
      insert into public.project_expenses (project_id, category_id, expense_date, amount, description, source, source_id, created_by)
      values (new.project_id, cat, new.bought_on, new.transport_amount, 'Diesel ferrying' || coalesce(' · ' || nullif(btrim(new.transport_note), ''), ''), 'diesel_transport', new.id, auth.uid());
    end if;
  end if;
  perform set_config('app.posting', '', true);
  return null;
end $$;
drop trigger if exists diesel_purchase_post_trg on public.diesel_purchases;
create trigger diesel_purchase_post_trg after insert or update on public.diesel_purchases for each row execute function public.diesel_purchase_post();

-- a fill: a machine on a hire on this project that day; a correction or void by the Site Engineer and above, or whoever entered it within 24 hours
create or replace function public.diesel_fill_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r text := public.app_role();
begin
  if tg_op = 'UPDATE' then
    if new.project_id <> old.project_id or new.item_id <> old.item_id or new.entered_by is distinct from old.entered_by then raise exception 'Void it and enter it again.'; end if;
    if not (r in ('site_engineer', 'staff', 'admin') or (old.entered_by = auth.uid() and now() - old.created_at < interval '24 hours')) then
      raise exception 'You can correct your own entry for 24 hours. Ask the Site Engineer.'; end if;
  else new.entered_by := auth.uid(); new.voided_at := null; end if;
  if new.filled_at > now() + interval '5 minutes' then raise exception 'The time is still to come.'; end if;
  new.work_date := (new.filled_at at time zone 'Asia/Kolkata')::date;
  select hr.id into new.hire_id from public.equipment_hires hr join public.equipment_hire_units u on u.hire_id = hr.id
   where hr.project_id = new.project_id and u.item_id = new.item_id and hr.voided_at is null
     and new.work_date between hr.on_hire and coalesce(hr.off_hire, 'infinity'::date) and new.work_date between u.from_date and coalesce(u.to_date, 'infinity'::date) limit 1;
  if new.hire_id is null then raise exception 'That machine is not on a hire on this project on that day.'; end if;
  return new;
end $$;
drop trigger if exists diesel_fill_guard_trg on public.diesel_fills;
create trigger diesel_fill_guard_trg before insert or update on public.diesel_fills for each row execute function public.diesel_fill_guard();
revoke all on function public.diesel_purchase_guard(), public.diesel_purchase_post(), public.diesel_fill_guard() from public, anon, authenticated;

alter table public.diesel_purchases enable row level security;
alter table public.diesel_fills enable row level security;
drop policy if exists "diesel buy read" on public.diesel_purchases;
create policy "diesel buy read" on public.diesel_purchases for select to authenticated using (public.can_attend(project_id) or public.is_viewer());
drop policy if exists "diesel buy ins" on public.diesel_purchases;
create policy "diesel buy ins" on public.diesel_purchases for insert to authenticated with check (public.app_role() in ('supervisor', 'site_engineer', 'staff', 'admin') and public.can_attend(project_id));
drop policy if exists "diesel buy upd" on public.diesel_purchases;
create policy "diesel buy upd" on public.diesel_purchases for update to authenticated using (public.can_attend(project_id) and public.app_role() <> 'viewer') with check (public.can_attend(project_id));
drop policy if exists "diesel fill read" on public.diesel_fills;
create policy "diesel fill read" on public.diesel_fills for select to authenticated using (public.can_attend(project_id) or public.is_viewer());
drop policy if exists "diesel fill ins" on public.diesel_fills;
create policy "diesel fill ins" on public.diesel_fills for insert to authenticated with check (public.app_role() in ('supervisor', 'site_engineer', 'staff', 'admin') and public.can_attend(project_id));
drop policy if exists "diesel fill upd" on public.diesel_fills;
create policy "diesel fill upd" on public.diesel_fills for update to authenticated using (public.can_attend(project_id) and public.app_role() <> 'viewer') with check (public.can_attend(project_id));
