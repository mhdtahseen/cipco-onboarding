-- Gate passes: the cycle from a person joining a client's plant to their long-term gate pass, run by the site's Supervisor from New joiners
-- (the office watches and steps in). Safe to run again.
--
-- THE CYCLE, per person per project (only at a client that asks for gate passes: clients.gate_pass):
--   · temporary entry pass: a photo of the application form, the HOD's approval, the EHS (safety) clearance with the safety induction date,
--     and the day the temporary pass runs out (the file has to go in before then)
--   · the documents for the client's file: uploaded here by the Supervisor (Aadhaar, bank, Form 32, Form 33, fitness report, PCC, e-Pehchan card);
--     they land in the person's Documents like any other upload
--   · the medical result (fit / unfit) and its date
--   · the ImportEmployee sheet downloaded for the client (sheet_on) and the file submitted (submitted_on)
--   · the gate pass: its photo, number and validity. ONLY THE PHOTO COMPLETES IT (issued_on). People who had a gate pass before this was built
--     are marked "already has one" by the office.
-- A Supervisor never reads the employees table: everything they see comes from gate_pass_list (names, what is done, what is missing; no Aadhaar or
-- bank numbers, and of the medical only fit / unfit and the date). The sheet and the printable forms they download are made by the server after
-- gate_pass_logged has checked every person and recorded the download (gate_pass_downloads).
-- "Ask the office" (help_note) flags a person for Admin and Operations, who are notified; so does an unfit result.
-- Reminders (gate_pass_reminders, from the day check): temporary pass runs out in 2 days / has run out, with the file not submitted.

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'clients' and column_name = 'gate_pass') then
    alter table public.clients add column gate_pass boolean not null default false;
    update public.clients set gate_pass = true where emp_code_prefix is not null;   -- the client that numbers our people (JSL) is the one with gate passes today
  end if;
end $$;

create table if not exists public.gate_passes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  temp_form_path text,                                 -- photo of the temporary entry pass application
  hod_ok boolean not null default false,               -- Department HOD approval signed
  ehs_ok boolean not null default false,               -- EHS verification signed (the safety clearance)
  safety_date date,                                    -- safety induction completion date
  temp_valid_to date,                                  -- the temporary pass is valid till
  medical_result text check (medical_result in ('fit', 'unfit')),
  medical_date date,
  sheet_on date,                                       -- ImportEmployee sheet last downloaded for the client
  submitted_on date, submitted_by uuid,                -- the file handed in to the client
  pass_path text, pass_no text not null default '', pass_valid_to date,
  issued_on date, issued_by uuid,                      -- complete
  had_before boolean not null default false,           -- held a gate pass before this was tracked (office only)
  help_note text not null default '', help_at timestamptz, help_by uuid,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by uuid,
  unique (employee_id, project_id)
);
create index if not exists gate_passes_project on public.gate_passes (project_id);
alter table public.gate_passes enable row level security;
drop policy if exists "office reads gate passes" on public.gate_passes;
create policy "office reads gate passes" on public.gate_passes for select to authenticated using (public.is_staff() or public.is_viewer());

create table if not exists public.gate_pass_downloads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid(), at timestamptz not null default now(),
  kind text not null,                                  -- sheet | joining | form11 | gratuity | kit | pcc
  project_id uuid, employee_ids uuid[] not null
);
alter table public.gate_pass_downloads enable row level security;
drop policy if exists "admin reads gate pass downloads" on public.gate_pass_downloads;
create policy "admin reads gate pass downloads" on public.gate_pass_downloads for select to authenticated using (public.is_admin());

create or replace function public.gp_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- who needs a gate pass at this project: the people working there now (posted, or head office linked with "gate pass"), when its client asks for one
create or replace function public.gate_pass_people(p_project uuid) returns setof uuid language sql stable security definer set search_path = public as $$
  select e.id from public.employees e
  where e.stage = 'onboarded' and e.outcome = 'active'
    and exists (select 1 from public.projects p join public.clients c on c.id = p.client_id where p.id = p_project and c.gate_pass)
    and (e.project_id = p_project or exists (select 1 from public.employee_projects ep where ep.employee_id = e.id and ep.project_id = p_project and ep.gate_pass and coalesce(ep.to_date, public.gp_today()) >= public.gp_today()))
    and not exists (select 1 from public.employee_exits x where x.employee_id = e.id and x.status <> 'cancelled' and x.last_day < public.gp_today()) $$;

