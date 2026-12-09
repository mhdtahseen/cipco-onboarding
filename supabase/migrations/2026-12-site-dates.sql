-- Arriving on site before joining, and leaving the site after the last working day: meals are recorded on those days, attendance and salary are not.
-- Also: "No" on the exit checklist (company items not returned …) with an amount to recover through the full and final settlement.
-- Run AFTER 2026-12-compliance-pack.sql and 2026-12-catchup-onboarded.sql. Safe to run again.

-- ---------- 1. the dates ----------
alter table public.employees add column if not exists arrived_on date;               -- on site from (blank = the joining date)
alter table public.employees drop constraint if exists employees_arrived_chk;
alter table public.employees add constraint employees_arrived_chk check (arrived_on is null or join_date is null or arrived_on <= join_date);
alter table public.employee_exits add column if not exists left_site_on date;        -- left the site on (blank = the last working day)
alter table public.employee_exits drop constraint if exists employee_exits_left_site_chk;
alter table public.employee_exits add constraint employee_exits_left_site_chk check (left_site_on is null or left_site_on >= last_day);
-- a joining date moved after the arrival, or a last working day moved after leaving the site, clears the other date instead of failing
create or replace function public.site_dates_tidy() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'employees' then if new.arrived_on is not null and new.join_date is not null and new.arrived_on > new.join_date then new.arrived_on := null; end if;
  elsif new.left_site_on is not null and new.left_site_on < new.last_day then new.left_site_on := null; end if;
  return new;
end $$;
drop trigger if exists site_dates_tidy_trg on public.employees;
create trigger site_dates_tidy_trg before insert or update of join_date, arrived_on on public.employees for each row execute function public.site_dates_tidy();
drop trigger if exists site_dates_tidy_trg on public.employee_exits;
create trigger site_dates_tidy_trg before insert or update of last_day, left_site_on on public.employee_exits for each row execute function public.site_dates_tidy();

-- the office sets the day someone left the site (on the exit)
create or replace function public.exit_set_left_site(p_exit uuid, p_date date) returns void language plpgsql security definer set search_path = public as $$
declare x public.employee_exits;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can change the exit.'; end if;
  select * into x from public.employee_exits where id = p_exit; if x.id is null or x.status = 'cancelled' then raise exception 'Exit not found.'; end if;
  if p_date is not null and (p_date < x.last_day or p_date > x.last_day + 15) then raise exception 'Leaving the site should be on or after the last working day (at most 15 days after).'; end if;
  update public.employee_exits set left_site_on = p_date where id = p_exit;
end $$;
revoke all on function public.exit_set_left_site(uuid, date) from public, anon;
grant execute on function public.exit_set_left_site(uuid, date) to authenticated;

