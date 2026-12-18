-- Payroll → Statutory: the files of a remittance (docs/PAYROLL.md "Statutory"; docs/COMPLIANCE_PACK.md items 8 and 9). Run AFTER 2026-11-statutory-proof.sql
-- and 2026-11-role-permissions.sql. Safe to run again.
-- A remittance had one optional "proof" (statutory_payments.proof_path). A PT payment has a challan and a receipt, a PF payment a challan, an ECR and a
-- receipt, and the client's compliance pack wants each of them. So the files are now rows of their own, each saying what it is. They are attached where
-- the payment is recorded, and the compliance pack reads them from here (nothing is uploaded twice).
--   * kind: challan · receipt · ecr · other (other = a proof nobody named: every proof_path from before this is carried over as that)
--   * a file is never edited: a wrong one is removed and the right one added. Nothing changes on a voided payment.
create table if not exists public.statutory_payment_files (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.statutory_payments(id) on delete cascade,
  kind text not null default 'challan' check (kind in ('challan', 'receipt', 'ecr', 'other')),
  path text not null check (path ~ '^statutory/[0-9a-f-]{36}/'),
  name text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists statutory_payment_files_payment on public.statutory_payment_files (payment_id);

create or replace function public.statutory_file_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare p record; pid uuid := case when tg_op = 'DELETE' then old.payment_id else new.payment_id end;
begin
  select project_id, voided_at into p from public.statutory_payments where id = pid;
  if not found then if tg_op = 'DELETE' then return old; end if; raise exception 'That payment does not exist.'; end if;
  if p.voided_at is not null then raise exception 'This payment is voided: its files cannot change.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' then raise exception 'A file is not edited. Remove it and add the right one.'; end if;
  if split_part(new.path, '/', 2) <> p.project_id::text then raise exception 'That file belongs to another project.'; end if;
  new.created_by := auth.uid(); new.created_at := now();
  return new;
end $$;
drop trigger if exists statutory_file_guard_trg on public.statutory_payment_files;
create trigger statutory_file_guard_trg before insert or update or delete on public.statutory_payment_files for each row execute function public.statutory_file_guard();
revoke all on function public.statutory_file_guard() from public, anon, authenticated;

alter table public.statutory_payment_files enable row level security;
drop policy if exists "perm read" on public.statutory_payment_files;
create policy "perm read" on public.statutory_payment_files for select to authenticated using (public.perm_open_rank('payroll') >= 1 or public.is_viewer());
drop policy if exists "perm insert" on public.statutory_payment_files;
create policy "perm insert" on public.statutory_payment_files for insert to authenticated with check (public.perm_open_rank('payroll') >= 2);
drop policy if exists "perm delete" on public.statutory_payment_files;
create policy "perm delete" on public.statutory_payment_files for delete to authenticated using (public.perm_open_rank('payroll') >= 3);

-- the proofs attached before this
insert into public.statutory_payment_files (payment_id, kind, path, name)
select s.id, 'other', s.proof_path, 'Proof of payment' from public.statutory_payments s
where s.proof_path is not null and s.voided_at is null and s.proof_path ~ '^statutory/[0-9a-f-]{36}/'
  and not exists (select 1 from public.statutory_payment_files f where f.payment_id = s.id and f.path = s.proof_path);
