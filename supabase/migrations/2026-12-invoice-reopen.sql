-- Reopen an issued invoice to correct it (2026-12-25). Run AFTER 2026-12-invoice-retention.sql and 2026-12-abstract.sql. Safe to run again.
--
-- An issued invoice stays locked. When it has to be corrected (the client's engineer changes a quantity, a weight arrives), the Admin can REOPEN it
-- with a reason instead of cancelling it and raising a new one:
--   * it goes back to a draft and KEEPS ITS INVOICE NUMBER; its items and its abstract's measurements can be changed again
--   * issuing it again gives no new number: the same invoice comes back as revision 1, 2, … (printed on the invoice and the abstract)
--   * every reopening is kept: the reason, who, when, and what the invoice was worth before (invoice_reopens)
-- Refused when a receipt is recorded against it (void it first), or when a later bill of the same work order exists (that bill carries this one's
-- quantities as "earlier"). A reopened invoice cannot be deleted, because its number is in the register: it is issued again, or cancelled.
-- This file redefines invoice_guard, issue_invoice and cancel_invoice: if 2026-10-invoicing.sql or 2026-12-invoice-retention.sql is run again, run this after it.
-- GST: once the month's return is filed or the client has booked the invoice, a change belongs in a credit or debit note. The app cannot know that.

alter table public.invoices add column if not exists revision int not null default 0;

create table if not exists public.invoice_reopens (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id),
  revision int not null,                 -- the revision that was reopened (0 = as first issued)
  reason text not null check (btrim(reason) <> ''),
  taxable numeric(14,2) not null, total numeric(14,2) not null,   -- what it was worth when reopened
  lines jsonb not null default '[]'::jsonb,                       -- its billed lines then: description, unit, qty, rate, amount
  issued_at timestamptz,                 -- when that revision had been issued
  reopened_by uuid,
  reopened_at timestamptz not null default now()
);
create index if not exists invoice_reopens_inv on public.invoice_reopens (invoice_id, reopened_at);
alter table public.invoice_reopens enable row level security;
drop policy if exists "admin reopens read" on public.invoice_reopens;
create policy "admin reopens read" on public.invoice_reopens for select using (public.is_admin());
grant select on public.invoice_reopens to authenticated;   -- written only by reopen_invoice

-- the invoice lock, with the doors: issue / cancel ('1'), retention on an issued invoice ('retention'), and reopening ('reopen')
create or replace function public.invoice_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare ok boolean := coalesce(current_setting('app.invoicing', true), '') = '1';   -- set only inside issue_invoice / cancel_invoice
  ret boolean := coalesce(current_setting('app.invoicing', true), '') = 'retention';  -- set only inside invoice_set_retention
  reo boolean := coalesce(current_setting('app.invoicing', true), '') = 'reopen';     -- set only inside reopen_invoice
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'An issued invoice cannot be deleted. Cancel it instead.'; end if;
    if old.invoice_no is not null then raise exception 'This bill has an invoice number (%), so it cannot be deleted. Issue it again, or cancel it.', old.invoice_no; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.invoice_no := null; new.issued_at := null; new.issued_by := null; new.cancelled_at := null; new.cancelled_by := null; new.cancel_reason := null; new.revision := 0;
    new.created_by := auth.uid(); return new;
  end if;
  new.updated_at := now();
  if old.status = 'draft' then
    if new.status = 'draft' then new.invoice_no := old.invoice_no; new.revision := old.revision; return new; end if;
    if new.status = 'issued' and ok then return new; end if;
    if new.status = 'cancelled' and ok and old.invoice_no is not null then return new; end if;   -- a reopened invoice may be cancelled without issuing it again
    raise exception 'Use Issue to finalise an invoice.';
  end if;
  if old.status = 'issued' then
    if new.status = 'cancelled' and ok then
      if (to_jsonb(new) - 'status' - 'cancelled_at' - 'cancelled_by' - 'cancel_reason' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'cancelled_at' - 'cancelled_by' - 'cancel_reason' - 'updated_at') then
        raise exception 'An issued invoice cannot be edited.';
      end if;
      return new;
    end if;
    if new.status = 'issued' and ret then
      if (to_jsonb(new) - 'retention_pct' - 'retention' - 'payable' - 'updated_at') is distinct from (to_jsonb(old) - 'retention_pct' - 'retention' - 'payable' - 'updated_at') then
        raise exception 'Only the retention of an issued invoice can be changed.';
      end if;
      return new;
    end if;
    if new.status = 'draft' and reo then
      if (to_jsonb(new) - 'status' - 'revision' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'revision' - 'updated_at') then
        raise exception 'Reopening changes nothing on the invoice itself.';
      end if;
      return new;
    end if;
    raise exception 'An issued invoice cannot be edited. Reopen it to correct it, or cancel it.';
  end if;
  raise exception 'A cancelled invoice cannot be changed.';
