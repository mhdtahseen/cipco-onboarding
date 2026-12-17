// Overtime (2026-12-overtime.sql) and comp-off (2026-12-compoff.sql), on top of leave (2026-12-leave.sql, 2026-12-leave-start.sql):
// weekly offs worked and the Admin's decision, extended hours (declare, approve, who gets it), comp-off earned, used before leave, lapsing, and frozen.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'";
const id = (n) => `'00000000-0000-0000-0000-0000000000${n}'`;
const A = id("e1"), B = id("e2"), D = id("e3"), D2 = id("e4"), E = id("e5");
const SE = "00000000-0000-0000-0000-000000000061", SUP = "00000000-0000-0000-0000-000000000062", SE2 = "00000000-0000-0000-0000-000000000063";
const t = await setup(`
create table projects (id uuid primary key, name text); insert into projects values (${P}, 'JSL');
create table employees (id uuid primary key, full_name text, emp_no text, project_id uuid, join_date date, left_on date, week_off text, salary jsonb);
create table salary_history (id uuid primary key default gen_random_uuid(), employee_id uuid, effective_from date, salary jsonb, created_at timestamptz default now(), superseded_at timestamptz);
create table attendance (employee_id uuid, project_id uuid, work_date date, status text, primary key (employee_id, work_date));
create table holidays (id uuid primary key default gen_random_uuid(), on_date date, name text, project_id uuid);
create function public.holiday_on(p_project uuid, p_date date) returns text language sql stable as $$ select name from holidays where on_date = p_date limit 1 $$;
create table user_projects (user_id uuid, project_id uuid); create table user_roles (user_id uuid, role text);
insert into user_projects values ('${SE}', ${P}), ('${SUP}', ${P}); insert into user_roles values ('${SE}', 'site_engineer'), ('${SUP}', 'supervisor'), ('${SE2}', 'site_engineer');
create function public.can_attend(p_project uuid) returns boolean language sql stable as $$ select public.is_staff() or (public.app_role() in ('supervisor','site_engineer') and exists (select 1 from user_projects up where up.user_id = auth.uid() and up.project_id = p_project)) $$;
create table payroll_runs (id uuid primary key default gen_random_uuid(), project_id uuid, pay_month date, status text default 'draft');
create table payroll_lines (id uuid primary key default gen_random_uuid(), run_id uuid, employee_id uuid, snapshot jsonb default '{}');
create table sent (users uuid[], title text);
create function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid where p_who = 'admins' $$;
create function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language sql as $$ insert into sent values (p_users, p_title); select 1 $$;
insert into employees values
  (${A}, 'A salaried', 'E1', ${P}, '2026-10-01', null, 'Sunday', '{"basis":"monthly"}'),
  (${B}, 'B salaried', 'E2', ${P}, '2026-10-01', null, 'Sunday', '{"basis":"monthly"}'),
  (${D}, 'D daily', 'E3', ${P}, '2026-10-01', null, 'Sunday', '{"basis":"daily","amount":800}'),
  (${D2}, 'D2 daily', 'E4', ${P}, '2026-10-01', null, 'Sunday', '{"basis":"daily","amount":800}'),
  (${E}, 'E salaried', 'E5', ${P}, '2026-10-01', null, 'Sunday', '{"basis":"monthly"}');
-- Sun 13 Dec 2026 worked by A; Thu 17 Dec: A present, B present, D half-day, E absent
insert into attendance values (${A}, ${P}, '2026-12-13', 'present'), (${A}, ${P}, '2026-12-17', 'present'), (${B}, ${P}, '2026-12-17', 'present'), (${D}, ${P}, '2026-12-17', 'half'), (${E}, ${P}, '2026-12-17', 'absent');`);
const { db, ok, err, one, all, as } = t;
for (const m of ["2026-12-leave", "2026-12-leave-start", "2026-12-overtime", "2026-12-compoff"]) await t.run(m);

