// Holidays (2026-12-holidays.sql): declaring one clears that date's absent marks (meals kept, logged, day not un-submitted), keeps present marks,
// refuses approved payroll months, blocks absent on a holiday, notifies the site, and the day check and catch-ups count H as filled.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'", F = "'00000000-0000-0000-0000-0000000000f1'";
const E1 = "'00000000-0000-0000-0000-0000000000e1'", E2 = "'00000000-0000-0000-0000-0000000000e2'", E3 = "'00000000-0000-0000-0000-0000000000e3'", E4 = "'00000000-0000-0000-0000-0000000000e4'";
const t = await setup(`
create function public.role_rank(r text) returns int language sql as $$ select case r when 'admin' then 4 when 'staff' then 3 else 1 end $$;
create function public.user_label(u uuid) returns text language sql as $$ select case when u is null then null else 'Test Admin' end $$;
create function public.vendor_name(u uuid) returns text language sql as $$ select 'V' $$;
create function public.rank_name(r int) returns text language sql as $$ select 'x' $$;
create function public.check_write_person(e uuid, p uuid, d date) returns void language plpgsql as $$ begin if current_setting('test.lock', true) = '1' then raise exception 'locked day'; end if; end $$;
create table projects (id uuid primary key, name text); insert into projects values (${P}, 'JSL'), (${Q}, 'MAN');
create table employees (id uuid primary key, full_name text, project_id uuid, join_date date, left_on date, week_off text, outcome text default 'ok');
create table food_vendors (id uuid primary key, project_id uuid); insert into food_vendors values (${F}, ${P});
create table attendance (employee_id uuid, project_id uuid, work_date date, status text, breakfast_vendor_id uuid, lunch_vendor_id uuid, dinner_vendor_id uuid, rank smallint, set_by_role text, updated_by uuid, updated_at timestamptz, primary key (employee_id, work_date));
create table attendance_days (project_id uuid, work_date date, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz);
create table attendance_log (id serial, user_id uuid, user_name text, user_role text, project_id uuid, work_date date, employee_id uuid, employee_name text, field text not null, old_value text, new_value text, action text not null, overrode text);
create function public.log_change(p_project uuid, p_date date, p_emp uuid, p_field text, p_old text, p_new text, p_action text, p_over text default null) returns void language sql as $$ insert into attendance_log (user_id, user_name, project_id, work_date, employee_id, field, old_value, new_value, action) values (auth.uid(), public.user_label(auth.uid()), p_project, p_date, p_emp, p_field, p_old, p_new, p_action) $$;
create function public.touch_day(p uuid, d date) returns void language sql as $$ update attendance_days set submitted_at = null where project_id = p and work_date = d and verified_at is null $$;
create function public.attendance_guard() returns trigger language plpgsql as $$ begin return new; end $$;
create function public.attendance_audit() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger attendance_guard_trg before insert or update or delete on attendance for each row execute function attendance_guard();
create trigger attendance_audit_trg after insert or update or delete on attendance for each row execute function attendance_audit();
create table payroll_runs (id uuid primary key default gen_random_uuid(), project_id uuid, pay_month date, status text default 'draft');
create table transport_vehicles (id uuid primary key, project_id uuid, name text, active boolean, staff_transport boolean);
create table transport_runs (vehicle_id uuid, work_date date, leg text);
create table user_projects (user_id uuid, project_id uuid); create table user_roles (user_id uuid, role text);
insert into user_roles values ('00000000-0000-0000-0000-000000000051', 'supervisor'); insert into user_projects values ('00000000-0000-0000-0000-000000000051', ${P});
create table attendance_catchups (id uuid primary key default gen_random_uuid(), employee_id uuid, project_id uuid, from_date date, to_date date, open_until timestamptz);
create table sent (users uuid[], category text, title text, project uuid);
create function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$
  select ur.user_id from user_roles ur where p_who = 'site' and ur.role = 'supervisor' and exists (select 1 from user_projects up where up.user_id = ur.user_id and up.project_id = p_project) $$;
create function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language sql as $$
  insert into sent values (p_users, p_category, p_title, p_project); select 1 $$;
insert into employees (id, full_name, project_id, join_date, week_off) values (${E1}, 'A', ${P}, '2026-11-01', 'Sunday'), (${E2}, 'B', ${P}, '2026-11-01', 'Sunday'),
  (${E3}, 'C', ${P}, '2026-11-01', 'Saturday'), (${E4}, 'D', ${Q}, '2026-11-01', 'Sunday');
insert into attendance_days values (${P}, '2026-12-25', now(), null, null);
-- Friday 25 Dec: A absent with lunch, B absent with nothing, C present (worked); D absent on another project
insert into attendance (employee_id, project_id, work_date, status, lunch_vendor_id) values
  (${E1}, ${P}, '2026-12-25', 'absent', ${F}), (${E2}, ${P}, '2026-12-25', 'absent', null), (${E3}, ${P}, '2026-12-25', 'present', null), (${E4}, ${Q}, '2026-12-25', 'absent', null);`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-12-holidays");

await as("staff");
ok(/Only an Admin/.test(await err(`select holiday_add('2026-12-25', 'Christmas', ${P})`)), "Operations cannot set holidays");
await as("admin");
ok(/name/.test(await err(`select holiday_add('2026-12-25', ' ', ${P})`)), "a name is needed");
await one(`select holiday_add('2026-12-25', 'Christmas', ${P}) id`);
const a = await all(`select employee_id::text e, status, lunch_vendor_id is not null meal from attendance where work_date = '2026-12-25' order by 1`);
ok(a.length === 3 && a[0].status === null && a[0].meal, "A: absent cleared, lunch kept");
ok(!a.some((r) => r.e.endsWith("e2")), "B: absent row with nothing else removed");
ok(a.find((r) => r.e.endsWith("e3")).status === "present", "C: present kept (worked on the holiday)");
ok(a.find((r) => r.e.endsWith("e4")).status === "absent", "D on the other project is untouched");
ok((await all(`select user_name from attendance_log where work_date = '2026-12-25'`)).every((r) => r.user_name.includes("holiday: Christmas")) && (await all(`select 1 from attendance_log`)).length === 2, "both clearings logged as 'holiday: Christmas'");
ok(!!(await one(`select submitted_at from attendance_days where work_date = '2026-12-25'`)).submitted_at, "the submitted day is not sent back");
const s = await all(`select * from sent`);
ok(s.length === 1 && s[0].title.includes("Christmas") && s[0].users.length === 1, "the JSL supervisor is told");
ok((await one(`select holiday_on(${P}, '2026-12-25') n`)).n === "Christmas" && (await one(`select holiday_on(${Q}, '2026-12-25') n`)).n === null, "holiday_on: JSL yes, MAN no");
{ const m = await err(`select holiday_add('2026-12-25', 'Company day', null)`); ok(/already a holiday/.test(m), "can't add a company-wide holiday over a project one"); }

// absent can't be marked on a holiday; present can
await as("supervisor", "00000000-0000-0000-0000-000000000051");
ok(/holiday/.test(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E2}, ${P}, '2026-12-25', 'absent')`)), "absent on a holiday is refused");
ok(!(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E2}, ${P}, '2026-12-25', 'half')`)), "half-day on a holiday is allowed (worked)");
await db.exec(`delete from attendance where employee_id = ${E2} and work_date = '2026-12-25'`);

