// Quotation numbers by financial year and month (2026-12-quotation-ref-fy.sql): CIPCO/OPS/QTN/<FY>/<month>/<nnn>, the number running through the
// financial year; letter numbers unchanged; and the one-off that moved the unsent 0106 into the new series with its wording corrected.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001", SUP = "00000000-0000-0000-0000-000000000052";
const t = await setup(`create table projects (id uuid primary key); create table clients (id uuid primary key);
create table ref_counters (kind text not null, year int not null, last int not null default 0, primary key (kind, year));
insert into ref_counters values ('quotation', 2026, 106);
create table quotations (id uuid primary key default gen_random_uuid(), ref_no text unique, status text not null default 'draft' check (status in ('draft','issued')), quote_date date not null default current_date,
  client_name text not null, client_short text not null default '', client_address text not null default '', kind_attn text not null default '', subject text not null default '', intro text not null default '',
  items jsonb not null default '[]', show_total boolean not null default false, show_gst boolean not null default false, notes jsonb not null default '[]', terms jsonb not null default '[]',
  include_scope boolean not null default false, scope jsonb not null default '[]', client_supply jsonb not null default '[]', our_supply jsonb not null default '[]', signatory text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), client_id uuid, project_id uuid);
create function next_ref(p_kind text) returns text language sql as $$ select 'old' $$;`);
const { db, ok, err, one, as } = t;
await t.run("2026-12-quotation-revise");
await db.exec(`insert into quotations (ref_no, status, quote_date, client_name, intro) values
  ('CIPCO/OPS/QTN/2026/0104', 'issued', '2026-10-24', 'MAN', 'We are pleased to quote our lowest offer for the same.'),
  ('CIPCO/OPS/QTN/2026/0106', 'issued', '2026-12-24', 'MAN', 'We are pleased to quote our lowest offer for the same. If you require any further clarification, please feel free to contact us.')`);

await t.run("2026-12-quotation-ref-fy");
await as("staff", ADM);
let q = await one(`select ref_no, intro, status from quotations where quote_date = '2026-12-24'`);
ok(q.ref_no === "CIPCO/OPS/QTN/26-27/12/112" && q.status === "issued", "the unsent 0106 is now running number 112 of the new series, still issued");
ok(/our most competitive offer for the same\. If you require/.test(q.intro), "its opening says \"most competitive offer\", the rest unchanged");
ok((await one(`select count(*)::int n from quotations where ref_no = 'CIPCO/OPS/QTN/26-27/12/112'`)).n === 1, "the one-off ran once, though the migration was run twice");
q = await one(`select ref_no, intro from quotations where quote_date = '2026-10-24'`);
ok(q.ref_no === "CIPCO/OPS/QTN/2026/0104" && /lowest offer/.test(q.intro), "a quotation issued before (and sent) keeps its number and wording");
ok(/cannot be changed/.test(await err(`update quotations set ref_no = 'X' where ref_no = 'CIPCO/OPS/QTN/26-27/12/112'`)), "the lock on reference numbers is back on");

const next = async (d) => (await one(`select next_ref('quotation', ${d ? `'${d}'` : "null"}) r`)).r;
ok(await next("2026-12-29") === "CIPCO/OPS/QTN/26-27/12/113", "the next December quotation: 113");
ok(await next("2027-01-05") === "CIPCO/OPS/QTN/26-27/01/114", "January: the month changes, the number runs on (114)");
ok(await next("2027-03-31") === "CIPCO/OPS/QTN/26-27/03/115", "31 March is still 26-27");
ok(await next("2027-04-01") === "CIPCO/OPS/QTN/27-28/04/001", "1 April starts 27-28 at 001");
ok(/^CIPCO\/OPS\/QTN\/\d\d-\d\d\/\d\d\/\d{3}$/.test(await next(null)), "without a date: today's financial year and month");
ok((await one(`select last from ref_counters where kind = 'quotation' and year = 2026`)).last === 106, "the old counter is left alone");
ok(/^CIPCO\/HR\/OL\/\d{4}\/0001$/.test((await one(`select next_ref('offer') r`)).r), "letter numbers are as before, called with the kind alone");
await as("supervisor", SUP);
ok(/Only staff/.test(await err(`select next_ref('quotation', '2026-12-30')`)), "only staff take a number");
t.done();
