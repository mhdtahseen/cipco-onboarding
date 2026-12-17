// PPE register (2026-12-ppe.sql) on the Inventory register (2026-11-tools-register.sql, 2026-11-tools-from-bills.sql): the catalogue, who may hand out
// per project, stock from bills with its cost, issuing (exchange, sizes, stock never below zero), what a person holds, returns, losses and recovery,
// requests filled by bills, the alerts, and the gloves case (100 pairs, a team of 10).
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'";
const id = (n) => `'00000000-0000-0000-0000-0000000000${n}'`;
const SE = "00000000-0000-0000-0000-000000000061", SUP = "00000000-0000-0000-0000-000000000062", SE2 = "00000000-0000-0000-0000-000000000063", KEEP = "00000000-0000-0000-0000-000000000064";
const team = Array.from({ length: 10 }, (_, i) => id(`c${i}`));
const t = await setup(`
create table projects (id uuid primary key, name text, status text default 'active'); insert into projects (id, name) values (${P}, 'JSL'), (${Q}, 'MAN');
create table employees (id uuid primary key, full_name text, project_id uuid, stage text default 'onboarded', left_on date, designation text);
create table employee_projects (employee_id uuid, project_id uuid, gate_pass boolean);
create table user_projects (user_id uuid, project_id uuid); create table user_roles (user_id uuid, role text);
insert into user_projects values ('${SE}', ${P}), ('${SUP}', ${P}), ('${SE2}', ${Q}), ('${KEEP}', ${P});
create function public.can_attend(p uuid) returns boolean language sql stable as $$ select public.is_staff() or exists (select 1 from user_projects where user_id = auth.uid() and project_id = p) $$;
create function public.user_label(u uuid) returns text language sql as $$ select 'Tester' $$;
create table sent (title text, body text);
create function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
create function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language sql as $$ insert into sent values (p_title, p_body); select 1 $$;
create table inventory_bills (id uuid primary key default gen_random_uuid(), project_id uuid, status text default 'recorded', voided_at timestamptz, kind text default 'material', bill_no text default 'B1', vendor_name text default 'Safe Co', bill_date date default '2026-12-01');
create table inventory_bill_items (id uuid primary key default gen_random_uuid(), bill_id uuid, line_no int default 1, name text, qty numeric, unit text default 'Pair', rate numeric, gst_pct numeric default 18);
create table payroll_adjustments (id uuid primary key default gen_random_uuid(), project_id uuid, employee_id uuid, pay_month date, kind text, label text, amount numeric, days numeric, reason text, voided_at timestamptz, voided_by uuid, created_by uuid);
create table role_permissions (role text, module text, level text, updated_at timestamptz default now(), updated_by uuid, primary key (role, module)); insert into role_permissions values ('staff', 'employees', 'full');
create table purchase_vendors (id uuid primary key default gen_random_uuid(), name text); insert into purchase_vendors (name) values ('Safe Co');
insert into employees (id, full_name, project_id, designation) values (${id("e1")}, 'Welder One', ${P}, 'Welder'), (${id("e2")}, 'Rigger Two', ${P}, 'Rigger'), (${id("e3")}, 'Helper MAN', ${Q}, 'Helper');
insert into employees (id, full_name, project_id, designation) select x::uuid, 'Team ' || i, ${P}, 'Helper' from unnest(array[${team.join(",")}]::text[]) with ordinality as t(x, i);`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-11-tools-register"); await db.exec(`create table if not exists public.tool_item_aliases (alias text primary key, tool_item_id uuid, uses int default 1, updated_at timestamptz default now())`);
await db.exec(`insert into tool_items (category, name, spec, unit, kind) values ('Safety', 'Safety harness', 'full body', 'Nos', 'tool')`);
await t.run("2026-11-tools-from-bills"); await t.run("2026-12-ppe");
const item = async (label) => (await one(`select item_id from ppe_items where label = '${label}'`)).item_id;
const G = await item("Gloves (cotton, gel-coated)"), H = await item("Safety helmet"), S = await item("Safety shoes"), HN = await item("Safety harness"), M = await item("Welding mask");
ok((await one(`select count(*)::int n from ppe_items`)).n === 9, "nine PPE items");
ok((await one(`select spec from tool_items where id = '${HN}'`)).spec === "full body", "the existing Safety harness in Inventory is used, not a copy");
ok((await one(`select count(*)::int n from role_permissions where module = 'ppe'`)).n === 4, "the PPE page is added to the permissions matrix");

// who may hand out
await as("site_engineer", SE); ok((await one(`select ppe_can_issue(${P}) x`)).x === true, "a Site Engineer of the project can, by default");
await as("site_engineer", SE2); ok((await one(`select ppe_can_issue(${P}) x`)).x === false, "a Site Engineer of another project cannot");
await as("supervisor", SUP); ok((await one(`select ppe_can_issue(${P}) x`)).x === false, "a Supervisor cannot, by default");
await as("staff"); ok(/Only an Admin/.test(await err(`select ppe_site_set(${P}, false, true, array['${KEEP}']::uuid[])`)), "only an Admin chooses");
await as("admin"); await db.exec(`select ppe_site_set(${P}, false, true, array['${KEEP}']::uuid[])`);
await as("supervisor", SUP); ok((await one(`select ppe_can_issue(${P}) x`)).x === true, "after the Admin's choice: Supervisors can");
await as("site_engineer", SE); ok((await one(`select ppe_can_issue(${P}) x`)).x === false, "and Site Engineers no longer");
await as("viewer", KEEP); ok((await one(`select ppe_can_issue(${P}) x`)).x === true, "a named storekeeper can, whatever their role");

// stock from a bill, with its cost
await as("admin");
ok(/Not enough/.test(await err(`select ppe_issue(${P}, ${id("e1")}, '[{"item_id":"${H}","qty":1,"reason":"kit"}]')`)), "nothing in stock: refused");
const bill = (await one(`insert into inventory_bills (project_id) values (${P}) returning id`)).id;
const bl = (await one(`insert into inventory_bill_items (bill_id, name, qty, rate) values ('${bill}', 'HAND GLOVES', 100, 25) returning id`)).id;
const bh = (await one(`insert into inventory_bill_items (bill_id, line_no, name, qty, unit, rate) values ('${bill}', 2, 'SAFETY HELMET', 10, 'Pcs', 200) returning id`)).id;
await db.exec(`select tool_receive_from_bill('${bill}', '[{"bill_item_id":"${bl}","qty":100,"tool_item_id":"${G}"},{"bill_item_id":"${bh}","qty":10,"tool_item_id":"${H}"}]')`);
ok(Number((await one(`select ppe_unit_cost('${G}', ${P}) c`)).c) === 29.5, "glove cost per pair = ₹25 + 18% GST = ₹29.50");
await db.exec(`insert into tool_moves (item_id, project_id, kind, d_ok, note) values ('${S}', ${P}, 'opening', 5, 'x'), ('${M}', ${P}, 'opening', 2, 'x'), ('${HN}', ${P}, 'opening', 2, 'x')`);

// issuing
ok(/size/.test(await err(`select ppe_issue(${P}, ${id("e1")}, '[{"item_id":"${S}","qty":1,"reason":"kit"}]')`)), "shoes need a size");
ok(/not on this project/.test(await err(`select ppe_issue(${P}, ${id("e3")}, '[{"item_id":"${H}","qty":1,"reason":"kit"}]')`)), "only people on the project");
await db.exec(`select ppe_issue(${P}, ${id("e1")}, '[{"item_id":"${H}","qty":1,"reason":"kit"},{"item_id":"${S}","qty":1,"size":"8","reason":"kit"},{"item_id":"${M}","qty":1,"reason":"kit"},{"item_id":"${G}","qty":2,"reason":"kit"}]', '2026-12-01')`);
ok(Number((await one(`select ok from tool_balance('${G}', ${P})`)).ok) === 98, "stock goes down: 98 pairs left");
ok(Number((await one(`select unit_cost from ppe_issues where item_id = '${H}'`)).unit_cost) === 236, "the helmet carries its cost (₹200 + GST)");
ok(/old/.test(await err(`select ppe_issue(${P}, ${id("e1")}, '[{"item_id":"${H}","qty":1,"reason":"worn"}]')`)), "an exchange item replaced: say whether the old one came back");
await db.exec(`select ppe_issue(${P}, ${id("e1")}, '[{"item_id":"${H}","qty":1,"reason":"damaged","old_returned":true}]', '2026-12-05')`);
ok((await all(`select * from sent where title like 'PPE reissued early%'`)).length === 1, "a helmet replaced after 4 days (norm 365): the Admins are told");
let held = await all(`select label from ppe_held(${id("e1")}) order by label`);
ok(held.filter((x) => x.label === "Safety helmet").length === 1, "they hold one helmet (the new one), not two");

// returns, losses, recovery
const mask = (await one(`select id from ppe_issues where item_id = '${M}'`)).id;
await as("supervisor", SUP); await db.exec(`select ppe_return('${mask}', 'ok', '2026-12-20')`);
ok(Number((await one(`select ok from tool_balance('${M}', ${P})`)).ok) === 2, "the welding mask came back: stock 2 again");
await db.exec(`select ppe_return('${mask}', null)`); ok(Number((await one(`select ok from tool_balance('${M}', ${P})`)).ok) === 1, "undo the return");
await db.exec(`select ppe_mark_lost('${mask}', 'left without returning it')`);
ok(/Only an Admin/.test(await err(`select ppe_recover('${mask}', 500)`)), "only an Admin recovers a cost");
await as("admin"); await db.exec(`select ppe_recover('${mask}', 500, 'notice given')`);
const adj = await one(`select kind, label, amount from payroll_adjustments`);
ok(adj.kind === "deduction" && adj.label === "PPE recovery: Welding mask (lost)" && Number(adj.amount) === 500, "a payroll deduction: PPE recovery: Welding mask (lost) ₹500");
ok(/recovered/.test(await err(`select ppe_issue_void('${mask}', 'x')`)), "a recovered issue cannot be voided before the recovery is undone");
await db.exec(`select ppe_recover('${mask}', null)`); ok(!!(await one(`select voided_at from payroll_adjustments`)).voided_at, "undo the recovery: the deduction is voided");

// requests filled by a bill
await as("supervisor", SUP);
const rq = (await one(`select ppe_request_raise(${P}, '[{"item_id":"${G}","qty":60}]', 'gloves running low') id`)).id;
ok((await all(`select * from sent where title like 'PPE request%'`)).length === 1, "a site request tells the Admins");
ok(/Only an Admin can approve/.test(await err(`select ppe_request_decide('${rq}', true)`)), "the site cannot approve");
await as("admin");
const ln = (await one(`select id from ppe_request_lines where request_id = '${rq}'`)).id;
await db.exec(`select ppe_request_decide('${rq}', true, '{"${ln}": 50}')`);
await db.exec(`select ppe_request_order('${rq}', null, 'Safe Co', '2026-12-28')`);
const b2 = (await one(`insert into inventory_bills (project_id, bill_no) values (${P}, 'B2') returning id`)).id;
const b2l = (await one(`insert into inventory_bill_items (bill_id, name, qty, rate) values ('${b2}', 'COTTON GLOVES', 30, 25) returning id`)).id;
await db.exec(`select tool_receive_from_bill('${b2}', '[{"bill_item_id":"${b2l}","qty":30,"tool_item_id":"${G}"}]')`);
let rl = await one(`select qty_approved, qty_received from ppe_request_list(${P}) where id = '${rq}'`);
ok(Number(rl.qty_approved) === 50 && Number(rl.qty_received) === 30, "trimmed to 50, a bill of 30 received: 30 of 50");
await db.exec(`update inventory_bills set voided_at = now() where id = '${b2}'`);
rl = await one(`select qty_received from ppe_request_list(${P}) where id = '${rq}'`);
ok(Number(rl.qty_received) === 0, "the bill voided: it no longer counts against the request");

// the gloves case: 98 pairs left, a team of 10, each takes a pair every day for 8 days, never returning the old pair
for (let d = 10; d <= 17; d++) for (const e of team) await db.exec(`select ppe_issue(${P}, ${e}, '[{"item_id":"${G}","qty":1,"reason":"${d === 10 ? "kit" : "worn"}","old_returned":false}]', '2026-12-${d}')`);
ok(Number((await one(`select ok from tool_balance('${G}', ${P})`)).ok) === 18, "80 pairs to 10 people in 8 days: 18 left");
ok((await all(`select * from sent where title like 'PPE reissued early: Gloves%'`)).length === 70, "every daily reissue (norm 7 days) told the Admins: 70");
ok((await all(`select * from sent where title like 'PPE above the norm: Gloves%'`)).length === 10, "each person went above the monthly norm (5 a month) by day 7: told once each");
ok((await all(`select * from sent where title like 'PPE running low: Gloves%'`)).length >= 1, "stock below 2 weeks at this rate (about 1 week left): told");
ok((await one(`select count(*)::int n from ppe_issues where reason = 'lost' and item_id = '${G}' and old_returned = false`)).n === 70, "every old pair not returned is recorded as lost against that person");
const st = await one(`select * from ppe_stock(${P}) where item_id = '${G}'`);
ok(Number(st.received) === 100 && Number(st.issued) === 82 && Number(st.ok) === 18, "stock reconciles: received 100, given 82, in stock 18");
t.done();
