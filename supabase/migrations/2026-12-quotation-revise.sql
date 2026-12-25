-- Changing an issued quotation (2026-12-25). Run AFTER 2026-10-quotations.sql, 2026-10-roles-attendance.sql (is_staff) and
-- 2026-10-client-project-quotation-links.sql. Safe to run again.
--
-- Two ways, for two different messages to the client:
--   * REVISE (small changes, same number): the issued quotation is reopened as a draft and keeps its reference number. Issued again it is
--     "Rev. 1", "Rev. 2"… of the same quotation. The version that was issued before is kept whole (quotation_revisions), and the revision can be
--     discarded, which puts that version back.
--   * REWORK (the whole offer redone, a new number): a new quotation is started from the old one. It gets its own number when issued and carries
--     which quotation it supersedes (printed on it); the old one shows that it was superseded.
-- An issued reference number is never lost: a quotation that has one cannot be deleted, and the number cannot be changed.

alter table public.quotations add column if not exists revision int not null default 0;
alter table public.quotations add column if not exists supersedes_id uuid references public.quotations(id) on delete set null;
alter table public.quotations add column if not exists supersedes_ref text;      -- the old quotation's reference and date, as printed on this one
alter table public.quotations add column if not exists supersedes_date date;
create index if not exists quotations_supersedes on public.quotations (supersedes_id);

create table if not exists public.quotation_revisions (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.quotations(id) on delete cascade,
  revision int not null,                 -- the revision this snapshot is (0 = as first issued)
  snapshot jsonb not null,               -- the whole quotation as it was issued
  reason text not null default '',
  revised_by uuid,
  revised_at timestamptz not null default now(),
  unique (quotation_id, revision)
);
alter table public.quotation_revisions enable row level security;
drop policy if exists "staff revisions read" on public.quotation_revisions;
create policy "staff revisions read" on public.quotation_revisions for select to authenticated using (public.is_staff());
grant select on public.quotation_revisions to authenticated;   -- written only by the functions below

-- a reference number, once given, stays: no deleting, no renumbering; the revision moves only through the functions
create or replace function public.quotation_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare fn boolean := coalesce(current_setting('app.quotation', true), '') = '1';
begin
  if tg_op = 'DELETE' then
    if old.ref_no is not null then raise exception 'This quotation has a reference number (%), so it cannot be deleted.', old.ref_no; end if;
    return old;
  end if;
  if old.ref_no is not null and new.ref_no is distinct from old.ref_no then raise exception 'The reference number of a quotation cannot be changed.'; end if;
  if not fn then
    new.revision := old.revision;
    if old.ref_no is not null and old.status = 'issued' and new.status = 'draft' then raise exception 'Use Revise to change an issued quotation.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists quotation_guard_trg on public.quotations;
create trigger quotation_guard_trg before update or delete on public.quotations for each row execute function public.quotation_guard();

-- revise: the issued version is kept, and the quotation becomes a draft again under the same number
create or replace function public.quotation_reopen(p_id uuid, p_reason text default '') returns int language plpgsql security definer set search_path = public as $$
declare q public.quotations%rowtype;
begin
  if not public.is_staff() then raise exception 'Only the office can revise a quotation.'; end if;
  select * into q from public.quotations where id = p_id for update;
  if not found then raise exception 'Quotation not found.'; end if;
  if q.status <> 'issued' or q.ref_no is null then raise exception 'Only an issued quotation can be revised.'; end if;
  insert into public.quotation_revisions (quotation_id, revision, snapshot, reason, revised_by) values (p_id, q.revision, to_jsonb(q), left(btrim(coalesce(p_reason, '')), 500), auth.uid())
    on conflict (quotation_id, revision) do update set snapshot = excluded.snapshot, reason = excluded.reason, revised_by = excluded.revised_by, revised_at = now();
  perform set_config('app.quotation', '1', true);
  update public.quotations set status = 'draft', revision = q.revision + 1, updated_at = now() where id = p_id;
  perform set_config('app.quotation', '', true);
  return q.revision + 1;
end $$;

-- discard a revision that was not issued: the version issued before comes back as it was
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
    include_scope = s.include_scope, scope = s.scope, client_supply = s.client_supply, our_supply = s.our_supply, signatory = s.signatory, client_id = s.client_id, project_id = s.project_id, updated_at = now()
  where id = p_id;
  perform set_config('app.quotation', '', true);
  delete from public.quotation_revisions where quotation_id = p_id and revision = q.revision - 1;
  return q.revision - 1;
end $$;
revoke all on function public.quotation_reopen(uuid, text), public.quotation_restore(uuid) from public, anon;
grant execute on function public.quotation_reopen(uuid, text), public.quotation_restore(uuid) to authenticated;
revoke all on function public.quotation_guard() from public, anon, authenticated;
