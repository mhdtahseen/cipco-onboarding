// Hired machines (2026-12-machines-*.sql): hires and swaps, documents for outside vendors (warning, Admin override, reminders), the hour meter,
// diesel bought at a pump (approval posts expenses), and operators we pay, house or feed (their own attendance, never the payroll one).
import { setup, functionFrom } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'";
const PATEL = "'00000000-0000-0000-0000-0000000000b1'", OUT = "'00000000-0000-0000-0000-0000000000b2'", HYDRA = "'00000000-0000-0000-0000-0000000000c1'";
const ENG = "00000000-0000-0000-0000-000000000051", SUP = "00000000-0000-0000-0000-000000000052", OPS = "00000000-0000-0000-0000-000000000053", ADM = "00000000-0000-0000-0000-000000000001";
const t = await setup(`
create table projects (id uuid primary key, name text, status text default 'active'); insert into projects values (${P}, 'JSL', 'active'), (${Q}, 'MAN', 'active');
create table user_roles (user_id uuid, role text); create table user_projects (user_id uuid, project_id uuid);
insert into user_roles values ('${ENG}', 'site_engineer'), ('${SUP}', 'supervisor'), ('${OPS}', 'staff'), ('${ADM}', 'admin');
insert into user_projects values ('${ENG}', ${P}), ('${SUP}', ${P});
create function public.can_attend(p uuid) returns boolean language sql as $$ select public.is_staff() or (public.app_role() in ('supervisor','site_engineer') and exists (select 1 from user_projects where user_id = auth.uid() and project_id = p)) $$;
create table gas_vendors (id uuid primary key default gen_random_uuid(), name text, kind text default 'gas', active boolean default true);
insert into gas_vendors (id, name, kind) values (${PATEL}, 'Patel Cranes', 'equipment'), (${OUT}, 'Bhuj Lifters', 'equipment');
create table gas_project_vendors (project_id uuid references projects(id), vendor_id uuid references gas_vendors(id), primary key (project_id, vendor_id));
insert into gas_project_vendors values (${P}, ${PATEL});
create table equipment_items (id uuid primary key default gen_random_uuid(), vendor_id uuid not null references gas_vendors(id), name text not null, type text not null default 'crane' check (type in ('crane','manlift','truck','other')), identifier text not null default '', active boolean not null default true, created_at timestamptz default now());
insert into equipment_items (id, vendor_id, name) values (${HYDRA}, ${PATEL}, 'Hydra');
create table site_bills (id uuid primary key default gen_random_uuid(), status text, voided_at timestamptz);
create table equipment_logs (id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id), item_id uuid not null references equipment_items(id), vendor_id uuid not null references gas_vendors(id),
  work_date date not null, start_at timestamptz not null, end_at timestamptz, breakdown boolean not null default false, note text not null default '', entered_by uuid default auth.uid(), entered_role text,
  verified_by uuid, verified_at timestamptz, created_at timestamptz not null default now(), voided_at timestamptz, site_bill_id uuid references site_bills(id), check (end_at is null or end_at > start_at));
insert into equipment_logs (project_id, item_id, vendor_id, work_date, start_at, end_at) values (${P}, ${HYDRA}, ${PATEL}, '2026-11-03', '2026-11-03 04:00+00', '2026-11-03 06:00+00');
create table accommodation_rooms (id uuid primary key default gen_random_uuid(), project_id uuid, name text);
insert into accommodation_rooms (id, project_id, name) values ('00000000-0000-0000-0000-0000000000e1', ${P}, 'Room 1'), ('00000000-0000-0000-0000-0000000000e2', ${Q}, 'MAN room');
create table food_vendors (id uuid primary key default gen_random_uuid(), name text); insert into food_vendors (id, name) values ('00000000-0000-0000-0000-0000000000f1', 'Mess');
create table expense_categories (id uuid primary key default gen_random_uuid(), name text, sort_order int default 100);
create table project_expenses (id uuid primary key default gen_random_uuid(), project_id uuid, category_id uuid, expense_date date, amount numeric check (amount > 0), description text, source text, source_id uuid, created_by uuid, bill_path text);
create table sent (users uuid[], category text, title text, body text, project uuid, urgent boolean);
create function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$ select user_id from user_roles where p_who = 'admins' and role = 'admin' $$;
create function public.notif_union(a uuid[], b uuid[]) returns uuid[] language sql as $$ select array(select distinct x from unnest(coalesce(a, '{}') || coalesce(b, '{}')) x where x is not null) $$;
create function public.notif_proj(p uuid) returns text language sql as $$ select name from projects where id = p $$;
create function public.project_site_engineers(p uuid) returns uuid[] language sql as $$ select array(select ur.user_id from user_roles ur join user_projects up on up.user_id = ur.user_id where ur.role = 'site_engineer' and up.project_id = p) $$;
create function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language sql as $$
  insert into sent values (p_users, p_category, p_title, p_body, p_project, p_urgent); select 1 $$;
grant usage on schema public to authenticated; grant usage on schema auth to authenticated; grant all on all tables in schema public to authenticated;
alter default privileges in schema public grant all on tables to authenticated;`);
const { db, ok, err, one, all, as } = t;
await db.exec(functionFrom("2026-11-consumables", "equipment_log_guard"));
await db.exec(functionFrom("2026-11-equipment-claims", "equipment_log_claim_guard"));
await db.exec(`alter table equipment_logs enable row level security; create policy "r" on equipment_logs for select to authenticated using (public.can_attend(project_id)); create policy "i" on equipment_logs for insert to authenticated with check (public.can_attend(project_id)); create policy "u" on equipment_logs for update to authenticated using (public.can_attend(project_id));
  alter table equipment_items enable row level security; create policy "equipment_items read" on equipment_items for select to authenticated using (true); create policy "equipment_items write" on equipment_items for all to authenticated using (public.is_staff()) with check (public.is_staff());
  alter table gas_project_vendors enable row level security; create policy "r" on gas_project_vendors for select to authenticated using (public.can_attend(project_id)); create policy "w" on gas_project_vendors for all to authenticated using (public.is_staff()) with check (public.is_staff());`);
