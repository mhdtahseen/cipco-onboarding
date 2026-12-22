// Daily progress report (2026-12-progress.sql): who may fill / see / review, the draft → submitted → reviewed / returned flow, the lock after submitting,
// the quantity rules (unit, % or text; extra work), photos 1–5, late after 7:00 pm, the reminders at 5:30 / 6:30 / 7:00 (not Sundays or holidays), and
// the permission rows moving from the old defaults only.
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
await t.run("2026-12-progress");

// permission rows: none → create / view for the site roles; staff was changed by the Admin (full), so it is kept
const perms = Object.fromEntries((await all(`select role, level from role_permissions where module = 'sites'`)).map((r) => [r.role, r.level]));
ok(perms.site_engineer === "create" && perms.supervisor === "view" && perms.viewer === "view", "site roles move from the old defaults");
ok(perms.staff === "full", "a level the Admin set is kept (Operations full stays full)");
await db.exec(`update role_permissions set level = 'edit' where role = 'staff' and module = 'sites'`);
// from here on, statements run as the app's signed-in role, so the row-level rules apply (as they do on live)
await db.exec(`grant select, insert, update, delete on all tables in schema public to authenticated; grant usage on schema auth to authenticated; set role authenticated`);

const today = (await one(`select progress_today()::text d`)).d;
await as("supervisor", SUP);
ok(/row-level|violates/.test(await err(`insert into progress_reports (project_id, work_date) values (${P}, '${today}')`)), "a Supervisor cannot fill a report");
await as("site_engineer", ENG2);
ok(/row-level|violates/.test(await err(`insert into progress_reports (project_id, work_date) values (${P}, '${today}')`)), "a Site Engineer of another project cannot fill this one");
await as("site_engineer", ENG);
ok(/not come yet/.test(await err(`insert into progress_reports (project_id, work_date) values (${P}, (progress_today() + 1))`)), "no report for tomorrow");
ok(/draft/.test(await err(`insert into progress_reports (project_id, work_date, status) values (${P}, '${today}', 'submitted')`)), "a new report cannot start submitted");
const rid = (await one(`insert into progress_reports (project_id, work_date, tomorrow) values (${P}, '${today}', 'Erect columns C4-C6') returning id`)).id;
const R = `'${rid}'`;

// lines: the three ways, and their rules
ok(!(await err(`insert into progress_lines (report_id, wo_item_id, item_label, unit, qty_mode, qty, area, done) values (${R}, ${W}, '1.80 CS piping', 'INM', 'qty', 40, 'Bay 3', 'Fitted and welded 4 spools')`)), "line in the order's unit");
ok(!(await err(`insert into progress_lines (report_id, wo_item_id, item_label, unit, qty_mode, qty, done) values (${R}, ${W}, '1.80 CS piping', 'INM', 'pct', 5, 'Hydro test prep')`)), "line as % done today");
ok(/progress_lines_qty/.test(await err(`insert into progress_lines (report_id, wo_item_id, item_label, qty_mode, qty, done) values (${R}, ${W}, 'x', 'pct', 120, 'x')`)), "% above 100 refused");
ok(/progress_lines_qty/.test(await err(`insert into progress_lines (report_id, extra, unit, qty_mode, qty, done) values (${R}, true, 'MT', 'pct', 5, 'x')`)), "extra work cannot be a % (of nothing)");
ok(/progress_lines_qty/.test(await err(`insert into progress_lines (report_id, extra, qty_mode, qty, done) values (${R}, true, 'qty', 2, 'x')`)), "a quantity needs a unit");
ok(/progress_lines_qty/.test(await err(`insert into progress_lines (report_id, extra, qty_mode, qty_text, done) values (${R}, true, 'text', '  ', 'x')`)), "free text cannot be blank");
ok(/progress_lines_item/.test(await err(`insert into progress_lines (report_id, qty_mode, qty_text, done) values (${R}, 'text', 'some', 'x')`)), "a non-extra line needs its order line");
ok(/done/.test(await err(`insert into progress_lines (report_id, extra, qty_mode, qty_text, done) values (${R}, true, 'text', 'some', ' ')`)), "what was done is required");
ok(!(await err(`insert into progress_lines (report_id, extra, qty_mode, qty_text, area, done) values (${R}, true, 'text', '2 supports', 'Pump house', 'Extra supports for client')`)), "extra work as free text");
ok(/progress_holdups_note/.test(await err(`insert into progress_holdups (report_id, kind, hours) values (${R}, 'other', 2)`)), "'other' hold-up needs a note");
ok(!(await err(`insert into progress_holdups (report_id, kind, hours, note) values (${R}, 'permit', 1.5, 'Hot work permit late')`)), "hold-up added");

