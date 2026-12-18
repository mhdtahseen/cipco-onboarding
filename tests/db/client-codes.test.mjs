// Client employee codes (2026-12-client-codes.sql): JSL numbers our people CIPCO001…; codes typed in for people who already have one, the next
// numbers given in order of joining when the ImportEmployee sheet is exported (a dry run first), frozen once given, never shared.
import { setup } from "./lib.mjs";
const C = "'00000000-0000-0000-0000-0000000000c1'", M = "'00000000-0000-0000-0000-0000000000c2'";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'";
const id = (n) => `'00000000-0000-0000-0000-0000000000${n}'`;
const t = await setup(`
create table clients (id uuid primary key, name text, short_name text);
insert into clients values (${C}, 'Chromeni Steels Limited', 'JSL'), (${M}, 'Man Industries', null);
create table projects (id uuid primary key, name text, code text, client_id uuid); insert into projects values (${P}, 'JSL', 'JSL', ${C}), (${Q}, 'MAN', 'MAN', ${M});
create table employees (id uuid primary key, full_name text, project_id uuid, join_date date, outcome text default 'active', created_at timestamptz default now());
insert into employees (id, full_name, project_id, join_date) values
  (${id("e1")}, 'Raj kumar', ${P}, '2026-12-05'), (${id("e2")}, 'Raju', ${P}, '2026-12-07'), (${id("e3")}, 'Suryabhan', ${P}, '2026-12-07'),
  (${id("e4")}, 'New D', ${P}, '2026-12-20'), (${id("e5")}, 'New A', ${P}, '2026-12-18'), (${id("e6")}, 'New B', ${P}, null), (${id("e7")}, 'New C', ${P}, '2026-12-19'),
  (${id("e8")}, 'New E', ${P}, '2026-12-19'), (${id("e9")}, 'At MAN', ${Q}, '2026-12-01');`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-12-client-codes");
ok((await one(`select emp_code_prefix p from clients where id = ${C}`)).p === "CIPCO" && (await one(`select emp_code_prefix p from clients where id = ${M}`)).p === null, "JSL's client numbers our people CIPCO…; MAN does not");

await as("supervisor"); ok(/Only Admin or Operations/.test(await err(`select client_code_set(${id("e1")}, 'CIPCO016')`)), "a Supervisor cannot enter codes");
await as("staff");
for (const [e, c] of [["e1", "cipco016"], ["e2", "CIPCO017"], ["e3", " CIPCO 018 "]]) await db.exec(`select client_code_set(${id(e)}, '${c}')`);
ok((await all(`select code from employee_client_codes order by code`)).map((x) => x.code).join() === "CIPCO016,CIPCO017,CIPCO018", "the three codes JSL already gave are saved (capitals, no spaces)");
ok(/look like CIPCO001/.test(await err(`select client_code_set(${id("e4")}, 'JSL-12')`)), "a code in the wrong form is refused");
ok(/already CIPCO017 at|is already Raju/.test(await err(`select client_code_set(${id("e4")}, 'CIPCO017')`)), "a code already given to someone else is refused");
ok(/cannot be changed/.test(await err(`select client_code_set(${id("e1")}, 'CIPCO099')`)), "someone with a code cannot get another");
ok(/cannot be changed or removed/.test(await err(`update employee_client_codes set code = 'CIPCO099' where employee_id = ${id("e1")}`)), "frozen: no change");
ok(/cannot be changed or removed/.test(await err(`delete from employee_client_codes where employee_id = ${id("e1")}`)), "frozen: no removal");

// the ImportEmployee export for five new people (and one who already has a code, and one at MAN)
const pick = `array[${["e4", "e5", "e6", "e7", "e8", "e2", "e9"].map(id).join(",")}]::uuid[]`;
const dry = await all(`select full_name, code, is_new from client_codes_assign(${pick}, true)`);
ok(dry.filter((x) => x.is_new).map((x) => `${x.full_name}=${x.code}`).join(", ") === "New A=CIPCO019, New C=CIPCO020, New E=CIPCO021, New D=CIPCO022, New B=CIPCO023", "preview: CIPCO019–023 in order of joining (no joining date last)");
ok(dry.some((x) => x.full_name === "Raju" && x.code === "CIPCO017" && !x.is_new) && !dry.some((x) => x.full_name === "At MAN"), "Raju keeps CIPCO017; the MAN person gets none");
ok((await one(`select count(*)::int n from employee_client_codes`)).n === 3, "the preview saves nothing");
const real = await all(`select full_name, code from client_codes_assign(${pick}) where is_new`);
ok(real.map((x) => x.code).join() === "CIPCO019,CIPCO020,CIPCO021,CIPCO022,CIPCO023", "export: the same five codes given");
ok((await all(`select 1 from client_codes_assign(${pick}) where is_new`)).length === 0, "exporting again gives no new codes");
await db.exec(`insert into employees (id, full_name, project_id, join_date) values (${id("f1")}, 'Later', ${P}, '2027-01-04')`);
ok((await one(`select code from client_codes_assign(array[${id("f1")}]::uuid[])`)).code === "CIPCO024", "the next person gets CIPCO024");
await as("viewer"); ok(/Only Admin or Operations/.test(await err(`select client_codes_assign(array[${id("e1")}]::uuid[], true)`)), "a Viewer cannot give codes");
t.done();
