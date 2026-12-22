// Hold-up responsibility (2026-12-progress-side.sql): every hold-up says whose side it was on (client / ours / neither), pre-filled from its kind,
// Other must be chosen; only the office changes it once submitted, the Site Engineer's own choice is kept and he is told; old hold-ups get the side of their kind.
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
await db.exec(`update role_permissions set level = case role when 'site_engineer' then 'create' when 'supervisor' then 'view' when 'staff' then 'edit' else level end where module = 'sites'`);

// a hold-up from before this migration (the column does not exist yet)
await as("admin", ADM);
const old = (await one(`insert into progress_reports (project_id, work_date) values (${P}, progress_today() - 1) returning id`)).id;
await db.exec(`insert into progress_holdups (report_id, kind, hours) values ('${old}', 'permit', 2), ('${old}', 'rain', 1); insert into progress_holdups (report_id, kind, hours, note) values ('${old}', 'other', 1, 'crane late')`);
await db.exec(`insert into progress_photos (report_id, path) values ('${old}', 'progress/' || ${P} || '/old.webp')`);
await as("site_engineer", ENG); await one(`select * from progress_submit('${old}')`);
await t.run("2026-12-progress-side");
const was = Object.fromEntries((await all(`select kind, side from progress_holdups where report_id = '${old}'`)).map((x) => [x.kind, x.side]));
ok(was.permit === "client" && was.rain === "neither" && was.other === null, "existing hold-ups get the side of their kind; Other stays unset (on a submitted report too)");
await t.run("2026-12-progress-side");
ok((await one(`select count(*)::int n from progress_holdups where side is not null`)).n === 2, "running the migration again changes nothing");

// the Site Engineer's report
await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated; grant usage on schema auth to authenticated; set role authenticated`);
await as("site_engineer", ENG);
const rid = (await one(`insert into progress_reports (project_id, work_date) values (${P}, progress_today()) returning id`)).id; const R = `'${rid}'`;
const add = (kind, side, note = "x") => db.query(`insert into progress_holdups (report_id, kind, hours, note${side ? ", side" : ""}) values (${R}, '${kind}', 1, '${note}'${side ? `, '${side}'` : ""}) returning side`);
ok((await add("material")).rows[0].side === "client", "material is pre-filled as the client's (all material is client-supplied)");
ok((await add("shutdown")).rows[0].side === "client" && (await add("clearance")).rows[0].side === "client", "shutdown and clearance: the client's");
ok((await add("rain")).rows[0].side === "neither", "rain: neither");
ok(/whose side/.test(await err(`insert into progress_holdups (report_id, kind, hours, note) values (${R}, 'other', 1, 'welder sick')`)), "Other must say whose side");
ok((await add("other", "ours", "welder sick")).rows[0].side === "ours", "Other with a side is accepted");
ok((await add("permit", "ours")).rows[0].side === "ours", "the pre-filled side can be changed by the Site Engineer");
ok(/progress_holdups_side/.test(await err(`insert into progress_holdups (report_id, kind, hours, side) values (${R}, 'permit', 1, 'shared')`)), "only client / ours / neither");
const fake = await one(`insert into progress_holdups (report_id, kind, hours, side, side_was, side_by, side_note) values (${R}, 'permit', 1, 'client', 'ours', '${OPS}', 'x') returning side_was, side_by, side_note`);
ok(fake.side_was === null && fake.side_by === null && fake.side_note === null, "the Site Engineer cannot write an office correction himself");
ok(!(await err(`update progress_holdups set side = 'client' where report_id = ${R} and kind = 'permit' and side = 'ours'`)), "in a draft he can change the side");
ok(/whose side/.test(await err(`update progress_holdups set side = null where report_id = ${R} and kind = 'rain'`)), "the side cannot be cleared");
ok(/office/.test(await err(`select progress_holdup_side((select id from progress_holdups where report_id = ${R} and kind = 'rain'), 'client', '')`)), "the Site Engineer cannot use the office's change");
await db.exec(`insert into progress_photos (report_id, path) values (${R}, 'progress/' || ${P} || '/1.webp')`);
await one(`select * from progress_submit(${R})`);
ok(/submitted/.test(await err(`update progress_holdups set side = 'ours' where report_id = ${R} and kind = 'material'`)) || (await one(`select side from progress_holdups where report_id = ${R} and kind = 'material'`)).side === "client", "submitted: the Site Engineer cannot change it");

// the office changes it
const H = (await one(`select id from progress_holdups where report_id = ${R} and kind = 'other'`)).id;
await as("supervisor", SUP);
ok(/office/.test(await err(`select progress_holdup_side('${H}', 'client', '')`)), "a Supervisor cannot change it");
await as("staff", OPS);
ok(/client|ours|neither/.test(await err(`select progress_holdup_side('${H}', 'shared', '')`)), "Operations: an unknown side is refused");
ok(/already/.test(await err(`select progress_holdup_side('${H}', 'ours', '')`)), "the same side is refused");
await db.exec(`delete from sent`);
let h = await one(`select * from progress_holdup_side('${H}', 'client', 'We were ready: the client''s crane was late')`);
ok(h.side === "client" && h.side_was === "ours" && h.side_by === OPS && h.side_note && h.side_at, "Operations changes it: the Site Engineer's choice, who, when and why are kept");
const s = await one(`select users, title from sent`);
ok(s.users.includes(ENG) && !s.users.includes(OPS) && /client's side/.test(s.title), "the Site Engineer is told");
h = await one(`select * from progress_holdup_side('${H}', 'neither', '')`);
ok(h.side === "neither" && h.side_was === "ours" && h.side_note === null, "a second change keeps his first choice");
h = await one(`select * from progress_holdup_side('${H}', 'ours', '')`);
ok(h.side === "ours" && h.side_was === null, "changed back to his choice: no correction shown");
await as("site_engineer", ENG);
const draft = (await one(`insert into progress_reports (project_id, work_date) values (${P}, progress_today() - 2) returning id`)).id;
const dh = (await one(`insert into progress_holdups (report_id, kind, hours) values ('${draft}', 'permit', 1) returning id`)).id;
await as("staff", OPS);
ok(/draft/.test(await err(`select progress_holdup_side('${dh}', 'ours', '')`)), "not on a draft: he sets it himself");
await as("site_engineer", ENG);
ok(/submitted/.test(await err(`update progress_holdups set note = 'y' where id = '${H}'`)) || (await one(`select note from progress_holdups where id = '${H}'`)).note === "welder sick", "the lock on the rest of a submitted hold-up stays");
t.done();
