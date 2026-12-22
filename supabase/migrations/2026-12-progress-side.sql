-- Hold-up responsibility on the progress report. Run AFTER 2026-12-progress.sql and 2026-12-progress-geo.sql. Safe to run again.
--
-- Every hold-up says whose side it was on:
--   client  : the client held work up (permit, clearance, their shutdown, material: all material is client-supplied). A delay while we were ready is theirs.
--   ours    : our own people, machines, tools or mistakes
--   neither : rain / weather
-- The Site Engineer chooses it, pre-filled from the kind of hold-up (Other has no default: he must choose). The office (Progress at Edit, or an Admin)
-- can change it on a submitted report; the first choice is kept (side_was), with who changed it, when and why, and the Site Engineer is told.

alter table public.progress_holdups
  add column if not exists side text,
  add column if not exists side_was text,          -- the Site Engineer's own choice, when the office changed it
  add column if not exists side_by uuid,
  add column if not exists side_at timestamptz,
  add column if not exists side_note text;
alter table public.progress_holdups drop constraint if exists progress_holdups_side;
alter table public.progress_holdups add constraint progress_holdups_side check ((side is null or side in ('client', 'ours', 'neither')) and (side_was is null or side_was in ('client', 'ours', 'neither')));

create or replace function public.progress_side_default(p_kind text) returns text language sql immutable as $$
  select case when p_kind in ('permit', 'clearance', 'material', 'shutdown') then 'client' when p_kind = 'rain' then 'neither' end $$;

-- the lock on a submitted report's hold-ups lets the office's side change through (and the photo re-measuring, as before), nothing else
create or replace function public.progress_child_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare rid uuid := case when tg_op = 'DELETE' then old.report_id else new.report_id end;
begin
  if coalesce(current_setting('cipco.progress_geo', true), '') = 'on' and tg_op = 'UPDATE' and tg_table_name = 'progress_photos' then return new; end if;
  if coalesce(current_setting('cipco.progress_side', true), '') = 'on' and tg_op = 'UPDATE' and tg_table_name = 'progress_holdups' then return new; end if;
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

-- the side on a new hold-up: pre-filled from the kind, required; the office's correction fields only through progress_holdup_side
create or replace function public.progress_holdup_side_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('cipco.progress_side', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.side := coalesce(new.side, public.progress_side_default(new.kind));
    if new.side is null then raise exception 'Say whose side the hold-up was on: the client''s, ours, or neither (weather).'; end if;
    new.side_was := null; new.side_by := null; new.side_at := null; new.side_note := null;
  else
    if new.side is null and old.side is not null then raise exception 'Say whose side the hold-up was on.'; end if;
    new.side_was := old.side_was; new.side_by := old.side_by; new.side_at := old.side_at; new.side_note := old.side_note;
  end if;
  return new;
end $$;
drop trigger if exists progress_holdups_side_trg on public.progress_holdups;
create trigger progress_holdups_side_trg before insert or update on public.progress_holdups for each row execute function public.progress_holdup_side_guard();

-- the office changes whose side a hold-up was on (a submitted, reviewed or returned report); the Site Engineer sees it and is told
create or replace function public.progress_holdup_side(p_id uuid, p_side text, p_note text default '') returns public.progress_holdups
language plpgsql security definer set search_path = public as $$
declare h public.progress_holdups; r public.progress_reports; was text; lbl text;
begin
  if not public.progress_can_review() then raise exception 'Only the office can change whose side a hold-up was on.'; end if;
  if p_side is null or p_side not in ('client', 'ours', 'neither') then raise exception 'Choose the client''s side, ours, or neither.'; end if;
  select * into h from public.progress_holdups where id = p_id for update;
  if not found then raise exception 'Not found.'; end if;
  select * into r from public.progress_reports where id = h.report_id;
  if not public.progress_can_see(r.project_id) then raise exception 'Not found.'; end if;
  if r.status = 'draft' then raise exception 'The report is still a draft: the Site Engineer sets this himself.'; end if;
  if h.side is not distinct from p_side then raise exception 'It is already on that side.'; end if;
  was := coalesce(h.side_was, h.side);   -- the Site Engineer's own choice stays recorded through several changes
  perform set_config('cipco.progress_side', 'on', true);
  update public.progress_holdups set side = p_side, side_was = case when was is not distinct from p_side then null else was end,
    side_by = auth.uid(), side_at = now(), side_note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
  where id = p_id returning * into h;
  perform set_config('cipco.progress_side', '', true);
  lbl := case p_side when 'client' then 'the client''s side' when 'ours' then 'our side' else 'neither side (weather)' end;
  perform public.notify(public.notif_union(array[r.submitted_by], array(select a from public.notif_audience('module', 'sites', r.project_id, 2) a
      where a not in (select ur.user_id from public.user_roles ur where ur.role in ('admin', 'staff', 'viewer')))),
    'progress', 'Hold-up changed to ' || lbl || ': ' || public.notif_proj(r.project_id) || ', ' || public.notif_day(r.work_date),
    initcap(h.kind) || ', ' || h.hours || ' h' || coalesce(': ' || h.side_note, ''),
    '/progress?p=' || r.project_id || '&d=' || r.work_date, r.project_id, 'progress-side:' || h.id || ':' || h.side_at::text);
  return h;
end $$;
revoke all on function public.progress_holdup_side(uuid, text, text) from public, anon;
grant execute on function public.progress_holdup_side(uuid, text, text) to authenticated;
revoke all on function public.progress_holdup_side_guard() from public, anon, authenticated;

-- the hold-ups already entered take the side of their kind (Other stays unset: nobody can know it now)
do $$ begin
  perform set_config('cipco.progress_side', 'on', true);
  update public.progress_holdups set side = public.progress_side_default(kind) where side is null and public.progress_side_default(kind) is not null;
  perform set_config('cipco.progress_side', '', true);
end $$;
