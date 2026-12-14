-- Rejecting an entry sent for approval, and catching duplicates. Run AFTER 2026-12-notifications.sql. Safe to run again.
--
-- * Reject (Admin only): an entry waiting for approval is closed for good, with a reason (a duplicate of another bill, not our purchase, or other).
--   Nothing is deleted: it stays, void, with who, when and why in its history, and whoever submitted it is told. It was never in expenses, so no total changes.
-- * Voiding a recorded bill (which takes its expense off the project) is Admin only now. Reopening stays with Operations and Admin.
-- * inventory_bill_dupes: bills on the same project that look like the same one (vendor ignoring dots and spaces, or the same GSTIN; and the bill number's
--   digits, or the same total within 7 days). Shown when submitting and when reviewing.

alter table public.inventory_bills add column if not exists duplicate_of uuid references public.inventory_bills(id) on delete set null;

alter table public.inventory_bill_events drop constraint if exists inventory_bill_events_kind_check;
alter table public.inventory_bill_events add constraint inventory_bill_events_kind_check check (kind in ('submitted', 'returned', 'approved', 'recorded', 'reopened', 'voided', 'rejected'));

create or replace function public.inventory_void_bill(p_bill uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can void a bill.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason.'; end if;
  perform public.inventory_take_back(p_bill, btrim(p_reason));
end $$;

-- the bill-number part that matters: "26-27/4042" and "4042" are the same bill
create or replace function public.inventory_bill_no_key(p text) returns text language sql immutable as $$
  select coalesce(nullif(ltrim(substring(coalesce(p, '') from '(\d+)\D*$'), '0'), ''), regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]', '', 'g')) $$;

create or replace function public.inventory_bill_dupes(p_bill uuid) returns table (id uuid, vendor_name text, bill_no text, bill_date date, bill_total numeric, status text)
language plpgsql stable security definer set search_path = public as $$
declare b public.inventory_bills;
begin
  select * into b from public.inventory_bills where inventory_bills.id = p_bill;
  if b.id is null or not public.can_attend(b.project_id) or b.kind <> 'bill' then return; end if;
  return query
    select r.id, r.vendor_name, r.bill_no, r.bill_date, r.bill_total, r.status
    from public.inventory_bills r
    where r.id <> b.id and r.project_id = b.project_id and r.voided_at is null and r.kind = 'bill'
      and (regexp_replace(lower(r.vendor_name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(b.vendor_name), '[^a-z0-9]', '', 'g')
           or (coalesce(r.vendor_gstin, '') <> '' and upper(r.vendor_gstin) = upper(b.vendor_gstin)))
      and ((public.inventory_bill_no_key(r.bill_no) <> '' and length(public.inventory_bill_no_key(r.bill_no)) >= 2 and public.inventory_bill_no_key(r.bill_no) = public.inventory_bill_no_key(b.bill_no) and abs(r.bill_date - b.bill_date) <= 60)
           or (b.bill_total > 0 and r.bill_total = b.bill_total and abs(r.bill_date - b.bill_date) <= 7))
    order by (r.status = 'recorded') desc, abs(r.bill_date - b.bill_date)
    limit 5;
end $$;
revoke all on function public.inventory_bill_dupes(uuid) from public, anon;
grant execute on function public.inventory_bill_dupes(uuid) to authenticated;

create or replace function public.inventory_reject_bill(p_bill uuid, p_why text, p_note text, p_duplicate_of uuid) returns void language plpgsql security definer set search_path = public as $$
declare b public.inventory_bills; d public.inventory_bills; reason text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can reject an entry.'; end if;
  select * into b from public.inventory_bills where id = p_bill for update;
  if b.id is null then raise exception 'Entry not found.'; end if;
  if b.voided_at is not null then raise exception 'This entry is already void.'; end if;
  if b.status not in ('submitted', 'returned') then raise exception 'Only an entry sent for approval can be rejected. A recorded bill is voided instead.'; end if;
  if b.kind not in ('bill', 'no_bill') then raise exception 'This entry cannot be rejected here.'; end if;
  if b.jsl_status in ('sending', 'submitting', 'needs_check') or public.inventory_on_portal(p_bill) then raise exception 'This entry is on the JSL portal, so it cannot be rejected.'; end if;
  if p_why = 'duplicate' then
    select * into d from public.inventory_bills where id = p_duplicate_of;
    if d.id is null or d.id = b.id or d.project_id <> b.project_id or d.voided_at is not null then raise exception 'Choose the bill it duplicates.'; end if;
    reason := 'Duplicate of bill ' || coalesce(nullif(btrim(d.bill_no), ''), '(no number)') || ' (' || d.vendor_name || ', ' || to_char(d.bill_date, 'FMDD Mon YYYY') || ', ₹' || to_char(d.bill_total, 'FM99,99,99,990.00') || ')'
      || case when d.status = 'recorded' then ', already recorded' else ', already entered' end || '.';
  elsif p_why = 'not_ours' then reason := 'Not our purchase, or not for this project.';
  elsif p_why = 'other' then
    if btrim(coalesce(p_note, '')) = '' then raise exception 'Give the reason.'; end if; reason := '';
  else raise exception 'Choose why it is rejected.'; end if;
  if btrim(coalesce(p_note, '')) <> '' then reason := btrim(reason || ' ' || btrim(p_note)); end if;
  perform set_config('app.inventory', '1', true);
  update public.inventory_bills set status = 'draft', voided_at = now(), void_reason = 'Rejected: ' || reason, duplicate_of = case when p_why = 'duplicate' then d.id end where id = p_bill;
  perform set_config('app.inventory', '', true);
  insert into public.inventory_bill_events (bill_id, kind, note) values (p_bill, 'rejected', reason);
end $$;
revoke all on function public.inventory_reject_bill(uuid, text, text, uuid) from public, anon;
grant execute on function public.inventory_reject_bill(uuid, text, text, uuid) to authenticated;

-- whoever submitted it is told, as for a sent-back entry
create or replace function public.notif_purchase() returns trigger language plpgsql security definer set search_path = public as $$
declare b record; who uuid; what text;
begin
  select * into b from public.inventory_bills where id = new.bill_id; if b.id is null then return new; end if;
  what := b.vendor_name || ' · ' || b.bill_no;
  select e.created_by into who from public.inventory_bill_events e where e.bill_id = b.id and e.kind = 'submitted' order by e.created_at desc limit 1;
  who := coalesce(who, (to_jsonb(b) ->> 'created_by')::uuid);
  if new.kind = 'submitted' then
    perform public.notify(array(select public.notif_audience('office')), 'purchases', 'Purchase to review: ' || what, coalesce(public.notif_proj(b.project_id), '') || ' · ₹' || to_char(b.bill_total, 'FM99,99,99,990'), '/inventory', b.project_id, 'pur-sub:' || new.id);
  elsif new.kind = 'returned' then
    perform public.notify(array[who], 'purchases', 'Sent back: ' || what, coalesce(nullif(btrim(new.note), ''), 'See what needs fixing.'), '/inventory', b.project_id, 'pur-ret:' || new.id);
  elsif new.kind = 'rejected' then
    perform public.notify(array[who], 'purchases', 'Rejected: ' || what, coalesce(nullif(btrim(new.note), ''), 'It will not be added.'), '/inventory', b.project_id, 'pur-rej:' || new.id);
  elsif new.kind in ('approved', 'recorded') then
    perform public.notify(array[who], 'purchases', 'Approved: ' || what, coalesce(public.notif_proj(b.project_id), ''), '/inventory', b.project_id, 'pur-ok:' || b.id);
  end if;
  return new;
end $$;
