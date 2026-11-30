-- Day rooms: rooms under a landlord rented by the day on site visits, billed by the stay.
-- * accommodation_rooms.billing: 'monthly' (as before) or 'daily'. A day room keeps a monthly rate in accommodation_rents; it is never billed by month.
-- * accommodation_stays: one stay of one or more day rooms: from (check in) to (check out, empty while still there), how many rooms.
--   The rate is the room's monthly rent in force on the first day, divided by 30, for every day from the first to the last, both included:
--   ₹13,000 a month, 3 rooms, 3–9 Dec = 13000 / 30 × 7 × 3 = ₹9,100. Due on the last day; it counts in the month it ends.
-- * A stay is paid like rent (accommodation_payments, with stay_id, for the month it ends): it posts the Accommodation expense as any rent payment does.
--   A stay with payments cannot be changed or removed: void the payment first.

alter table public.accommodation_rooms add column if not exists billing text not null default 'monthly';
alter table public.accommodation_rooms drop constraint if exists accommodation_rooms_billing_check;
alter table public.accommodation_rooms add constraint accommodation_rooms_billing_check check (billing in ('monthly', 'daily'));

create table if not exists public.accommodation_stays (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.accommodation_rooms(id) on delete cascade,
  from_date date not null,
  to_date date,
  rooms int not null default 1 check (rooms between 1 and 50),
  rate_month numeric not null default 0,         -- the monthly rent on the first day (set by the database)
  amount numeric generated always as (case when to_date is null then null else round(rate_month / 30 * (to_date - from_date + 1) * rooms, 2) end) stored,
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (to_date is null or to_date >= from_date)
);
create index if not exists accommodation_stays_room on public.accommodation_stays (room_id, from_date);
alter table public.accommodation_stays enable row level security;
drop policy if exists "staff all" on public.accommodation_stays; drop policy if exists "viewer read" on public.accommodation_stays;
create policy "staff all" on public.accommodation_stays for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "viewer read" on public.accommodation_stays for select to authenticated using (public.is_viewer());
grant select, insert, update, delete on public.accommodation_stays to authenticated;

alter table public.accommodation_payments add column if not exists stay_id uuid references public.accommodation_stays(id);
create index if not exists accommodation_payments_stay on public.accommodation_payments (stay_id) where stay_id is not null;

-- a stay: only on a day room; the rate from the rent in force on its first day; nothing changes once it has a payment; no two open stays of one room
create or replace function public.accommodation_stay_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare r public.accommodation_rooms; paid boolean;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select exists (select 1 from public.accommodation_payments where stay_id = old.id and voided_at is null) into paid;
    if paid then raise exception 'This stay is paid. Void its payment first, then change it.'; end if;
    if tg_op = 'DELETE' then return old; end if;
  end if;
  select * into r from public.accommodation_rooms where id = new.room_id;
  if r.id is null or r.billing <> 'daily' then raise exception 'Stays are only for rooms rented by the day.'; end if;
  if new.to_date is null and exists (select 1 from public.accommodation_stays s where s.room_id = new.room_id and s.to_date is null and s.id <> new.id) then
    raise exception '% already has a stay in progress. Check it out first.', r.name;
  end if;
  if new.to_date is not null and new.to_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The last day cannot be in the future. Check out on the day you leave.'; end if;
  select x.rent into new.rate_month from public.accommodation_rents x where x.room_id = new.room_id and x.effective_from <= new.from_date order by x.effective_from desc limit 1;
  if new.rate_month is null then select x.rent into new.rate_month from public.accommodation_rents x where x.room_id = new.room_id order by x.effective_from limit 1; end if;
  if new.rate_month is null or new.rate_month <= 0 then raise exception 'Set the monthly rent of % first.', r.name; end if;
  new.note := btrim(coalesce(new.note, ''));
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists accommodation_stay_guard_trg on public.accommodation_stays;
create trigger accommodation_stay_guard_trg before insert or update or delete on public.accommodation_stays for each row execute function public.accommodation_stay_guard();

-- a payment for a stay: for that stay's room, after it has ended, for the month it ended
create or replace function public.accommodation_stay_payment() returns trigger language plpgsql security definer set search_path = public as $$
declare s public.accommodation_stays;
begin
  if new.stay_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.stay_id is not distinct from old.stay_id then return new; end if;
  select * into s from public.accommodation_stays where id = new.stay_id;
  if s.id is null or s.room_id <> new.room_id then raise exception 'That stay is not for this room.'; end if;
  if s.to_date is null then raise exception 'Check the stay out first: it is paid once it has ended.'; end if;
  new.for_month := date_trunc('month', s.to_date)::date;
  return new;
end $$;
drop trigger if exists accommodation_stay_payment_trg on public.accommodation_payments;
create trigger accommodation_stay_payment_trg before insert or update of stay_id on public.accommodation_payments for each row execute function public.accommodation_stay_payment();

-- a room that has had stays stays a day room; a room that has had monthly rent paid stays monthly
create or replace function public.accommodation_room_billing_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.billing is distinct from old.billing then
    if exists (select 1 from public.accommodation_stays where room_id = old.id) then raise exception '% has stays, so it stays a room rented by the day.', old.name; end if;
    if exists (select 1 from public.accommodation_payments where room_id = old.id and voided_at is null) then raise exception '% has rent paid by the month, so it stays a monthly room.', old.name; end if;
  end if;
  return new;
end $$;
drop trigger if exists accommodation_room_billing_guard_trg on public.accommodation_rooms;
create trigger accommodation_room_billing_guard_trg before update of billing on public.accommodation_rooms for each row execute function public.accommodation_room_billing_guard();