-- p_need 1: look; 2: run the cycle. The office always; the site through its New joiners permission, for its own project.
create or replace function public.gate_pass_can(p_employee uuid, p_project uuid, p_need int default 2) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_employee is not null and p_project is not null
    and (coalesce(public.is_staff(), false) or (p_need <= 1 and coalesce(public.is_viewer(), false)) or coalesce(public.joiner_can(p_project, p_need), false))
    and p_employee in (select public.gate_pass_people(p_project)), false) $$;

-- the Supervisor's list: names and what is done. No Aadhaar, bank or medical details.
create or replace function public.gate_pass_list(p_project uuid) returns table (employee_id uuid, name text, designation text, join_date date, head_office boolean,
  docs text[], has_esic boolean, client_code text, has_temp_form boolean, hod_ok boolean, ehs_ok boolean, safety_date date, temp_valid_to date,
  medical_result text, medical_date date, sheet_on date, submitted_on date, has_pass boolean, pass_no text, pass_valid_to date, issued_on date, had_before boolean,
  help_note text, help_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (coalesce(public.is_staff(), false) or coalesce(public.is_viewer(), false) or coalesce(public.joiner_can(p_project, 1), false)) then raise exception 'Not allowed.'; end if;
  return query
    select e.id, e.full_name, coalesce(e.designation, ''), e.join_date, e.stationed_at = 'head_office',
      array(select d.doc_type from public.employee_documents d where d.employee_id = e.id and d.file_path is not null order by 1),
      btrim(coalesce(e.esic_no, '')) <> '',
      (select k.code from public.employee_client_codes k join public.projects p on p.client_id = k.client_id where k.employee_id = e.id and p.id = p_project),
      g.temp_form_path is not null, coalesce(g.hod_ok, false), coalesce(g.ehs_ok, false), g.safety_date, g.temp_valid_to, g.medical_result, g.medical_date,
      g.sheet_on, g.submitted_on, g.pass_path is not null, coalesce(g.pass_no, ''), g.pass_valid_to, g.issued_on, coalesce(g.had_before, false), coalesce(g.help_note, ''), g.help_at
    from public.employees e left join public.gate_passes g on g.employee_id = e.id and g.project_id = p_project
    where e.id in (select public.gate_pass_people(p_project))
    order by (g.issued_on is not null), g.temp_valid_to nulls last, e.join_date nulls last, e.full_name;
end $$;

-- how many are pending, per project the person may look at (the office's overview)
create or replace function public.gate_pass_summary() returns table (project_id uuid, project text, pending int, expired int, help int) language sql stable security definer set search_path = public as $$
  select p.id, p.name, count(*) filter (where g.issued_on is null)::int,
    count(*) filter (where g.issued_on is null and g.submitted_on is null and g.temp_valid_to < public.gp_today())::int,
    count(*) filter (where g.issued_on is null and coalesce(g.help_note, '') <> '')::int
  from public.projects p join public.clients c on c.id = p.client_id and c.gate_pass
  cross join lateral public.gate_pass_people(p.id) pe(id)
  left join public.gate_passes g on g.employee_id = pe.id and g.project_id = p.id
  where p.status = 'active' and (coalesce(public.is_staff(), false) or coalesce(public.is_viewer(), false) or coalesce(public.joiner_can(p.id, 1), false))
  group by p.id, p.name $$;

-- the stored-file rule: a gate pass photo lives under the person's own folder
create or replace function public.gp_path_ok(p_employee uuid, p_path text) returns boolean language sql immutable as $$
  select p_path is not null and p_path not like '%..%' and p_path like p_employee::text || '/%' $$;

-- save any of: hod_ok, ehs_ok, safety_date, temp_valid_to, medical_result, medical_date, temp_form_path, pass_path, pass_no, pass_valid_to, submitted_on ('' clears a value)
create or replace function public.gate_pass_set(p_employee uuid, p_project uuid, p_patch jsonb) returns void language plpgsql security definer set search_path = public as $$
declare g public.gate_passes; k text; v text; today date := public.gp_today(); was text; nm text;
begin
  if not public.gate_pass_can(p_employee, p_project, 2) then raise exception 'Not allowed.'; end if;
  insert into public.gate_passes (employee_id, project_id) values (p_employee, p_project) on conflict (employee_id, project_id) do nothing;
  select * into g from public.gate_passes where employee_id = p_employee and project_id = p_project for update;
  if g.issued_on is not null and not public.is_staff() then raise exception 'The gate pass is already issued. Ask the office to reopen it to change anything.'; end if;
  was := g.medical_result;
  for k, v in select key, nullif(btrim(value), '') from jsonb_each_text(coalesce(p_patch, '{}')) loop
    case k
      when 'hod_ok' then g.hod_ok := coalesce(v::boolean, false);
      when 'ehs_ok' then g.ehs_ok := coalesce(v::boolean, false);
      when 'safety_date' then if v::date > today then raise exception 'The safety induction date cannot be in the future.'; end if; g.safety_date := v::date;
      when 'temp_valid_to' then g.temp_valid_to := v::date;
      when 'medical_result' then if v is not null and v not in ('fit', 'unfit') then raise exception 'The medical result is fit or unfit.'; end if; g.medical_result := v;
      when 'medical_date' then if v::date > today then raise exception 'The medical date cannot be in the future.'; end if; g.medical_date := v::date;
      when 'temp_form_path' then if v is not null and not public.gp_path_ok(p_employee, v) then raise exception 'Bad file.'; end if; g.temp_form_path := v;
      when 'pass_path' then if v is not null and not public.gp_path_ok(p_employee, v) then raise exception 'Bad file.'; end if; g.pass_path := v;
      when 'pass_no' then g.pass_no := left(coalesce(v, ''), 40);
      when 'pass_valid_to' then g.pass_valid_to := v::date;
      when 'submitted_on' then if v::date > today then raise exception 'The file cannot be submitted on a future date.'; end if;
        g.submitted_on := v::date; g.submitted_by := case when v is null then null else auth.uid() end;
      else raise exception 'Unknown field: %', k;
    end case;
  end loop;
  update public.gate_passes set hod_ok = g.hod_ok, ehs_ok = g.ehs_ok, safety_date = g.safety_date, temp_valid_to = g.temp_valid_to, medical_result = g.medical_result,
    medical_date = g.medical_date, temp_form_path = g.temp_form_path, pass_path = g.pass_path, pass_no = g.pass_no, pass_valid_to = g.pass_valid_to,
    submitted_on = g.submitted_on, submitted_by = g.submitted_by, updated_at = now(), updated_by = auth.uid() where id = g.id;
  if g.medical_result = 'unfit' and was is distinct from 'unfit' then
    select full_name into nm from public.employees where id = p_employee;
    perform public.notify(array(select public.notif_audience('office')), 'people', 'Medical: ' || nm || ' is UNFIT', 'Recorded on the gate pass at ' || public.notif_proj(p_project) || '. Their gate pass cannot go ahead.',
      '/employees?gp=1', p_project, 'gp-unfit:' || g.id, true);
  end if;
end $$;

-- a document for the client's file, uploaded from the gate pass screen: it becomes the person's document (Documents tab), marked received
create or replace function public.gate_pass_doc(p_employee uuid, p_project uuid, p_doc text, p_path text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.gate_pass_can(p_employee, p_project, 2) then raise exception 'Not allowed.'; end if;
  if p_doc not in ('aadhaar', 'pan', 'bank', 'photo', 'esic_card', 'form32', 'form33', 'fitness_report', 'pcc', 'joining_signed', 'form11_signed', 'gratuity_signed') then raise exception 'This document cannot be uploaded here.'; end if;
  if not public.gp_path_ok(p_employee, p_path) then raise exception 'Bad file.'; end if;
  insert into public.employee_documents (employee_id, doc_type, status, file_path, updated_at) values (p_employee, p_doc, 'received', p_path, now())
  on conflict (employee_id, doc_type) do update set file_path = excluded.file_path, status = 'received', updated_at = now();
end $$;

-- complete: the gate pass photo is there (or, office only, they already held one before this was tracked)
create or replace function public.gate_pass_issue(p_employee uuid, p_project uuid, p_had_before boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare g public.gate_passes; nm text;
begin
  if not public.gate_pass_can(p_employee, p_project, 2) then raise exception 'Not allowed.'; end if;
  if p_had_before and not public.is_staff() then raise exception 'Only the office can mark someone as already having a gate pass.'; end if;
  insert into public.gate_passes (employee_id, project_id) values (p_employee, p_project) on conflict (employee_id, project_id) do nothing;
  select * into g from public.gate_passes where employee_id = p_employee and project_id = p_project for update;
  if g.issued_on is not null then return; end if;
  if not p_had_before and g.pass_path is null then raise exception 'Upload the photo of the gate pass first.'; end if;
  update public.gate_passes set issued_on = public.gp_today(), issued_by = auth.uid(), had_before = p_had_before, help_note = '', help_at = null, help_by = null, updated_at = now(), updated_by = auth.uid() where id = g.id;
  if not p_had_before then
    select full_name into nm from public.employees where id = p_employee;
    perform public.notify(array(select public.notif_audience('office')), 'people', 'Gate pass issued: ' || nm, public.notif_proj(p_project) || coalesce(' · no. ' || nullif(g.pass_no, ''), ''), '/employees?gp=1', p_project, 'gp-issued:' || g.id);
  end if;
end $$;

create or replace function public.gate_pass_reopen(p_employee uuid, p_project uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Only the office can reopen a gate pass.'; end if;
  update public.gate_passes set issued_on = null, issued_by = null, had_before = false, updated_at = now(), updated_by = auth.uid() where employee_id = p_employee and project_id = p_project;
end $$;

-- "Ask the office": a note flags the person for Admin and Operations; an empty note clears it (the office, or whoever asked)
create or replace function public.gate_pass_help(p_employee uuid, p_project uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare g public.gate_passes; n text := left(btrim(coalesce(p_note, '')), 400); nm text;
begin
  if not public.gate_pass_can(p_employee, p_project, 2) then raise exception 'Not allowed.'; end if;
  insert into public.gate_passes (employee_id, project_id) values (p_employee, p_project) on conflict (employee_id, project_id) do nothing;
  select * into g from public.gate_passes where employee_id = p_employee and project_id = p_project for update;
  select full_name into nm from public.employees where id = p_employee;
  if n = '' then
    if g.help_note = '' then return; end if;
    update public.gate_passes set help_note = '', help_at = null, help_by = null, updated_at = now(), updated_by = auth.uid() where id = g.id;
    if g.help_by is not null then perform public.notify(array[g.help_by], 'people', 'Gate pass: ' || nm || ' sorted by the office', g.help_note, '/joiners?gp=1', p_project, null); end if;
    return;
  end if;
  update public.gate_passes set help_note = n, help_at = now(), help_by = auth.uid(), updated_at = now(), updated_by = auth.uid() where id = g.id;
  perform public.notify(array(select public.notif_audience('office')), 'people', 'Gate pass: ' || nm || ' needs the office', n, '/employees?gp=1', p_project, null, true);
end $$;

-- before the server makes a sheet or a printable form for someone who cannot read employee records: everyone chosen is checked, and the download recorded
create or replace function public.gate_pass_logged(p_project uuid, p_employees uuid[], p_kind text) returns void language plpgsql security definer set search_path = public as $$
declare x uuid;
begin
  if p_kind not in ('sheet', 'joining', 'form11', 'gratuity', 'kit', 'pcc') then raise exception 'Unknown download.'; end if;
  if coalesce(array_length(p_employees, 1), 0) = 0 then raise exception 'Choose at least one person.'; end if;
  foreach x in array p_employees loop if not public.gate_pass_can(x, p_project, 2) then raise exception 'Not allowed.'; end if; end loop;
  insert into public.gate_pass_downloads (kind, project_id, employee_ids) values (p_kind, p_project, p_employees);
  if p_kind = 'sheet' then
    insert into public.gate_passes (employee_id, project_id, sheet_on) select u.id, p_project, public.gp_today() from unnest(p_employees) u(id)
    on conflict (employee_id, project_id) do update set sheet_on = excluded.sheet_on, updated_at = now(), updated_by = auth.uid();
  end if;
end $$;

-- the next client employee codes are given when the sheet for the client is made (2026-12-client-codes.sql): now also by whoever runs those people's gate passes
create or replace function public.client_codes_assign(p_employees uuid[], p_dry boolean default false)
returns table (employee_id uuid, full_name text, client text, code text, is_new boolean)
language plpgsql security definer set search_path = public as $$
declare r record; cl public.clients; nxt int; c text; seen jsonb := '{}';   -- seen: how many each client has been given in this dry run
begin
  if not (public.is_staff() or coalesce((select bool_and(public.gate_pass_can(x, (select e.project_id from public.employees e where e.id = x), 2)) from unnest(p_employees) x), false)) then
    raise exception 'Only Admin or Operations can give client employee codes.'; end if;
  for r in select e.id, e.full_name, p.client_id from public.employees e join public.projects p on p.id = e.project_id
           where e.id = any(p_employees) and e.outcome <> 'rejected' and p.client_id is not null
           order by e.join_date nulls last, e.created_at, e.id loop
    select * into cl from public.clients where id = r.client_id;
    select k.code into c from public.employee_client_codes k where k.employee_id = r.id and k.client_id = r.client_id;
    if c is not null then employee_id := r.id; full_name := r.full_name; client := cl.name; code := c; is_new := false; return next; continue; end if;
    if cl.emp_code_prefix is null then continue; end if;   -- this client does not number our people
    if not p_dry then perform pg_advisory_xact_lock(hashtext('client_codes:' || cl.id)); end if;
    select coalesce(max(substr(k.code, length(cl.emp_code_prefix) + 1)::int), 0) + 1 into nxt from public.employee_client_codes k
      where k.client_id = cl.id and k.code ~ ('^' || cl.emp_code_prefix || '[0-9]+$');
    if p_dry then nxt := nxt + coalesce((seen ->> cl.id::text)::int, 0); seen := seen || jsonb_build_object(cl.id::text, coalesce((seen ->> cl.id::text)::int, 0) + 1); end if;
    c := cl.emp_code_prefix || lpad(nxt::text, cl.emp_code_digits, '0');
    if not p_dry then insert into public.employee_client_codes (employee_id, client_id, code, source) values (r.id, cl.id, c, 'generated'); end if;
    employee_id := r.id; full_name := r.full_name; client := cl.name; code := c; is_new := true; return next;
  end loop;
end $$;

-- from the day check (9 am to 9 pm): the temporary pass runs out within 2 days, or has run out, and the file is not submitted. Once each per valid-till date.
create or replace function public.gate_pass_reminders(p_now timestamptz default now()) returns int language plpgsql security definer set search_path = public as $$
declare loc timestamp := p_now at time zone 'Asia/Kolkata'; d date := loc::date; r record; k text; sent int := 0; who uuid[];
begin
  if extract(hour from loc) < 9 or extract(hour from loc) >= 21 then return 0; end if;
  for r in select g.*, e.full_name, (g.temp_valid_to - d) left_days from public.gate_passes g join public.employees e on e.id = g.employee_id
           where g.issued_on is null and g.submitted_on is null and g.temp_valid_to is not null and g.temp_valid_to - d <= 2
             and g.employee_id in (select public.gate_pass_people(g.project_id)) loop
    k := case when r.left_days < 0 then 'x' else '2' end;
    who := array(select public.notif_audience('site', null, r.project_id));
    if k = 'x' then who := public.notif_union(who, array(select public.notif_audience('office'))); end if;
    sent := sent + public.notify(who, 'people',
      case when r.left_days < 0 then r.full_name || ': temporary pass ran out on ' || to_char(r.temp_valid_to, 'FMDD Mon') when r.left_days = 0 then r.full_name || ': temporary pass runs out today'
           else r.full_name || ': temporary pass runs out on ' || to_char(r.temp_valid_to, 'FMDD Mon') end,
      'Their file is not submitted to the client yet. Open New joiners → Gate passes to see what is missing.', '/joiners?gp=1', r.project_id,
      'gp-temp:' || r.id || ':' || k || ':' || r.temp_valid_to, k = 'x');
  end loop;
  return sent;
end $$;

revoke all on function public.gate_pass_people(uuid), public.gp_path_ok(uuid, text), public.gate_pass_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.gate_pass_can(uuid, uuid, int), public.gate_pass_list(uuid), public.gate_pass_summary(), public.gate_pass_set(uuid, uuid, jsonb), public.gate_pass_doc(uuid, uuid, text, text),
  public.gate_pass_issue(uuid, uuid, boolean), public.gate_pass_reopen(uuid, uuid), public.gate_pass_help(uuid, uuid, text), public.gate_pass_logged(uuid, uuid[], text) from public, anon;
grant execute on function public.gate_pass_can(uuid, uuid, int), public.gate_pass_list(uuid), public.gate_pass_summary(), public.gate_pass_set(uuid, uuid, jsonb), public.gate_pass_doc(uuid, uuid, text, text),
  public.gate_pass_issue(uuid, uuid, boolean), public.gate_pass_reopen(uuid, uuid), public.gate_pass_help(uuid, uuid, text), public.gate_pass_logged(uuid, uuid[], text) to authenticated;
grant execute on function public.gate_pass_reminders(timestamptz) to service_role;
notify pgrst, 'reload schema';
