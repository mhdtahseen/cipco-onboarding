-- Payroll → Statutory: proof of payment for a remittance (challan or receipt, a file in storage under statutory/<project>/…). Optional.
-- A remittance is never edited, only voided; the proof is the one other thing that may change, so it can be attached or replaced later (not once voided).
alter table public.statutory_payments add column if not exists proof_path text;

create or replace function public.statutory_payment_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then raise exception 'A payment is never deleted. Void it and enter the right one.'; end if;
  if tg_op = 'UPDATE' then
    if to_jsonb(new) - 'voided_at' - 'voided_by' - 'proof_path' is distinct from to_jsonb(old) - 'voided_at' - 'voided_by' - 'proof_path' then raise exception 'A payment cannot be edited. Void it and enter the right one.'; end if;
    if old.voided_at is not null then raise exception 'This payment is already voided.'; end if;
    if new.voided_at is not null then new.voided_by := auth.uid(); end if; return new;
  end if;
  new.pay_month := date_trunc('month', new.pay_month)::date; new.created_by := auth.uid(); new.voided_at := null; new.voided_by := null; return new;
end $$;
