// Optional appointment-letter clauses (2026-12-appointment-clauses.sql): seven added, all off by default, safe to run again,
// and wording changed later on the Clauses page is not overwritten.
import { setup } from "./lib.mjs";
const t = await setup(`create table clauses (id uuid primary key default gen_random_uuid(), letter_type text, key text, title text, body text, is_core boolean default false,
  default_on boolean default true, rules jsonb default '{}', sort_order int default 0, active boolean default true, unique (letter_type, key));
insert into clauses (letter_type, key, title, body, sort_order) values ('appointment', 'termination', 'Termination of Employment', 'sixty (60) days', 60);`);
const { db, ok, one, all } = t;
await t.run("2026-12-appointment-clauses");   // (run twice)
const rows = await all(`select key, default_on, body, sort_order from clauses where letter_type = 'appointment' order by sort_order`);
ok(rows.length === 8, "seven clauses added next to the existing one (running twice adds nothing more)");
ok(rows.filter((r) => r.key !== "termination").every((r) => r.default_on === false), "all seven are optional (off by default)");
ok((await one(`select body from clauses where key = 'termination'`)).body === "sixty (60) days", "the existing Termination clause is untouched");
const body = (k) => rows.find((r) => r.key === k).body;
ok(body("nature_of_employment").includes("{{employment_type}}") && body("nature_of_employment").includes("{{site_location}}"), "Nature of Employment uses the employment type and site");
ok(!/2027|January/.test(body("leave")), "Leave does not say when it starts");
ok(/three \(3\) consecutive working days without prior notice or permission/.test(body("conduct_absence")), "absence: 3 working days without prior notice");
ok((body("termination_exit_fnf").match(/thirty \(30\) days/g) || []).length === 2 && !/sixty/.test(body("termination_exit_fnf")), "notice: 30 days during probation and after");
ok(body("hours_overtime_holidays").includes("company's discretion"), "apostrophes survive");
await db.exec(`update clauses set body = 'edited' where key = 'leave'`); await t.run("2026-12-appointment-clauses");
ok((await one(`select body from clauses where key = 'leave'`)).body === "edited", "wording changed later is not overwritten");
t.done();
