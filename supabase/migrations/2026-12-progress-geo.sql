-- Progress report photos: where and when each was taken (Progress → Day). Run AFTER 2026-12-progress.sql. Safe to run again.
--   * a site pin per project (projects.site_lat / site_lng), dropped on a map by the Admin or Operations, with the allowed distance (500 m unless changed)
--   * each photo (camera only) keeps the phone's position and accuracy, the phone's time when it was taken, and how the location went (ok / denied / …)
--   * the database works out how far the photo was from the pin (distance_m, far) when it is saved, and again for the project's photos when the pin moves,
--     so what the phone sends cannot claim "at the site". The date check (taken on the report's day) uses the server's own time of saving (created_at).
-- The same details are stamped on the picture itself in the phone before upload (src/lib/photoCompress.ts).

alter table public.projects add column if not exists site_lat double precision;
alter table public.projects add column if not exists site_lng double precision;
alter table public.projects add column if not exists site_radius_m int not null default 500;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'projects_site_pin_check') then
    alter table public.projects add constraint projects_site_pin_check check (
      (site_lat is null) = (site_lng is null) and (site_lat is null or (site_lat between -90 and 90 and site_lng between -180 and 180)) and site_radius_m between 50 and 20000);
  end if;
end $$;

alter table public.progress_photos add column if not exists taken_at timestamptz;            -- the phone's clock when the photo came back from the camera
alter table public.progress_photos add column if not exists lat double precision;
alter table public.progress_photos add column if not exists lng double precision;
alter table public.progress_photos add column if not exists acc real;                         -- metres, as the phone reports it
alter table public.progress_photos add column if not exists geo_status text;                  -- ok · denied · unavailable · timeout · unsupported (null: photos from before this)
alter table public.progress_photos add column if not exists distance_m int;                   -- from the project's pin (null: no pin or no location)
alter table public.progress_photos add column if not exists far boolean;                      -- farther than the project's allowed distance
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'progress_photos_geo_check') then
    alter table public.progress_photos add constraint progress_photos_geo_check check (
      (geo_status is null or geo_status in ('ok', 'denied', 'unavailable', 'timeout', 'unsupported'))
      and (lat is null) = (lng is null) and (lat is null or (lat between -90 and 90 and lng between -180 and 180))
      and (geo_status is distinct from 'ok' or lat is not null));
  end if;
end $$;

-- metres between two points (haversine; plenty for "is this within 500 m")
create or replace function public.geo_distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision) returns int language sql immutable as $$
  select round(2 * 6371000 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::int $$;

-- on every saved photo: the distance and "far" come from the database, never from the phone
create or replace function public.progress_photo_geo() returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  select pr.site_lat, pr.site_lng, pr.site_radius_m into p from public.progress_reports r join public.projects pr on pr.id = r.project_id where r.id = new.report_id;
  if new.lat is null or p.site_lat is null then new.distance_m := null; new.far := null;
  else new.distance_m := public.geo_distance_m(p.site_lat, p.site_lng, new.lat, new.lng); new.far := new.distance_m > p.site_radius_m; end if;
  return new;
end $$;
drop trigger if exists progress_photo_geo_trg on public.progress_photos;
create trigger progress_photo_geo_trg before insert or update on public.progress_photos for each row execute function public.progress_photo_geo();

-- the pin moved (or was set for the first time): every photo of the project is measured again, submitted ones too
create or replace function public.progress_pin_moved() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform set_config('cipco.progress_geo', 'on', true);
  update public.progress_photos ph set lat = ph.lat from public.progress_reports r where r.id = ph.report_id and r.project_id = new.id;   -- fires progress_photo_geo
  perform set_config('cipco.progress_geo', '', true);
  return null;
end $$;
drop trigger if exists progress_pin_moved_trg on public.projects;
create trigger progress_pin_moved_trg after update of site_lat, site_lng, site_radius_m on public.projects for each row
  when ((old.site_lat, old.site_lng, old.site_radius_m) is distinct from (new.site_lat, new.site_lng, new.site_radius_m)) execute function public.progress_pin_moved();
revoke all on function public.progress_photo_geo(), public.progress_pin_moved() from public, anon, authenticated;

-- the photo lock (2026-12-progress.sql) lets that re-measuring through, and nothing else
create or replace function public.progress_child_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare rid uuid := case when tg_op = 'DELETE' then old.report_id else new.report_id end;
begin
  if coalesce(current_setting('cipco.progress_geo', true), '') = 'on' and tg_op = 'UPDATE' and tg_table_name = 'progress_photos' then return new; end if;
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
