// Leave (2026-12-leave.sql): monthly credit with the joining / exit rules, automatic use in half-day steps, LOP when nothing is left, "LOP, keep balance",
// adjustments, the 30-day cap on 1 January, daily wage left out, a holiday half-day not using leave, and freezing with the approved payroll.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'";
const id = (n) => `'00000000-0000-0000-0000-0000000000${n}'`;
const A = id("e1"), J1 = id("e2"), J2 = id("e3"), J3 = id("e4"), X = id("e5"), D = id("e6"), Y = id("e7");
const t = await setup(`
create table projects (id uuid primary key, name text); insert into projects values (${P}, 'JSL');
create table employees (id uuid primary key, full_name text, project_id uuid, join_date date, left_on date, salary jsonb, emp_no text, week_off text);
create table salary_history (id uuid primary key default gen_random_uuid(), employee_id uuid, effective_from date, salary jsonb, created_at timestamptz default now(), superseded_at timestamptz);
create table attendance (employee_id uuid, project_id uuid, work_date date, status text, primary key (employee_id, work_date));
create table holidays (id uuid primary key default gen_random_uuid(), on_date date, name text, project_id uuid);
create function public.holiday_on(p_project uuid, p_date date) returns text language sql stable as $$ select name from holidays where on_date = p_date and (project_id is null or project_id = p_project) limit 1 $$;
create table user_projects (user_id uuid, project_id uuid);
create table payroll_runs (id uuid primary key default gen_random_uuid(), project_id uuid, pay_month date, status text default 'draft');
create table payroll_lines (id uuid primary key default gen_random_uuid(), run_id uuid, employee_id uuid, snapshot jsonb default '{}');
insert into employees values
  (${A}, 'A', ${P}, '2026-10-01', null, '{"basis":"monthly"}'),
  (${J1}, 'Joined 3 Dec', ${P}, '2026-12-03', null, '{"basis":"monthly"}'),
  (${J2}, 'Joined 12 Dec', ${P}, '2026-12-12', null, '{"basis":"monthly"}'),
  (${J3}, 'Joined 22 Dec', ${P}, '2026-12-22', null, '{"basis":"monthly"}'),
  (${X}, 'Leaves 8 Jan', ${P}, '2026-10-01', '2027-01-08', '{"basis":"monthly"}'),
  (${D}, 'Daily', ${P}, '2026-10-01', null, '{"basis":"daily"}'),
  (${Y}, 'Year end', ${P}, '2026-10-01', null, '{"basis":"monthly"}');
insert into attendance values (${A}, ${P}, '2026-12-08', 'absent'), (${A}, ${P}, '2026-12-09', 'absent'), (${A}, ${P}, '2026-12-10', 'absent'),
  (${A}, ${P}, '2027-01-05', 'half'), (${A}, ${P}, '2027-01-06', 'absent'), (${D}, ${P}, '2026-12-08', 'absent'),
  (${A}, ${P}, '2027-01-26', 'half');
insert into holidays (on_date, name) values ('2027-01-26', 'Republic Day');`);
const { db, ok, err, one, all, as } = t;
await db.exec(`create function public.can_attend(p_project uuid) returns boolean language sql stable as $$ select public.is_staff() $$;
create function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$ select null::uuid where false $$;
create function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language sql as $$ select 0 $$;`);
await t.run("2026-12-leave");
await t.run("2026-12-overtime"); await t.run("2026-12-compoff");   // the leave rules must hold with comp-off in the calculation too
await as("admin");
const bal = async (e, d) => Number((await one(`select balance from leave_balances(array[${e}]::uuid[], '${d}')`)).balance);
const day = async (e, d) => { const r = await one(`select covered, lop from leave_days(array[${e}]::uuid[], '${d}', '${d}')`); return r ? [Number(r.covered), Number(r.lop)] : [0, 0]; };

ok(await bal(A, "2026-12-01") === 1.5, "1 Dec: 1.5 credited, usable straight away");
ok(JSON.stringify(await day(A, "2026-12-08")) === "[1,0]", "8 Dec absent: L (1 day of leave)");
ok(JSON.stringify(await day(A, "2026-12-09")) === "[0.5,0.5]", "9 Dec absent: ½L + ½ LOP");
ok(JSON.stringify(await day(A, "2026-12-10")) === "[0,1]", "10 Dec absent with nothing left: LOP");
ok(await bal(A, "2026-12-31") === 0, "balance 0 at the end of December");
ok(await bal(A, "2027-01-01") === 1.5, "1 Jan: the new month's 1.5");
ok(JSON.stringify(await day(A, "2027-01-05")) === "[0.5,0]", "a half-day: the absent half is covered by 0.5");
ok(JSON.stringify(await day(A, "2027-01-26")) === "[0,0]", "a half-day worked on a holiday uses no leave");

