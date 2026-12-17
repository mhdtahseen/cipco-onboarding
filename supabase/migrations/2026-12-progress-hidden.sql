-- Progress hidden from Site Engineers and Supervisors for now (2026-12-18). Run AFTER 2026-12-progress.sql. Safe to run again.
--   * their "Progress" permission (module sites) is set to No access: the menu item and the page go for them; Admin, Operations and Viewer keep it
--   * the reminders (5:30 / 6:30 / 7:00 pm) go only while Site Engineers can fill the report, so none are sent while it is hidden
--   * a marker so that running 2026-12-progress.sql again does not hand Progress back to them
-- To show it again: Permissions → Progress → Site Engineer Create, Supervisor View (the reminders start again on their own).

update public.role_permissions set level = 'none', updated_at = now() where module = 'sites' and role in ('site_engineer', 'supervisor') and level <> 'none';
insert into public.app_settings (key, value) values ('progress_perms_seeded', '2026-12-18') on conflict (key) do nothing;

create or replace function public.progress_reminders(p_now timestamptz default now()) returns int language plpgsql security definer set search_path = public as $$
declare d date := (p_now at time zone 'Asia/Kolkata')::date; m int := extract(hour from p_now at time zone 'Asia/Kolkata')::int * 60 + extract(minute from p_now at time zone 'Asia/Kolkata')::int;
  k text; p record; eng uuid[]; n int := 0; url text;
begin
  k := case when m >= 19 * 60 and m <= 23 * 60 + 30 then 'late' when m >= 18 * 60 + 30 then 'last' when m >= 17 * 60 + 30 then 'due' else null end;
  if k is null or extract(dow from d) = 0 then return 0; end if;
  for p in select pr.id, pr.name from public.projects pr where pr.status = 'active' and public.holiday_on(pr.id, d) is null
             and not exists (select 1 from public.progress_reports r where r.project_id = pr.id and r.work_date = d and r.status <> 'draft') loop
    -- only while Site Engineers can fill the report (Permissions → Progress at Create or more); hidden from them: no reminders and no "late"
    eng := array(select up.user_id from public.user_projects up join public.user_roles ur on ur.user_id = up.user_id where up.project_id = p.id and ur.role = 'site_engineer'
                 and public.notif_role_rank('site_engineer', 'sites') >= 2);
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