// submit: needs a photo; at most 5; photo path must be this project's
ok(/photo/.test(await err(`select progress_submit(${R})`)), "cannot submit without a photo");
ok(/another project/.test(await err(`insert into progress_photos (report_id, path) values (${R}, 'progress/' || ${Q} || '/x.jpg')`)), "a photo from another project's folder is refused");
for (let i = 0; i < 5; i++) await db.exec(`insert into progress_photos (report_id, path) values (${R}, 'progress/' || ${P} || '/${i}.jpg')`);
ok(/At most 5/.test(await err(`insert into progress_photos (report_id, path) values (${R}, 'progress/' || ${P} || '/6.jpg')`)), "a 6th photo is refused");
ok(/buttons/.test(await err(`update progress_reports set status = 'submitted' where id = ${R}`)), "status cannot be set directly");
const sub = await one(`select * from progress_submit(${R})`);
const lateNow = (await one(`select now() > ((progress_today() + time '19:00') at time zone 'Asia/Kolkata') l`)).l;
ok(sub.status === "submitted" && sub.late === lateNow, `submitted; late = ${sub.late} (after 7 pm India time now: ${lateNow})`);
ok(/submitted/.test(await err(`insert into progress_lines (report_id, extra, qty_mode, qty_text, done) values (${R}, true, 'text', 'a', 'b')`)), "locked: no new lines after submitting");
ok(/submitted/.test(await err(`update progress_reports set tomorrow = 'x' where id = ${R}`)), "locked: tomorrow's plan cannot change");
await err(`delete from progress_photos where report_id = ${R}`); ok((await all(`select 1 from progress_photos where report_id = ${R}`)).length === 5, "locked: photos cannot be removed");
ok(/deleted|0/.test(await err(`delete from progress_reports where id = ${R}`)) || (await all(`select 1 from progress_reports where id = ${R}`)).length === 1, "a submitted report cannot be deleted");
ok((await all(`select * from sent where title like 'Progress report:%'`)).some((s) => s.users.includes(OPS) && s.users.includes(ADM) && !s.users.includes(ENG) && !s.users.includes(SUP)), "the office (Edit and up) is told it is ready to review");

// review / return
await as("supervisor", SUP);
ok(/office/.test(await err(`select progress_review(${R})`)), "a Supervisor cannot review");
ok((await all(`select 1 from progress_lines where report_id = ${R}`)).length === 3, "a Supervisor can see the lines");
await as("staff", OPS);
ok(/what needs fixing/.test(await err(`select progress_return(${R}, ' ')`)), "sending back needs a note");
await one(`select progress_return(${R}, 'Add the bay number to the second line')`);
const ret = (await all(`select * from sent where title like 'Progress report sent back%'`))[0];
ok(ret && ret.users.includes(ENG) && !ret.users.includes(SUP) && !ret.users.includes(OPS) && ret.urgent, "sent back: the Site Engineer is told (not the Supervisor)");
await as("site_engineer", ENG);
ok(!(await err(`update progress_lines set area = 'Bay 3' where report_id = ${R} and qty_mode = 'pct'`)), "returned: the Site Engineer can fix it");
const re = await one(`select * from progress_submit(${R})`);
ok(re.status === "submitted" && re.resubmitted_at && re.late === sub.late && String(re.submitted_at) === String(sub.submitted_at), "resubmitted: the first submission time and late flag are kept");
await as("staff", OPS);
ok((await one(`select status s from progress_review(${R})`)).s === "reviewed", "Operations marks it reviewed");
ok(/Only a submitted/.test(await err(`select progress_review(${R})`)), "reviewing twice is refused");
await as("admin", ADM);
ok(!(await err(`update progress_reports set tomorrow = 'Admin fixed' where id = ${R}`)), "the Admin can still change a reviewed report");

// a draft (with its lines) can be deleted by the Site Engineer
await as("site_engineer", ENG);
const d2 = (await one(`insert into progress_reports (project_id, work_date) values (${P}, progress_today() - 1) returning id`)).id;
await db.exec(`insert into progress_lines (report_id, extra, qty_mode, qty_text, done) values ('${d2}', true, 'text', 'a', 'b')`);
ok(!(await err(`delete from progress_reports where id = '${d2}'`)) && !(await all(`select 1 from progress_lines where report_id = '${d2}'`)).length, "a draft and its lines can be deleted");