// ---------- step 1: weekly offs worked ----------
await as("admin");
const offs = await all(`select * from offday_list(${P}, '2026-12-01', '2026-12-31')`);
ok(offs.length === 1 && offs[0].full_name === "A salaried" && offs[0].decision === null && offs[0].compoff_allowed === false, "Sun 13 Dec worked by A: listed, undecided, comp-off not allowed yet (starts 1 Jan 2027)");
await as("staff");
ok(/Only an Admin/.test(await err(`select offday_decide(${A}, '2026-12-13', 'ot')`)), "Operations cannot decide");
await as("admin");
ok(/Comp-off starts on 01 Jan 2027/.test(await err(`select offday_decide(${A}, '2026-12-13', 'compoff')`)), "comp-off refused in December");
ok(/not their weekly off/.test(await err(`select offday_decide(${A}, '2026-12-17', 'ot')`)), "only a weekly off can be decided");
await db.exec(`select offday_decide(${A}, '2026-12-13', 'ot')`);
ok((await one(`select decision from offday_list(${P}, '2026-12-01', '2026-12-31')`)).decision === "ot", "A: OT for 13 Dec");
await db.exec(`select ot_policy_set(true, 2, 30, 8, null, null, null, null)`);
ok(Number((await one(`select day_divisor from ot_policy`)).day_divisor) === 30, "settings saved");
await as("staff");
ok(/Only an Admin/.test(await err(`select ot_policy_set(true, 3, 30, 8, null, null, null, null)`)), "only an Admin changes the settings");

// ---------- step 2: extended hours ----------
await as("site_engineer", SE2);
ok(/not assigned/.test(await err(`select ot_declare(${P}, '2026-12-17', 3, 'deadline')`)), "a Site Engineer on another project cannot declare");
await as("supervisor", SUP);
ok(/Site Engineer or an Admin/.test(await err(`select ot_declare(${P}, '2026-12-17', 3, 'deadline')`)), "a Supervisor cannot declare");
await as("site_engineer", SE);
ok(/0.5 to 3/.test(await err(`select ot_declare(${P}, '2026-12-17', 4, 'deadline')`)), "more than 3 hours refused");
const dcl = (await one(`select ot_declare(${P}, '2026-12-17', 3, 'pipe erection deadline') id`)).id;
ok((await one(`select status from ot_declarations where id = '${dcl}'`)).status === "pending" && (await all(`select * from sent`)).length === 1, "a Site Engineer's declaration waits, and the Admin is told");
let h = await all(`select employee_id::text e, hours, status from ot_hours(array[${A},${B},${D},${E}]::uuid[], '2026-12-17', '2026-12-17') order by 1`);
ok(h.length === 2 && h.every((x) => x.status === "pending"), "only the people marked present get it (not the half-day, not the absent)");
await as("supervisor", SUP);
await db.exec(`select ot_remove_person('${dcl}', ${B}, true)`);
ok((await all(`select 1 from ot_hours(array[${B}]::uuid[], '2026-12-17', '2026-12-17')`)).length === 0, "the Supervisor takes B off (left on time)");
ok(/Site Engineer or an Admin can put/.test(await err(`select ot_remove_person('${dcl}', ${B}, false)`)), "only a Site Engineer or an Admin puts someone back");
ok(/Only an Admin can approve/.test(await err(`select ot_decide('${dcl}', true)`)), "a Supervisor cannot approve");
await as("admin");
await db.exec(`select ot_decide('${dcl}', true)`);
h = await all(`select employee_id::text e, hours, status from ot_hours(array[${A},${B}]::uuid[], '2026-12-17', '2026-12-17')`);
ok(h.length === 1 && h[0].e.endsWith("e1") && Number(h[0].hours) === 3 && h[0].status === "approved", "approved: A gets +3 h");
const d2 = (await one(`select ot_declare(${P}, '2026-12-17', 1, 'second shift', array[${A}]::uuid[]) id`)).id;
ok((await one(`select status from ot_declarations where id = '${d2}'`)).status === "approved", "an Admin's own declaration is approved at once");
await db.exec(`insert into payroll_runs (project_id, pay_month, status) values (${P}, '2026-12-01', 'approved')`);
ok(/approved/.test(await err(`select ot_cancel('${d2}')`)) && /approved/.test(await err(`select offday_decide(${A}, '2026-12-13', 'none')`)), "an approved month is not changed");
await db.exec(`delete from payroll_runs`);

