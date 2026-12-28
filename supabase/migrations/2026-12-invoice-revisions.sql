-- Earlier revisions of an invoice are kept whole (2026-12-28). Run AFTER 2026-12-invoice-reopen.sql (and 2026-12-abstract.sql). Safe to run again.
--
-- Reopening an issued invoice already recorded the reason, the totals and the billed lines of the revision being replaced. That was enough to read
-- the figures, not to print the documents again. Now the whole revision is kept at the moment it is reopened, in invoice_reopens.snapshot:
--   invoice       the invoice row as it was issued
--   items         its lines
--   measurements  the measurement rows of its abstract (wo_measurements on this bill)
-- so the invoice PDF and the abstract PDF of that revision can be opened again exactly as they were ("View that version" on the invoice's history).
-- Revisions reopened before this migration have no snapshot until they are filled in by hand (done once for the live Bill 1).
alter table public.invoice_reopens add column if not exists snapshot jsonb;

create or replace function public.reopen_invoice(p_id uuid, p_reason text) returns int language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; later int; ms jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then raise exception 'Only an Admin can reopen an invoice.'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason for reopening it.'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if inv.status <> 'issued' then raise exception 'Only an issued invoice can be reopened.'; end if;
  if exists (select 1 from public.invoice_receipts where invoice_id = p_id and voided_at is null) then raise exception 'A receipt is recorded against this invoice. Void it first, or correct the difference in the next bill.'; end if;
  select min(bill_no) into later from public.invoices where work_order_id = inv.work_order_id and bill_no > inv.bill_no and status <> 'cancelled';
  if later is not null then raise exception 'Bill % of this work order follows this one and carries its quantities. Correct the difference there, or cancel that bill first.', later; end if;
  if to_regclass('public.wo_measurements') is not null then   -- (the abstract's rows, where the abstract migration has been run)
    execute 'select coalesce(jsonb_agg(to_jsonb(m) order by m.work_order_item_id, m.sort, m.created_at), ''[]''::jsonb) from public.wo_measurements m where m.invoice_id = $1' into ms using p_id;
  end if;
  insert into public.invoice_reopens (invoice_id, revision, reason, taxable, total, lines, issued_at, reopened_by, snapshot)
    values (p_id, inv.revision, left(btrim(p_reason), 500), inv.taxable, inv.total,
      coalesce((select jsonb_agg(jsonb_build_object('description', i.description, 'unit', i.unit, 'qty', i.qty, 'rate', i.rate, 'amount', i.amount) order by i.sort) from public.invoice_items i where i.invoice_id = p_id and i.qty > 0), '[]'::jsonb),
      inv.issued_at, auth.uid(),
      jsonb_build_object('invoice', to_jsonb(inv), 'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.sort) from public.invoice_items i where i.invoice_id = p_id), '[]'::jsonb), 'measurements', ms));
  perform set_config('app.invoicing', 'reopen', true);
  update public.invoices set status = 'draft', revision = inv.revision + 1 where id = p_id;
  perform set_config('app.invoicing', '', true);
  return inv.revision + 1;
end $$;
revoke all on function public.reopen_invoice(uuid, text) from public, anon;
grant execute on function public.reopen_invoice(uuid, text) to authenticated;