// joining and exit months
ok(await bal(J1, "2026-12-31") === 1.5 && await bal(J2, "2026-12-31") === 1 && await bal(J3, "2026-12-31") === 0.5, "joined on the 3rd 1.5, the 12th 1, the 22nd 0.5");
ok(await bal(X, "2026-12-31") === 1.5 && await bal(X, "2027-01-08") === 2, "leaving on 8 Jan: January earns 0.5 (1.5 + 0.5 = 2)");
ok(await bal(D, "2026-12-31") === 0 && JSON.stringify(await day(D, "2026-12-08")) === "[0,0]", "daily wage: no leave, an absence is left to payroll as before");

// LOP, keep balance
await as("staff");
ok(/Only an Admin/.test(await err(`select leave_keep_set(${A}, '2027-01-06', 'unauthorised')`)), "Operations cannot keep the balance");
await as("admin");
ok(JSON.stringify(await day(A, "2027-01-06")) === "[1,0]", "6 Jan absent: L before the override");
await db.exec(`select leave_keep_set(${A}, '2027-01-06', 'unauthorised absence')`);
ok(JSON.stringify(await day(A, "2027-01-06")) === "[0,1]" && await bal(A, "2027-01-06") === 1, "after 'LOP, keep balance': LOP and the balance stays 1");
await db.exec(`select leave_keep_set(${A}, '2027-01-06', null)`);
ok(JSON.stringify(await day(A, "2027-01-06")) === "[1,0]", "undone: L again");

// adjustments and the year end
ok(/half days/.test(await err(`select leave_adjust(${Y}, '2026-12-05', 0.3, 'test')`)), "adjust only in half days");
ok(/starts on/.test(await err(`select leave_adjust(${Y}, '2026-11-05', 1, 'test')`)), "no adjustment before 1 Dec 2026");
await db.exec(`select leave_adjust(${Y}, '2026-12-05', 40, 'test of the cap')`);
ok(await bal(Y, "2026-12-31") === 41.5, "December: 1.5 + 40 = 41.5");
const lapse = await one(`select days from leave_run(${Y}, '2027-01-31') where kind = 'lapse'`);   // the ledger screen stops at today
ok(lapse && Number(lapse.days) === -11.5 && await bal(Y, "2027-01-01") === 31.5, "1 Jan: 11.5 lapse above 30, then the 1.5 for January (31.5)");

// freezing with the payroll
const run = (await one(`insert into payroll_runs (project_id, pay_month) values (${P}, '2026-12-01') returning id`)).id;
await db.exec(`insert into payroll_lines (run_id, employee_id) values ('${run}', ${A})`);
await db.exec(`update payroll_runs set status = 'approved' where id = '${run}'`);
const fr = await one(`select * from leave_months where employee_id = ${A}`);
ok(fr && Number(fr.credit) === 1.5 && Number(fr.used) === 1.5 && Number(fr.lop) === 1.5 && Number(fr.closing) === 0, "approving December freezes it: credit 1.5, used 1.5, LOP 1.5, closing 0");
await db.exec(`update attendance set status = 'present' where employee_id = ${A} and work_date = '2026-12-08'`);
ok(JSON.stringify(await day(A, "2026-12-08")) === "[1,0]" && await bal(A, "2026-12-31") === 0, "a later change to December's attendance does not move frozen leave");
ok(/approved/.test(await err(`select leave_adjust(${A}, '2026-12-20', 1, 'late')`)), "no adjustment dated in a frozen month");
await db.exec(`update payroll_runs set status = 'draft' where id = '${run}'`);
ok(!(await one(`select 1 x from leave_months where employee_id = ${A}`)) && JSON.stringify(await day(A, "2026-12-09")) === "[1,0]" && JSON.stringify(await day(A, "2026-12-10")) === "[0.5,0.5]", "reopening unfreezes: with 8 Dec now present, 9 Dec is L and 10 Dec ½L");

// who can see
await as("supervisor", "00000000-0000-0000-0000-000000000051");
ok(!(await one(`select 1 x from leave_balances(array[${A}]::uuid[], '2026-12-31')`)), "a supervisor not on the project sees nothing");
await db.exec(`insert into user_projects values ('00000000-0000-0000-0000-000000000051', ${P})`);
ok(!!(await one(`select 1 x from leave_balances(array[${A}]::uuid[], '2026-12-31')`)), "on the project: sees the balance");
// moving the start to 1 Jan 2027 (2026-12-leave-start.sql): December earns nothing and its absences are LOP; January starts from 0 + 1.5
await as("admin"); await db.exec(`delete from leave_months; delete from leave_adjustments`);
await t.run("2026-12-leave-start");
ok(await bal(A, "2026-12-31") === 0 && JSON.stringify(await day(A, "2026-12-09")) === "[0,0]", "after the move: nothing in December");
ok(await bal(A, "2027-01-01") === 1.5 && await bal(J2, "2027-01-01") === 1.5, "1 Jan 2027: everyone 1.5, December joiners included");
ok(await bal(X, "2027-01-08") === 0.5, "leaving on 8 Jan: only the exit-month 0.5");
t.done();
