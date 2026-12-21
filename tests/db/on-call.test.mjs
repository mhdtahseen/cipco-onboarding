// On-call people (2026-12-on-call.sql): onboarded, on site only for visits. Converting a regular person, starting / ending / planning visits, the
// posting that follows them, the attendance sheet and its guard (meals from arriving, work on the working days), the day check, no leave,
// overtime on a holiday worked decided by the Admin, and the pay handed over at the end of a visit.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'", F = "'00000000-0000-0000-0000-0000000000f1'";
const E1 = "'00000000-0000-0000-0000-0000000000e1'", E2 = "'00000000-0000-0000-0000-0000000000e2'", E3 = "'00000000-0000-0000-0000-0000000000e3'", E4 = "'00000000-0000-0000-0000-0000000000e4'";
const t = await setup(`
create function public.role_rank(r text) returns int language sql as $$ select case r when 'admin' then 4 when 'staff' then 3 else 1 end $$;
create function public.can_attend(p uuid) returns boolean language sql as $$ select true $$;
create function public.check_write_person(e uuid, p uuid, d date) returns void language plpgsql as $$ begin null; end $$;
create function public.holiday_on(p uuid, d date) returns text language sql as $$ select case when d = date '2026-12-25' then 'Christmas' end $$;
create table projects (id uuid primary key, name text); insert into projects values (${P}, 'JSL'), (${Q}, 'MAN');
create table employees (id uuid primary key, full_name text, emp_no text, designation text, project_id uuid, project text, join_date date, arrived_on date, left_on date, week_off text default 'Sunday',
  stage text default 'onboarded', outcome text default 'active', stationed_at text default 'site', salary jsonb, updated_at timestamptz);
create table employee_exits (id uuid primary key default gen_random_uuid(), employee_id uuid, status text default 'open', last_day date, left_site_on date, rehired_at timestamptz, created_at timestamptz default now());
create table food_vendors (id uuid primary key, project_id uuid); insert into food_vendors values (${F}, ${P});
create table attendance (employee_id uuid, project_id uuid, work_date date, status text, breakfast_vendor_id uuid, lunch_vendor_id uuid, dinner_vendor_id uuid, rank smallint, set_by_role text, updated_by uuid, updated_at timestamptz, primary key (employee_id, work_date));
create function public.attendance_guard() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger attendance_guard_trg before insert or update or delete on attendance for each row execute function attendance_guard();
create table attendance_days (project_id uuid, work_date date, submitted_at timestamptz, submitted_by uuid, verified_at timestamptz);
create table payroll_runs (id uuid primary key default gen_random_uuid(), project_id uuid, pay_month date, status text default 'draft');
create table transport_vehicles (id uuid primary key, project_id uuid, name text, active boolean, staff_transport boolean);
create table transport_runs (vehicle_id uuid, work_date date, leg text);
create table user_projects (user_id uuid, project_id uuid); create table user_roles (user_id uuid, role text);
create table leave_policy (id int primary key, daily_wage boolean); insert into leave_policy values (1, false);
create table salary_history (employee_id uuid, effective_from date, salary jsonb, superseded_at timestamptz, created_at timestamptz default now());
create table ot_policy (id int primary key, compoff_from date); insert into ot_policy values (1, '2027-01-01');
create table offday_work (employee_id uuid, work_date date, decision text, note text, decided_by uuid, decided_at timestamptz default now(), primary key (employee_id, work_date));
-- E1 has worked at JSL since 1 Dec (arrived 29 Nov); E2 is a regular colleague; E3 has left; E4 is still in hiring
insert into employees (id, full_name, project_id, project, join_date, arrived_on, salary) values (${E1}, 'Visiting fitter', ${P}, 'JSL', '2026-12-01', '2026-11-29', '{"basis":"monthly"}'), (${E2}, 'Regular', ${P}, 'JSL', '2026-11-01', null, '{"basis":"monthly"}');
update employees set week_off = null where id = ${E1};   -- so the checks below do not depend on which weekday the tests run
insert into employees (id, full_name, project_id, join_date, left_on) values (${E3}, 'Left', ${P}, '2026-10-01', '2026-11-30');
insert into employees (id, full_name, project_id, join_date, stage) values (${E4}, 'Hiring', ${P}, '2026-12-01', 'forms');
insert into employee_exits (employee_id, last_day) values (${E3}, '2026-11-30');
insert into attendance (employee_id, project_id, work_date, status, lunch_vendor_id) values (${E1}, ${P}, '2026-11-29', null, ${F}), (${E1}, ${P}, '2026-12-01', 'present', ${F}), (${E1}, ${P}, '2026-12-05', 'present', null);`);
const { db, ok, err, one, all, as } = t;
// "today" in the tests is fixed by putting the visit dates around the real today
const today = (await one(`select (now() at time zone 'Asia/Kolkata')::date::text d`)).d;
const day = (n) => `(date '${today}' + ${n})`;
await t.run("2026-12-on-call");

