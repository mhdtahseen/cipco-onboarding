-- New joiners: Supervisors and Site Engineers add people who are joining their site; the joiner fills their own details on the self-fill link
-- (/apply/<token>); the Admin reviews and approves (Operations can see the lists, view only). Approving puts the person on the site's attendance from their joining date.
-- Two ways in:
--  • per person: the supervisor enters name, phone, email (optional), trade and joining date (the project is theirs) and shares the link.
--  • site link / QR: one link per project; the joiner enters those themselves, then the supervisor confirms the person joined the site.
-- A supervisor never reads employee records: these functions give them only names and where each joiner is (link sent, filled, approved…),
-- and an approved or not-approved joiner drops off their list 2 days after the office decided.

-- ---------- the self-fill link knows where it came from ----------
alter table public.form_invites add column if not exists source text not null default 'office';
alter table public.form_invites drop constraint if exists form_invites_source_check;
alter table public.form_invites add constraint form_invites_source_check check (source in ('office', 'supervisor', 'site_link'));
alter table public.form_invites add column if not exists created_by uuid;
alter table public.form_invites add column if not exists project_id uuid references public.projects(id) on delete set null;
alter table public.form_invites add column if not exists return_note text not null default '';
alter table public.form_invites add column if not exists decided_at timestamptz;
alter table public.form_invites add column if not exists decided_by uuid;
alter table public.form_invites add column if not exists confirmed_at timestamptz;
alter table public.form_invites add column if not exists confirmed_by uuid;
alter table public.form_invites add column if not exists join_link_id uuid;
alter table public.form_invites drop constraint if exists form_invites_status_check;
alter table public.form_invites add constraint form_invites_status_check check (status in ('sent', 'submitted', 'returned', 'applied', 'rejected', 'revoked'));
create index if not exists form_invites_project_idx on public.form_invites (project_id, status) where source <> 'office';

-- ---------- one joining link per project (shown as a QR at the site) ----------
create table if not exists public.join_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists join_links_one_active on public.join_links (project_id) where active;
alter table public.join_links enable row level security;
drop policy if exists "staff all" on public.join_links; drop policy if exists "admin all" on public.join_links;
create policy "admin all" on public.join_links for all to authenticated using (public.is_admin()) with check (public.is_admin());   -- everyone else through join_link_for

-- ---------- who may add or see joiners: the Admin anywhere; anyone else by their "New joiners" level (create to add, view to see), on their projects ----------
insert into public.role_permissions (role, module, level)
select r, 'joiners', l from (values ('supervisor', 'create'), ('site_engineer', 'create'), ('staff', 'view'), ('viewer', 'view')) v(r, l)
where not exists (select 1 from public.role_permissions rp where rp.role = v.r and rp.module = 'joiners');

create or replace function public.joiner_can(p_project uuid, p_need int default 2) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_project is not null and (coalesce(public.is_admin(), false) or (public.perm_open_rank('joiners') >= p_need and coalesce(public.can_attend(p_project), false))), false) $$;   -- never null: no role means no

-- ---------- shared checks ----------
create or replace function public.joiner_phone(p text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) > 10 and d like '91%' then d := right(d, 10); end if;
  if d !~ '^[6-9]\d{9}$' then raise exception 'Enter a 10-digit mobile number.'; end if;
  return d;
end $$;

-- creates the person (a candidate at the "forms" stage on the project) and their self-fill link; refuses someone already in the app (no details given)
create or replace function public.joiner_make(p_project uuid, p_name text, p_phone text, p_email text, p_designation text, p_join_date date, p_source text, p_link uuid) returns text
language plpgsql security definer set search_path = public as $$
declare ph text := public.joiner_phone(p_phone); em text := nullif(lower(btrim(coalesce(p_email, ''))), ''); nm text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  pr public.projects; eid uuid; tok text;
begin
  if length(nm) < 2 or length(nm) > 100 then raise exception 'Enter the full name.'; end if;
  if em is not null and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email does not look right. Leave it empty if there is none.'; end if;
  if length(coalesce(p_designation, '')) > 80 then raise exception 'The trade is too long.'; end if;
  if p_join_date is not null and (p_join_date < current_date - 60 or p_join_date > current_date + 60) then raise exception 'The joining date should be within two months of today.'; end if;
  select * into pr from public.projects where id = p_project and status = 'active'; if pr.id is null then raise exception 'That project is not active.'; end if;
  if exists (select 1 from public.employees e where e.phone = ph or (em is not null and lower(e.email) = em)) then
    raise exception 'Someone with this phone number or email is already in the app. The office will take care of it: please tell them.';
  end if;
  insert into public.employees (full_name, phone, email, designation, project_id, project, site_location, join_date, stage)
    values (nm, ph, em, nullif(btrim(coalesce(p_designation, '')), ''), pr.id, pr.name, nullif(pr.location, ''), p_join_date, 'forms') returning id into eid;
  insert into public.form_invites (employee_id, source, created_by, project_id, join_link_id) values (eid, p_source, auth.uid(), pr.id, p_link) returning token into tok;
  return tok;
