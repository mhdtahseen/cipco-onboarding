-- Official letters: free-form letters on the letterhead (Letters page), each tied to a project or to head office (HO).
-- Drafts are edited freely; issuing gives the reference number CIPCO/GEN/<project code>/<year>/<0001> (restarting every year, HO for head office),
-- freezes the content and stores the PDF. A project's issued letters show in its Documents tab (project_documents.letter_id), read-only there.
-- Safe to run again.

-- ---------- project codes ----------
alter table public.projects add column if not exists code text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'projects_code_format') then
    alter table public.projects add constraint projects_code_format check (code is null or code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$' and code <> 'HO');
  end if;
end $$;
create unique index if not exists projects_code_uq on public.projects (code) where code is not null;

-- ---------- the letters ----------
create table if not exists public.official_letters (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete restrict,    -- null = head office (HO)
  status text not null default 'draft' check (status in ('draft', 'issued', 'cancelled')),
  ref_no text unique,                                                     -- given when issued
  issued_on date,                                                         -- the date printed on the letter
  recipient text not null default '',                                     -- the "To," block, one line per row
  subject text not null default '',
  salutation text not null default 'Respected Sir,',
  body jsonb not null default '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,   -- the editor's document (Tiptap JSON)
  closing text not null default 'Regards,',
  signatory_name text not null default '',
  signatory_title text not null default 'Authorized Signatory',
  with_seal boolean not null default true,
  enclosures text[] not null default '{}',
  pdf_path text,                                                          -- the issued PDF in R2
  replaces uuid references public.official_letters(id),                   -- a corrected letter points at the one it replaces
  cancel_reason text not null default '',
  issued_by uuid, issued_at timestamptz,
  cancelled_by uuid, cancelled_at timestamptz,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz not null default now()
);
create index if not exists official_letters_project on public.official_letters (project_id, created_at desc);
create index if not exists official_letters_status on public.official_letters (status, created_at desc);

-- An issued letter never changes: only its stored PDF can be set, and it can be cancelled. Issuing itself goes through official_letter_issue.
create or replace function public.official_letters_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'An issued letter cannot be deleted; cancel it instead.'; end if;
    return old;
  end if;
  if coalesce(current_setting('cipco.letter_issue', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.ref_no is not null or new.pdf_path is not null then raise exception 'A new letter starts as a draft.'; end if;
    return new;
  end if;
  if old.status = 'draft' then
    if new.status <> 'draft' or new.ref_no is distinct from old.ref_no or new.pdf_path is distinct from old.pdf_path or new.issued_on is distinct from old.issued_on then
      raise exception 'Issue a letter with the Issue button.';
    end if;
    new.updated_at := now(); new.updated_by := auth.uid(); return new;
  end if;
  -- issued or cancelled: the content stays as issued
  if (new.project_id, new.ref_no, new.issued_on, new.recipient, new.subject, new.salutation, new.body, new.closing, new.signatory_name, new.signatory_title, new.with_seal, new.enclosures, new.replaces, new.created_by, new.issued_by, new.issued_at)
     is distinct from (old.project_id, old.ref_no, old.issued_on, old.recipient, old.subject, old.salutation, old.body, old.closing, old.signatory_name, old.signatory_title, old.with_seal, old.enclosures, old.replaces, old.created_by, old.issued_by, old.issued_at) then
    raise exception 'An issued letter cannot be changed. Cancel it and issue a corrected one.';
  end if;
  if new.pdf_path is distinct from old.pdf_path and old.pdf_path is not null then raise exception 'The issued PDF is already stored.'; end if;
  if new.status <> old.status then
    if not (old.status = 'issued' and new.status = 'cancelled') then raise exception 'An issued letter can only be cancelled.'; end if;
    if public.perm_open_rank('letters') < 3 then raise exception 'You cannot cancel issued letters.'; end if;
    if length(btrim(new.cancel_reason)) < 3 then raise exception 'Say why the letter is cancelled.'; end if;
    new.cancelled_at := now(); new.cancelled_by := auth.uid();
  elsif new.cancel_reason is distinct from old.cancel_reason or new.cancelled_at is distinct from old.cancelled_at or new.cancelled_by is distinct from old.cancelled_by then
    raise exception 'An issued letter cannot be changed.';
  end if;
  new.updated_at := now(); new.updated_by := auth.uid(); return new;
end $$;
drop trigger if exists official_letters_guard on public.official_letters;
create trigger official_letters_guard before insert or update or delete on public.official_letters for each row execute function public.official_letters_guard();

-- A project's code cannot change once a letter has been issued under it (the numbers already given must stay unique and readable).
create or replace function public.projects_code_lock() returns trigger language plpgsql set search_path = public as $$
begin
  if new.code is distinct from old.code and exists (select 1 from public.official_letters l where l.project_id = old.id and l.ref_no is not null) then
    raise exception 'Letters have been issued under the code %; it cannot be changed.', old.code;
  end if;
  return new;
end $$;
drop trigger if exists projects_code_lock on public.projects;
create trigger projects_code_lock before update of code on public.projects for each row execute function public.projects_code_lock();

-- ---------- issuing ----------
-- Gives the next number for the project (or HO) in this year (India time), sets the date and marks the letter issued, in one step.
-- Returns the reference number; the server then makes the PDF, stores it and sets pdf_path (allowed once, by the guard).
create or replace function public.official_letter_issue(p_id uuid) returns text language plpgsql security definer set search_path = public as $$
declare l public.official_letters; code text; y int := extract(year from (now() at time zone 'Asia/Kolkata'))::int; n int; ref text;
begin
  if public.perm_open_rank('letters') < 2 then raise exception 'You cannot issue letters.'; end if;
  select * into l from public.official_letters where id = p_id for update;
  if not found then raise exception 'Letter not found.'; end if;
  if l.status <> 'draft' then raise exception 'This letter has already been issued.'; end if;
  if length(btrim(l.recipient)) = 0 then raise exception 'Fill in who the letter is to.'; end if;
  if length(btrim(l.subject)) = 0 then raise exception 'Fill in the subject.'; end if;
  if l.project_id is null then code := 'HO';
  else
    select p.code into code from public.projects p where p.id = l.project_id;
    if code is null then raise exception 'The project has no code yet. Set it on the project first.'; end if;
  end if;
  insert into public.ref_counters (kind, year, last) values ('GEN:' || code, y, 1)
    on conflict (kind, year) do update set last = public.ref_counters.last + 1 returning last into n;
  ref := 'CIPCO/GEN/' || code || '/' || y || '/' || lpad(n::text, 4, '0');
  perform set_config('cipco.letter_issue', 'on', true);
  update public.official_letters set status = 'issued', ref_no = ref, issued_on = (now() at time zone 'Asia/Kolkata')::date,
    issued_by = auth.uid(), issued_at = now(), updated_at = now(), updated_by = auth.uid() where id = p_id;
  perform set_config('cipco.letter_issue', 'off', true);
  return ref;
end $$;
revoke all on function public.official_letter_issue(uuid) from public, anon;
grant execute on function public.official_letter_issue(uuid) to authenticated;

-- ---------- who sees what ----------
alter table public.official_letters enable row level security;
drop policy if exists "letters read" on public.official_letters;
drop policy if exists "letters insert" on public.official_letters;
drop policy if exists "letters update" on public.official_letters;
drop policy if exists "letters delete" on public.official_letters;
create policy "letters read" on public.official_letters for select to authenticated using (public.perm_open_rank('letters') >= 1);
create policy "letters insert" on public.official_letters for insert to authenticated with check (public.perm_open_rank('letters') >= 2);
create policy "letters update" on public.official_letters for update to authenticated using (public.perm_open_rank('letters') >= 2) with check (public.perm_open_rank('letters') >= 2);
create policy "letters delete" on public.official_letters for delete to authenticated using (status = 'draft' and (created_by = auth.uid() or public.perm_open_rank('letters') >= 4));

-- The new module on the Permissions page: Operations full, Viewer view, the site roles nothing (as the other office modules).
insert into public.role_permissions (role, module, level) values ('staff', 'letters', 'full'), ('viewer', 'letters', 'view')
  on conflict (role, module) do nothing;

-- ---------- in the project's Documents ----------
alter table public.project_documents add column if not exists letter_id uuid references public.official_letters(id) on delete cascade;
create unique index if not exists project_documents_letter_uq on public.project_documents (letter_id) where letter_id is not null;
