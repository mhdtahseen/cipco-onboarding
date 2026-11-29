-- MRR history, new MRRs and "send again" for bills already on the JSL portal.
-- * Every MRR a bill has had is kept in inventory_mrrs: its lines (item, name, quantity, unit), the gate details it went with (masked: no ID numbers),
--   the requisition number, who raised it and when. A send that succeeds (submitted, or confirmed by an Admin after a check) writes it by itself.
--   Bills already on the portal get their current MRR as #1.
-- * An Admin can edit everything on a bill that is on the portal (rename, quantity, unit, add, remove items): reopen, edit, record again. Operations
--   keep the price-only correction. Stock taken in from an item cannot drop below what was taken in (adjust the stock first).
-- * After that, or at any time, an Admin can raise a new MRR with the lines they tick (inventory_mrr_request), or send an earlier MRR again
--   (p_again). It goes the usual way: gate details (the last ones, editable) → Authorize → morning robot or Send. The robot is given that MRR's lines.
--   A new MRR not sent yet can be cancelled (inventory_mrr_cancel). The robot cannot change or cancel an MRR already on the portal.
-- * While a new MRR is being prepared, the bill's jsl_status cycles none → authorized → sending → submitted as for the first one; jsl_mrr points at it.

alter table public.inventory_bills add column if not exists jsl_mrr uuid;

create table if not exists public.inventory_mrrs (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.inventory_bills(id) on delete cascade,
  seq int not null,
  kind text not null check (kind in ('first', 'new', 'again')),
  again_of uuid references public.inventory_mrrs(id),
  lines jsonb not null,                 -- [{ item_id, name, qty, unit }]
  gate jsonb,                           -- the gate details it went with, masked
  requisition_no text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled')),
  sent_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (bill_id, seq)
);
alter table public.inventory_mrrs enable row level security;
drop policy if exists "mrrs read" on public.inventory_mrrs;
create policy "mrrs read" on public.inventory_mrrs for select to authenticated using (public.is_staff() or public.is_viewer());
grant select on public.inventory_mrrs to authenticated;   -- written only by the functions below

-- is the bill on the portal (now, or with an MRR sent before)?
create or replace function public.inventory_on_portal(p_bill uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.inventory_bills where id = p_bill and jsl_status = 'submitted') or exists (select 1 from public.inventory_mrrs where bill_id = p_bill and status = 'sent') $$;

-- the gate details as they are now, without ID numbers (last 4 only)
create or replace function public.inventory_mrr_gate(p_bill uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.inventory_gatepass; nm text;
begin
  select * into g from public.inventory_gatepass where bill_id = p_bill; if g.bill_id is null then return null; end if;
  if g.received_by = 'hand' then
    nm := case when g.person_source = 'employee' then (select full_name from public.employees where id = g.person_employee_id) else g.person_name end;
    return jsonb_build_object('received_by', 'hand', 'wo', g.wo_no, 'name', coalesce(nm, ''), 'id_type', case when g.person_source = 'employee' then 'Aadhaar' else g.person_id_type end,
      'id_last4', case when g.person_source = 'employee' then '' else right(btrim(coalesce(g.person_id_no, '')), 4) end);
  end if;
  return jsonb_build_object('received_by', 'vehicle', 'wo', g.wo_no, 'vehicle_no', upper(btrim(g.vehicle_no)), 'driver', g.driver_name, 'codriver', g.codriver_name);
end $$;

-- the lines of a bill's first MRR: the items ticked to send, at their portal quantity
create or replace function public.inventory_mrr_lines_now(p_bill uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'name', i.name, 'qty', least(coalesce(i.jsl_qty, i.qty), i.qty), 'unit', i.unit) order by i.line_no), '[]'::jsonb)
  from public.inventory_bill_items i where i.bill_id = p_bill and i.jsl_send $$;

