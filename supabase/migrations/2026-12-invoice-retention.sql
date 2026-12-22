-- Retention changed on an issued invoice (2026-12-22). Run AFTER 2026-10-invoicing.sql. Safe to run again.
--
-- An issued invoice stays locked. Retention is not part of the tax invoice: the taxable value, GST, total and number never change. It only decides
-- what is payable now. So the Admin may add, change or remove retention on an issued invoice, with a reason, through invoice_set_retention:
--   * only retention_pct, retention and payable change (payable = total - retention - other deduction)
--   * every change is kept in invoice_retention_changes (before and after, who, when, why)
--   * not on a draft (use the tick there) or a cancelled invoice

create table if not exists public.invoice_retention_changes (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id),
  from_pct numeric(5,2) not null,
  from_amount numeric(14,2) not null,
  to_pct numeric(5,2) not null,
  to_amount numeric(14,2) not null,
  reason text not null check (btrim(reason) <> ''),
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists invoice_retention_changes_inv on public.invoice_retention_changes (invoice_id, changed_at);
alter table public.invoice_retention_changes enable row level security;
drop policy if exists "admin retention changes read" on public.invoice_retention_changes;
create policy "admin retention changes read" on public.invoice_retention_changes for select using (public.is_admin());
grant select on public.invoice_retention_changes to authenticated;   -- written only by invoice_set_retention

-- the invoice lock, with one more door: inside invoice_set_retention, an issued invoice's retention and payable may change, and nothing else
create or replace function public.invoice_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare ok boolean := coalesce(current_setting('app.invoicing', true), '') = '1';   -- set only inside issue_invoice / cancel_invoice
  ret boolean := coalesce(current_setting('app.invoicing', true), '') = 'retention';  -- set only inside invoice_set_retention
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'An issued invoice cannot be deleted. Cancel it instead.'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.invoice_no := null; new.issued_at := null; new.issued_by := null; new.cancelled_at := null; new.cancelled_by := null; new.cancel_reason := null;
    new.created_by := auth.uid(); return new;
  end if;
  new.updated_at := now();
  if old.status = 'draft' then
    if new.status = 'draft' then new.invoice_no := old.invoice_no; return new; end if;
    if new.status = 'issued' and ok then return new; end if;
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
    raise exception 'An issued invoice cannot be edited. Cancel it and raise a new one, or use a credit note.';
  end if;
  raise exception 'A cancelled invoice cannot be changed.';
end $$;

-- the Admin adds, changes or removes retention on an issued invoice (p_pct 0 removes it)
create or replace function public.invoice_set_retention(p_id uuid, p_pct numeric, p_reason text) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare inv public.invoices; amt numeric(14,2);
begin
  if not public.is_admin() then raise exception 'Only an Admin can change the retention on an invoice.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for the change.'; end if;
  if p_pct is null or p_pct < 0 or p_pct >= 100 then raise exception 'Retention must be from 0 to below 100%%.'; end if;
  select * into inv from public.invoices where id = p_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if inv.status = 'draft' then raise exception 'This invoice is a draft: use the retention tick on it.'; end if;
  if inv.status <> 'issued' then raise exception 'A cancelled invoice cannot be changed.'; end if;
  amt := round(inv.taxable * p_pct / 100, 2);
  if p_pct = inv.retention_pct and amt = inv.retention then raise exception '%', 'The retention is already ' || trim_scale(p_pct) || '%.'; end if;
  insert into public.invoice_retention_changes (invoice_id, from_pct, from_amount, to_pct, to_amount, reason, changed_by)
    values (p_id, inv.retention_pct, inv.retention, p_pct, amt, left(btrim(p_reason), 500), auth.uid());
  perform set_config('app.invoicing', 'retention', true);
  update public.invoices set retention_pct = p_pct, retention = amt, payable = round(total - amt - other_deduction, 2) where id = p_id returning * into inv;
  perform set_config('app.invoicing', '', true);
  return inv;
end $$;
revoke all on function public.invoice_set_retention(uuid, numeric, text) from public, anon;
grant execute on function public.invoice_set_retention(uuid, numeric, text) to authenticated;
