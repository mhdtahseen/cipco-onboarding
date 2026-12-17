// Progress photos with place and time (2026-12-progress-geo.sql): the site pin, the distance worked out by the database (never taken from the phone),
// "far" beyond 500 m, re-measuring every photo when the pin moves (submitted reports too), and the lock on submitted photos otherwise.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'", W = "'00000000-0000-0000-0000-0000000000c1'";
const ENG = "00000000-0000-0000-0000-000000000051", SUP = "00000000-0000-0000-0000-000000000052", OPS = "00000000-0000-0000-0000-000000000053", ADM = "00000000-0000-0000-0000-000000000001", ENG2 = "00000000-0000-0000-0000-000000000054";
const t = await setup(`
create table projects (id uuid primary key, name text, status text default 'active'); insert into projects values (${P}, 'JSL', 'active'), (${Q}, 'MAN', 'active');
create table work_orders (id uuid primary key, project_id uuid, wo_no text, title text, wo_date date, status text default 'active'); insert into work_orders values ('00000000-0000-0000-0000-0000000000b1', ${P}, 'PO1', 'SGL', null, 'active');
create table work_order_items (id uuid primary key, work_order_id uuid, sort int, description text, unit text, qty numeric, rate numeric); insert into work_order_items values (${W}, '00000000-0000-0000-0000-0000000000b1', 1, '1.80 CS piping', 'INM', 500, 99);
create function public.user_label(u uuid) returns text language sql as $$ select 'Name ' || right(u::text, 2) $$;
create table user_roles (user_id uuid, role text); create table user_projects (user_id uuid, project_id uuid);
insert into user_roles values ('${ENG}', 'site_engineer'), ('${SUP}', 'supervisor'), ('${OPS}', 'staff'), ('${ADM}', 'admin'), ('${ENG2}', 'site_engineer');
insert into user_projects values ('${ENG}', ${P}), ('${SUP}', ${P}), ('${ENG2}', ${Q});
create table role_permissions (role text, module text, level text, updated_at timestamptz, updated_by uuid, primary key (role, module));
insert into role_permissions values ('site_engineer', 'sites', 'none', now(), null), ('supervisor', 'sites', 'none', now(), null), ('staff', 'sites', 'full', now(), null), ('viewer', 'sites', 'view', now(), null);
create function public.perm_rank(m text) returns int language sql as $$ select case when public.is_admin() then 4 else coalesce((select array_position(array['none','view','create','edit','full'], level) - 1 from role_permissions where role = public.app_role() and module = m), 0) end $$;
create function public.can_attend(p uuid) returns boolean language sql as $$ select public.is_staff() or (public.app_role() in ('supervisor','site_engineer') and exists (select 1 from user_projects where user_id = auth.uid() and project_id = p)) $$;
create function public.can_see(p uuid) returns boolean language sql as $$ select public.can_attend(p) or public.is_viewer() $$;
create table holidays (on_date date, project_id uuid, name text);
create function public.holiday_on(p uuid, d date) returns text language sql as $$ select name from holidays where on_date = d and (project_id is null or project_id = p) limit 1 $$;
create table sent (users uuid[], category text, title text, project uuid, urgent boolean);
create function public.perm_rank_of(r text, m text) returns int language sql as $$ select case when r = 'admin' then 4 else coalesce((select array_position(array['none','view','create','edit','full'], level) - 1 from role_permissions where role = r and module = m), 0) end $$;
create function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$
  select ur.user_id from user_roles ur where case p_who when 'admins' then ur.role = 'admin'
    when 'module' then public.perm_rank_of(ur.role, p_module) >= p_min and (ur.role not in ('supervisor','site_engineer') or p_project is null or exists (select 1 from user_projects up where up.user_id = ur.user_id and up.project_id = p_project)) else false end $$;
create table app_settings (key text primary key, value text not null default '', updated_at timestamptz default now());
create function public.notif_role_rank(r text, m text) returns int language sql as $$ select public.perm_rank_of(r, m) $$;
create function public.notif_union(a uuid[], b uuid[]) returns uuid[] language sql as $$ select array(select distinct x from unnest(coalesce(a, '{}') || coalesce(b, '{}')) x where x is not null) $$;
create function public.notif_proj(p uuid) returns text language sql as $$ select name from projects where id = p $$;
create function public.notif_day(d date) returns text language sql as $$ select to_char(d, 'FMDD Mon') $$;
create function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language sql as $$
  insert into sent values (p_users, p_category, p_title, p_project, p_urgent); select 1 $$;`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-12-progress"); await t.run("2026-12-progress-geo");

ok(/projects_site_pin_check/.test(await err(`update projects set site_lat = 22.8 where id = ${P}`)), "a pin needs both latitude and longitude");
ok(/projects_site_pin_check/.test(await err(`update projects set site_lat = 95, site_lng = 69 where id = ${P}`)), "latitude must be real");
ok((await one(`select site_radius_m r from projects where id = ${P}`)).r === 500, "the allowed distance is 500 m by default");
ok(Math.abs((await one(`select geo_distance_m(22.8431, 69.7215, 22.8476, 69.7215) d`)).d - 500) < 5, "0.0045° of latitude is about 500 m");

await as("site_engineer", ENG);
const rid = (await one(`insert into progress_reports (project_id, work_date) values (${P}, progress_today()) returning id`)).id; const R = `'${rid}'`;
const photo = (n, lat, lng, status = "ok", extra = "") => db.query(`insert into progress_photos (report_id, path, lat, lng, acc, geo_status, taken_at${extra ? ", distance_m, far" : ""}) values (${R}, 'progress/' || ${P} || '/${n}.webp', ${lat}, ${lng}, 12, '${status}', now()${extra}) returning distance_m, far`);
let r = (await photo(1, 22.8431, 69.7215)).rows[0];
ok(r.distance_m === null && r.far === null, "no pin yet: no distance, not flagged");
ok(/progress_photos_geo_check/.test(await err(`insert into progress_photos (report_id, path, geo_status) values (${R}, 'progress/' || ${P} || '/x.webp', 'ok')`)), "'ok' needs a position");
await db.query(`insert into progress_photos (report_id, path, geo_status) values (${R}, 'progress/' || ${P} || '/2.webp', 'denied')`);

// the Admin drops the pin: the photo already saved is measured
await as("admin", ADM);
await db.exec(`update projects set site_lat = 22.8431, site_lng = 69.7215 where id = ${P}`);
r = await one(`select distance_m, far from progress_photos where path like '%/1.webp'`);
ok(r.distance_m === 0 && r.far === false, "pin set: the earlier photo is measured (0 m, at the site)");
await as("site_engineer", ENG);
r = (await photo(3, 22.8476, 69.7260, "ok", ", 1, false")).rows[0];
ok(r.distance_m > 500 && r.far === true, `a photo ${r.distance_m} m away is flagged far, whatever the phone said`);
r = (await photo(4, 22.8440, 69.7220)).rows[0];
ok(r.distance_m < 150 && r.far === false, `${r.distance_m} m away is at the site`);
ok((await one(`select distance_m d from progress_photos where path like '%/2.webp'`)).d === null, "no location: no distance");

// submitted: the photo cannot be changed by hand, but moving the pin still re-measures it
await db.exec(`insert into progress_lines (report_id, extra, qty_mode, qty_text, done) values (${R}, true, 'text', 'a', 'b')`);
await one(`select * from progress_submit(${R})`);
ok(/submitted/.test(await err(`update progress_photos set lat = 22.8431, lng = 69.7215 where path like '%/3.webp'`)) || (await one(`select far from progress_photos where path like '%/3.webp'`)).far === true, "a submitted photo's place cannot be edited");
await as("admin", ADM);
await db.exec(`update projects set site_lat = 22.8476, site_lng = 69.7260 where id = ${P}`);
const after = Object.fromEntries((await all(`select right(path, 6) k, far from progress_photos where lat is not null`)).map((x) => [x.k, x.far]));
ok(after["3.webp"] === false && after["1.webp"] === true, "pin moved: every photo re-measured, submitted ones too");
await db.exec(`update projects set site_radius_m = 1000 where id = ${P}`);
ok((await one(`select far from progress_photos where path like '%/1.webp'`)).far === false, "a wider allowed distance re-measures too");
await as("staff", OPS);
ok(!(await err(`update projects set site_radius_m = 500 where id = ${P}`)), "Operations can set the pin");
t.done();
