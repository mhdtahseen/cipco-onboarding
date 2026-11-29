-- "Got the bill": an entry without a bill (kind 'no_bill') becomes a purchase bill once the bill arrives, keeping its items and the stock taken in from them.
-- inventory_got_bill(...) sets the bill's details (vendor, GSTIN, number, date, total, freight or discount, photo, paid now / to pay) and changes the kind,
-- which no screen may do directly (inventory_bill_guard refuses a kind change).
--   * an entry that is recorded (Operations or an Admin): its expense (the "amount paid" of the entry) comes off; if the items add up to the bill's total
--     and the photo is there, it is recorded again at once as the bill, so there is one entry and one expense, at the bill's total. Otherwise it stays
--     open as a draft bill, to correct the item rates, then Record. The stock taken in from its items stays as it is (a reopen would undo it).
--   * an entry not recorded yet: its details change and it carries on as a bill (submit or record as usual). Submitted: Operations or an Admin only.
--   * the JSL portal is not touched: adding a bill changes the bill's details and, if needed, item rates, never the items or quantities the portal
--     deals with. Whatever the entry's portal state (MRR raised, authorized, being sent), it stays as it is.
-- Returns null when the bill is recorded (or the entry was not recorded and is complete), or what is still missing.

-- a reopen voids the stock taken in from the entry's items; adding the bill keeps it (app.keep_stock is set only by inventory_got_bill)
create or replace function public.tool_bill_taken_back() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if current_setting('app.keep_stock', true) = '1' then return null; end if;
  if new.jsl_status = 'submitted' and new.voided_at is null then return null; end if;   -- a price correction: names and quantities cannot change
  if (old.status = 'recorded' and new.status <> 'recorded') or (old.voided_at is null and new.voided_at is not null) then
    update public.tool_moves set voided_at = now(), voided_by = auth.uid(), void_reason = 'The bill was ' || case when new.voided_at is not null then 'voided' else 'reopened' end || ' in Inventory'
      where voided_at is null and bill_item_id in (select id from public.inventory_bill_items where bill_id = new.id);
  end if;
  return null;
end $$;

create or replace function public.inventory_got_bill(p_bill uuid, p_vendor text, p_gstin text, p_bill_no text, p_date date, p_total numeric, p_other numeric, p_path text,
  p_pay text, p_how text, p_by text, p_ref text, p_on date) returns text language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; was_recorded boolean; msg text;
begin
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null or not public.can_attend(b.project_id) then raise exception 'Not allowed.'; end if;
  if b.voided_at is not null then raise exception 'This entry is void.'; end if;
  if b.kind <> 'no_bill' then raise exception 'Only an entry without a bill can take a bill.'; end if;
  was_recorded := b.status = 'recorded';
  if b.status in ('recorded', 'submitted') and not public.is_staff() then raise exception 'This entry is approved or waiting for review: Operations or an Admin adds its bill.'; end if;
  if btrim(coalesce(p_vendor, '')) = '' then raise exception 'Enter the vendor''s name.'; end if;
  if btrim(coalesce(p_bill_no, '')) = '' then raise exception 'Enter the bill number.'; end if;
  if p_date is null then raise exception 'Choose the bill''s date.'; end if;
  if coalesce(p_total, 0) <= 0 then raise exception 'Enter the bill''s total, as printed.'; end if;
  if coalesce(p_pay, '') not in ('paid', 'to_pay') then raise exception 'Choose Paid now or To pay.'; end if;
  if p_pay = 'paid' and coalesce(p_how, '') not in ('office', 'site_cash') then raise exception 'Say how it was paid: by the office or in site cash. Or choose To pay.'; end if;
  if p_pay = 'paid' and p_how = 'site_cash' and btrim(coalesce(p_by, '')) = '' then raise exception 'Say who paid it in site cash.'; end if;

  if was_recorded then   -- the entry's own expense comes off; recording the bill posts the bill's
    perform set_config('app.posting', '1', true);
    delete from public.project_expenses where source = 'inventory_bill' and source_id = p_bill;
    perform set_config('app.posting', '', true);
  end if;
  perform set_config('app.inventory', '1', true); perform set_config('app.keep_stock', '1', true);
  update public.inventory_bills set kind = 'bill', vendor_name = regexp_replace(btrim(p_vendor), '\s+', ' ', 'g'), vendor_gstin = upper(btrim(coalesce(p_gstin, ''))),
    bill_no = btrim(p_bill_no), bill_date = p_date, bill_total = round(p_total, 2), other_charges = coalesce(p_other, 0), bill_path = coalesce(nullif(p_path, ''), bill_path),
    pay_status = p_pay, paid_how = case when p_pay = 'paid' then p_how else '' end,
    paid_by = case when p_pay = 'paid' and p_how = 'site_cash' then btrim(p_by) else '' end,
    paid_ref = case when p_pay = 'paid' and p_how = 'office' then btrim(coalesce(p_ref, '')) else '' end,
    paid_on = case when p_pay = 'paid' then coalesce(p_on, p_date) end,
    status = case when was_recorded then 'draft' else status end,
    recorded_by = case when was_recorded then null else recorded_by end, recorded_at = case when was_recorded then null else recorded_at end,
    submitted_by = case when was_recorded then null else submitted_by end, submitted_at = case when was_recorded then null else submitted_at end
  where id = p_bill;
  perform set_config('app.keep_stock', '', true); perform set_config('app.inventory', '', true);
  insert into public.inventory_bill_events (bill_id, kind, note) values (p_bill, 'reopened', 'The bill came: ' || btrim(p_vendor) || ' · ' || btrim(p_bill_no) || ' · ₹' || trim(to_char(round(p_total, 2), 'FM99999999990.00')));

  msg := public.inventory_ready_error(p_bill);
  if was_recorded then
    if msg is null then perform public.inventory_record_bill(p_bill, false); return null; end if;
  end if;
  return msg;
end $$;
grant execute on function public.inventory_got_bill(uuid, text, text, text, date, numeric, numeric, text, text, text, text, text, date) to authenticated;
