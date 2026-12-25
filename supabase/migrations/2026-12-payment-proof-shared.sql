-- Payment proofs are uploaded once and used by every bill (2026-12-25). Run AFTER 2026-12-compliance-pack.sql. Safe to run again.
--
-- Until now a payment proof belonged to one bill's compliance pack, so a bill raised again (after a cancellation), or a second bill covering the same
-- salary month, did not have it. A payment proof now belongs to the PROJECT and the SALARY MONTH: pack_id is empty, project_id and month say what
-- it is for, and every pack of that project covering that month shows it. Like the statutory payments, which are read from Payroll.
-- The signed HR undertaking stays with its own bill.
--   * the proofs already uploaded are moved to their project and month, so they appear on every bill covering those months
--   * a proof no longer disappears when a draft bill (and its pack) is deleted

alter table public.compliance_files add column if not exists project_id uuid references public.projects(id);
alter table public.compliance_files alter column pack_id drop not null;
update public.compliance_files f set project_id = p.project_id, pack_id = null
  from public.compliance_packs p where p.id = f.pack_id and f.item = 'payment_proof' and f.month is not null;
alter table public.compliance_files drop constraint if exists compliance_files_owner;
alter table public.compliance_files add constraint compliance_files_owner check (pack_id is not null or (item = 'payment_proof' and project_id is not null and month is not null));
create index if not exists compliance_files_shared_idx on public.compliance_files (project_id, month) where pack_id is null;