end $$;
revoke all on function public.joiner_make(uuid, text, text, text, text, date, text, uuid) from public, anon, authenticated;

-- ---------- supervisor: add one joiner, get their link ----------
create or replace function public.joiner_add(p_project uuid, p_name text, p_phone text, p_email text, p_designation text, p_join_date date) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.joiner_can(p_project) then raise exception 'You cannot add joiners to this project.'; end if;
  if p_join_date is null then raise exception 'Enter the joining date.'; end if;
  return public.joiner_make(p_project, p_name, p_phone, p_email, p_designation, p_join_date, 'supervisor', null);
end $$;

-- ---------- supervisor: the joiners of a project, names and where they are only ----------
-- state: link_sent · expired · filled (waiting for the office) · sent_back · approved · not_approved. Approved / not approved drop off 2 days after the decision.
-- The link and phone are given only while the link still needs sharing; nothing the joiner filled in is ever returned.
drop function if exists public.joiner_list(uuid);
create or replace function public.joiner_list(p_project uuid) returns table (id uuid, name text, state text, source text, needs_confirm boolean, created_at timestamptz,
  submitted_at timestamptz, decided_at timestamptz, expires_at timestamptz, token text, phone text, note text, catchup_until timestamptz, catchup_first date, catchup_blank int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.joiner_can(p_project, 1) then raise exception 'Not allowed.'; end if;
  return query
    select i.id, e.full_name,
      case when i.status = 'applied' and i.decided_at is not null then 'approved' when i.status = 'rejected' then 'not_approved'
           when i.status in ('submitted', 'applied') then 'filled' when i.status = 'returned' then 'sent_back'
           when i.expires_at < now() then 'expired' else 'link_sent' end,
      i.source, (i.source = 'site_link' and i.confirmed_at is null and i.status not in ('rejected')), i.created_at, i.submitted_at, i.decided_at, i.expires_at,
      case when i.status in ('sent', 'returned') then i.token end,
      case when i.status in ('sent', 'returned') then e.phone end,
      case when i.status = 'returned' then i.return_note else '' end,
      c.open_until, c.first_blank, c.blank
    from public.form_invites i join public.employees e on e.id = i.employee_id
    left join lateral (select ac.open_until, min(d)::date as first_blank, count(d)::int as blank
      from public.attendance_catchups ac cross join lateral generate_series(ac.from_date, ac.to_date, interval '1 day') d
      where ac.employee_id = e.id and ac.project_id = p_project and ac.open_until > now()
        and not exists (select 1 from public.attendance a where a.employee_id = e.id and a.work_date = d::date and a.status is not null)
        and to_char(d, 'FMDay') is distinct from e.week_off   -- the weekly off needs nothing
      group by ac.open_until order by ac.open_until desc limit 1) c on true
    where i.project_id = p_project and i.source in ('supervisor', 'site_link') and i.status <> 'revoked'
      and not (i.decided_at is not null and i.decided_at < now() - interval '2 days' and c.open_until is null)
    order by i.created_at desc;
end $$;

-- ---------- supervisor: a fresh 7 days for a link that expired or was sent back ----------
create or replace function public.joiner_relink(p_invite uuid) returns text language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
begin
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or not public.joiner_can(i.project_id) or i.source not in ('supervisor', 'site_link') then raise exception 'Not allowed.'; end if;
  if i.status not in ('sent', 'returned') then raise exception 'This joiner has already filled the form.'; end if;
  update public.form_invites set expires_at = greatest(expires_at, now() + interval '7 days') where id = i.id;
  return i.token;
end $$;

-- ---------- supervisor: remove a joiner who has not filled anything (a mistake, or they did not come) ----------
create or replace function public.joiner_cancel(p_invite uuid) returns void language plpgsql security definer set search_path = public as $$
declare i public.form_invites; e public.employees;
begin
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or not public.joiner_can(i.project_id) or i.source not in ('supervisor', 'site_link') then raise exception 'Not allowed.'; end if;
  if i.status not in ('sent', 'returned') then raise exception 'This joiner has already filled the form: ask the office.'; end if;
  select * into e from public.employees where id = i.employee_id;
  if e.stage = 'forms' and e.outcome = 'active' and not exists (select 1 from public.attendance a where a.employee_id = e.id) and not exists (select 1 from public.employee_documents d where d.employee_id = e.id) then
    delete from public.employees where id = e.id;   -- the link goes with it
  else
    update public.form_invites set status = 'revoked' where id = i.id;
  end if;
end $$;

-- ---------- supervisor: someone who came through the site link really joined this site ----------
create or replace function public.joiner_confirm(p_invite uuid) returns void language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
begin
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or not public.joiner_can(i.project_id) then raise exception 'Not allowed.'; end if;
  update public.form_invites set confirmed_at = now(), confirmed_by = auth.uid() where id = i.id and confirmed_at is null;
end $$;

-- ---------- the Admin: approve, send back, not approved ----------
-- Approve: what the joiner filled goes on their record (cleaned as the office form does), their uploads into Documents, and they move to Onboarded on the
-- project from their joining date, so the site sees them on attendance (an employee number is given as for anyone onboarded).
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

create or replace function public.joiner_send_back(p_invite uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Admin does this.'; end if;
  if btrim(coalesce(p_note, '')) = '' then raise exception 'Say what needs correcting: the joiner sees it.'; end if;
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or i.status not in ('submitted', 'applied') or i.decided_at is not null then raise exception 'This joiner is not waiting for approval.'; end if;
  update public.form_invites set status = 'returned', return_note = left(btrim(p_note), 500), expires_at = greatest(expires_at, now() + interval '7 days') where id = i.id;
end $$;

create or replace function public.joiner_reject(p_invite uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Admin does this.'; end if;
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or i.source not in ('supervisor', 'site_link') or i.decided_at is not null or i.status in ('revoked', 'rejected') then raise exception 'This joiner is not waiting for a decision.'; end if;
  update public.form_invites set status = 'rejected', decided_at = now(), decided_by = auth.uid(), return_note = left(btrim(coalesce(p_reason, '')), 500) where id = i.id;
  update public.employees set outcome = 'rejected', closed_reason = 'Other', closed_note = left(coalesce(nullif(btrim(p_reason), ''), 'Not approved (new joiner)'), 500), closed_stage = stage, closed_at = now() where id = i.employee_id;
end $$;

-- ---------- the site link (QR) ----------
create or replace function public.join_link_for(p_project uuid, p_action text default 'get') returns text language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if not public.joiner_can(p_project) then raise exception 'Not allowed.'; end if;
  if p_action in ('off', 'new') then update public.join_links set active = false where project_id = p_project and active; end if;
  if p_action = 'off' then return null; end if;
  select token into t from public.join_links where project_id = p_project and active;
  if t is null and p_action in ('on', 'new') then insert into public.join_links (project_id) values (p_project) returning token into t; end if;
  return t;
end $$;

-- public (no login): the project behind a site link, if it is on
create or replace function public.join_link_get(p_token text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('project', p.name, 'location', p.location) from public.join_links l join public.projects p on p.id = l.project_id
  where l.token = p_token and l.active and p.status = 'active' $$;

-- public (no login): a joiner starts from the site link; at most 40 a day per link, so a leaked link cannot flood the list
create or replace function public.join_start(p_token text, p_name text, p_phone text, p_email text, p_designation text, p_join_date date) returns text
language plpgsql security definer set search_path = public as $$
declare l public.join_links;
begin
  select * into l from public.join_links where token = p_token and active; if l.id is null then raise exception 'This joining link is no longer active. Ask the site supervisor.'; end if;
  if (select count(*) from public.form_invites where join_link_id = l.id and created_at > now() - interval '1 day') >= 40 then raise exception 'Too many people have joined through this link today. Ask the site supervisor.'; end if;
  if p_join_date is null then raise exception 'Enter your joining date.'; end if;
  return public.joiner_make(l.project_id, p_name, p_phone, p_email, p_designation, p_join_date, 'site_link', l.id);
end $$;

-- ---------- the self-fill page: a sent-back form can be corrected and sent again; the note is shown to the joiner ----------
create or replace function public.invite_get(p_token text) returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.form_invites; e public.employees; pre jsonb; onfile jsonb; masked jsonb; pcc boolean;
  sensitive text[] := array['aadhaar','pan','account_no','ifsc','uan','prev_pf_no'];
  shown text[] := array['father_spouse_name','father_spouse_type','dob','gender','marital_status','religion','blood_group','alt_phone',
    'permanent_address','native_police_station','current_address','city','district','state','pin','bank_name','bank_branch',
    'nominee_name','nominee_relation','nominee_age_dob','nominee_address','nominee_phone','emergency_name','emergency_phone'];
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
    'nominee_name','nominee_relation','nominee_age_dob','nominee_address','nominee_phone','emergency_name','emergency_phone'];
  clean jsonb;
begin
  select * into i from public.form_invites where token = p_token;
  if not found or i.status not in ('sent', 'submitted', 'returned') or i.expires_at < now() then return false; end if;
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 500)), '{}') into clean
    from jsonb_each(p_data) where key = any(allowed) and jsonb_typeof(value) = 'string' and btrim(value #>> '{}') <> '';
  update public.form_invites set submission = clean, status = 'submitted', submitted_at = now() where id = i.id;
  return true;
end $$;

create or replace function public.invite_file(p_token text, p_doc text, p_path text) returns boolean language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
begin
  if p_doc <> all (array['aadhaar','pan','bank','uan','photo','resume']) or p_path is null or p_path like '%..%' then return false; end if;
  select * into i from public.form_invites where token = p_token;
  if not found or i.status not in ('sent', 'submitted', 'returned') or i.expires_at < now() then return false; end if;
  update public.form_invites set files = files || jsonb_build_object(p_doc, p_path) where id = i.id;
  return true;
end $$;


-- ---------- catch-up: a joiner approved after their joining date gets their past days opened for the site for 3 days ----------
-- Only that person's attendance and meals on those days; everyone else's stay locked. After the window they lock like any day
-- (an Admin can still open a day with "Let someone edit this day").
create table if not exists public.attendance_catchups (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  from_date date not null, to_date date not null, open_until timestamptz not null,
  created_by uuid, created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index if not exists attendance_catchups_open on public.attendance_catchups (project_id, open_until);
alter table public.attendance_catchups enable row level security;
drop policy if exists "read" on public.attendance_catchups;
create policy "read" on public.attendance_catchups for select to authenticated using (public.is_staff() or public.is_viewer() or public.can_attend(project_id));
grant select on public.attendance_catchups to authenticated;   -- written only by joiner_approve

-- the day lock, except for a person whose catch-up covers that day (the site team of that project, while it is open)
create or replace function public.check_write_person(p_employee uuid, p_project uuid, p_date date) returns void language plpgsql security definer set search_path = public as $$
begin
  if public.app_role() in ('supervisor', 'site_engineer', 'staff', 'admin') and coalesce(public.can_attend(p_project), false)
     and p_date <= (now() at time zone 'Asia/Kolkata')::date
     and exists (select 1 from public.attendance_catchups c where c.employee_id = p_employee and c.project_id = p_project and p_date between c.from_date and c.to_date and c.open_until > now()) then
    return;
  end if;
  perform public.check_write(p_project, p_date);
end $$;

create or replace function public.attendance_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r text := public.app_role(); rk int := public.role_rank(r);
begin
  if r is null then raise exception 'You do not have access to attendance.'; end if;
  if tg_op in ('UPDATE','DELETE') then perform public.check_write_person(old.employee_id, old.project_id, old.work_date); end if;
  if tg_op in ('INSERT','UPDATE') then perform public.check_write_person(new.employee_id, new.project_id, new.work_date); end if;
  if tg_op in ('INSERT','UPDATE') and r <> 'admin' and not exists (select 1 from public.employees e where e.id = new.employee_id and e.project_id = new.project_id) then
    raise exception 'That person is not on this project.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if (new.breakfast_vendor_id is not null and (tg_op = 'INSERT' or new.breakfast_vendor_id is distinct from old.breakfast_vendor_id) and not exists (select 1 from public.food_vendors f where f.id = new.breakfast_vendor_id and f.project_id = new.project_id))
  or (new.lunch_vendor_id is not null and (tg_op = 'INSERT' or new.lunch_vendor_id is distinct from old.lunch_vendor_id) and not exists (select 1 from public.food_vendors f where f.id = new.lunch_vendor_id and f.project_id = new.project_id))
  or (new.dinner_vendor_id is not null and (tg_op = 'INSERT' or new.dinner_vendor_id is distinct from old.dinner_vendor_id) and not exists (select 1 from public.food_vendors f where f.id = new.dinner_vendor_id and f.project_id = new.project_id)) then
    raise exception 'That vendor is not set up for this project.';
  end if;
  new.rank := greatest(case when tg_op = 'UPDATE' then old.rank else 1 end, rk, 1)::smallint;
  new.set_by_role := r; new.updated_by := auth.uid(); new.updated_at := now();
  return new;
end $function$;

-- who has a catch-up open on a day of a project (the attendance sheet unlocks just their rows)
create or replace function public.catchup_open(p_project uuid, p_date date) returns table (employee_id uuid, open_until timestamptz) language sql stable security definer set search_path = public as $$
  select c.employee_id, max(c.open_until) from public.attendance_catchups c
  where c.project_id = p_project and p_date between c.from_date and c.to_date and c.open_until > now() and coalesce(public.can_attend(p_project), false)
  group by c.employee_id $$;

-- the Admin's reminder: catch-ups closed in the last 30 days with days still not marked
create or replace function public.catchup_gaps() returns table (employee_id uuid, name text, project text, from_date date, to_date date, closed timestamptz, blank int) language sql stable security definer set search_path = public as $$
  select e.id, e.full_name, p.name, c.from_date, c.to_date, c.open_until,
    (select count(*)::int from generate_series(c.from_date, c.to_date, interval '1 day') d where not exists (select 1 from public.attendance a where a.employee_id = e.id and a.work_date = d::date and a.status is not null) and to_char(d, 'FMDay') is distinct from e.week_off)
  from public.attendance_catchups c join public.employees e on e.id = c.employee_id join public.projects p on p.id = c.project_id
  where (public.is_staff() or public.is_viewer()) and c.open_until <= now() and c.open_until > now() - interval '30 days'
    and exists (select 1 from generate_series(c.from_date, c.to_date, interval '1 day') d where not exists (select 1 from public.attendance a where a.employee_id = e.id and a.work_date = d::date and a.status is not null) and to_char(d, 'FMDay') is distinct from e.week_off)
  order by c.open_until desc $$;
grant execute on function public.catchup_open(uuid, date), public.catchup_gaps() to authenticated;

revoke all on function public.joiner_add(uuid, text, text, text, text, date), public.joiner_list(uuid), public.joiner_relink(uuid), public.joiner_cancel(uuid), public.joiner_confirm(uuid),
  public.joiner_approve(uuid), public.joiner_send_back(uuid, text), public.joiner_reject(uuid, text), public.join_link_for(uuid, text) from public, anon;
grant execute on function public.joiner_add(uuid, text, text, text, text, date), public.joiner_list(uuid), public.joiner_relink(uuid), public.joiner_cancel(uuid), public.joiner_confirm(uuid),
  public.joiner_approve(uuid), public.joiner_send_back(uuid, text), public.joiner_reject(uuid, text), public.join_link_for(uuid, text) to authenticated;
revoke all on function public.join_link_get(text), public.join_start(text, text, text, text, text, date) from public;
grant execute on function public.join_link_get(text), public.join_start(text, text, text, text, text, date) to anon, authenticated;