// ---------- step 3: comp-off (from 1 Jan 2027) ----------
// A works Sun 3 Jan, is absent Tue 5 and Wed 6; D2 (daily) works Sun 3 Jan, absent Thu 7; D (daily) works Sun 3 Jan and is next absent 10 Feb
await db.exec(`insert into attendance values (${A}, ${P}, '2027-01-03', 'present'), (${A}, ${P}, '2027-01-05', 'absent'), (${A}, ${P}, '2027-01-06', 'absent'),
  (${D2}, ${P}, '2027-01-03', 'present'), (${D2}, ${P}, '2027-01-07', 'absent'), (${D}, ${P}, '2027-01-03', 'present'), (${D}, ${P}, '2027-02-10', 'absent'),
  (${E}, ${P}, '2027-01-31', 'present'), (${E}, ${P}, '2027-02-02', 'absent')`);
for (const x of [A, D2, D, E]) await db.exec(`select offday_decide(${x}, '${x === E ? "2027-01-31" : "2027-01-03"}', 'compoff')`);
const days = async (e, from, to) => (await all(`select on_date::text d, covered::float c, co::float co, lop::float l from leave_days(array[${e}]::uuid[], '${from}', '${to}') order by 1`));
let a = await days(A, "2027-01-01", "2027-01-31");
ok(a[0].d === "2027-01-05" && a[0].co === 1 && a[0].c === 1, "A absent 5 Jan: comp-off used first");
ok(a[1].d === "2027-01-06" && a[1].co === 0 && a[1].c === 1, "A absent 6 Jan: then leave");
const ab = await one(`select balance::float b, co_balance::float co from leave_balances(array[${A}]::uuid[], '2027-01-31')`);
ok(ab.b === 0.5 && ab.co === 0, `A at the end of January: leave 0.5, comp-off 0 (${ab.b}, ${ab.co})`);
const d2d = await days(D2, "2027-01-07", "2027-01-07");
ok(d2d.length === 1 && d2d[0].co === 1, "daily wage D2: comp-off pays the absence of 7 Jan");
const dd = await all(`select kind, on_date::text d from leave_run(${D}, '2027-02-28') where kind like 'co_%' order by on_date`);
ok(dd.length === 2 && dd[1].kind === "co_lapse" && dd[1].d === "2027-02-03", "daily wage D: comp-off of 3 Jan not used by 2 Feb lapses (3 Feb)");
ok((await days(D, "2027-02-10", "2027-02-10")).length === 0, "and the 10 Feb absence is unpaid as before");
// freeze January with E's comp-off of 31 Jan unused, then use it in February
const run = (await one(`insert into payroll_runs (project_id, pay_month) values (${P}, '2027-01-01') returning id`)).id;
await db.exec(`insert into payroll_lines (run_id, employee_id) values ('${run}', ${E})`);
await db.exec(`update payroll_runs set status = 'approved' where id = '${run}'`);
const fz = await one(`select co_earned::float ce, co from leave_months where employee_id = ${E} and month = '2027-01-01'`);
ok(fz && fz.ce === 1 && fz.co.length === 1, "January frozen with E's comp-off still to use");
const ed = await days(E, "2027-02-02", "2027-02-02");
ok(ed.length === 1 && ed[0].co === 1, "E absent 2 Feb: the frozen comp-off is used");
ok(Number((await one(`select co_balance from leave_balances(array[${E}]::uuid[], '2027-01-31')`)).co_balance) === 1, "E's comp-off balance at the end of January: 1");
await as("staff");
ok(/Only an Admin/.test(await err(`select offday_decide(${B}, '2027-01-03', 'compoff')`)), "only an Admin grants comp-off");
t.done();