ok((await one(`select engagement g from employees where id = ${E2}`)).g === "regular", "everyone starts as Regular");
await as("supervisor"); ok(/Only Admin or Operations/.test(await err(`select oncall_convert(${E1})`)), "a Supervisor cannot change someone to On-call");
await as("staff");
ok(/exit on record/.test(await err(`select oncall_convert(${E3})`)), "someone who has left is not converted");
ok(/Only an onboarded person/.test(await err(`select oncall_convert(${E4})`)), "nor someone still in hiring");
ok(/marked after that last working day \(05 Dec\)/.test(await err(`select oncall_convert(${E1}, '2026-12-03')`)), "converting with a last working day before attendance already marked is refused");

// converting: the time so far becomes the first visit, joining date and arrival kept
await db.exec(`select oncall_convert(${E1}, '2026-12-06', '2026-12-07')`);
let v = await one(`select * from employee_visits where employee_id = ${E1}`);
const iso = (d) => (d instanceof Date ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : d);
ok(iso(v.from_date) === "2026-12-01" && iso(v.arrived_on) === "2026-11-29" && iso(v.to_date) === "2026-12-06" && iso(v.left_site_on) === "2026-12-07", "first visit: working from the joining date, arrival as recorded, the last day chosen");
let e = await one(`select engagement, project_id, join_date, left_on, project from employees where id = ${E1}`);
ok(e.engagement === "on_call" && e.project_id === null && iso(e.join_date) === "2026-12-01" && e.left_on === null && e.project === "JSL", "now on call and off site: no posting, joining date kept, not marked as left");
ok(/already on call/.test(await err(`select oncall_convert(${E1})`)), "cannot be converted twice");
await db.exec(`update employees set project_id = ${Q} where id = ${E1}`);
ok((await one(`select project_id from employees where id = ${E1}`)).project_id === null, "their posting cannot be set by hand: it follows the visits");
ok(/not on a visit now/.test(await err(`select oncall_revert(${E1})`)), "cannot go back to Regular while off site");

// the attendance sheet: on it only during a visit
const roster = async (f, to) => (await all(`select full_name, join_date, duty_to from attendance_roster(${P}, ${f}, ${to}) order by full_name`));
let r = await roster("'2026-12-01'", "'2026-12-31'");
ok(r.map((x) => x.full_name).join() === "Regular,Visiting fitter" && iso(r[1].join_date) === "2026-12-01" && iso(r[1].duty_to) === "2026-12-06", "December sheet: there for the visit, with its working days");
ok((await roster("'2026-12-10'", "'2026-12-10'")).map((x) => x.full_name).join() === "Regular", "not on the sheet on a day after the visit");
ok((await roster("'2026-12-07'", "'2026-12-07'")).length === 2 && (await roster("'2026-11-29'", "'2026-11-29'")).some((x) => x.full_name === "Visiting fitter"), "on the sheet on the arrival day and the day they left the site (meals)");