// the order lines a Site Engineer reports against (no rates); a Site Engineer of another project gets none
await as("site_engineer", ENG);
{ const l = await all(`select * from progress_order_lines(${P})`); ok(l.length === 1 && l[0].unit === "INM" && Number(l[0].qty) === 500 && !("rate" in l[0]), "order lines for the report, without rates"); }
await as("site_engineer", ENG2);
ok((await all(`select * from progress_order_lines(${P})`)).length === 0, "not for another project's Site Engineer");
ok((await all(`select * from progress_user_names(array['${ENG}'::uuid])`))[0].name === "Name 51", "names of who submitted");
ok((await all(`select * from project_site_engineers(${P})`)).length === 0 && (await all(`select * from project_site_engineers(${Q})`))[0]?.name === "Name 54", "the project's Site Engineers (only where you can see)");

// a viewer sees; a viewer cannot write
await as("viewer", "00000000-0000-0000-0000-000000000055");
ok((await all(`select 1 from progress_reports`)).length === 1, "a Viewer sees reports");
ok(/row-level|violates/.test(await err(`insert into progress_reports (project_id, work_date) values (${Q}, '${today}')`)), "a Viewer cannot fill");

// reminders (India time = UTC + 5:30). Monday 21 Dec 2026.
await db.exec(`reset role`); await as("", "");
await db.exec(`delete from sent`);
const at = (hm, day = "2026-12-21") => `select progress_reminders(('${day} ${hm}:00+05:30')::timestamptz) n`;
ok((await one(at("17:00"))).n === 0, "17:00: nothing yet");
ok((await one(at("17:35"))).n === 2, "17:35: 'due' for JSL and MAN (both have a Site Engineer)");
ok((await one(at("17:40"))).n === 0, "17:40: not sent twice");
await db.exec(`select set_config('cipco.progress_rpc', 'on', false); insert into progress_reports (project_id, work_date, status) values (${Q}, '2026-12-21', 'submitted'); select set_config('cipco.progress_rpc', '', false)`);
ok((await one(at("18:31"))).n === 1, "18:31: '30 minutes left' only for JSL (MAN submitted)");
const late = (await one(at("19:02"))).n; const s = await all(`select * from sent where title like '%7:00 pm%' or title like '%late%'`);
ok(late === 1 && s.some((x) => x.users.includes(ENG) && x.urgent) && s.some((x) => x.users.includes(ADM) && !x.users.includes(ENG)), "19:02: JSL late, the Site Engineer and the Admin are told");
ok((await one(at("23:45"))).n === 0, "after 23:30 nothing");
ok((await one(at("19:10", "2026-12-20"))).n === 0, "Sunday: no reminders");
await db.exec(`insert into holidays values ('2026-12-25', null, 'Christmas')`);
ok((await one(at("17:35", "2026-12-25"))).n === 0, "holiday: no reminders");
ok((await one(at("19:05", "2030-01-08"))).n === 2, "a missed run at 7 pm (a Tuesday far from today) sends only 'late' (not due / last)");
ok((await all(`select kind from progress_notices where work_date = '2026-12-22'`)).every((r) => r.kind === "late"), "… and records only 'late'");
await db.exec(`delete from user_projects where user_id = '${ENG2}'`);
ok((await one(at("17:35", "2026-12-23"))).n === 1, "a project with no Site Engineer gets no reminders");
// hidden from the site (2026-12-progress-hidden.sql): no access for Site Engineers and Supervisors, no reminders, and running 2026-12-progress.sql again keeps it hidden
await db.exec(`delete from progress_notices; delete from sent`);
await t.run("2026-12-progress-hidden");
const hid = Object.fromEntries((await all(`select role, level from role_permissions where module = 'sites'`)).map((r) => [r.role, r.level]));
ok(hid.site_engineer === "none" && hid.supervisor === "none" && hid.staff === "edit" && hid.viewer === "view", "hidden from Site Engineers and Supervisors only");
await db.exec(`insert into user_projects values ('${ENG2}', ${Q})`);
ok((await one(at("17:35", "2026-12-28"))).n === 0 && (await one(at("19:05", "2026-12-28"))).n === 0, "hidden: no reminders and no late notice");
await t.run("2026-12-progress");
ok((await one(`select level from role_permissions where role = 'site_engineer' and module = 'sites'`)).level === "none", "running the first migration again keeps it hidden");
await db.exec(`update role_permissions set level = 'create' where role = 'site_engineer' and module = 'sites'`);
ok((await one(at("17:35", "2026-12-29"))).n === 2, "shown again (Permissions): the reminders come back on their own");
t.done();
