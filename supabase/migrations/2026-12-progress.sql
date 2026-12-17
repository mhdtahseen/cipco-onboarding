-- Daily progress report (the Progress page, which replaces "Sites today"). Run AFTER 2026-12-holidays.sql and 2026-12-notifications.sql. Safe to run again.
--
-- One report per project per day, filled by the project's Site Engineer (Admin can fill or change it for him):
--   * work done (progress_lines): against a work-order line or as extra work (outside the order: tracked, never billed). Today's quantity is approximate,
--     in one of three ways: in the line's unit (MT, INM, EA…), % of the line done today, or free text. Area / drawing, exactly what was done, a note.
--   * hold-ups (progress_holdups): permit, client clearance, material, shutdown, rain, other, with hours lost
--   * photos (progress_photos): at least 1 to submit, at most 5
--   * tomorrow's plan; manpower is not stored, it is read from that day's attendance
-- Draft → submitted (locked; late if after 7:00 pm India time) → reviewed by Admin / Operations, or returned with a note to fix and submit again.
-- Reminders to the Site Engineer at 5:30 pm and 6:30 pm, and at 7:00 pm (not submitted) the day is late and the Admins are told; not on Sundays or holidays.
-- Who may do what follows the "sites" permission module (now labelled Progress): View sees, Create fills (on assigned projects), Edit reviews / returns.

-- ---------- tables ----------
create table if not exists public.progress_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'reviewed', 'returned')),
  tomorrow text,
  submitted_at timestamptz,          -- the first submission (kept through a return, so "late" is judged once)
  submitted_by uuid,
  resubmitted_at timestamptz,        -- the latest submission after a return
  late boolean not null default false,
  reviewed_at timestamptz,
  reviewed_by uuid,
  return_note text,
  returned_at timestamptz,
  returned_by uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, work_date)
);
create index if not exists progress_reports_day on public.progress_reports (work_date);

create table if not exists public.progress_lines (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.progress_reports(id) on delete cascade,
  sort int not null default 0,
  extra boolean not null default false,                                         -- outside the work order: tracked, never billed
  wo_item_id uuid references public.work_order_items(id) on delete set null,
  item_label text,                                                              -- the order line as it read when chosen (kept if the line is removed later)
  unit text,                                                                    -- the order line's unit, or the unit typed for extra work
  qty_mode text not null check (qty_mode in ('qty', 'pct', 'text')),
  qty numeric(14,3),
  qty_text text,
  area text,
  done text not null check (btrim(done) <> ''),
  note text,
  created_at timestamptz not null default now(),
  constraint progress_lines_item check (extra or wo_item_id is not null or item_label is not null),
  constraint progress_lines_qty check (case qty_mode
    when 'qty' then qty is not null and qty > 0 and coalesce(btrim(unit), '') <> ''
    when 'pct' then qty is not null and qty > 0 and qty <= 100 and not extra
    else coalesce(btrim(qty_text), '') <> '' end)
);
create index if not exists progress_lines_report on public.progress_lines (report_id, sort);
create index if not exists progress_lines_item on public.progress_lines (wo_item_id);

create table if not exists public.progress_holdups (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.progress_reports(id) on delete cascade,
  kind text not null check (kind in ('permit', 'clearance', 'material', 'shutdown', 'rain', 'other')),
  hours numeric(4,1) not null check (hours >= 0 and hours <= 24),
  note text,
  created_at timestamptz not null default now(),
  constraint progress_holdups_note check (kind <> 'other' or coalesce(btrim(note), '') <> '')
);
create index if not exists progress_holdups_report on public.progress_holdups (report_id);

create table if not exists public.progress_photos (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.progress_reports(id) on delete cascade,
  path text not null check (path ~ '^progress/[0-9a-f-]{36}/'),
  caption text,
  created_at timestamptz not null default now()
);
create index if not exists progress_photos_report on public.progress_photos (report_id);

-- reminders already sent (each once per project per day)
create table if not exists public.progress_notices (
  project_id uuid not null references public.projects(id) on delete cascade,
  work_date date not null,
  kind text not null check (kind in ('due', 'last', 'late')),
  sent_at timestamptz not null default now(),
  primary key (project_id, work_date, kind)
);