end $$;

-- reopen: back to a draft, same number, next revision
create or replace function public.reopen_invoice(p_id uuid, p_reason text) returns int language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; later int;
begin
  if not public.is_admin() then raise exception 'Only an Admin can reopen an invoice.'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Give the reason for reopening it.'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if inv.status <> 'issued' then raise exception 'Only an issued invoice can be reopened.'; end if;
  if exists (select 1 from public.invoice_receipts where invoice_id = p_id and voided_at is null) then raise exception 'A receipt is recorded against this invoice. Void it first, or correct the difference in the next bill.'; end if;
  select min(bill_no) into later from public.invoices where work_order_id = inv.work_order_id and bill_no > inv.bill_no and status <> 'cancelled';
  if later is not null then raise exception 'Bill % of this work order follows this one and carries its quantities. Correct the difference there, or cancel that bill first.', later; end if;
  insert into public.invoice_reopens (invoice_id, revision, reason, taxable, total, lines, issued_at, reopened_by)
    values (p_id, inv.revision, left(btrim(p_reason), 500), inv.taxable, inv.total,
      coalesce((select jsonb_agg(jsonb_build_object('description', i.description, 'unit', i.unit, 'qty', i.qty, 'rate', i.rate, 'amount', i.amount) order by i.sort) from public.invoice_items i where i.invoice_id = p_id and i.qty > 0), '[]'::jsonb),
      inv.issued_at, auth.uid());
  perform set_config('app.invoicing', 'reopen', true);
  update public.invoices set status = 'draft', revision = inv.revision + 1 where id = p_id;
  perform set_config('app.invoicing', '', true);
  return inv.revision + 1;
end $$;

-- issue: a reopened invoice keeps its number (no new one is taken); a new one takes the next number of the financial year, as before
create or replace function public.issue_invoice(p_id uuid) returns text language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype; fy int; n int; no text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can issue invoices.'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if inv.status <> 'draft' then raise exception 'This invoice is already issued.'; end if;
  if not exists (select 1 from public.invoice_items where invoice_id = p_id and amount > 0) then raise exception 'Add at least one item with an amount to bill.'; end if;
  if inv.total <= 0 then raise exception 'The invoice total must be above zero.'; end if;
  if inv.invoice_no is not null then no := inv.invoice_no;   -- reopened: the same invoice, a new revision
  else
    fy := case when extract(month from inv.invoice_date) >= 4 then extract(year from inv.invoice_date)::int else extract(year from inv.invoice_date)::int - 1 end;
    insert into public.ref_counters(kind, year, last) values ('invoice', fy, 1) on conflict (kind, year) do update set last = public.ref_counters.last + 1 returning last into n;
    no := 'CIPCO/' || lpad((fy % 100)::text, 2, '0') || '-' || lpad(((fy + 1) % 100)::text, 2, '0') || '/' || lpad(n::text, 3, '0');
  end if;
  perform set_config('app.invoicing', '1', true);
  update public.invoices set status = 'issued', invoice_no = no, issued_at = now(), issued_by = auth.uid() where id = p_id;
  perform set_config('app.invoicing', '', true);
  return no;
end $$;

-- cancel: an issued invoice, or a reopened one that will not be issued again (its number stays in the register as cancelled)
create or replace function public.cancel_invoice(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare inv public.invoices%rowtype;
begin
  if not public.is_admin() then raise exception 'Only an Admin can cancel invoices.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for cancelling.'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if not (inv.status = 'issued' or (inv.status = 'draft' and inv.invoice_no is not null)) then raise exception 'Only an issued invoice can be cancelled.'; end if;
  if exists (select 1 from public.invoice_receipts where invoice_id = p_id and voided_at is null) then raise exception 'Void the receipts recorded against this invoice first.'; end if;
  perform set_config('app.invoicing', '1', true);
  update public.invoices set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason) where id = p_id;
  perform set_config('app.invoicing', '', true);
end $$;

revoke all on function public.reopen_invoice(uuid, text) from public, anon;
grant execute on function public.reopen_invoice(uuid, text) to authenticated;
