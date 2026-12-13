-- Completing an employee's details after they joined (a site joiner approved with details missing, or anyone on the rolls), and the details a site
-- self-fill form must have. Run AFTER 2026-12-new-joiners.sql and 2026-12-compliance-pack.sql. Safe to run again.
--
-- * "Send a link to complete details" (Admin / Operations, employee page): a self-fill link with source 'complete' for the person's project. It shows on
--   the site's New joiners page too, so the Supervisor / Site Engineer can fill it in with the person or send it to them (WhatsApp). What comes back is
--   reviewed and applied by the office, as with any self-fill link: the site never edits the employee record.
-- * A site self-fill form (site link, added by the site, or 'complete') cannot be submitted without the date of birth, Aadhaar number, an address and the
--   bank name, account number and IFSC (a detail already on the record counts).

alter table public.form_invites drop constraint if exists form_invites_source_check;
alter table public.form_invites add constraint form_invites_source_check check (source in ('office', 'supervisor', 'site_link', 'complete'));

create or replace function public.complete_details_link(p_employee uuid) returns text language plpgsql security definer set search_path = public as $$
declare e public.employees; tok text;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can send this link.'; end if;
  select * into e from public.employees where id = p_employee; if not found then raise exception 'Employee not found.'; end if;
  if e.outcome = 'rejected' then raise exception 'This person is not on the rolls.'; end if;
  -- one open link at a time: an earlier unused one stops working
  update public.form_invites set status = 'revoked' where employee_id = p_employee and status in ('sent', 'returned') and source in ('office', 'complete');
  insert into public.form_invites (employee_id, source, project_id, created_by) values (p_employee, 'complete', e.project_id, auth.uid()) returning token into tok;
  return tok;
end $$;
revoke all on function public.complete_details_link(uuid) from public, anon;
grant execute on function public.complete_details_link(uuid) to authenticated;

-- the site's list: joiners, and links to complete the details of people already on the project
create or replace function public.joiner_list(p_project uuid) returns table (id uuid, name text, state text, source text, needs_confirm boolean, created_at timestamptz,
  submitted_at timestamptz, decided_at timestamptz, expires_at timestamptz, token text, phone text, note text, catchup_until timestamptz, catchup_first date, catchup_blank int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.joiner_can(p_project, 1) then raise exception 'Not allowed.'; end if;
  return query
    select i.id, e.full_name,
      case when i.status = 'applied' and (i.decided_at is not null or i.source = 'complete') then 'approved' when i.status = 'rejected' then 'not_approved'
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
    where i.project_id = p_project and i.source in ('supervisor', 'site_link', 'complete') and i.status <> 'revoked'
      and not coalesce(coalesce(i.decided_at, case when i.source = 'complete' and i.status = 'applied' then i.submitted_at end) < now() - interval '2 days' and c.open_until is null, false)
    order by i.created_at desc;
end $$;

create or replace function public.joiner_relink(p_invite uuid) returns text language plpgsql security definer set search_path = public as $$
declare i public.form_invites;
begin
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or not public.joiner_can(i.project_id) or i.source not in ('supervisor', 'site_link', 'complete') then raise exception 'Not allowed.'; end if;
  if i.status not in ('sent', 'returned') then raise exception 'This form has already been filled in.'; end if;
  update public.form_invites set expires_at = greatest(expires_at, now() + interval '7 days') where id = i.id;
  return i.token;
end $$;

create or replace function public.joiner_cancel(p_invite uuid) returns void language plpgsql security definer set search_path = public as $$
declare i public.form_invites; e public.employees;
begin
  select * into i from public.form_invites where id = p_invite for update;
  if i.id is null or not public.joiner_can(i.project_id) or i.source not in ('supervisor', 'site_link', 'complete') then raise exception 'Not allowed.'; end if;
  if i.status not in ('sent', 'returned') then raise exception 'This form has already been filled in: ask the office.'; end if;
  if i.source = 'complete' then update public.form_invites set status = 'revoked' where id = i.id; return; end if;   -- only the link goes: the person stays
  select * into e from public.employees where id = i.employee_id;
  if e.stage = 'forms' and e.outcome = 'active' and not exists (select 1 from public.attendance a where a.employee_id = e.id) and not exists (select 1 from public.employee_documents d where d.employee_id = e.id) then
    delete from public.employees where id = e.id;   -- the link goes with it
  else
    update public.form_invites set status = 'revoked' where id = i.id;
  end if;
end $$;

-- the form is told where the link came from (site forms have required details)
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
                            'needs_pcc', coalesce(pcc, false), 'source', i.source);
end $$;

-- a site form needs the details payroll and the registers cannot do without (an answer already on the record counts)
create or replace function public.invite_submit(p_token text, p_data jsonb) returns boolean language plpgsql security definer set search_path = public as $$
declare i public.form_invites; e public.employees; miss text[] := '{}';
  allowed text[] := array['full_name','father_spouse_name','father_spouse_type','dob','gender','marital_status','religion','blood_group','email','phone','alt_phone',
    'permanent_address','native_police_station','current_address','city','district','state','pin','aadhaar','pan','bank_name','bank_branch','account_no','ifsc','uan','prev_pf_no',
    'nominee_name','nominee_relation','nominee_age_dob','nominee_address','nominee_phone','emergency_name','emergency_phone','nationality','education_level','identification_mark'];
  clean jsonb;
begin
  select * into i from public.form_invites where token = p_token;
  if not found or i.status not in ('sent', 'submitted', 'returned') or i.expires_at < now() then return false; end if;
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 500)), '{}') into clean
    from jsonb_each(p_data) where key = any(allowed) and jsonb_typeof(value) = 'string' and btrim(value #>> '{}') <> '';
  if i.source in ('supervisor', 'site_link', 'complete') then
    select * into e from public.employees where id = i.employee_id;
    if not (clean ? 'dob' or e.dob is not null) then miss := miss || 'date of birth'::text; end if;
    if not (clean ? 'aadhaar' or coalesce(btrim(e.aadhaar), '') <> '') then miss := miss || 'Aadhaar number'::text; end if;
    if not (clean ? 'current_address' or clean ? 'permanent_address' or coalesce(btrim(e.current_address), '') <> '' or coalesce(btrim(e.permanent_address), '') <> '') then miss := miss || 'address'::text; end if;
    if not (clean ? 'bank_name' or coalesce(btrim(e.bank_name), '') <> '') then miss := miss || 'bank name'::text; end if;
    if not (clean ? 'account_no' or coalesce(btrim(e.account_no), '') <> '') then miss := miss || 'bank account number'::text; end if;
    if not (clean ? 'ifsc' or coalesce(btrim(e.ifsc), '') <> '') then miss := miss || 'IFSC'::text; end if;
    if array_length(miss, 1) > 0 then raise exception 'Please fill in: %.', array_to_string(miss, ', '); end if;
  end if;
  update public.form_invites set submission = clean, status = 'submitted', submitted_at = now() where id = i.id;
  return true;
end $$;
