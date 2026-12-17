import { PGlite } from "@electric-sql/pglite";
import { migration, payrollGuards } from "./lib.mjs";
const db = new PGlite();
await db.exec(`create role authenticated; create role anon; create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.app_role() returns text language sql as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.role_rank(r text) returns int language sql as $$ select case r when 'admin' then 4 when 'staff' then 3 else 1 end $$;
create function public.user_label(u uuid) returns text language sql as $$ select case when u is null then null else 'Test Admin' end $$;
create function public.vendor_name(u uuid) returns text language sql as $$ select 'V' $$;
create function public.rank_name(r int) returns text language sql as $$ select 'x' $$;
create function public.check_write_person(e uuid, p uuid, d date) returns void language plpgsql as $$ begin if current_setting('test.lock', true) = '1' then raise exception 'locked day'; end if; end $$;
create table employees (id uuid primary key, full_name text, project_id uuid, join_date date, left_on date);
create table food_vendors (id uuid primary key, project_id uuid);
create table attendance (employee_id uuid, project_id uuid, work_date date, status text, breakfast_vendor_id uuid, lunch_vendor_id uuid, dinner_vendor_id uuid, rank smallint, set_by_role text, updated_by uuid, updated_at timestamptz, primary key (employee_id, work_date));
create table attendance_days (project_id uuid, work_date date, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz);
create table attendance_log (id serial, user_id uuid, user_name text, user_role text, project_id uuid, work_date date, employee_id uuid, employee_name text, field text not null, old_value text, new_value text, action text not null, overrode text);
create function public.log_change(p_project uuid, p_date date, p_emp uuid, p_field text, p_old text, p_new text, p_action text, p_over text default null) returns void language sql as $$ insert into attendance_log (user_id, user_name, project_id, work_date, employee_id, field, old_value, new_value, action) values (auth.uid(), public.user_label(auth.uid()), p_project, p_date, p_emp, p_field, p_old, p_new, p_action) $$;
create function public.touch_day(p uuid, d date) returns void language sql as $$ update attendance_days set submitted_at = null where project_id = p and work_date = d and verified_at is null $$;
create function public.attendance_guard() returns trigger language plpgsql as $$ begin return new; end $$;
create function public.attendance_audit() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger attendance_guard_trg before insert or update or delete on attendance for each row execute function attendance_guard();
create trigger attendance_audit_trg after insert or update or delete on attendance for each row execute function attendance_audit();
insert into employees values ('00000000-0000-0000-0000-0000000000e1','A','00000000-0000-0000-0000-0000000000a1','2026-11-01','2026-12-07'),
 ('00000000-0000-0000-0000-0000000000e2','B','00000000-0000-0000-0000-0000000000a1','2026-11-01',null);
insert into food_vendors values ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000a1');
insert into attendance_days values ('00000000-0000-0000-0000-0000000000a1','2026-12-09', now(), null, null);
insert into attendance (employee_id, project_id, work_date, status, lunch_vendor_id) values
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','2026-12-07','present',null),
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','2026-12-08','absent','00000000-0000-0000-0000-0000000000f1'),
 ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000a1','2026-12-09','absent',null),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000a1','2026-12-09','present',null),
 ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000a1','2026-12-10','absent',null);`);
const mig = migration("2026-12-attendance-after-exit");
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m, ); } };
const err = async (q) => { try { await db.query(q); return ""; } catch (e) { return e.message; } };
const rows = async (q) => (await db.query(q)).rows;
await db.exec(mig);   // run as the server: no user, no role
const a = await rows(`select work_date::text d, status, lunch_vendor_id is not null meal from attendance where employee_id='00000000-0000-0000-0000-0000000000e1' order by 1`);
ok(a.length === 2 && a[0].status === 'present', "the last working day is kept");
ok(a[1].d === '2026-12-08' && a[1].status === null && a[1].meal, "after leaving, a day with a meal keeps the meal, loses the mark");
ok(!a.find((x) => x.d === '2026-12-09'), "after leaving, a day with only a mark is removed");
ok((await rows(`select count(*)::int n from attendance where employee_id='00000000-0000-0000-0000-0000000000e2'`))[0].n === 2, "someone still working is untouched");
const lg = await rows(`select * from attendance_log order by id`);
ok(lg.length === 2 && lg.every((l) => l.action === 'delete' && /System \(not on duty/.test(l.user_name)), "both clearings logged as System");
ok((await rows(`select submitted_at from attendance_days`))[0].submitted_at !== null, "a submitted day is not sent back");
await db.exec(mig); ok((await rows(`select count(*)::int n from attendance_log`))[0].n === 2, "running again changes nothing");
// going forward: an Admin records an exit for B (last day 9 Dec) on a locked day
await db.exec(`select set_config('test.uid','00000000-0000-0000-0000-000000000011',false); select set_config('test.role','admin',false); select set_config('test.lock','1',false)`);
ok(!(await err(`update employees set left_on='2026-12-09' where id='00000000-0000-0000-0000-0000000000e2'`)), "recording the exit works even when the day is locked");
ok((await rows(`select count(*)::int n from attendance where employee_id='00000000-0000-0000-0000-0000000000e2'`))[0].n === 1, "B's 10 Dec mark is cleared");
ok((await rows(`select user_name from attendance_log order by id desc limit 1`))[0].user_name.startsWith("Test Admin (not on duty"), "logged under the person who recorded the exit");
// the guard is still in force for normal edits
await db.exec(`select set_config('test.lock','',false)`);
ok(/Not on duty/.test(await err(`insert into attendance (employee_id, project_id, work_date, status) values ('00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000a1','2026-12-11','absent')`)), "marking after the last day is still refused");
ok(/locked day/.test((await db.exec(`select set_config('test.lock','1',false)`), await err(`update attendance set status=null where employee_id='00000000-0000-0000-0000-0000000000e2' and work_date='2026-12-09'`))), "without the tidy flag, a normal clear still goes through the checks");
await db.exec(`select set_config('test.lock','',false); select set_config('app.att_tidy','1',false)`);
ok(/Not on duty|vendor/.test(await err(`update attendance set status='present' where employee_id='00000000-0000-0000-0000-0000000000e1' and work_date='2026-12-08'`)), "the tidy flag only lets a status be cleared, nothing else");
await db.exec(`select set_config('app.att_tidy','',false); select set_config('test.role','',false)`);
ok(/do not have access/.test(await err(`delete from attendance`)), "no role, no tidy flag: refused as before");
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
process.exitCode = typeof fail !== "undefined" && fail ? 1 : 0;
