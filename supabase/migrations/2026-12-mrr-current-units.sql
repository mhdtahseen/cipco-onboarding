-- A new MRR (or one sent again) is sent with each line's item name and unit as they are on the bill at send time, not as when it was raised:
-- a unit corrected on the bill (e.g. Kg -> No) reaches the gate, also on a retry after a failed send. The MRR's lines are updated to what is sent,
-- so its history shows what actually went. Lines whose item is no longer on the bill go as they were. (After 2026-11-inventory-mrr-history.sql.)

create or replace function public.inventory_jsl_job(p_bill uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; r public.inventory_jsl_run; g public.inventory_gatepass; e public.employees; items jsonb; j jsonb;
  idk text; idn text; nm text; fresh jsonb;
begin
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null or b.jsl_status <> 'sending' then raise exception 'This bill is not waiting for the robot (it is %).', coalesce(b.jsl_status, 'missing'); end if;
  select * into r from public.inventory_jsl_run where bill_id = p_bill;
  if r.claimed_at is not null then raise exception 'This send was already picked up.'; end if;
  select * into g from public.inventory_gatepass where bill_id = p_bill;
  if g.bill_id is null or btrim(g.wo_no) = '' then raise exception 'The portal details or work order are missing.'; end if;
  if b.jsl_mrr is not null then
    -- the MRR's lines, each with its item's name and unit as they are on the bill now (corrected after it was raised: the gate gets the right one);
    -- the MRR keeps what is actually sent
    select jsonb_agg(jsonb_build_object('item_id', l->>'item_id', 'name', upper(coalesce(i.name, l->>'name')), 'qty', (l->>'qty')::numeric, 'unit', coalesce(i.unit, l->>'unit')) order by ord) into fresh
      from public.inventory_mrrs m cross join lateral jsonb_array_elements(m.lines) with ordinality as x(l, ord)
      left join public.inventory_bill_items i on i.bill_id = p_bill and (l->>'item_id') ~ '^[0-9a-fA-F-]{36}$' and i.id = (l->>'item_id')::uuid
      where m.id = b.jsl_mrr and m.status = 'pending';
    if fresh is not null then update public.inventory_mrrs set lines = fresh where id = b.jsl_mrr; end if;
    select jsonb_agg(jsonb_build_object('name', l->>'name', 'qty', (l->>'qty')::numeric, 'unit', l->>'unit') order by ord) into items
      from jsonb_array_elements(fresh) with ordinality as x(l, ord);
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