await t.run("2026-12-machines-hire"); await t.run("2026-12-machines-monthly"); await t.run("2026-12-machines-diesel"); await t.run("2026-12-machines-operators");
await db.exec(`grant all on all tables in schema public to authenticated`);
const today = (await one(`select (now() at time zone 'Asia/Kolkata')::date::text d`)).d;
const minus = async (n) => (await one(`select ((now() at time zone 'Asia/Kolkata')::date - ${n})::text d`)).d;

// ---------- existing data ----------
let h = await one(`select * from equipment_hires where project_id = ${P}`);
ok(h && h.basis === "on_call" && String(h.on_hire.toISOString?.() ?? h.on_hire).includes("2026-11-0"), "Patel's Hydra became an on-call hire from its first log");
ok((await one(`select count(*)::int n from equipment_logs where hire_id is null`)).n === 0, "the old log is tied to that hire");
ok((await one(`select count(*)::int n from equipment_hires`)).n === 1, "running the migration again does not add another hire");
const PH = `'${h.id}'`;

// ---------- an inside on-call machine: logs as before, no documents asked ----------
await db.exec(`set role authenticated`);
await as("supervisor", SUP);
let r = await one(`insert into equipment_logs (project_id, item_id, start_at) values (${P}, ${HYDRA}, now() - interval '1 hour') returning hire_id, docs_warning, vendor_id`);
ok(r.hire_id === h.id && r.docs_warning === null, "an inside machine starts with no document warning");
await db.exec(`update equipment_logs set end_at = now(), hmr_end = 10 where end_at is null`);
await as("site_engineer", ENG); await db.exec(`update equipment_logs set hmr_start = 5 where hmr_end = 10`); await as("supervisor", "00000000-0000-0000-0000-000000000059");
await db.exec(`reset role; insert into user_roles values ('00000000-0000-0000-0000-000000000059', 'supervisor'); insert into user_projects values ('00000000-0000-0000-0000-000000000059', ${P}); set role authenticated`);
ok(/correct their own meter reading/.test(await err(`update equipment_logs set hmr_end = 12 where hmr_end = 10`)), "another Supervisor cannot change a meter reading afterwards");
await as("staff", OPS);
{ const m = await err(`insert into equipment_logs (project_id, item_id, start_at) values (${Q}, ${HYDRA}, now())`); ok(/not on a hire|not set up for this project/.test(m), "a machine on no hire on that project cannot be logged"); }
await as("supervisor", SUP);
ok(/Only Operations or the Admin/.test(await err(`insert into equipment_hires (project_id, vendor_id, on_hire) values (${P}, ${OUT}, current_date)`)), "a Supervisor cannot open a hire");

