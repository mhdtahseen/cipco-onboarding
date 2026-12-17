import { PGlite } from "@electric-sql/pglite";
import { migration, payrollGuards } from "./lib.mjs";
const db = new PGlite();
await db.exec(`create role authenticated; create role anon; create role service_role; create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.app_role() returns text language sql as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.is_admin() returns boolean language sql as $$ select coalesce(public.app_role() = 'admin', false) $$;
create function public.is_staff() returns boolean language sql as $$ select coalesce(public.app_role() in ('admin','staff'), false) $$;
create function public.is_viewer() returns boolean language sql as $$ select coalesce(public.app_role() = 'viewer', false) $$;
create table projects (id uuid primary key, name text); insert into projects values ('00000000-0000-0000-0000-0000000000a1','JSL');
create table employees (id uuid primary key, full_name text, join_date date, left_on date, week_off text);
create table attendance (employee_id uuid, work_date date, status text);
create table user_projects (user_id uuid, project_id uuid); create table user_roles (user_id uuid, role text);
insert into user_projects values ('00000000-0000-0000-0000-000000000051','00000000-0000-0000-0000-0000000000a1'); insert into user_roles values ('00000000-0000-0000-0000-000000000051','supervisor');
create table attendance_catchups (id uuid primary key default gen_random_uuid(), employee_id uuid, project_id uuid, from_date date, to_date date, open_until timestamptz, notified_at timestamptz, reminded_at timestamptz, created_by uuid, created_at timestamptz default now());
create function public.catchup_gaps() returns int language sql as $$ select 1 $$;
-- Ankit: arrived 8 Dec, joined 14 Dec, catch-up 8-12: nothing to fill
insert into employees values ('00000000-0000-0000-0000-0000000000e1','Ankit','2026-12-14',null,'Sunday'),
 ('00000000-0000-0000-0000-0000000000e2','Real gap','2026-12-05',null,'Sunday'),
 ('00000000-0000-0000-0000-0000000000e3','Left','2026-12-01','2026-12-03','Sunday');
insert into attendance_catchups (employee_id, project_id, from_date, to_date, open_until, notified_at) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','2026-12-08','2026-12-12', now() - interval '1 day', now() - interval '4 days'),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000a1','2026-12-04','2026-12-09', now() - interval '1 day', now() - interval '4 days'),
 ('00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000a1','2026-12-01','2026-12-06', now() - interval '1 day', now() - interval '4 days');
insert into attendance values ('00000000-0000-0000-0000-0000000000e2','2026-12-05','present'),('00000000-0000-0000-0000-0000000000e2','2026-12-08','present'),
 ('00000000-0000-0000-0000-0000000000e3','2026-12-01','present'),('00000000-0000-0000-0000-0000000000e3','2026-12-02','present'),('00000000-0000-0000-0000-0000000000e3','2026-12-03','present');`);
const mig = migration("2026-12-catchup-reopen"); await db.exec(mig); await db.exec(mig);
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const err = async (q) => { try { await db.query(q); return ""; } catch (e) { return e.message; } };
const rows = async (q) => (await db.query(q)).rows;
await db.exec(`select set_config('test.role','admin',false); select set_config('test.uid','00000000-0000-0000-0000-000000000011',false)`);
const g = await rows(`select * from catchup_gaps()`);
ok(g.length === 1 && g[0].name === 'Real gap', "days before joining and after leaving are not gaps");
ok(g[0].blank === 2 && new Date(g[0].first_blank).getDate() === 7, "real gap: 7 and 9 Dec (5, 8 marked, 6 Sunday), from the joining date");
await db.exec(`select set_config('test.role','staff',false)`);
ok(/Only an Admin/.test(await err(`select catchup_reopen(array['${g[0].id}']::uuid[], 2)`)), "Operations cannot reopen");
await db.exec(`select set_config('test.role','admin',false)`);
ok(/1 to 3 days/.test(await err(`select catchup_reopen(array['${g[0].id}']::uuid[], 5)`)), "1 to 3 days only");
const all = (await rows(`select array_agg(id) a from attendance_catchups`))[0].a;
ok((await rows(`select catchup_reopen('{${all.join(',')}}'::uuid[], 2) n`))[0].n === 1, "Reopen all only reopens the one with days to fill");
const c = (await rows(`select * from attendance_catchups where id='${g[0].id}'`))[0];
ok(c.notified_at === null && c.reopened_at && new Date(c.open_until) - Date.now() > 47 * 3600e3, "open 2 days, to be announced again");
ok((await rows(`select * from catchup_gaps()`)).length === 0, "a reopened catch-up leaves the reminder");
const n = await rows(`select * from catchup_take_notices()`);
ok(n.length === 1 && n[0].kind === 'reopened' && n[0].blank === 2 && n[0].recipients.length === 1, "the site's supervisor is told: reopened, 2 days");
ok((await rows(`select * from catchup_take_notices()`)).length === 0, "told once");
ok((await rows(`select catchup_reopen(array['${g[0].id}']::uuid[], 1) n`))[0].n === 0, "an open catch-up is not reopened again");
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
process.exitCode = typeof fail !== "undefined" && fail ? 1 : 0;