// the day check: A (no mark) counts as H, so the day is fully marked
await as("admin");
const r = (await one(`select day_readiness_core(${P}, '2026-12-25') r`)).r;
ok(r.unmarked === 0 && r.marked === 3, `day check: everyone counts as marked (${r.marked}/${r.people})`);
// catch-ups skip the holiday
await db.exec(`insert into attendance_catchups (employee_id, project_id, from_date, to_date, open_until) values (${E2}, ${P}, '2026-12-24', '2026-12-26', now())`);
await db.exec(`insert into attendance (employee_id, project_id, work_date, status) values (${E2}, ${P}, '2026-12-24', 'present')`);
const cb = await one(`select b.* from attendance_catchups c cross join lateral catchup_blanks(c.id) b`);
ok(cb.blank === 1 && new Date(cb.first_blank).getDate() === 26, `catch-up: only 26 Dec is blank, not the holiday (${cb.blank})`);

// approved month: refused both ways
const hid = (await one(`select id from holidays where on_date = '2026-12-25'`)).id;
await db.exec(`insert into payroll_runs (project_id, pay_month, status) values (${P}, '2026-12-01', 'approved')`);
ok(/approved/.test(await err(`select holiday_remove('${hid}')`)), "removing in an approved month is refused");
ok(/approved for JSL/.test(await err(`select holiday_add('2026-12-31', 'Year end', null)`)), "a company-wide holiday in an approved month is refused, naming the project");
await db.exec(`update payroll_runs set status = 'draft'`);
await db.exec(`select holiday_remove('${hid}')`);
ok((await one(`select holiday_on(${P}, '2026-12-25') n`)).n === null && (await all(`select * from sent`)).length === 2, "removed, and the site is told");
t.done();