// ---------- an outside monthly hire ----------
await as("staff", OPS);
const H = `'${(await one(`insert into equipment_hires (project_id, vendor_id, basis, title, on_hire) values (${P}, ${OUT}, 'monthly', 'Farana for rack', '${await minus(10)}') returning id`)).id}'`;
ok((await one(`select count(*)::int n from gas_project_vendors where project_id = ${P} and vendor_id = ${OUT}`)).n === 1, "opening a hire links the vendor to the project");
await db.exec(`update gas_project_vendors set outside = true where project_id = ${P} and vendor_id = ${OUT}`);
await as("site_engineer", ENG);
const F1 = (await one(`insert into equipment_items (vendor_id, name, type, identifier) values (${OUT}, 'Farana 14T', 'farana', 'GJ12AB1234') returning id`)).id;
await db.exec(`insert into equipment_hire_units (hire_id, item_id, from_date) values (${H}, '${F1}', '${await minus(10)}')`);
ok(/another vendor/.test(await err(`insert into equipment_hire_units (hire_id, item_id, from_date) values (${PH}, '${F1}', '${await minus(5)}')`)), "a machine can only go on its own vendor's hire");
ok(/within the hire/.test(await err(`insert into equipment_hire_units (hire_id, item_id, from_date) values (${H}, '${F1}', '${await minus(30)}')`)), "a machine cannot arrive before the hire starts");
let issues = (await one(`select machine_doc_issues(${P}, '${F1}', current_date) x`)).x;
ok(issues.includes("RC missing") && issues.includes("PUC missing") && issues.includes("No operator recorded"), `outside: every document is asked for (${issues.join(", ")})`);

const OP1 = (await one(`insert into equipment_operators (vendor_id, name, licence_no, aadhaar_last4) values (${OUT}, 'Ramesh', 'GJ12 2019', '4821') returning id`)).id;
ok(/aadhaar_last4/.test(await err(`insert into equipment_operators (vendor_id, name, aadhaar_last4) values (${OUT}, 'X', '123456789012')`)), "only the last 4 Aadhaar digits are kept");
const ST1 = (await one(`insert into equipment_operator_stints (hire_id, operator_id, item_id, from_date, food, room_id) values (${H}, '${OP1}', '${F1}', '${await minus(10)}', true, '00000000-0000-0000-0000-0000000000e1') returning id`)).id;
ok(/not at this project/.test(await err(`update equipment_operator_stints set room_id = '00000000-0000-0000-0000-0000000000e2' where id = '${ST1}'`)), "the room must be at the hire's project");
const doc = (owner, k, valid) => `insert into equipment_docs (${owner.startsWith("op") ? "operator_id" : "item_id"}, kind, valid_until, file_path) values ('${owner.replace(/^op:/, "")}', '${k}', ${valid ? `'${valid}'` : "null"}, 'machines/' || ${P} || '/${k}.pdf')`;
ok(/equipment_docs_valid/.test(await err(doc(F1, "insurance", null))), "insurance needs its valid-until date");
ok(/equipment_docs_kind/.test(await err(doc(F1, "licence", "2030-01-01"))), "a machine has no licence");
await db.exec([doc(F1, "rc"), doc(F1, "insurance", await minus(1)), doc(F1, "form10", "2030-01-01"), doc(F1, "puc", "2030-01-01"), doc("op:" + OP1, "licence", "2030-01-01")].join(";"));
issues = (await one(`select machine_doc_issues(${P}, '${F1}', current_date) x`)).x;
ok(issues.length === 2 && /^Insurance expired/.test(issues[0]) && issues[1] === "Ramesh: aadhaar missing", `expired and missing are both caught (${issues.join(", ")})`);
await db.exec(doc(F1, "insurance", "2030-01-01"));
ok((await one(`select count(*)::int n from equipment_docs where item_id = '${F1}' and kind = 'insurance' and archived_at is not null`)).n === 1, "a new copy archives the old one (kept)");

// starting it now: the site can, with a warning, and the Admin is told
await as("supervisor", SUP);
r = await one(`insert into equipment_logs (project_id, item_id, start_at, hmr_start) values (${P}, '${F1}', now() - interval '2 hours', 1200.5) returning docs_warning, hire_id`);
ok(r.docs_warning === "Ramesh: aadhaar missing" && `'${r.hire_id}'` === H, "a Supervisor can still start it; the log keeps what was missing");
const note = await one(`select * from sent where title like '%started without all documents'`);
ok(note && note.users.includes(ADM) && note.urgent, "the Admin is told at once");
await db.exec(`update equipment_logs set end_at = now(), hmr_end = 1202.3 where item_id = '${F1}' and end_at is null`);
ok((await one(`select hmr_end::float h from equipment_logs where item_id = '${F1}'`)).h === 1202.3, "the closing meter reading comes with the Stop");
ok(/equipment_logs_hmr_check/.test(await err(`insert into equipment_logs (project_id, item_id, start_at, end_at, hmr_start, hmr_end) values (${P}, '${F1}', now() - interval '5 hours', now() - interval '4 hours', 50, 40)`)), "the meter cannot run backwards");

