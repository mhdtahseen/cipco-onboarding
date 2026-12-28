-- Quotation pricing (2026-12-28). Run AFTER 2026-10-quotations.sql and 2026-12-quotation-revise.sql. Safe to run again.
--
-- 1. "Supplied by the client, at our cost": things the client supplies and we pay for (gas, the canteen), with how that cost is settled:
--    paid directly to the client, deducted from our RA bills, or either as mutually agreed. Printed between the client's scope and ours.
-- 2. The wording library takes three more kinds: lines for that list, and what a price line includes / excludes (filed under the line's description in tag).
-- How each price line is priced (fixed quantity, unit rate only, lump sum) and what it includes / excludes live inside quotations.items (jsonb), so they need no column.
-- quotation_restore (discarding a revision) is redefined so the new columns come back with the rest of the issued version.

alter table public.quotations add column if not exists client_cost jsonb not null default '[]';
alter table public.quotations add column if not exists client_cost_mode text not null default 'either';
alter table public.quotations drop constraint if exists quotations_client_cost_mode_check;
alter table public.quotations add constraint quotations_client_cost_mode_check check (client_cost_mode in ('direct', 'deduct', 'either'));

alter table public.quote_library drop constraint if exists quote_library_kind_check;
alter table public.quote_library add constraint quote_library_kind_check
  check (kind in ('scope', 'client_supply', 'our_supply', 'note', 'payment_terms', 'client_cost', 'item_includes', 'item_excludes'));

-- discard a revision that was not issued: the version issued before comes back as it was (now with the at-our-cost list)
create or replace function public.quotation_restore(p_id uuid) returns int language plpgsql security definer set search_path = public as $$
declare q public.quotations%rowtype; s public.quotations%rowtype; snap jsonb;
begin
  if not public.is_staff() then raise exception 'Only the office can do this.'; end if;
  select * into q from public.quotations where id = p_id for update;
  if not found then raise exception 'Quotation not found.'; end if;
  if q.status <> 'draft' or q.ref_no is null or q.revision < 1 then raise exception 'There is no revision in progress to discard.'; end if;
  select snapshot into snap from public.quotation_revisions where quotation_id = p_id and revision = q.revision - 1;
  if snap is null then raise exception 'The version issued before was not kept, so it cannot be put back.'; end if;
  s := jsonb_populate_record(null::public.quotations, snap);
  perform set_config('app.quotation', '1', true);
  update public.quotations set status = 'issued', revision = q.revision - 1, quote_date = s.quote_date, client_name = s.client_name, client_short = s.client_short, client_address = s.client_address,
    kind_attn = s.kind_attn, subject = s.subject, intro = s.intro, items = s.items, show_total = s.show_total, show_gst = s.show_gst, notes = s.notes, terms = s.terms,
    include_scope = s.include_scope, scope = s.scope, client_supply = s.client_supply, our_supply = s.our_supply, signatory = s.signatory, client_id = s.client_id, project_id = s.project_id,
    client_cost = coalesce(s.client_cost, '[]'::jsonb), client_cost_mode = coalesce(s.client_cost_mode, 'either'), updated_at = now()   -- a version kept before this migration has neither
  where id = p_id;
  perform set_config('app.quotation', '', true);
  delete from public.quotation_revisions where quotation_id = p_id and revision = q.revision - 1;
  return q.revision - 1;
end $$;
revoke all on function public.quotation_restore(uuid) from public, anon;
grant execute on function public.quotation_restore(uuid) to authenticated;
