// Gate passes (2026-12-gate-pass.sql): the Supervisor runs the cycle for the people at their own project (temporary pass, documents, medical, file
// submitted, gate pass photo = complete); the office watches, is told when asked or when someone is unfit, and alone marks "already has one".
import { setup } from "./lib.mjs";
const C = "'00000000-0000-0000-0000-0000000000c1'", M = "'00000000-0000-0000-0000-0000000000c2'";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'";
const id = (n) => `'00000000-0000-0000-0000-0000000000${n}'`;
const SUP = "00000000-0000-0000-0000-000000000051";
const t = await setup(`
create table clients (id uuid primary key, name text, emp_code_prefix text, emp_code_digits int default 3);
insert into clients values (${C}, 'Steel client', 'CIPCO'), (${M}, 'Other client', null);
create table projects (id uuid primary key, name text, client_id uuid, status text default 'active'); insert into projects values (${P}, 'JSL', ${C}), (${Q}, 'MAN', ${M});
create table employees (id uuid primary key, full_name text, designation text, project_id uuid, join_date date, stage text default 'onboarded', outcome text default 'active',
  stationed_at text default 'site', esic_no text, created_at timestamptz default now());
insert into employees (id, full_name, designation, project_id, join_date) values (${id("e1")}, 'Worker A', 'Rigger', ${P}, '2026-12-14'), (${id("e2")}, 'Worker B', 'Helper', ${P}, '2026-12-14'),
  (${id("e3")}, 'Left already', 'Helper', ${P}, '2026-11-01'), (${id("e9")}, 'At MAN', 'Fitter', ${Q}, '2026-12-01');
insert into employees (id, full_name, project_id, stage) values (${id("e4")}, 'Not onboarded yet', ${P}, 'forms');
insert into employees (id, full_name, stationed_at) values (${id("e5")}, 'Head office', 'head_office');
create table employee_projects (employee_id uuid, project_id uuid, gate_pass boolean default true, to_date date); insert into employee_projects values (${id("e5")}, ${P}, true, null);
create table employee_exits (employee_id uuid, status text default 'open', last_day date); insert into employee_exits values (${id("e3")}, 'open', '2026-12-01');
create table employee_documents (id uuid primary key default gen_random_uuid(), employee_id uuid, doc_type text, status text default 'pending', file_path text, updated_at timestamptz, unique (employee_id, doc_type));
create table employee_client_codes (employee_id uuid, client_id uuid, code text, source text);
create table sent (users uuid[], title text, body text, dedupe text, urgent boolean);
create function joiner_can(p_project uuid, p_need int default 2) returns boolean language sql as $$ select app_role() = 'admin' or (app_role() = 'supervisor' and p_project = ${P}) $$;
create function notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid language sql as $$
  select case p_who when 'office' then '00000000-0000-0000-0000-0000000000f1'::uuid else '${SUP}'::uuid end $$;
create function notif_union(a uuid[], b uuid[]) returns uuid[] language sql as $$ select a || b $$;
create function notif_proj(p uuid) returns text language sql as $$ select name from projects where id = p $$;
create function notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false) returns int language plpgsql as $$
begin if p_dedupe is not null and exists (select 1 from sent where dedupe = p_dedupe) then return 0; end if; insert into sent values (p_users, p_title, p_body, p_dedupe, p_urgent); return 1; end $$;`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-12-gate-pass");
ok((await one(`select gate_pass g from clients where id = ${C}`)).g === true && (await one(`select gate_pass g from clients where id = ${M}`)).g === false, "gate passes are on for the client that numbers our people, off for the other");

await as("supervisor", SUP);
const list = await all(`select * from gate_pass_list(${P})`);
ok(list.map((x) => x.name).sort().join() === "Head office,Worker A,Worker B", "the list: people onboarded at the project and the linked head-office person; not the leaver, not someone still in hiring");
ok(list.find((x) => x.name === "Head office").head_office === true, "the head-office person is marked (no medical or ESIC for them)");
ok(/Not allowed/.test(await err(`select * from gate_pass_list(${Q})`)), "a Supervisor cannot open another project's list");
ok((await all(`select * from gate_pass_list(${P})`)).every((x) => !("aadhaar" in x) && !("account_no" in x)), "the list carries no Aadhaar or bank numbers");

const E1 = id("e1"), path = (f) => `'00000000-0000-0000-0000-0000000000e1/gatepass/${f}'`;
await db.exec(`select gate_pass_set(${E1}, ${P}, '{"hod_ok":"true","ehs_ok":"true","safety_date":"2026-12-14","temp_valid_to":"2026-12-20"}')`);
await db.exec(`select gate_pass_set(${E1}, ${P}, jsonb_build_object('temp_form_path', ${path("temp.jpg")}))`);
let r = (await all(`select * from gate_pass_list(${P})`)).find((x) => x.name === "Worker A");
ok(r.hod_ok && r.ehs_ok && r.has_temp_form && String(r.safety_date).includes("Dec 14") && String(r.temp_valid_to).includes("Dec 20"), "temporary pass: form, HOD, EHS, safety date and valid till saved");
ok(/Bad file/.test(await err(`select gate_pass_set(${E1}, ${P}, '{"pass_path":"00000000-0000-0000-0000-0000000000e2/gatepass/x.jpg"}')`)), "a file from another person's folder is refused");
ok(/future/.test(await err(`select gate_pass_set(${E1}, ${P}, '{"safety_date":"2099-01-01"}')`)), "a safety date in the future is refused");
ok(/Unknown field/.test(await err(`select gate_pass_set(${E1}, ${P}, '{"issued_on":"2026-12-14"}')`)), "the issue date cannot be set directly");
ok(/Not allowed/.test(await err(`select gate_pass_set(${id("e9")}, ${Q}, '{"hod_ok":"true"}')`)) && /Not allowed/.test(await err(`select gate_pass_set(${id("e9")}, ${P}, '{"hod_ok":"true"}')`)), "nothing can be saved for someone at another project");
ok(/Not allowed/.test(await err(`select gate_pass_set(${id("e4")}, ${P}, '{"hod_ok":"true"}')`)), "nor for someone not onboarded yet");

// documents for the client's file
await db.exec(`select gate_pass_doc(${E1}, ${P}, 'form32', ${path("f32.jpg")})`); await db.exec(`select gate_pass_doc(${E1}, ${P}, 'form32', ${path("f32b.jpg")})`);
ok((await one(`select status, file_path from employee_documents where employee_id = ${E1} and doc_type = 'form32'`)).file_path.endsWith("f32b.jpg"), "a document uploaded here becomes the person's document (replaced on a second upload)");
ok(/cannot be uploaded here/.test(await err(`select gate_pass_doc(${E1}, ${P}, 'offer_signed', ${path("o.pdf")})`)), "only the documents of the client's file");
ok((await all(`select * from gate_pass_list(${P})`)).find((x) => x.name === "Worker A").docs.join() === "form32", "the list shows which documents are in");

// medical
await db.exec(`select gate_pass_set(${E1}, ${P}, '{"medical_result":"unfit","medical_date":"2026-12-10"}')`);
ok((await one(`select count(*)::int n from sent where title like 'Medical:%UNFIT' and urgent`)).n === 1, "an unfit result is sent to the office, urgent");
await db.exec(`select gate_pass_set(${E1}, ${P}, '{"medical_result":"fit"}')`);
ok(/fit or unfit/.test(await err(`select gate_pass_set(${E1}, ${P}, '{"medical_result":"ok"}')`)), "the result is fit or unfit only");

// ask the office
await db.exec(`select gate_pass_help(${E1}, ${P}, 'Name on the PCC is spelt differently')`);
ok((await one(`select count(*)::int n from sent where title like '%needs the office' and urgent`)).n === 1 && (await one(`select * from gate_pass_summary()`)).help === 1, "asking the office flags the person and notifies it");
await as("staff"); await db.exec(`select gate_pass_help(${E1}, ${P}, '')`);
ok((await one(`select help_note h from gate_passes where employee_id = ${E1}`)).h === "" && (await one(`select count(*)::int n from sent where title like '%sorted by the office'`)).n === 1, "the office clears it; the Supervisor who asked is told");

// the sheet and the forms: checked and recorded
await as("supervisor", SUP);
ok(/Not allowed/.test(await err(`select gate_pass_logged(${P}, array[${E1}, ${id("e9")}]::uuid[], 'sheet')`)), "a sheet with someone from another project is refused, whole");
await db.exec(`select gate_pass_logged(${P}, array[${E1}, ${id("e2")}]::uuid[], 'sheet')`);
ok((await one(`select count(*)::int n from gate_pass_downloads where kind = 'sheet'`)).n === 1 && (await one(`select count(*)::int n from gate_passes where sheet_on is not null`)).n === 2, "the sheet download is recorded, and dated on each person");
const codes = await all(`select full_name, code from client_codes_assign(array[${E1}, ${id("e2")}]::uuid[]) where is_new order by code`);
ok(codes.map((x) => x.code).join() === "CIPCO001,CIPCO002", "the Supervisor's sheet gives the next client employee codes");
ok(/Only Admin or Operations/.test(await err(`select * from client_codes_assign(array[${E1}, ${id("e9")}]::uuid[])`)), "but not for people outside their gate passes");
ok((await all(`select * from gate_pass_list(${P})`)).find((x) => x.name === "Worker A").client_code === "CIPCO001", "the code shows on the list");

// submitted, then the gate pass
await db.exec(`select gate_pass_set(${E1}, ${P}, jsonb_build_object('submitted_on', gp_today()::text))`);
ok(/Upload the photo/.test(await err(`select gate_pass_issue(${E1}, ${P})`)), "the gate pass cannot be completed without its photo");
ok(/Only the office/.test(await err(`select gate_pass_issue(${E1}, ${P}, true)`)), "a Supervisor cannot say they already had one");
await db.exec(`select gate_pass_set(${E1}, ${P}, jsonb_build_object('pass_path', ${path("pass.jpg")}, 'pass_no', 'GP-118'))`); await db.exec(`select gate_pass_issue(${E1}, ${P})`);
r = (await all(`select * from gate_pass_list(${P})`)).find((x) => x.name === "Worker A");
ok(r.issued_on && r.has_pass && r.pass_no === "GP-118" && (await one(`select count(*)::int n from sent where title like 'Gate pass issued:%'`)).n === 1, "with the photo it is complete, and the office is told");
ok(/already issued/.test(await err(`select gate_pass_set(${E1}, ${P}, '{"pass_no":"X"}')`)), "once issued, the Supervisor cannot change it");
ok(/Only the office/.test(await err(`select gate_pass_reopen(${E1}, ${P})`)), "only the office reopens");
await as("staff"); await db.exec(`select gate_pass_reopen(${E1}, ${P})`); await db.exec(`select gate_pass_issue(${id("e2")}, ${P}, true)`);
ok((await one(`select issued_on from gate_passes where employee_id = ${E1}`)).issued_on === null && (await one(`select had_before h from gate_passes where employee_id = ${id("e2")}`)).h === true, "the office reopens one, and marks another as already having a gate pass");
const s = await one(`select * from gate_pass_summary()`);
ok(s.project === "JSL" && s.pending === 2, `the overview: 2 still pending at JSL (${JSON.stringify(s)})`);

// reminders: the temporary pass about to run out, then run out, once each
await db.exec(`update gate_passes set submitted_on = null, temp_valid_to = '2026-12-20' where employee_id = ${E1}`);
const at = (d) => `'${d} 10:00+05:30'::timestamptz`;
ok((await one(`select gate_pass_reminders(${at("2026-12-17")}) n`)).n === 0, "3 days before: nothing");
ok((await one(`select gate_pass_reminders(${at("2026-12-18")}) n`)).n === 1 && (await one(`select gate_pass_reminders(${at("2026-12-19")}) n`)).n === 0, "2 days before: one reminder to the site, not repeated");
ok((await one(`select gate_pass_reminders(${at("2026-12-21")}) n`)).n === 1 && (await one(`select urgent u, array_length(users, 1) n from sent where title like '%ran out on%'`)).n === 2, "after it runs out: one more, urgent, to the site and the office");
ok((await one(`select gate_pass_reminders('2026-12-22 23:00+05:30'::timestamptz) n`)).n === 0, "never at night");
await db.exec(`update gate_passes set submitted_on = '2026-12-19', temp_valid_to = '2026-12-25' where employee_id = ${E1}`);
ok((await one(`select gate_pass_reminders(${at("2026-12-26")}) n`)).n === 0, "no reminder once the file is submitted");

await as("viewer"); ok((await all(`select * from gate_pass_list(${P})`)).length === 3 && /Not allowed/.test(await err(`select gate_pass_set(${E1}, ${P}, '{"hod_ok":"true"}')`)), "a Viewer looks but cannot change");
t.done();