// the Admin allows him without the Aadhaar
await as("site_engineer", ENG);
ok(/Only the Admin/.test(await err(`insert into equipment_doc_waivers (operator_id, kind, reason) values ('${OP1}', 'aadhaar', 'with vendor')`)), "only the Admin can allow without a document");
await as("admin", ADM);
const W = (await one(`insert into equipment_doc_waivers (operator_id, kind, reason) values ('${OP1}', 'aadhaar', 'Copy with the vendor, coming Monday') returning id`)).id;
ok((await one(`select machine_doc_issues(${P}, '${F1}', current_date) x`)).x.length === 0, "allowed without: no warning");
await db.exec(`update equipment_doc_waivers set revoked_at = now() where id = '${W}'`);
ok((await one(`select machine_doc_issues(${P}, '${F1}', current_date) x`)).x.length === 1, "withdrawn: the warning is back");

// the vendor swaps the machine and the operator
await as("site_engineer", ENG);
const F2 = (await one(`insert into equipment_items (vendor_id, name, type, identifier) values (${OUT}, 'Farana 14T', 'farana', 'GJ12CD9999') returning id`)).id;
await db.exec(`update equipment_hire_units set to_date = '${await minus(1)}' where item_id = '${F1}'; insert into equipment_hire_units (hire_id, item_id, from_date, note) values (${H}, '${F2}', '${today}', 'swapped: leak')`);
ok(/not on a hire/.test(await err(`insert into equipment_logs (project_id, item_id, start_at) values (${P}, '${F1}', now())`)), "the machine that went back can no longer be logged");
const OP2 = (await one(`insert into equipment_operators (vendor_id, name) values (${OUT}, 'Suresh') returning id`)).id;
await db.exec(`update equipment_operator_stints set to_date = '${await minus(1)}' where id = '${ST1}'; insert into equipment_operator_stints (hire_id, operator_id, from_date) values (${H}, '${OP2}', '${today}')`);
issues = (await one(`select machine_doc_issues(${P}, '${F2}', current_date) x`)).x;
ok(issues.includes("RC missing") && issues.some((x) => x.startsWith("Suresh:")) && !issues.some((x) => x.startsWith("Ramesh")), "after the swap, the new machine and the new operator need their documents");
ok((await one(`select count(*)::int n from equipment_hires where id = ${H} and off_hire is null`)).n === 1, "the hire goes on through the swap");

// ---------- expiry reminders ----------
await db.exec(`reset role`);
await db.exec(`insert into equipment_docs (item_id, kind, valid_until, file_path) values ('${F2}', 'puc', current_date + 5, 'machines/' || ${P} || '/puc2.pdf')`);
const at = (await one(`select (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '10 hours') at time zone 'Asia/Kolkata' t`)).t.toISOString();
let n = (await one(`select machine_doc_reminders('${at}') n`)).n;
ok(n >= 1 && (await one(`select count(*)::int n from sent where title like '%PUC expires on%'`)).n === 1, "a document expiring in 5 days: the 7-day reminder goes");
ok((await one(`select machine_doc_reminders('${at}') n`)).n === 0, "and only once");
ok((await one(`select machine_doc_reminders((date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '23 hours') at time zone 'Asia/Kolkata') n`)).n === 0, "no reminders at night");
ok((await one(`select count(*)::int n from equipment_doc_notices d join equipment_docs x on x.id = d.doc_id where x.item_id = '${F1}'`)).n === 0, "the machine that went back gets no reminders");
await db.exec(`set role authenticated`);

// ---------- monthly terms: money for Operations / Admin only ----------
await as("staff", OPS);
await db.exec(`insert into equipment_hire_terms (hire_id) values (${H})`);
ok((await one(`select rent_month, hours_day from equipment_hire_terms where hire_id = ${H}`)).rent_month === null, "terms can be saved empty and filled in later");
await as("site_engineer", ENG);
ok((await all(`select * from equipment_hire_terms`)).length === 0, "the Site Engineer cannot see the terms");