// the guard: nothing outside a visit; meals only on the arrival / leaving days
await db.exec(`drop trigger attendance_guard_trg on attendance; create trigger attendance_guard_trg before insert or update or delete on attendance for each row execute function attendance_guard();`);
ok(/not on a visit to this site on 10 Dec/.test(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E1}, ${P}, '2026-12-10', 'present')`)), "no attendance on a day outside any visit");
ok(/only meals can be recorded/.test(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E1}, ${P}, '2026-12-07', 'present')`)), "no work status on the day they left the site");
ok(!(await err(`insert into attendance (employee_id, project_id, work_date, lunch_vendor_id) values (${E1}, ${P}, '2026-12-07', ${F})`)), "a meal on the day they left the site is fine");
ok(!(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E1}, ${P}, '2026-12-06', 'present')`)), "a working day of the visit is marked as usual (by Operations, though the posting is cleared)");
ok(!(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E2}, ${P}, '2026-12-10', 'present')`)), "a Regular person is unaffected");

// a call-back: a new visit with its own arrival and working days (around today, so the posting follows)
ok(/overlap another visit/.test(await err(`select visit_save(null, ${E1}, ${P}, '2026-12-05')`)), "a visit cannot overlap another");
ok(/arrive on or before/.test(await err(`select visit_save(null, ${E1}, ${P}, ${day(0)}, ${day(1)})`)), "arrival is on or before the first working day");
const v2 = (await one(`select visit_save(null, ${E1}, ${Q}, ${day(1)}, ${day(-1)}) id`)).id;
e = await one(`select project_id, project from employees where id = ${E1}`);
ok(e.project_id === "00000000-0000-0000-0000-0000000000a2" && e.project === "MAN", "called back to MAN: arrived yesterday, so posted there from now");
ok(/only meals can be recorded/.test(await err(`insert into attendance (employee_id, project_id, work_date, status) values (${E1}, ${Q}, ${day(0)}, 'present')`)), "today is before the first working day: meals only");
const ready = async (p, d) => JSON.stringify(await one(`select day_readiness_core(${p}, ${d}) r`));
ok(!(await ready(Q, day(0))).includes("Visiting fitter"), "the day check does not expect them before the first working day");
await db.exec(`update employee_visits set from_date = ${day(0)} where id = '${v2}'`);
ok((await ready(Q, day(0))).includes("Visiting fitter"), "on a working day of the visit the day check expects their attendance");
ok(/open|overlap/i.test(await err(`select visit_save(null, ${E1}, ${P}, ${day(20)})`)), "a second visit cannot start while one is open");
// ending it
ok(/leave the site on or after/.test(await err(`select visit_save('${v2}', null, ${Q}, ${day(0)}, ${day(-1)}, null, ${day(0)})`)), "leaving the site needs the last working day");
await db.exec(`insert into attendance (employee_id, project_id, work_date, status) values (${E1}, ${Q}, ${day(0)}, 'present')`);
ok(/already marked outside these dates/.test(await err(`select visit_save('${v2}', null, ${Q}, ${day(-1)}, ${day(-1)}, ${day(-1)})`)), "a visit cannot be cut short past a day already marked");
await db.exec(`select visit_save('${v2}', null, ${Q}, ${day(-1)}, ${day(-1)}, ${day(0)}, ${day(0)})`);
ok((await one(`select project_id from employees where id = ${E1}`)).project_id !== null, "ended today: still posted for the rest of the day");
await db.exec(`update employee_visits set from_date = ${day(-3)}, arrived_on = ${day(-3)}, to_date = ${day(-2)}, left_site_on = ${day(-1)} where id = '${v2}'`).catch(() => {});
await db.exec(`delete from attendance where employee_id = ${E1} and project_id = ${Q}; update employee_visits set from_date = ${day(-3)}, arrived_on = null, to_date = ${day(-2)}, left_site_on = ${day(-1)} where id = '${v2}'`);
ok((await one(`select project_id from employees where id = ${E1}`)).project_id === null, "the day after leaving the site: no posting again");
ok((await one(`select visits_sync() n`)).n === 0, "the daily sync has nothing left to change");

// no leave; a holiday worked is the Admin's call
ok((await one(`select leave_eligible_on(${E1}, '2026-12-05') a, leave_eligible_on(${E2}, '2026-12-05') b`)).a === false && (await one(`select leave_eligible_on(${E2}, '2026-12-05') b`)).b === true, "no leave for an on-call person; a Regular salaried person still earns it");
await db.exec(`delete from employee_visits where id = '${v2}'; update employee_visits set to_date = '2026-12-26', left_site_on = null where employee_id = ${E1};
  insert into attendance (employee_id, project_id, work_date, status) values (${E1}, ${P}, '2026-12-25', 'present'), (${E2}, ${P}, '2026-12-25', 'present')`);