-- a send that reached the portal goes into the history (the robot's report, or an Admin confirming it after a check)
create or replace function public.inventory_mrr_on_submitted() returns trigger language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not (new.jsl_status = 'submitted' and old.jsl_status in ('submitting', 'needs_check')) then return null; end if;
  if new.jsl_mrr is not null then
    update public.inventory_mrrs set status = 'sent', requisition_no = new.jsl_ref, sent_at = coalesce(new.jsl_submitted_at, now()), gate = public.inventory_mrr_gate(new.id) where id = new.jsl_mrr;
    perform set_config('app.inventory', '1', true);
    update public.inventory_bills set jsl_mrr = null where id = new.id;
    perform set_config('app.inventory', '', true);
  else
    select coalesce(max(seq), 0) + 1 into n from public.inventory_mrrs where bill_id = new.id;
    insert into public.inventory_mrrs (bill_id, seq, kind, lines, gate, requisition_no, status, sent_at, created_by)
      values (new.id, n, 'first', public.inventory_mrr_lines_now(new.id), public.inventory_mrr_gate(new.id), new.jsl_ref, 'sent', coalesce(new.jsl_submitted_at, now()), new.jsl_authorized_by);
  end if;
  return null;
end $$;
drop trigger if exists inventory_mrr_on_submitted_trg on public.inventory_bills;
create trigger inventory_mrr_on_submitted_trg after update of jsl_status on public.inventory_bills for each row execute function public.inventory_mrr_on_submitted();

-- bills already on the portal: their MRR is #1
insert into public.inventory_mrrs (bill_id, seq, kind, lines, gate, requisition_no, status, sent_at, created_by)
select b.id, 1, 'first', public.inventory_mrr_lines_now(b.id), public.inventory_mrr_gate(b.id), b.jsl_ref, 'sent', coalesce(b.jsl_submitted_at, b.jsl_authorized_at, b.updated_at), b.jsl_authorized_by
from public.inventory_bills b where b.jsl_status = 'submitted' and not exists (select 1 from public.inventory_mrrs m where m.bill_id = b.id);

-- jsl_mrr is changed only by these functions
create or replace function public.inventory_bill_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.inventory', true) = '1' then new.updated_at := now(); return new; end if;
  if old.voided_at is not null then raise exception 'This entry is void.'; end if;
  if old.status = 'recorded' then raise exception 'This entry is already approved and recorded. Operations or an Admin must reopen it before it can be changed.'; end if;
  if old.status = 'submitted' and not public.is_staff() then raise exception 'This entry is waiting for review, so it cannot be changed. Operations or an Admin will approve it or send it back.'; end if;
  if new.status <> old.status or new.kind <> old.kind or new.source is distinct from old.source or new.source_ref is distinct from old.source_ref or new.direction <> old.direction
     or new.jsl_status <> old.jsl_status or new.jsl_wanted <> old.jsl_wanted or new.voided_at is distinct from old.voided_at or new.project_id <> old.project_id
     or new.recorded_by is distinct from old.recorded_by or new.recorded_at is distinct from old.recorded_at or new.submitted_by is distinct from old.submitted_by or new.submitted_at is distinct from old.submitted_at
     or new.jsl_authorized_by is distinct from old.jsl_authorized_by or new.jsl_authorized_at is distinct from old.jsl_authorized_at or new.jsl_ref is distinct from old.jsl_ref or new.jsl_error is distinct from old.jsl_error or new.jsl_submitted_at is distinct from old.jsl_submitted_at
     or new.jsl_mrr is distinct from old.jsl_mrr then
    raise exception 'An entry''s status can only be changed with its buttons.';
  end if;
  new.updated_at := now(); return new;
end $$;

-- items of a bill on the portal: an Admin may change everything; others only the rate, GST and HSN of what was sent. Stock taken in from an item
-- cannot be left with more than the item's quantity (adjust the stock first).
create or replace function public.inventory_item_portal_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare ref text; got numeric;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select coalesce(sum(m.d_ok + m.d_damaged), 0) into got from public.tool_moves m where m.bill_item_id = old.id and m.voided_at is null and m.kind = 'received';
    if got > 0 and (tg_op = 'DELETE' or new.qty < got) then
      raise exception '% has % taken into stock, so it cannot % that. Adjust the stock in Inventory first.', old.name, trim(to_char(got, 'FM999999990.###')), case when tg_op = 'DELETE' then 'be removed:' else 'go below' end;
    end if;
  end if;
  if not public.inventory_on_portal(coalesce(new.bill_id, old.bill_id)) then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then new.jsl_send := false; return new; end if;   -- added after the first MRR: not on it
  if public.is_admin() then return coalesce(new, old); end if;
  select jsl_ref into ref from public.inventory_bills where id = coalesce(new.bill_id, old.bill_id);
  if tg_op = 'DELETE' then
    if old.jsl_send then raise exception '% is on the JSL portal (MRR %), so it cannot be removed. Only its price can be changed (an Admin can change more).', old.name, coalesce(ref, '?'); end if;
    return old;
  end if;
  if new.jsl_send is distinct from old.jsl_send or new.jsl_qty is distinct from old.jsl_qty then raise exception 'This bill is already on the JSL portal, so the items sent cannot be changed.'; end if;
  if old.jsl_send and (new.name is distinct from old.name or new.qty is distinct from old.qty or new.unit is distinct from old.unit or new.bill_id is distinct from old.bill_id) then
    raise exception '% is on the JSL portal (MRR %): its name, quantity and unit stay as sent. Only the rate, GST and HSN can be changed (an Admin can change more).', old.name, coalesce(ref, '?');
  end if;
  return new;
end $$;

-- a bill on the portal keeps its stock when reopened (as before for "submitted"; now also while a new MRR is being prepared)
create or replace function public.tool_bill_taken_back() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.keep_stock', true) = '1' then return null; end if;
  if public.inventory_on_portal(new.id) and new.voided_at is null then return null; end if;   -- a correction: what went to the portal stays received
  if (old.status = 'recorded' and new.status <> 'recorded') or (old.voided_at is null and new.voided_at is not null) then
    update public.tool_moves set voided_at = now(), voided_by = auth.uid(), void_reason = 'The bill was ' || case when new.voided_at is not null then 'voided' else 'reopened' end || ' in Inventory'
      where voided_at is null and bill_item_id in (select id from public.inventory_bill_items where bill_id = new.id);
  end if;
  return null;
end $$;

-- reopen / void: a bill with any MRR on the portal reopens keeping its portal state; not while the robot is working on it
create or replace function public.inventory_take_back(p_bill uuid, p_void_reason text) returns void language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; on_portal boolean;
begin
  if not public.is_staff() then raise exception 'Only Operations or an Admin can do this.'; end if;
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null then raise exception 'Entry not found.'; end if;
  if b.kind = 'gas' then raise exception 'This entry comes from a gas delivery. Void the delivery on Site supplies instead.'; end if;
  if b.voided_at is not null then raise exception 'This entry is already void.'; end if;
  if p_void_reason is null and b.status <> 'recorded' then raise exception 'Only a recorded entry can be reopened.'; end if;
  if b.jsl_status in ('sending', 'submitting', 'needs_check') then raise exception 'The JSL portal robot is working on this bill (or may have saved it). Wait for it, or settle it first.'; end if;
  on_portal := public.inventory_on_portal(p_bill);
  if on_portal and p_void_reason is not null then raise exception 'This bill is on the JSL portal (MRR %), so it cannot be voided here. Reopen it to correct it instead.', coalesce(b.jsl_ref, '?'); end if;
  perform set_config('app.posting', '1', true);
  delete from public.project_expenses where source = 'inventory_bill' and source_id = p_bill;
  perform set_config('app.posting', '', true);
  perform set_config('app.inventory', '1', true);
  if on_portal then   -- keep everything about the portal: its MRRs, the reference, a new MRR being prepared
    update public.inventory_bills set status = 'draft', recorded_by = null, recorded_at = null, submitted_by = null, submitted_at = null where id = p_bill;
  else
    update public.inventory_bills set jsl_status = 'none', jsl_authorized_by = null, jsl_authorized_at = null, jsl_error = null,
      status = 'draft', recorded_by = null, recorded_at = null, submitted_by = null, submitted_at = null,
      voided_at = case when p_void_reason is null then null else now() end, void_reason = p_void_reason where id = p_bill;
  end if;
  perform set_config('app.inventory', '', true);
  insert into public.inventory_bill_events (bill_id, kind, note) values (p_bill, case when p_void_reason is null then 'reopened' else 'voided' end,
    case when on_portal then 'To correct it. On the JSL portal as MRR ' || coalesce(b.jsl_ref, '?') || '.' else coalesce(p_void_reason, '') end);
end $$;

-- a bill with an MRR on the portal stays a portal bill
create or replace function public.inventory_set_jsl_wanted(p_bill uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills;
begin
  if not public.is_admin() then raise exception 'Only an Admin can choose this.'; end if;
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null then raise exception 'Bill not found.'; end if;
  if b.voided_at is not null then raise exception 'This bill is void.'; end if;
  if b.jsl_wanted = p_on then return; end if;
  if p_on and b.status <> 'recorded' then raise exception 'Record the bill first. Only a recorded bill can be sent to the JSL portal.'; end if;
  if not p_on and (b.jsl_status not in ('none', 'authorized', 'failed') or public.inventory_on_portal(p_bill)) then raise exception 'This bill has gone to the JSL portal (or may have), so it cannot be switched off here.'; end if;
  perform set_config('app.inventory', '1', true);
  update public.inventory_bills set jsl_wanted = p_on,
    jsl_status = case when p_on then jsl_status else 'none' end, jsl_authorized_by = case when p_on then jsl_authorized_by else null end,
    jsl_authorized_at = case when p_on then jsl_authorized_at else null end, jsl_error = case when p_on then jsl_error else null end where id = p_bill;
  perform set_config('app.inventory', '', true);
end $$;

-- the robot's job: a new MRR carries its own lines; the first one the items ticked on the bill (as before)
create or replace function public.inventory_jsl_job(p_bill uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; r public.inventory_jsl_run; g public.inventory_gatepass; e public.employees; items jsonb; j jsonb;
  idk text; idn text; nm text;
begin
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null or b.jsl_status <> 'sending' then raise exception 'This bill is not waiting for the robot (it is %).', coalesce(b.jsl_status, 'missing'); end if;
  select * into r from public.inventory_jsl_run where bill_id = p_bill;
  if r.claimed_at is not null then raise exception 'This send was already picked up.'; end if;
  select * into g from public.inventory_gatepass where bill_id = p_bill;
  if g.bill_id is null or btrim(g.wo_no) = '' then raise exception 'The portal details or work order are missing.'; end if;
  if b.jsl_mrr is not null then
    select jsonb_agg(jsonb_build_object('name', l->>'name', 'qty', (l->>'qty')::numeric, 'unit', l->>'unit') order by ord) into items
      from public.inventory_mrrs m, jsonb_array_elements(m.lines) with ordinality as x(l, ord) where m.id = b.jsl_mrr and m.status = 'pending';
  else
    select jsonb_agg(jsonb_build_object('name', i.name, 'qty', least(coalesce(i.jsl_qty, i.qty), i.qty), 'unit', i.unit) order by i.line_no) into items from public.inventory_bill_items i where i.bill_id = p_bill and i.jsl_send;   -- only the items ticked to send, at their portal quantity
  end if;
  if items is null then raise exception 'No items on this bill are ticked to send to the portal.'; end if;
  j := jsonb_build_object('receivedBy', g.received_by, 'wo', btrim(g.wo_no), 'department', 'MECHANICAL', 'items', items);
  if g.received_by = 'hand' then
    if g.person_source = 'employee' then
      select * into e from public.employees where id = g.person_employee_id;
      if e.id is null or e.aadhaar !~ '^\d{12}$' then raise exception 'The person bringing the material has no valid Aadhaar on their employee record.'; end if;
      nm := e.full_name; idk := 'aadhaar'; idn := e.aadhaar;
    else nm := g.person_name; idk := case when lower(g.person_id_type) like 'aadhaar%' then 'aadhaar' when lower(g.person_id_type) like 'voter%' then 'voter' end; idn := g.person_id_no; end if;
    if btrim(coalesce(nm, '')) = '' or idk is null or btrim(coalesce(idn, '')) = '' then raise exception 'The person bringing the material is incomplete.'; end if;
    j := j || jsonb_build_object('hand', jsonb_build_object('name', upper(btrim(nm)), 'idType', idk, 'idNo', upper(btrim(idn))));
  else
    if btrim(g.vehicle_no) = '' or btrim(g.driver_name) = '' or btrim(g.driver_dl_no) = '' then raise exception 'The vehicle details are incomplete.'; end if;
    j := j || jsonb_build_object('vehicle', jsonb_build_object('vehicleNo', upper(btrim(g.vehicle_no)), 'driverName', upper(btrim(g.driver_name)), 'driverDl', upper(btrim(g.driver_dl_no))));
    if btrim(g.codriver_name) <> '' then
      idk := case when lower(g.codriver_id_type) like 'aadhaar%' then 'aadhaar' when lower(g.codriver_id_type) like 'voter%' then 'voter' end;
      if idk is null or btrim(g.codriver_id_no) = '' then raise exception 'The co-driver details are incomplete.'; end if;
      j := jsonb_set(j, '{vehicle,coDriver}', jsonb_build_object('name', upper(btrim(g.codriver_name)), 'idType', idk, 'idNo', upper(btrim(g.codriver_id_no))));
    end if;
  end if;
  update public.inventory_jsl_run set claimed_at = now(), updated_at = now() where bill_id = p_bill;
  perform public.inventory_jsl_note(p_bill, 'claimed', '');
  return j;
end $$;

-- raise a new MRR (the lines the Admin ticked), or send an earlier one again (p_again: its lines unless others are given)
create or replace function public.inventory_mrr_request(p_bill uuid, p_lines jsonb, p_again uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; a public.inventory_mrrs; ls jsonb; l jsonb; n int; nid uuid; clean jsonb := '[]'::jsonb; q numeric;
begin
  if not public.is_admin() then raise exception 'Only an Admin can raise an MRR.'; end if;
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null or b.voided_at is not null then raise exception 'This bill is void.'; end if;
  if b.status <> 'recorded' then raise exception 'Record the bill first.'; end if;
  if b.jsl_mrr is not null then raise exception 'A new MRR for this bill is already being prepared. Send or cancel it first.'; end if;
  if b.jsl_status <> 'submitted' then raise exception 'This bill''s MRR is not on the portal yet (it is %). Send it the usual way first.', b.jsl_status; end if;
  if p_again is not null then
    select * into a from public.inventory_mrrs where id = p_again and bill_id = p_bill and status = 'sent';
    if a.id is null then raise exception 'That MRR is not one of this bill''s sent MRRs.'; end if;
  end if;
  ls := coalesce(p_lines, a.lines);
  if ls is null or jsonb_typeof(ls) <> 'array' or jsonb_array_length(ls) = 0 then raise exception 'Tick at least one line for the MRR.'; end if;
  for l in select * from jsonb_array_elements(ls) loop
    if btrim(coalesce(l->>'name', '')) = '' then raise exception 'Every line needs a name.'; end if;
    if length(btrim(l->>'name')) > 500 then raise exception '% is longer than the portal takes (500 characters).', left(l->>'name', 40); end if;
    begin q := (l->>'qty')::numeric; exception when others then q := null; end;
    if q is null or q <= 0 then raise exception 'Give % a quantity above 0.', btrim(l->>'name'); end if;
    if length(trim(to_char(q, 'FM9999999990.###'))) > 10 then raise exception 'The quantity of % is too long for the portal.', btrim(l->>'name'); end if;
    if btrim(coalesce(l->>'unit', '')) = '' then raise exception 'Give % a unit.', btrim(l->>'name'); end if;
    if coalesce(l->>'item_id', '') !~ '^[0-9a-fA-F-]{36}$' or not exists (select 1 from public.inventory_bill_items where id = (l->>'item_id')::uuid and bill_id = p_bill) then l := l - 'item_id'; end if;
    clean := clean || jsonb_build_array(jsonb_build_object('item_id', nullif(l->>'item_id', ''), 'name', upper(regexp_replace(btrim(l->>'name'), '\s+', ' ', 'g')), 'qty', q, 'unit', btrim(l->>'unit')));
  end loop;
  select coalesce(max(seq), 0) + 1 into n from public.inventory_mrrs where bill_id = p_bill;
  insert into public.inventory_mrrs (bill_id, seq, kind, again_of, lines, status) values (p_bill, n, case when p_again is null then 'new' else 'again' end, p_again, clean, 'pending') returning id into nid;
  perform set_config('app.inventory', '1', true);
  update public.inventory_bills set jsl_mrr = nid, jsl_status = 'none', jsl_authorized_by = null, jsl_authorized_at = null, jsl_error = null where id = p_bill;
  perform set_config('app.inventory', '', true);
  perform public.inventory_jsl_note(p_bill, 'mrr_raised', format('#%s %s, %s line(s)', n, case when p_again is null then 'new' else 'again' end, jsonb_array_length(clean)));
  return nid;
end $$;

-- cancel a new MRR that has not gone yet: the bill is back to its last MRR on the portal
create or replace function public.inventory_mrr_cancel(p_bill uuid) returns void language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; ref text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this.'; end if;
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null or b.jsl_mrr is null then raise exception 'There is no new MRR being prepared for this bill.'; end if;
  if b.jsl_status not in ('none', 'authorized', 'failed') then raise exception 'The robot is working on this MRR (or may have saved it), so it cannot be cancelled now.'; end if;
  update public.inventory_mrrs set status = 'cancelled' where id = b.jsl_mrr;
  select requisition_no into ref from public.inventory_mrrs where bill_id = p_bill and status = 'sent' order by seq desc limit 1;
  perform set_config('app.inventory', '1', true);
  update public.inventory_bills set jsl_mrr = null, jsl_status = 'submitted', jsl_ref = coalesce(ref, jsl_ref), jsl_authorized_by = null, jsl_authorized_at = null, jsl_error = null where id = p_bill;
  perform set_config('app.inventory', '', true);
  perform public.inventory_jsl_note(p_bill, 'mrr_cancelled', '');
end $$;

grant execute on function public.inventory_mrr_request(uuid, jsonb, uuid), public.inventory_mrr_cancel(uuid) to authenticated;
