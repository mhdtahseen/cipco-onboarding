-- Compliance pack for running bills (RA invoices) + the Employee Register (Form IV) details. Safe to run again.
-- Run AFTER 2026-12-new-joiners.sql (it replaces joiner_approve, invite_get and invite_submit from there) and 2026-10-invoicing.sql.
--
-- 1. Employees: five details Form IV asks for. Nationality is always filled (Indian unless changed); the rest are optional.
--    The self-fill link asks for nationality, education and identification mark; the category (skill) and service book no. are the office's to fill.
alter table public.employees add column if not exists nationality text not null default 'Indian';
alter table public.employees add column if not exists education_level text;
alter table public.employees add column if not exists skill_category text;
alter table public.employees add column if not exists identification_mark text;
alter table public.employees add column if not exists service_book_no text;
alter table public.employees drop constraint if exists employees_skill_category_chk;
alter table public.employees add constraint employees_skill_category_chk check (skill_category is null or skill_category in ('Highly skilled', 'Skilled', 'Semi skilled', 'Unskilled'));

-- 2. One compliance pack per bill: the salary months it covers (from the month after the last pack of the project to the month before the bill),
--    items marked not applicable (with the reason), whether it was complete when last checked, and an Admin's reason for issuing without it.
create table if not exists public.compliance_packs (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references public.invoices(id) on delete cascade,
  project_id uuid not null references public.projects(id),
  from_month date,                                    -- first salary month covered; null = no salary month in this pack
  to_month date,
  na jsonb not null default '{}'::jsonb,              -- item -> why it does not apply
  complete boolean not null default false,            -- every item ready (checked by the app each time the pack is opened)
  missing text[] not null default '{}',
  override_reason text,                               -- issued with items missing: the Admin's reason
  override_by uuid, override_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_month is null or (to_month is not null and from_month <= to_month))
);
create table if not exists public.compliance_files (   -- uploaded proofs: payment proof, PF challan / ECR / receipt, PT challan, the signed HR undertaking
  id uuid primary key default gen_random_uuid(),
  pack_id uuid not null references public.compliance_packs(id) on delete cascade,
  item text not null check (item in ('undertaking', 'payment_proof', 'pf_challan', 'pf_ecr', 'pf_receipt', 'pt', 'other')),
  month date,                                         -- the salary month it is for (null for the undertaking)
  path text not null check (path like 'compliance/%' and path not like '%..%'),
  name text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists compliance_files_pack_idx on public.compliance_files (pack_id);
create index if not exists compliance_packs_project_idx on public.compliance_packs (project_id);
alter table public.compliance_packs enable row level security;
alter table public.compliance_files enable row level security;
drop policy if exists "admin all" on public.compliance_packs; create policy "admin all" on public.compliance_packs for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin all" on public.compliance_files; create policy "admin all" on public.compliance_files for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.compliance_packs, public.compliance_files to authenticated;

create or replace function public.compliance_pack_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;
  -- the reason is the Admin's own, stamped here
  if coalesce(btrim(new.override_reason), '') = '' then new.override_reason := null; new.override_by := null; new.override_at := null;
  elsif tg_op = 'INSERT' or new.override_reason is distinct from old.override_reason then new.override_by := auth.uid(); new.override_at := now(); end if;
  return new;
end $$;
drop trigger if exists compliance_pack_guard_trg on public.compliance_packs;
create trigger compliance_pack_guard_trg before insert or update on public.compliance_packs for each row execute function public.compliance_pack_guard();

-- 3. The gate: a bill for a project is issued only with its pack complete, or with an Admin's reason for issuing without it
create or replace function public.invoice_pack_gate() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'draft' and new.status = 'issued' and new.project_id is not null
     and not exists (select 1 from public.compliance_packs c where c.invoice_id = new.id and (c.complete or c.override_reason is not null)) then
    raise exception 'The compliance pack for this bill is not complete. Complete it, or give a reason to issue without it (Compliance pack section).';
  end if;
  return new;
end $$;
drop trigger if exists invoice_pack_gate_trg on public.invoices;
create trigger invoice_pack_gate_trg before update on public.invoices for each row execute function public.invoice_pack_gate();

-- 4. The self-fill link and joiner approval carry nationality, education and identification mark (same functions as 2026-12-new-joiners.sql otherwise)
create or replace function public.joiner_approve(p_invite uuid) returns void language plpgsql security definer set search_path = public as $$
declare i public.form_invites; e public.employees; s jsonb; patch jsonb := '{}'; k text; v text;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Admin approves joiners.'; end if;
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or i.source not in ('supervisor', 'site_link') then raise exception 'Not found.'; end if;
  if i.status not in ('submitted', 'applied') or i.decided_at is not null then raise exception 'This joiner is not waiting for approval.'; end if;
  if i.source = 'site_link' and i.confirmed_at is null then raise exception 'The site has not confirmed this person joined. Ask the supervisor to confirm it (or confirm it yourself), then approve.'; end if;
  select * into e from public.employees where id = i.employee_id for update;
  if e.join_date is null then raise exception 'Set the joining date first.'; end if;
  s := i.submission;
  for k, v in select key, value #>> '{}' from jsonb_each(s) loop
    v := btrim(v); if v = '' then continue; end if;
    if k in ('phone', 'alt_phone', 'nominee_phone', 'emergency_phone') then v := regexp_replace(v, '\D', '', 'g'); if length(v) > 10 and v like '91%' then v := right(v, 10); end if;
    elsif k = 'email' then v := lower(v);
    elsif k in ('aadhaar', 'account_no', 'uan') then v := regexp_replace(v, '\s', '', 'g');
    elsif k in ('pan', 'ifsc') then v := upper(regexp_replace(v, '\s', '', 'g')); end if;
    patch := patch || jsonb_build_object(k, v);
  end loop;
  begin
    update public.employees set
      full_name = coalesce(patch->>'full_name', full_name), father_spouse_name = coalesce(patch->>'father_spouse_name', father_spouse_name), father_spouse_type = coalesce(patch->>'father_spouse_type', father_spouse_type),
      dob = coalesce((patch->>'dob')::date, dob), gender = coalesce(patch->>'gender', gender), marital_status = coalesce(patch->>'marital_status', marital_status), religion = coalesce(patch->>'religion', religion),
      blood_group = coalesce(patch->>'blood_group', blood_group), email = coalesce(patch->>'email', email), phone = coalesce(patch->>'phone', phone), alt_phone = coalesce(patch->>'alt_phone', alt_phone),
      permanent_address = coalesce(patch->>'permanent_address', permanent_address), native_police_station = coalesce(patch->>'native_police_station', native_police_station),
      current_address = coalesce(patch->>'current_address', current_address), city = coalesce(patch->>'city', city), district = coalesce(patch->>'district', district), state = coalesce(patch->>'state', state), pin = coalesce(patch->>'pin', pin),
      aadhaar = coalesce(patch->>'aadhaar', aadhaar), pan = coalesce(patch->>'pan', pan), bank_name = coalesce(patch->>'bank_name', bank_name), bank_branch = coalesce(patch->>'bank_branch', bank_branch),
      account_no = coalesce(patch->>'account_no', account_no), ifsc = coalesce(patch->>'ifsc', ifsc), uan = coalesce(patch->>'uan', uan), prev_pf_no = coalesce(patch->>'prev_pf_no', prev_pf_no),
      nominee_name = coalesce(patch->>'nominee_name', nominee_name), nominee_relation = coalesce(patch->>'nominee_relation', nominee_relation), nominee_age_dob = coalesce(patch->>'nominee_age_dob', nominee_age_dob),
      nominee_address = coalesce(patch->>'nominee_address', nominee_address), nominee_phone = coalesce(patch->>'nominee_phone', nominee_phone),
      emergency_name = coalesce(patch->>'emergency_name', emergency_name), emergency_phone = coalesce(patch->>'emergency_phone', emergency_phone),
      nationality = coalesce(patch->>'nationality', nationality), education_level = coalesce(patch->>'education_level', education_level), identification_mark = coalesce(patch->>'identification_mark', identification_mark),
      stage = 'onboarded', updated_at = now()
    where id = e.id;
  exception
    when unique_violation then raise exception 'Another person in the app already has this phone, email, Aadhaar or PAN. Open both records and sort it out first.';
    when invalid_datetime_format or datetime_field_overflow then raise exception 'The date of birth is not a valid date. Send it back for a correction.';
  end;
  insert into public.employee_documents (employee_id, doc_type, status, file_path, updated_at)
    select e.id, key, 'received', value #>> '{}', now() from jsonb_each(i.files)
    on conflict (employee_id, doc_type) do update set status = 'received', file_path = excluded.file_path, updated_at = now();
  update public.form_invites set status = 'applied', decided_at = now(), decided_by = auth.uid() where id = i.id;
  -- days before today are usually locked already: the site can fill this person's attendance and meals for them for 3 days
  if e.join_date < (now() at time zone 'Asia/Kolkata')::date then
    insert into public.attendance_catchups (employee_id, project_id, from_date, to_date, open_until, created_by)
      values (e.id, e.project_id, e.join_date, (now() at time zone 'Asia/Kolkata')::date - 1, now() + interval '3 days', auth.uid());
  end if;
end $$;


create or replace function public.invite_get(p_token text) returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.form_invites; e public.employees; pre jsonb; onfile jsonb; masked jsonb; pcc boolean;
  sensitive text[] := array['aadhaar','pan','account_no','ifsc','uan','prev_pf_no'];
  shown text[] := array['father_spouse_name','father_spouse_type','dob','gender','marital_status','religion','blood_group','alt_phone',
    'permanent_address','native_police_station','current_address','city','district','state','pin','bank_name','bank_branch',
    'nominee_name','nominee_relation','nominee_age_dob','nominee_address','nominee_phone','emergency_name','emergency_phone','nationality','education_level','identification_mark'];
begin
  select * into i from public.form_invites where token = p_token;
  if not found or i.status in ('revoked', 'rejected') or i.expires_at < now() then return null; end if;
  select * into e from public.employees where id = i.employee_id;
  pcc := exists (select 1 from public.projects p where p.id = e.project_id and p.police_verification)
      or exists (select 1 from public.employee_projects ep join public.projects p on p.id = ep.project_id
                 where ep.employee_id = e.id and ep.gate_pass and p.police_verification and (ep.to_date is null or ep.to_date >= current_date));
  select coalesce(jsonb_object_agg(key, value), '{}') into pre from jsonb_each(to_jsonb(e))
    where key = any(shown) and jsonb_typeof(value) = 'string' and btrim(value #>> '{}') <> '';
  select coalesce(jsonb_agg(key), '[]') into onfile from jsonb_each(to_jsonb(e))
    where key = any(sensitive) and jsonb_typeof(value) = 'string' and btrim(value #>> '{}') <> '';
  select coalesce(jsonb_object_agg(key, case when length(regexp_replace(value #>> '{}', '\s', '', 'g')) >= 8 then right(regexp_replace(value #>> '{}', '\s', '', 'g'), 4) else '' end), '{}') into masked
    from jsonb_each(to_jsonb(e))
    where key = any(sensitive) and jsonb_typeof(value) = 'string' and btrim(value #>> '{}') <> '';
  return jsonb_build_object('employee_id', e.id, 'status', case when i.status = 'returned' then 'sent' else i.status end, 'returned', i.status = 'returned', 'return_note', i.return_note,
                            'name', e.full_name, 'phone', e.phone, 'email', e.email,
                            'prefill', pre, 'on_file', onfile, 'on_file_masked', masked, 'submission', i.submission, 'files', i.files,
                            'needs_pcc', coalesce(pcc, false));
end $$;

create or replace function public.invite_submit(p_token text, p_data jsonb) returns boolean language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
  allowed text[] := array['full_name','father_spouse_name','father_spouse_type','dob','gender','marital_status','religion','blood_group','email','phone','alt_phone',
    'permanent_address','native_police_station','current_address','city','district','state','pin','aadhaar','pan','bank_name','bank_branch','account_no','ifsc','uan','prev_pf_no',
    'nominee_name','nominee_relation','nominee_age_dob','nominee_address','nominee_phone','emergency_name','emergency_phone','nationality','education_level','identification_mark'];
  clean jsonb;
begin
  select * into i from public.form_invites where token = p_token;
  if not found or i.status not in ('sent', 'submitted', 'returned') or i.expires_at < now() then return false; end if;
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 500)), '{}') into clean
    from jsonb_each(p_data) where key = any(allowed) and jsonb_typeof(value) = 'string' and btrim(value #>> '{}') <> '';
  update public.form_invites set submission = clean, status = 'submitted', submitted_at = now() where id = i.id;
  return true;
end $$;

