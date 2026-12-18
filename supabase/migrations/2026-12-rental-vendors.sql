-- Rental vendors. Run AFTER 2026-12-client-codes.sql. Safe to run again.
-- Site supplies had two vendor types: gas, and equipment (hired machines: cranes, manlifts). Rented items (Site supplies → Rented) used the equipment
-- vendors too, so a vendor that only rents items out showed up as a machine vendor. Now there is a third type, 'rental':
--   * machine screens (+ Add machine, hires) use only 'equipment' vendors; the rented-items screens use only 'rental' vendors
--   * bills and payments take both (a rental vendor's bill is recorded the same way as before)
--   * Keshar Enterprise rents items out (no machines): it becomes a rental vendor. Nothing else about it changes.

do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'public.gas_vendors'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%';
  if c is not null then execute 'alter table public.gas_vendors drop constraint ' || quote_ident(c); end if;
  alter table public.gas_vendors add constraint gas_vendors_kind_check check (kind in ('gas', 'equipment', 'rental'));
end $$;

update public.gas_vendors v set kind = 'rental'
  where v.kind = 'equipment' and v.name ilike 'Keshar%' and not exists (select 1 from public.equipment_items e where e.vendor_id = v.id)
    and not exists (select 1 from public.equipment_hires h where h.vendor_id = v.id);

-- recording rented items: a rental vendor
create or replace function public.rental_create(p_project uuid, p_vendor uuid, p_delivered_on date, p_vehicle text, p_note_no text, p_doc_path text, p_note text, p_items jsonb, p_jsl jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r text := public.app_role(); rid uuid; bid uuid; vname text; vkind text; it jsonb; n int := 0; today date := (now() at time zone 'Asia/Kolkata')::date;
  portal boolean; how text; t text;
  veh text := upper(regexp_replace(btrim(coalesce(p_vehicle, '')), '\s+', ' ', 'g'));
begin
  if not public.is_staff() then raise exception 'Only Operations or an Admin can record rented items.'; end if;
  if exists (select 1 from public.projects where id = p_project and status = 'closed') then raise exception 'This project is closed.'; end if;
  select name, kind into vname, vkind from public.gas_vendors where id = p_vendor and active;
  if vname is null or vkind <> 'rental' then raise exception 'Choose a rental vendor (Site supplies → Bills & payments → Vendors, type Rentals).'; end if;
  if not exists (select 1 from public.gas_project_vendors where project_id = p_project and vendor_id = p_vendor) then
    insert into public.gas_project_vendors (project_id, vendor_id) values (p_project, p_vendor) on conflict do nothing;
  end if;
  if p_delivered_on is null or p_delivered_on > today then raise exception 'The delivery date cannot be in the future.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one item.'; end if;
  select coalesce(jsl_portal, false) into portal from public.projects where id = p_project;
  if p_jsl is not null and jsonb_typeof(p_jsl) = 'object' then
    if not portal then raise exception 'This project does not use the JSL portal.'; end if;
    how := p_jsl ->> 'received_by'; t := coalesce(p_jsl ->> 'person_id_type', '');
    if how = 'vehicle' then
      if veh = '' or btrim(coalesce(p_jsl ->> 'driver_name', '')) = '' or btrim(coalesce(p_jsl ->> 'driver_dl_no', '')) = '' then raise exception 'For the JSL portal, enter the vehicle number, driver''s name and driver''s licence number.'; end if;
      if btrim(coalesce(p_jsl ->> 'codriver_name', '')) <> '' and (btrim(coalesce(p_jsl ->> 'codriver_id_type', '')) = '' or btrim(coalesce(p_jsl ->> 'codriver_id_no', '')) = '') then raise exception 'Enter the co-driver''s ID type and number.'; end if;
    elsif how = 'hand' then
      if nullif(p_jsl ->> 'person_employee_id', '') is not null then
        if not public.inventory_person_ok((p_jsl ->> 'person_employee_id')::uuid, p_project) then raise exception 'The person bringing it is not on this project.'; end if;
      elsif btrim(coalesce(p_jsl ->> 'person_name', '')) = '' or t = '' or btrim(coalesce(p_jsl ->> 'person_id_no', '')) = '' then raise exception 'Enter the name, ID type and ID number of the person bringing it.';
      elsif t = 'Aadhaar' and btrim(p_jsl ->> 'person_id_no') !~ '^\d{12}$' then raise exception 'An Aadhaar number has 12 digits.'; end if;
    else raise exception 'Choose by hand or by vehicle for the JSL portal.'; end if;
  else p_jsl := null; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    if btrim(coalesce(it ->> 'name', '')) = '' or coalesce((it ->> 'qty')::numeric, 0) <= 0 then raise exception 'Every item needs a name and a quantity.'; end if;
    -- the JSL portal's units (inventory_bill_items_unit_portal), so the Inventory entry can always be made
    if coalesce(nullif(btrim(it ->> 'unit'), ''), 'No') not in ('FT', 'Inch', 'Kg', 'Meter', 'mm', 'MT', 'No', 'Pcs') then raise exception 'Choose the unit from the list (No, Pcs, Meter, FT, Kg...): "%" is not one the JSL portal knows.', it ->> 'unit'; end if;
  end loop;

  insert into public.rentals (project_id, vendor_id, delivered_on, delivery_vehicle, delivery_note_no, delivery_doc_path, note, entered_by, entered_role)
  values (p_project, p_vendor, p_delivered_on, veh, btrim(coalesce(p_note_no, '')), nullif(p_doc_path, ''), btrim(coalesce(p_note, '')), auth.uid(), r) returning id into rid;
  insert into public.rental_terms (rental_id) values (rid);
  -- on a JSL portal project, its Inventory entry: recorded, no amount, marked as rented; sent to the portal only when p_jsl was given
  if portal then
    insert into public.inventory_bills (project_id, kind, vendor_name, bill_no, bill_date, bill_total, bill_path, note, status, recorded_by, recorded_at, created_by, source, source_ref, jsl_wanted)
    values (p_project, 'rental', vname, btrim(coalesce(p_note_no, '')), p_delivered_on, 0, nullif(p_doc_path, ''),
            'Rented from ' || vname || ', returns to the vendor' || case when veh <> '' then '. Vehicle ' || veh else '' end,
            'recorded', auth.uid(), now(), auth.uid(), 'rental', rid::text, p_jsl is not null) returning id into bid;
    if p_jsl is not null then
      insert into public.inventory_gatepass (bill_id, received_by, person_source, person_employee_id, person_name, person_id_type, person_id_no, vehicle_no, driver_name, driver_dl_no, codriver_name, codriver_id_type, codriver_id_no)
      values (bid, how,
        case when how = 'hand' and nullif(p_jsl ->> 'person_employee_id', '') is null then 'other' else 'employee' end,
        case when how = 'hand' then nullif(p_jsl ->> 'person_employee_id', '')::uuid end,
        case when how = 'hand' then btrim(coalesce(p_jsl ->> 'person_name', '')) else '' end,
        case when how = 'hand' then t else '' end,
        case when how = 'hand' then upper(btrim(coalesce(p_jsl ->> 'person_id_no', ''))) else '' end,
        case when how = 'vehicle' then replace(veh, ' ', '') else '' end,
        case when how = 'vehicle' then btrim(p_jsl ->> 'driver_name') else '' end,
        case when how = 'vehicle' then upper(btrim(p_jsl ->> 'driver_dl_no')) else '' end,
        case when how = 'vehicle' then btrim(coalesce(p_jsl ->> 'codriver_name', '')) else '' end,
        case when how = 'vehicle' then coalesce(p_jsl ->> 'codriver_id_type', '') else '' end,
        case when how = 'vehicle' then upper(btrim(coalesce(p_jsl ->> 'codriver_id_no', ''))) else '' end);
    end if;
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    insert into public.rental_items (rental_id, line_no, name, qty, unit) values (rid, n, btrim(it ->> 'name'), (it ->> 'qty')::numeric, coalesce(nullif(btrim(it ->> 'unit'), ''), 'No'));
    if bid is not null then
      insert into public.inventory_bill_items (bill_id, line_no, name, qty, unit, rate, gst_pct) values (bid, n, btrim(it ->> 'name'), (it ->> 'qty')::numeric, coalesce(nullif(btrim(it ->> 'unit'), ''), 'No'), 0, 0);
    end if;
  end loop;
  if bid is not null then update public.rentals set inventory_bill_id = bid where id = rid; end if;
  return rid;
end $function$;