// ---------- diesel ----------
await as("supervisor", SUP);
const D = (await one(`insert into diesel_purchases (project_id, bought_on, pump, litres, amount, transport_amount, transport_note, bill_path) values (${P}, current_date, 'HP Bhachau', 200, 18000, 400, 'auto', 'machines/' || ${P} || '/bill.jpg') returning id, status`));
ok(D.status === "pending" && (await one(`select count(*)::int n from project_expenses`)).n === 0, "a site entry waits for approval; nothing is posted yet");
ok(/Only Operations or the Admin approve/.test(await err(`update diesel_purchases set status = 'approved' where id = '${D.id}'`)), "the site cannot approve it");
await as("staff", OPS);
await db.exec(`update diesel_purchases set status = 'approved' where id = '${D.id}'`);
let ex = await all(`select e.amount::float a, e.source, c.name from project_expenses e join expense_categories c on c.id = e.category_id order by e.amount desc`);
ok(ex.length === 2 && ex[0].a === 18000 && ex[1].a === 400 && ex[1].source === "diesel_transport" && ex[0].name === "Diesel", "approved: the diesel and the ferrying post to Expenses under Diesel");
await db.exec(`update diesel_purchases set amount = 18200 where id = '${D.id}'`);
ok((await one(`select sum(amount)::float s from project_expenses`)).s === 18600, "changing it moves the expense");
await db.exec(`update diesel_purchases set voided_at = now() where id = '${D.id}'`);
ok((await one(`select count(*)::int n from project_expenses`)).n === 0, "voiding it removes the expenses");
ok((await one(`insert into diesel_purchases (project_id, bought_on, litres, amount) values (${P}, current_date, 100, 9000) returning status`)).status === "approved", "Operations' own entry is approved as it is saved");
await as("supervisor", SUP);
ok((await one(`insert into diesel_fills (project_id, item_id, litres, hmr) values (${P}, '${F2}', 40, 1210) returning hire_id`)).hire_id === H.slice(1, -1), "a fill is tied to the machine's hire");
ok(/not on a hire/.test(await err(`insert into diesel_fills (project_id, item_id, litres) values (${P}, '${F1}', 10)`)), "no fill for a machine that went back");

// ---------- operators: pay, food, attendance ----------
await as("staff", OPS);
ok(/not paid by us/.test(await err(`insert into equipment_operator_payments (stint_id, project_id, paid_on, amount) values ('${ST1}', ${P}, current_date, 15000)`)), "no salary payment unless we pay him on this hire");
await db.exec(`update equipment_operator_stints set pay_by_us = true where id = '${ST1}'; insert into equipment_operator_pay (stint_id, basis, amount) values ('${ST1}', 'month', 15000)`);
await db.exec(`insert into equipment_operator_payments (stint_id, project_id, paid_on, amount, reference) values ('${ST1}', ${Q}, current_date, 15000, 'UPI 123')`);
ex = await one(`select e.project_id, e.amount::float a, c.name, e.description from project_expenses e join expense_categories c on c.id = e.category_id where e.source = 'operator_payment'`);
ok(ex && ex.a === 15000 && ex.name === "Machine operators" && `'${ex.project_id}'` === P && /Ramesh/.test(ex.description), "his salary posts to the hire's project under Machine operators");
await as("site_engineer", ENG);
ok((await all(`select * from equipment_operator_pay`)).length === 0, "the Site Engineer does not see his pay");
await as("supervisor", SUP);
await db.exec(`insert into operator_days (stint_id, operator_id, project_id, work_date, breakfast_vendor_id, lunch_vendor_id) values ('${ST1}', '${OP1}', ${P}, '${await minus(2)}', '00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f1')`);
ok((await one(`select count(*)::int n from operator_days where lunch_vendor_id is not null`)).n === 1, "the Supervisor marks his meals on Attendance");
ok(/not on this hire that day/.test(await err(`insert into operator_days (stint_id, operator_id, project_id, work_date) values ('${ST1}', '${OP1}', ${P}, '${today}')`)), "not after his stint ended");
const ST2 = (await one(`select id from equipment_operator_stints where operator_id = '${OP2}'`)).id;
ok(/do not give this operator food/.test(await err(`insert into operator_days (stint_id, operator_id, project_id, work_date, lunch_vendor_id) values ('${ST2}', '${OP2}', ${P}, '${today}', '00000000-0000-0000-0000-0000000000f1')`)), "no meals for an operator we do not feed");
t.done();