-- ---------- 2. the attendance list: on the sheet from arriving to leaving the site; duty_to is the last working day ----------
drop function if exists public.attendance_roster(uuid, date, date);
create or replace function public.attendance_roster(p_project uuid, p_from date, p_to date)
returns table (employee_id uuid, emp_no text, full_name text, designation text, week_off text, join_date date, duty_to date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_attend(p_project) then raise exception 'Not allowed'; end if;
  return query
    select e.id, e.emp_no, e.full_name, e.designation, e.week_off, e.join_date, e.left_on from public.employees e
    left join lateral (select x.left_site_on from public.employee_exits x where x.employee_id = e.id and x.status <> 'cancelled' and x.rehired_at is null order by x.created_at desc limit 1) xs on true
    where e.stage = 'onboarded'
      and ((e.project_id = p_project and e.outcome <> 'rejected' and e.join_date is not null and coalesce(e.arrived_on, e.join_date) <= p_to
            and (e.left_on is null or coalesce(greatest(xs.left_site_on, e.left_on), e.left_on) >= p_from))
       or e.id in (select a.employee_id from public.attendance a where a.project_id = p_project and a.work_date between p_from and p_to))
    order by e.full_name;
end $$;
grant execute on function public.attendance_roster(uuid, date, date) to authenticated;

-- ---------- 3. no work status on those days ----------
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
  -- before the joining date or after the last working day the person is on site but not on duty: meals only, no work status
  if tg_op in ('INSERT','UPDATE') and new.status is not null and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and exists (select 1 from public.employees e where e.id = new.employee_id and ((e.join_date is not null and new.work_date < e.join_date) or (e.left_on is not null and new.work_date > e.left_on))) then
    raise exception 'Not on duty on % (before joining or after the last working day): only meals can be recorded.', to_char(new.work_date, 'DD Mon');
  end if;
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

-- ---------- 4. catch-up from the arrival date ----------
create or replace function public.catchup_on_onboard() returns trigger language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; f date; s date;
begin
  s := coalesce(new.arrived_on, new.join_date);
  if new.stage <> 'onboarded' or new.outcome <> 'active' or new.project_id is null or s is null or s >= today then return new; end if;
  if coalesce(to_jsonb(new) ->> 'stationed_at', 'site') = 'head_office' then return new; end if;
  if tg_op = 'UPDATE' and old.stage = 'onboarded' and old.outcome = 'active' and old.join_date is not distinct from new.join_date and old.project_id is not distinct from new.project_id and old.arrived_on is not distinct from new.arrived_on then return new; end if;
  if exists (select 1 from public.form_invites i where i.employee_id = new.id and coalesce(to_jsonb(i) ->> 'source', '') in ('supervisor', 'site_link') and i.status <> 'applied') then return new; end if;   -- joiner_approve opens theirs
  f := greatest(s, today - 31);
  if exists (select 1 from public.attendance_catchups c where c.employee_id = new.id and c.project_id = new.project_id and c.from_date <= f and c.to_date >= today - 1) then return new; end if;
  insert into public.attendance_catchups (employee_id, project_id, from_date, to_date, open_until, created_by)
    values (new.id, new.project_id, f, today - 1, now() + interval '3 days', auth.uid());
  return new;
end $$;
drop trigger if exists catchup_on_onboard_trg on public.employees;
create trigger catchup_on_onboard_trg after insert or update of stage, outcome, join_date, project_id, arrived_on on public.employees
  for each row execute function public.catchup_on_onboard();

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
  if coalesce(e.arrived_on, e.join_date) < (now() at time zone 'Asia/Kolkata')::date then
    insert into public.attendance_catchups (employee_id, project_id, from_date, to_date, open_until, created_by)
      values (e.id, e.project_id, greatest(coalesce(e.arrived_on, e.join_date), (now() at time zone 'Asia/Kolkata')::date - 31), (now() at time zone 'Asia/Kolkata')::date - 1, now() + interval '3 days', auth.uid());
  end if;
end $$;

-- ---------- 5. supervisors give the arrival date when adding a joiner ----------
drop function if exists public.joiner_make(uuid, text, text, text, text, date, text, uuid);
create or replace function public.joiner_make(p_project uuid, p_name text, p_phone text, p_email text, p_designation text, p_join_date date, p_source text, p_link uuid, p_arrived date default null) returns text
language plpgsql security definer set search_path = public as $$
declare ph text := public.joiner_phone(p_phone); em text := nullif(lower(btrim(coalesce(p_email, ''))), ''); nm text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  pr public.projects; eid uuid; tok text;
begin
  if length(nm) < 2 or length(nm) > 100 then raise exception 'Enter the full name.'; end if;
  if em is not null and em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That email does not look right. Leave it empty if there is none.'; end if;
  if length(coalesce(p_designation, '')) > 80 then raise exception 'The trade is too long.'; end if;
  if p_join_date is not null and (p_join_date < current_date - 60 or p_join_date > current_date + 60) then raise exception 'The joining date should be within two months of today.'; end if;
  if p_arrived is not null and (p_join_date is null or p_arrived > p_join_date or p_arrived < p_join_date - 30) then raise exception 'The arrival on site should be on or before the joining date (at most 30 days before).'; end if;
  select * into pr from public.projects where id = p_project and status = 'active'; if pr.id is null then raise exception 'That project is not active.'; end if;
  if exists (select 1 from public.employees e where e.phone = ph or (em is not null and lower(e.email) = em)) then
    raise exception 'Someone with this phone number or email is already in the app. The office will take care of it: please tell them.';
  end if;
  insert into public.employees (full_name, phone, email, designation, project_id, project, site_location, join_date, arrived_on, stage)
    values (nm, ph, em, nullif(btrim(coalesce(p_designation, '')), ''), pr.id, pr.name, nullif(pr.location, ''), p_join_date, p_arrived, 'forms') returning id into eid;
  insert into public.form_invites (employee_id, source, created_by, project_id, join_link_id) values (eid, p_source, auth.uid(), pr.id, p_link) returning token into tok;
  return tok;
end $$;
revoke all on function public.joiner_make(uuid, text, text, text, text, date, text, uuid, date) from public, anon, authenticated;
drop function if exists public.joiner_add(uuid, text, text, text, text, date);
create or replace function public.joiner_add(p_project uuid, p_name text, p_phone text, p_email text, p_designation text, p_join_date date, p_arrived date default null) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.joiner_can(p_project) then raise exception 'You cannot add joiners to this project.'; end if;
  if p_join_date is null then raise exception 'Enter the joining date.'; end if;
  return public.joiner_make(p_project, p_name, p_phone, p_email, p_designation, p_join_date, 'supervisor', null, p_arrived);
end $$;
revoke all on function public.joiner_add(uuid, text, text, text, text, date, date) from public, anon;
grant execute on function public.joiner_add(uuid, text, text, text, text, date, date) to authenticated;

-- ---------- 6. exit checklist: "No", with what and how much to recover ----------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.employee_exit_items'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%state%' loop
    execute format('alter table public.employee_exit_items drop constraint %I', c);
  end loop;
end $$;
alter table public.employee_exit_items add constraint employee_exit_items_state_check check (state in ('done', 'na', 'no'));
alter table public.employee_exit_items add column if not exists amount numeric(12,2) not null default 0;
alter table public.employee_exit_items drop constraint if exists employee_exit_items_amount_chk;
alter table public.employee_exit_items add constraint employee_exit_items_amount_chk check (amount >= 0 and (amount = 0 or state = 'no'));
drop function if exists public.exit_item_set(uuid, text, text, date, text, text);
create or replace function public.exit_item_set(p_exit uuid, p_item text, p_state text, p_done_on date default null, p_note text default '', p_file text default null, p_amount numeric default 0) returns void language plpgsql security definer set search_path = public as $$
declare st text; amt numeric := round(coalesce(p_amount, 0), 2);
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can update the exit checklist.'; end if;
  select status into st from public.employee_exits where id = p_exit; if st is null then raise exception 'Exit not found.'; end if;
  if st <> 'open' then raise exception 'This exit is %. Its checklist can no longer be changed.', st; end if;
  if p_state is null then delete from public.employee_exit_items where exit_id = p_exit and item = p_item; return; end if;
  if p_state not in ('done', 'na', 'no') then raise exception 'Bad state.'; end if;
  if p_state = 'no' and p_item not in ('assets', 'handover', 'accommodation') then raise exception '"No" is only for items returned, work handed over and accommodation.'; end if;
  if p_state = 'no' and p_item in ('assets', 'accommodation') and btrim(coalesce(p_note, '')) = '' then raise exception 'Say what was not returned or not done.'; end if;
  if amt < 0 or (amt > 0 and (p_state <> 'no' or p_item = 'handover')) then raise exception 'An amount to recover is only for items not returned or accommodation.'; end if;
  insert into public.employee_exit_items (exit_id, item, state, done_on, note, file_path, amount, done_by, updated_at)
    values (p_exit, p_item, p_state, case when p_state = 'done' then coalesce(p_done_on, (now() at time zone 'Asia/Kolkata')::date) end, coalesce(p_note, ''), p_file, case when p_state = 'no' then amt else 0 end, auth.uid(), now())
  on conflict (exit_id, item) do update set state = excluded.state, done_on = excluded.done_on, note = excluded.note, amount = excluded.amount,
    file_path = coalesce(excluded.file_path, public.employee_exit_items.file_path), done_by = auth.uid(), updated_at = now();
end $$;
revoke all on function public.exit_item_set(uuid, text, text, date, text, text, numeric) from public, anon;
grant execute on function public.exit_item_set(uuid, text, text, date, text, text, numeric) to authenticated;