const od = await all(`select full_name, compoff_allowed from offday_list(${P}, '2026-12-01', '2026-12-31')`);
ok(od.length === 1 && od[0].full_name === "Visiting fitter" && od[0].compoff_allowed === false, "the holiday they worked is listed for a decision (a Regular person's holiday is paid by itself)");
await as("admin");
ok(/do not get comp-off/.test(await err(`select offday_decide(${E1}, '2026-12-25', 'compoff')`)), "never comp-off for an on-call person");
ok(!(await err(`select offday_decide(${E1}, '2026-12-25', 'ot')`)) && (await one(`select decision d from offday_work where employee_id = ${E1}`)).d === "ot", "the Admin makes it overtime");
ok(/not their weekly off/.test(await err(`select offday_decide(${E2}, '2026-12-25', 'ot')`)), "for a Regular person a holiday is still not decided here");

// pay at the end of the visit
await as("staff");
const v1 = iso(v.id) || v.id; const proof = `'00000000-0000-0000-0000-0000000000e1/visitpay/p.jpg'`;
ok(/Attach the proof/.test(await err(`select visit_pay('${v.id}', '2026-12-01', 9000, '${today}', 'bank', 'UTR1', null)`)), "a visit payment needs its proof");
ok(/month of this visit/.test(await err(`select visit_pay('${v.id}', '2027-02-01', 9000, '${today}', 'bank', 'UTR1', ${proof})`)), "and is for a month of the visit");
await db.exec(`select visit_pay('${v.id}', '2026-12-15', 9000, '${today}', 'bank', 'UTR1', ${proof})`);
v = await one(`select pay_amount, pay_month, pay_mode from employee_visits where id = '${v.id}'`);
ok(Number(v.pay_amount) === 9000 && iso(v.pay_month) === "2026-12-01" && v.pay_mode === "bank", "recorded on the visit, for December");
ok(/already recorded/.test(await err(`select visit_pay('${v1}', '2026-12-01', 100, '${today}', 'cash', '', ${proof})`)), "one payment per visit");
ok(/already handed over/.test(await err(`select visit_save('${v1}', null, ${P}, '2026-12-01', '2026-11-29', '2026-12-20')`)), "a paid visit's dates cannot change");
ok(/Only an Admin/.test(await err(`select visit_pay_void('${v1}')`)), "only an Admin removes a visit payment");
await db.exec(`insert into payroll_runs (project_id, pay_month, status) values (${P}, '2026-12-01', 'approved')`); await as("admin");
ok(/payroll is approved/.test(await err(`select visit_pay_void('${v1}')`)), "not once the month's payroll is approved");
await db.exec(`update payroll_runs set status = 'draft'`); await db.exec(`select visit_pay_void('${v1}')`);
ok((await one(`select pay_amount a from employee_visits where id = '${v1}'`)).a === null, "removed before approval");
await db.exec(`update payroll_runs set status = 'approved'`); await as("staff");
ok(/already approved/.test(await err(`select visit_pay('${v1}', '2026-12-01', 9000, '${today}', 'bank', '', ${proof})`)), "no visit payment for a month whose payroll is approved");

// back to Regular only while it is still one unbroken stay
await db.exec(`select oncall_revert(${E1})`);   // their one visit runs past today, so they are on site
e = await one(`select engagement, project_id, (select count(*)::int from employee_visits where employee_id = ${E1}) n from employees where id = ${E1}`);
ok(e.engagement === "regular" && e.project_id === "00000000-0000-0000-0000-0000000000a1" && e.n === 0, "while it is still one unbroken stay they can go back to Regular, posted where they are");
await as("viewer"); ok((await all(`select 1 from employee_visits`)).length >= 0 && /Only Admin or Operations/.test(await err(`select visit_save(null, ${E1}, ${P}, ${day(0)})`)), "a Viewer cannot start a visit");
t.done();
