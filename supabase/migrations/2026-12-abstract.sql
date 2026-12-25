-- Measurements and the abstract of a running bill (2026-12-24). Run AFTER 2026-10-invoicing.sql. Safe to run again. Admin only, like invoicing.
--
-- The abstract is the detailed view of an invoice: for every work-order line billed, the measurements that add up to the quantity billed.
--   * wo_measurements: measurement rows against a work-order line. They are entered on the work order, before or without a bill.
--       plate   nos x L x B x T (mm) x 7.85 g/cm3          -> kg
--       length  nos x L (mm) x kg per metre (bar, angle…)   -> kg
--       weight  nos x kg each (equipment, from the packing list) -> kg; may be listed first and weighed later
--       pipe    nos x diameter (inch) x length (m)          -> inch-dia-metre
--       count   nos (valves, boxes, or a quantity read off a slip)
--       note    a line of text printed under the sheet (hold-up, basis of a part claim…); counts nothing
--     pct is the share claimed (a stage of part-complete work); is_part lists a component of the row above without counting it twice.
--     The weight and the quantity (in the line's unit) are worked out here, never typed.
--   * A draft bill takes the measurements not yet billed (invoice_take_measurements); the bill's quantities are set from them.
--     Equipment still without a weight, and lines with nothing measured yet, stay behind for a later bill.
--   * Issued: the bill's measurements are locked. Cancelled: they are released, so the corrected bill can take them again.

create table if not exists public.wo_measurements (
  id uuid primary key default gen_random_uuid(),
  work_order_id uuid not null references public.work_orders(id) on delete cascade,
  work_order_item_id uuid not null references public.work_order_items(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete set null,   -- the bill that claims it; null = not billed yet
  sort int not null default 0,
  kind text not null check (kind in ('plate', 'length', 'weight', 'pipe', 'count', 'note')),
  label text not null check (btrim(label) <> ''),
  ref text,                                   -- drawing / mark no., packing list, alignment protocol
  l_mm numeric(12,2), b_mm numeric(12,2), t_mm numeric(8,2),
  nos numeric(12,3) not null default 1 check (nos >= 0),
  unit_wt numeric(14,4),                      -- kg per metre (length) or kg each (weight)
  dia_in numeric(8,3), length_m numeric(12,3),
  pct numeric(5,2) not null default 100 check (pct > 0 and pct <= 100),
  is_part boolean not null default false,     -- a component of the row above: listed, not counted
  hold boolean not null default false,        -- kept back from the next bill
  measured_on date,
  weight_kg numeric(16,2),                    -- worked out (weight kinds)
  qty numeric(18,5) not null default 0,       -- worked out, in the line's unit
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wo_measurements_item on public.wo_measurements (work_order_item_id, sort);
create index if not exists wo_measurements_invoice on public.wo_measurements (invoice_id);
alter table public.invoices add column if not exists abstract_reason text;   -- why it was issued with quantities that differ from the measurements

create or replace function public.wo_measurement_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare it public.work_order_items; st text; kg numeric; q numeric; u text;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.invoice_id is not null then
    select status into st from public.invoices where id = old.invoice_id;
    if st = 'issued' then raise exception 'This measurement is on an issued invoice and cannot be changed. Cancel the invoice to correct it.'; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  select * into it from public.work_order_items where id = new.work_order_item_id;
  if not found or it.work_order_id <> new.work_order_id then raise exception 'That line is not on this work order.'; end if;
  if tg_op = 'UPDATE' and (new.work_order_id <> old.work_order_id or new.work_order_item_id <> old.work_order_item_id) then raise exception 'A measurement cannot move to another line. Remove it and add it there.'; end if;
  if new.invoice_id is not null and (tg_op = 'INSERT' or new.invoice_id is distinct from old.invoice_id) then
    select status into st from public.invoices where id = new.invoice_id and work_order_id = new.work_order_id;
    if st is distinct from 'draft' then raise exception 'Measurements can only be put on a draft bill of the same work order.'; end if;
  end if;
  u := upper(btrim(coalesce(it.unit, '')));
  kg := null; q := 0;
  if new.kind = 'plate' then
    if not (coalesce(new.l_mm, 0) > 0 and coalesce(new.b_mm, 0) > 0 and coalesce(new.t_mm, 0) > 0) then raise exception 'A plate needs its length, breadth and thickness in mm.'; end if;
    kg := new.nos * new.l_mm * new.b_mm * new.t_mm * 0.00000785;
  elsif new.kind = 'length' then
    if not (coalesce(new.l_mm, 0) > 0 and coalesce(new.unit_wt, 0) > 0) then raise exception 'Enter the length in mm and the weight in kg per metre.'; end if;
    kg := new.nos * new.l_mm / 1000 * new.unit_wt;
  elsif new.kind = 'weight' then
    kg := new.nos * coalesce(new.unit_wt, 0);   -- no weight yet: listed, counts nothing until the packing-list weight is entered
  elsif new.kind = 'pipe' then
    if not (coalesce(new.dia_in, 0) > 0 and coalesce(new.length_m, 0) > 0) then raise exception 'Enter the pipe diameter in inches and the length in metres.'; end if;
    q := new.nos * new.dia_in * new.length_m;
  elsif new.kind = 'count' then
    q := new.nos;
  end if;
  if kg is not null then
    kg := round(kg * new.pct / 100, 2);
    if u in ('MT', 'TON', 'TONNE', 'TONNES') then q := kg / 1000;
    elsif u in ('KG', 'KGS') then q := kg;
    else raise exception 'This line is measured in %, not by weight: use Pipe or Quantity.', coalesce(nullif(it.unit, ''), 'its own unit'); end if;
  else
    q := q * new.pct / 100;
  end if;
  new.weight_kg := kg;
  new.qty := case when new.is_part or new.kind = 'note' then 0 else round(q, 5) end;
  if tg_op = 'INSERT' then new.created_by := coalesce(new.created_by, auth.uid()); end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists wo_measurement_guard_trg on public.wo_measurements;
create trigger wo_measurement_guard_trg before insert or update or delete on public.wo_measurements for each row execute function public.wo_measurement_guard();

-- a draft bill takes the measurements of its work order that are not billed yet, not held back, and count something
create or replace function public.invoice_take_measurements(p_invoice uuid) returns int language plpgsql security definer set search_path = public as $$
declare inv public.invoices; n int;
begin
  if not public.is_admin() then raise exception 'Only an Admin can prepare a bill.'; end if;
  select * into inv from public.invoices where id = p_invoice for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if inv.status <> 'draft' then raise exception 'Only a draft bill can take measurements.'; end if;
  -- only what counts: a line with nothing measured yet stays whole (its list, parts and notes), and equipment without a weight waits for it,
  -- so that issuing this bill does not lock rows that are still to be weighed
  update public.wo_measurements m set invoice_id = p_invoice
  where m.work_order_id = inv.work_order_id and m.invoice_id is null and not m.hold
    and not (m.kind = 'weight' and not m.is_part and coalesce(m.unit_wt, 0) = 0)
    and (select coalesce(sum(x.qty), 0) from public.wo_measurements x where x.work_order_item_id = m.work_order_item_id and x.invoice_id is null and not x.hold) > 0;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.invoice_take_measurements(uuid) from public, anon;
grant execute on function public.invoice_take_measurements(uuid) to authenticated;

-- a cancelled invoice gives its measurements back, so the corrected bill can take them
create or replace function public.invoice_release_measurements() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then update public.wo_measurements set invoice_id = null where invoice_id = new.id; end if;
  return new;
end $$;
drop trigger if exists invoice_release_measurements_trg on public.invoices;
create trigger invoice_release_measurements_trg after update on public.invoices for each row execute function public.invoice_release_measurements();
revoke all on function public.wo_measurement_guard(), public.invoice_release_measurements() from public, anon, authenticated;

alter table public.wo_measurements enable row level security;
drop policy if exists "admin measurements" on public.wo_measurements;
create policy "admin measurements" on public.wo_measurements for all using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.wo_measurements to authenticated;