-- ---------- who ----------
create or replace function public.progress_can_see(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.perm_rank('sites') >= 1 and public.can_see(p_project)) $$;
create or replace function public.progress_can_write(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or (public.perm_rank('sites') >= 2 and public.can_attend(p_project)) $$;
create or replace function public.progress_can_review() returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.perm_rank('sites') >= 3 $$;
-- the report's content may be changed: a draft or a returned report by someone who may fill it; an Admin at any time
create or replace function public.progress_editable(p_report uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.progress_reports r where r.id = p_report
    and (public.is_admin() or (r.status in ('draft', 'returned') and public.progress_can_write(r.project_id)))) $$;
create or replace function public.progress_report_project(p_report uuid) returns uuid language sql stable security definer set search_path = public as $$
  select project_id from public.progress_reports where id = p_report $$;
create or replace function public.progress_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- ---------- the report's own guard ----------
create or replace function public.progress_report_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare rpc boolean := coalesce(current_setting('cipco.progress_rpc', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not rpc then
      if new.status <> 'draft' or new.submitted_at is not null or new.reviewed_at is not null or new.returned_at is not null or new.late then raise exception 'A new report starts as a draft.'; end if;
      if new.work_date > public.progress_today() then raise exception 'A report cannot be for a day that has not come yet.'; end if;
    end if;
    new.created_by := coalesce(new.created_by, auth.uid()); new.updated_at := now();
    return new;
  end if;
  if tg_op = 'DELETE' then
    if not public.is_admin() and old.status <> 'draft' then raise exception 'A submitted report cannot be deleted.'; end if;
    return old;
  end if;
  if new.project_id <> old.project_id or new.work_date <> old.work_date then raise exception 'The project and day of a report cannot be changed.'; end if;
  if not rpc and (new.status, new.submitted_at, new.submitted_by, new.resubmitted_at, new.late, new.reviewed_at, new.reviewed_by, new.return_note, new.returned_at, new.returned_by)
     is distinct from (old.status, old.submitted_at, old.submitted_by, old.resubmitted_at, old.late, old.reviewed_at, old.reviewed_by, old.return_note, old.returned_at, old.returned_by) then
    raise exception 'Submit, review and return use their buttons.';
  end if;
  if not rpc and not public.is_admin() and old.status not in ('draft', 'returned') then raise exception 'This report is submitted. Ask the office to return it to change it.'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists progress_report_guard_trg on public.progress_reports;
create trigger progress_report_guard_trg before insert or update or delete on public.progress_reports for each row execute function public.progress_report_guard();

-- lines, hold-ups and photos: only while the report may be changed; at most 5 photos; the report's "updated" time moves with them
create or replace function public.progress_child_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare rid uuid := case when tg_op = 'DELETE' then old.report_id else new.report_id end;
begin
  if tg_op = 'UPDATE' and new.report_id <> old.report_id then raise exception 'A line cannot move to another report.'; end if;
  -- (a report being deleted is already gone when its lines are removed with it, so that is not refused)
  if exists (select 1 from public.progress_reports where id = rid) and not public.progress_editable(rid) then
    raise exception 'This report is submitted. Ask the office to return it to change it.';
  end if;
  if tg_table_name = 'progress_photos' and tg_op = 'INSERT' then   -- (nested: new.path exists only on photos)
    if (select count(*) from public.progress_photos where report_id = new.report_id) >= 5 then raise exception 'At most 5 photos a day.'; end if;
    if split_part(to_jsonb(new) ->> 'path', '/', 2) <> public.progress_report_project(new.report_id)::text then raise exception 'That photo belongs to another project.'; end if;
  end if;
  update public.progress_reports set updated_at = now() where id = rid and updated_at < now() - interval '1 second';
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$ declare t text; begin
  foreach t in array array['progress_lines', 'progress_holdups', 'progress_photos'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_guard_trg', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.progress_child_guard()', t || '_guard_trg', t);
  end loop;
end $$;
-- ---------- access ----------
alter table public.progress_reports enable row level security;
alter table public.progress_lines enable row level security;
alter table public.progress_holdups enable row level security;
alter table public.progress_photos enable row level security;
alter table public.progress_notices enable row level security;
drop policy if exists "progress read" on public.progress_reports; create policy "progress read" on public.progress_reports for select to authenticated using (public.progress_can_see(project_id));
drop policy if exists "progress add" on public.progress_reports; create policy "progress add" on public.progress_reports for insert to authenticated with check (public.progress_can_write(project_id));
drop policy if exists "progress change" on public.progress_reports; create policy "progress change" on public.progress_reports for update to authenticated using (public.progress_can_write(project_id)) with check (public.progress_can_write(project_id));
drop policy if exists "progress remove" on public.progress_reports; create policy "progress remove" on public.progress_reports for delete to authenticated using (public.progress_can_write(project_id));
do $$ declare t text; begin
  foreach t in array array['progress_lines', 'progress_holdups', 'progress_photos'] loop
    execute format('drop policy if exists "progress read" on public.%I', t);
    execute format('create policy "progress read" on public.%I for select to authenticated using (public.progress_can_see(public.progress_report_project(report_id)))', t);
    execute format('drop policy if exists "progress write" on public.%I', t);
    execute format('create policy "progress write" on public.%I for all to authenticated using (public.progress_editable(report_id)) with check (public.progress_editable(report_id))', t);
  end loop;
end $$;
drop policy if exists "progress notices read" on public.progress_notices; create policy "progress notices read" on public.progress_notices for select to authenticated using (public.progress_can_see(project_id));
grant select, insert, update, delete on public.progress_reports, public.progress_lines, public.progress_holdups, public.progress_photos to authenticated;
grant select on public.progress_notices to authenticated;

-- ---------- submit, review, return ----------
create or replace function public.progress_submit(p_id uuid) returns public.progress_reports language plpgsql security definer set search_path = public as $$
declare r public.progress_reports; n_photos int; n_work int; first boolean;
begin
  select * into r from public.progress_reports where id = p_id for update;
  if not found then raise exception 'Not found.'; end if;
  if not public.progress_can_write(r.project_id) then raise exception 'Not allowed.'; end if;
  if r.status not in ('draft', 'returned') then raise exception 'This report is already submitted.'; end if;
  select count(*) into n_photos from public.progress_photos where report_id = p_id;
  select (select count(*) from public.progress_lines where report_id = p_id) + (select count(*) from public.progress_holdups where report_id = p_id) into n_work;
  if n_photos < 1 then raise exception 'Add at least one photo of the day''s work.'; end if;
  if n_work < 1 then raise exception 'Add what was done today (or a hold-up if no work was possible).'; end if;
  first := r.submitted_at is null;
  perform set_config('cipco.progress_rpc', 'on', true);
  update public.progress_reports set status = 'submitted',
    submitted_at = case when first then now() else submitted_at end, submitted_by = case when first then auth.uid() else submitted_by end,
    resubmitted_at = case when first then null else now() end,
    late = case when first then now() > ((work_date + time '19:00') at time zone 'Asia/Kolkata') else late end,
    reviewed_at = null, reviewed_by = null
  where id = p_id returning * into r;
  perform set_config('cipco.progress_rpc', '', true);
  perform public.notify(array(select public.notif_audience('module', 'sites', null, 3)), 'progress',
    (case when first then 'Progress report: ' else 'Progress report corrected: ' end) || public.notif_proj(r.project_id) || ', ' || public.notif_day(r.work_date),
    case when r.late then 'Submitted late (after 7:00 pm).' else 'Ready to review.' end, '/progress?p=' || r.project_id || '&d=' || r.work_date, r.project_id,
    'progress-sub:' || r.id || ':' || coalesce(r.resubmitted_at, r.submitted_at)::text);
  return r;
end $$;

create or replace function public.progress_review(p_id uuid) returns public.progress_reports language plpgsql security definer set search_path = public as $$
declare r public.progress_reports;
begin
  if not public.progress_can_review() then raise exception 'Only the office can review a report.'; end if;
  select * into r from public.progress_reports where id = p_id for update;
  if not found or not public.progress_can_see(r.project_id) then raise exception 'Not found.'; end if;
  if r.status <> 'submitted' then raise exception 'Only a submitted report can be marked reviewed.'; end if;
  perform set_config('cipco.progress_rpc', 'on', true);
  update public.progress_reports set status = 'reviewed', reviewed_at = now(), reviewed_by = auth.uid() where id = p_id returning * into r;
  perform set_config('cipco.progress_rpc', '', true);
  return r;
end $$;

create or replace function public.progress_return(p_id uuid, p_note text) returns public.progress_reports language plpgsql security definer set search_path = public as $$
declare r public.progress_reports;
begin
  if not public.progress_can_review() then raise exception 'Only the office can send a report back.'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'Say what needs fixing.'; end if;
  select * into r from public.progress_reports where id = p_id for update;
  if not found or not public.progress_can_see(r.project_id) then raise exception 'Not found.'; end if;
  if r.status not in ('submitted', 'reviewed') then raise exception 'Only a submitted report can be sent back.'; end if;
  perform set_config('cipco.progress_rpc', 'on', true);
  update public.progress_reports set status = 'returned', return_note = left(btrim(p_note), 1000), returned_at = now(), returned_by = auth.uid(), reviewed_at = null, reviewed_by = null
  where id = p_id returning * into r;
  perform set_config('cipco.progress_rpc', '', true);
  -- the person who submitted it and the project's other Site Engineers who may fill it (not the office, who sent it back)
  perform public.notify(public.notif_union(array[r.submitted_by], array(select a from public.notif_audience('module', 'sites', r.project_id, 2) a
      where a not in (select ur.user_id from public.user_roles ur where ur.role in ('admin', 'staff', 'viewer')))),
    'progress', 'Progress report sent back: ' || public.notif_proj(r.project_id) || ', ' || public.notif_day(r.work_date), r.return_note,
    '/progress?p=' || r.project_id || '&d=' || r.work_date, r.project_id, 'progress-ret:' || r.id || ':' || r.returned_at::text, true);
  return r;
end $$;

revoke all on function public.progress_submit(uuid), public.progress_review(uuid), public.progress_return(uuid, text),
  public.progress_can_see(uuid), public.progress_can_write(uuid), public.progress_can_review(), public.progress_editable(uuid), public.progress_report_project(uuid) from public, anon;
grant execute on function public.progress_submit(uuid), public.progress_review(uuid), public.progress_return(uuid, text),
  public.progress_can_see(uuid), public.progress_can_write(uuid), public.progress_can_review(), public.progress_editable(uuid), public.progress_report_project(uuid) to authenticated;
revoke all on function public.progress_report_guard(), public.progress_child_guard() from public, anon, authenticated;

-- ---------- what the report screen reads ----------
-- The project's work-order lines to report against (work orders are Admin-only; this gives the line, its unit and the order quantity, never rates)
create or replace function public.progress_order_lines(p_project uuid) returns table (id uuid, work_order_id uuid, wo_no text, wo_title text, sort int, description text, unit text, qty numeric)
language sql stable security definer set search_path = public as $$
  select i.id, w.id, w.wo_no, w.title, i.sort, i.description, i.unit, i.qty from public.work_orders w join public.work_order_items i on i.work_order_id = w.id
  where w.project_id = p_project and w.status <> 'closed' and public.progress_can_see(p_project) order by w.wo_date nulls last, w.wo_no, i.sort $$;
-- names of who submitted / reviewed / returned (for those who can see progress)
create or replace function public.progress_user_names(p_ids uuid[]) returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select u, public.user_label(u) from unnest(p_ids) u where u is not null and (public.is_admin() or public.perm_rank('sites') >= 1) $$;
-- the project's Site Engineers (whose report it is), by name
create or replace function public.project_site_engineers(p_project uuid) returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select up.user_id, public.user_label(up.user_id) from public.user_projects up join public.user_roles ur on ur.user_id = up.user_id
  where up.project_id = p_project and ur.role = 'site_engineer' and public.progress_can_see(p_project) order by 2 $$;
revoke all on function public.progress_order_lines(uuid), public.progress_user_names(uuid[]), public.project_site_engineers(uuid) from public, anon;
grant execute on function public.progress_order_lines(uuid), public.progress_user_names(uuid[]), public.project_site_engineers(uuid) to authenticated;

-- ---------- reminders (called by the 5-minute job, /api/cron/day-watch, with the server key only) ----------
-- 5:30 pm "due by 7:00", 6:30 pm "30 minutes left" to the project's Site Engineers; 7:00 pm not submitted: late, the Site Engineers and the Admins are told.
-- Only active projects with a Site Engineer assigned; not on Sundays or holidays. Each kind once per project per day; a missed run sends only the latest due.
create or replace function public.progress_reminders(p_now timestamptz default now()) returns int language plpgsql security definer set search_path = public as $$
declare d date := (p_now at time zone 'Asia/Kolkata')::date; m int := extract(hour from p_now at time zone 'Asia/Kolkata')::int * 60 + extract(minute from p_now at time zone 'Asia/Kolkata')::int;
  k text; p record; eng uuid[]; n int := 0; url text;
begin
  k := case when m >= 19 * 60 and m <= 23 * 60 + 30 then 'late' when m >= 18 * 60 + 30 then 'last' when m >= 17 * 60 + 30 then 'due' else null end;
  if k is null or extract(dow from d) = 0 then return 0; end if;
  for p in select pr.id, pr.name from public.projects pr where pr.status = 'active' and public.holiday_on(pr.id, d) is null
             and not exists (select 1 from public.progress_reports r where r.project_id = pr.id and r.work_date = d and r.status <> 'draft') loop
    eng := array(select up.user_id from public.user_projects up join public.user_roles ur on ur.user_id = up.user_id where up.project_id = p.id and ur.role = 'site_engineer');
    if cardinality(eng) = 0 then continue; end if;
    if exists (select 1 from public.progress_notices x where x.project_id = p.id and x.work_date = d and (x.kind = k or (k = 'due' and x.kind in ('last', 'late')) or (k = 'last' and x.kind = 'late'))) then continue; end if;
    insert into public.progress_notices (project_id, work_date, kind) values (p.id, d, k) on conflict do nothing;
    if not found then continue; end if;
    url := '/progress?p=' || p.id || '&d=' || d;
    if k = 'due' then
      perform public.notify(eng, 'progress', p.name || ': progress report due by 7:00 pm', 'Fill in today''s work, hold-ups and photos, then submit.', url, p.id, 'progress-due:' || p.id || ':' || d);
    elsif k = 'last' then
      perform public.notify(eng, 'progress', p.name || ': 30 minutes left for the progress report', 'Today''s report is due by 7:00 pm.', url, p.id, 'progress-last:' || p.id || ':' || d, true);
    else
      perform public.notify(eng, 'progress', p.name || ': progress report is late', 'Today''s report was not submitted by 7:00 pm. Submit it now; it will show as late.', url, p.id, 'progress-late:' || p.id || ':' || d, true);
      perform public.notify(array(select public.notif_audience('admins')), 'progress', p.name || ': no progress report by 7:00 pm',
        'The Site Engineer has not submitted today''s report.', url, p.id, 'progress-late-admin:' || p.id || ':' || d);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.progress_reminders(timestamptz) from public, anon, authenticated;

-- ---------- permissions: "Sites today" becomes Progress ----------
-- Site Engineers fill (Create), Supervisors see (View), Operations review (Edit); Viewer stays View. The Admin can change these on the Permissions page.
insert into public.role_permissions (role, module, level) values ('site_engineer', 'sites', 'create'), ('supervisor', 'sites', 'view'), ('staff', 'sites', 'edit'), ('viewer', 'sites', 'view')
on conflict (role, module) do update set level = excluded.level, updated_at = now()
where (public.role_permissions.role, public.role_permissions.level) in (('site_engineer', 'none'), ('supervisor', 'none'), ('staff', 'view'))   -- only from the old defaults: a level the Admin chose is kept
  and not exists (select 1 from public.app_settings where key = 'progress_perms_seeded');   -- and only the first time (2026-12-progress-hidden.sql)
insert into public.app_settings (key, value) values ('progress_perms_seeded', to_char(now(), 'YYYY-MM-DD')) on conflict (key) do nothing;
