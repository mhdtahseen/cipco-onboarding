// Full and final paid on the day (2026-12-fnf-payment.sql, as updated by 2026-12-fnf-payroll.sql): what fnf_pay records in payroll, how an approved
// month picks up what waits, and voiding. Rewritten 2026-12-17 (the first version was lost).
import { payrollGuards, setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", E = "'00000000-0000-0000-0000-0000000000e1'";
const t = await setup(`create table projects (id uuid primary key); insert into projects values (${P});
create table employees (id uuid primary key, project_id uuid, left_on date); insert into employees values (${E}, ${P}, '2026-12-10');
create table letters (id uuid primary key default gen_random_uuid(), employee_id uuid, kind text, vars jsonb, exit_id uuid, created_at timestamptz default clock_timestamp());
create table employee_exits (id uuid primary key default gen_random_uuid(), employee_id uuid, project_id uuid, status text default 'open', created_at timestamptz default now());
create table employee_exit_items (id uuid primary key default gen_random_uuid(), exit_id uuid, item text, state text, done_on date, note text default '', file_path text, done_by uuid, updated_at timestamptz, unique (exit_id, item));
create table payroll_runs (id uuid primary key default gen_random_uuid(), project_id uuid, pay_month date, status text default 'draft');
create table payroll_lines (id uuid primary key default gen_random_uuid(), run_id uuid, employee_id uuid, project_id uuid, net numeric, held boolean default false, hold_reason text default '');
create table payroll_payments (id uuid primary key default gen_random_uuid(), line_id uuid, run_id uuid, employee_id uuid, project_id uuid, amount numeric, mode text, paid_on date, reference text, voided_at timestamptz, voided_by uuid, created_by uuid, created_at timestamptz default now());
create table payroll_adjustments (id uuid primary key default gen_random_uuid(), project_id uuid, employee_id uuid, pay_month date, kind text, label text, amount numeric, days numeric, reason text, voided_at timestamptz, voided_by uuid, created_by uuid);`);
const { db, ok, err, one, all, as } = t;
await db.exec(payrollGuards());
await t.run("2026-12-fnf-payment"); await t.run("2026-12-fnf-payroll");
await as("admin");
// November approved: 5000 net, 2000 already paid. December not approved yet.
const nov = (await one(`insert into payroll_runs (project_id, pay_month, status) values (${P}, '2026-11-01', 'approved') returning id`)).id;
const novL = (await one(`insert into payroll_lines (run_id, employee_id, project_id, net) values ('${nov}', ${E}, ${P}, 5000) returning id`)).id;
await db.exec(`insert into payroll_payments (line_id, amount, mode, paid_on, reference) values ('${novL}', 2000, 'bank', '2026-12-01', 'x')`);
const x = (await one(`insert into employee_exits (employee_id, project_id) values (${E}, ${P}) returning id`)).id;
const rows = [{ label: "Salary Nov", amount: 3000, tag: `due:${novL}` }, { label: "Salary Dec", amount: 4000, tag: "est:2026-12" }, { label: "Notice pay: one month's salary in lieu of notice", amount: 16900, tag: "adj" }, { label: "Less: advance outstanding", amount: -1000, tag: "advance" }, { label: "Less: company items not returned (helmet)", amount: -500, tag: "adj" }];
const lt = (await one(`insert into letters (employee_id, kind, vars, exit_id) values (${E}, 'settlement', jsonb_build_object('rows', '${JSON.stringify(rows).replace(/'/g, "''")}'::text), '${x}') returning id`)).id;

await as("staff");
ok(/Only an Admin/.test(await err(`select fnf_pay('${x}', '${lt}', current_date, 'bank', 'UTR1')`)), "Operations cannot record it");
await as("admin");
ok(/future/.test(await err(`select fnf_pay('${x}', '${lt}', (now() at time zone 'Asia/Kolkata')::date + 1, 'bank', 'UTR1')`)), "no payment date in the future");
const sid = (await one(`select fnf_pay('${x}', '${lt}', current_date, 'bank', 'UTR1', 'fnf/p/proof.png') id`)).id;
const s = await one(`select * from exit_settlements where id = '${sid}'`);
ok(Number(s.amount) === 22400, "amount = the letter's net, 22400 (" + s.amount + ")");
ok(Number((await one(`select sum(amount) s from payroll_payments where line_id = '${novL}' and voided_at is null`)).s) === 5000, "November's unpaid 3000 is paid now");
ok(Number(s.pending_amount) === 19400 && s.pending_months.length === 1, "December waits: 4000 + 16900 − 1000 − 500 = 19400 (" + s.pending_amount + ")");
const adjs = await all(`select kind, label, amount from payroll_adjustments where voided_at is null order by kind`);
ok(adjs.length === 2 && adjs[0].kind === "deduction" && adjs[0].label.startsWith("company items") && adjs[1].kind === "earning" && Number(adjs[1].amount) === 16900, "notice pay and the helmet go into December's payroll ('Less:' dropped)");
ok(/already recorded/.test(await err(`select fnf_pay('${x}', '${lt}', current_date, 'bank', 'UTR2')`)), "can't be recorded twice");

// December approved: its line is paid from what waits, up to the line's net
const dec = (await one(`insert into payroll_runs (project_id, pay_month) values (${P}, '2026-12-01') returning id`)).id;
const decL = (await one(`insert into payroll_lines (run_id, employee_id, project_id, net) values ('${dec}', ${E}, ${P}, 19400) returning id`)).id;
await db.exec(`update payroll_runs set status = 'approved' where id = '${dec}'`);
ok(Number((await one(`select sum(amount) s from payroll_payments where line_id = '${decL}' and voided_at is null`)).s) === 19400, "approving December pays its line from the F&F");
ok(Number((await one(`select allocated from exit_settlements where id = '${sid}'`)).allocated) === 19400, "and the settlement shows it matched");
ok(/approved in payroll/.test(await err(`select fnf_void('${sid}', 'wrong')`)), "can't void once December (with its notice pay) is approved");

// a second exit, voided before its month is approved: payments and adjustments are undone
const E2 = "'00000000-0000-0000-0000-0000000000e2'";
await db.exec(`insert into employees values (${E2}, ${P}, '2027-01-05')`);
const x2 = (await one(`insert into employee_exits (employee_id, project_id) values (${E2}, ${P}) returning id`)).id;
const l2 = (await one(`insert into letters (employee_id, kind, vars, exit_id) values (${E2}, 'settlement', jsonb_build_object('rows', '${JSON.stringify([{ label: "Salary Jan", amount: 3000, tag: "est:2027-01" }, { label: "Notice pay", amount: 9000, tag: "adj" }])}'::text), '${x2}') returning id`)).id;
const s2 = (await one(`select fnf_pay('${x2}', '${l2}', current_date, 'upi', 'U1') id`)).id;
ok(/reason/.test(await err(`select fnf_void('${s2}', '  ')`)), "voiding needs a reason");
await db.exec(`select fnf_void('${s2}', 'entered by mistake')`);
ok((await one(`select count(*)::int n from payroll_adjustments where employee_id = ${E2} and voided_at is null`)).n === 0, "voiding takes its notice pay out of payroll");
ok(!!(await one(`select voided_at from exit_settlements where id = '${s2}'`)).voided_at, "and the settlement is voided");
t.done();
