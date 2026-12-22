// Progress "tracking from" date (2026-12-progress-from.sql): active projects start on 21 Dec 2026, a date the office changed is kept on a re-run,
// and the reminders go only from that date (none for a project without one).
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'", W = "'00000000-0000-0000-0000-0000000000c1'";
const ENG = "00000000-0000-0000-0000-000000000051", SUP = "00000000-0000-0000-0000-000000000052", OPS = "00000000-0000-0000-0000-000000000053", ADM = "00000000-0000-0000-0000-000000000001", ENG2 = "00000000-0000-0000-0000-000000000054";
const t = await setup(`
create table projects (id uuid primary key, name text, status text default 'active'); insert into projects values (${P}, 'JSL', 'active'), (${Q}, 'MAN', 'active'), ('00000000-0000-0000-0000-0000000000a3', 'Old', 'closed');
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
const { db, ok, one, all } = t;
await t.run("2026-12-progress"); await t.run("2026-12-progress-hidden");
await db.exec(`update role_permissions set level = case role when 'site_engineer' then 'create' when 'supervisor' then 'view' else level end where module = 'sites'`);
await t.run("2026-12-progress-from");
const from = Object.fromEntries((await all(`select name, progress_from::text f from projects`)).map((x) => [x.name, x.f]));
ok(from.JSL === "2026-12-21" && from.MAN === "2026-12-21", "active projects start on Monday 21 December 2026");
ok(from.Old === null, "a closed project is left without a date");
await db.exec(`update projects set progress_from = '2026-12-23' where name = 'MAN'`);
await t.run("2026-12-progress-from");
ok((await one(`select progress_from::text f from projects where name = 'MAN'`)).f === "2026-12-23", "running it again keeps a date the office changed");

const at = (hm, day) => `select progress_reminders(('${day} ${hm}:00+05:30')::timestamptz) n`;
ok((await one(at("17:35", "2026-12-19"))).n === 0, "Saturday 19 Dec, before tracking: no reminders");
ok((await one(at("17:35", "2026-12-22"))).n === 1, "Tuesday 22 Dec: JSL reminded, MAN not yet (it starts on the 23rd)");
ok((await one(at("17:35", "2026-12-23"))).n === 2, "Wednesday 23 Dec: MAN reminded too (both sites)");
await db.exec(`update projects set progress_from = null where name = 'JSL'`);
ok((await one(at("19:05", "2026-12-24"))).n === 1, "no date: tracking not started, no late notice for JSL (MAN only)");
t.done();
