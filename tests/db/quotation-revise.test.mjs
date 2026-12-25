// Changing an issued quotation (2026-12-quotation-revise.sql): revise keeps the number and counts revisions, the issued version is kept and can be put
// back; a reference number is never deleted or changed; a rework carries what it supersedes.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001", SUP = "00000000-0000-0000-0000-000000000052";
const t = await setup(`create table projects (id uuid primary key); create table clients (id uuid primary key);
create table quotations (id uuid primary key default gen_random_uuid(), ref_no text unique, status text not null default 'draft' check (status in ('draft','issued')), quote_date date not null default current_date,
  client_name text not null, client_short text not null default '', client_address text not null default '', kind_attn text not null default '', subject text not null default '', intro text not null default '',
  items jsonb not null default '[]', show_total boolean not null default false, show_gst boolean not null default false, notes jsonb not null default '[]', terms jsonb not null default '[]',
  include_scope boolean not null default false, scope jsonb not null default '[]', client_supply jsonb not null default '[]', our_supply jsonb not null default '[]', signatory text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), client_id uuid, project_id uuid);`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-12-quotation-revise");
await as("staff", ADM);
const id = (await one(`insert into quotations (client_name, subject, items) values ('Client', 'Erection of line', '[{"desc":"Erection","rate":"9500"}]') returning id`)).id; const Q = `'${id}'`;
ok(/Only an issued/.test(await err(`select quotation_reopen(${Q}, 'x')`)), "a draft is not revised");
await db.exec(`update quotations set status = 'issued', ref_no = 'CIPCO/OPS/QTN/2026/0106' where id = ${Q}`);   // (what the issue route does)
ok(/cannot be changed/.test(await err(`update quotations set ref_no = 'CIPCO/OPS/QTN/2026/9999' where id = ${Q}`)), "the reference number cannot be changed");
ok(/cannot be deleted/.test(await err(`delete from quotations where id = ${Q}`)), "a quotation with a number cannot be deleted");
ok(/Use Revise/.test(await err(`update quotations set status = 'draft' where id = ${Q}`)), "an issued quotation is not turned back into a draft by hand");
await as("supervisor", SUP);
ok(/office/.test(await err(`select quotation_reopen(${Q}, 'x')`)), "a Supervisor cannot revise");
await as("staff", ADM);
ok((await one(`select quotation_reopen(${Q}, 'Client asked for the rate per MT to be shown') r`)).r === 1, "revised: revision 1");
let q = await one(`select status, ref_no, revision from quotations where id = ${Q}`);
ok(q.status === "draft" && q.ref_no === "CIPCO/OPS/QTN/2026/0106" && q.revision === 1, "a draft again, under the same number");
const s = await one(`select revision, snapshot, reason, revised_by from quotation_revisions where quotation_id = ${Q}`);
ok(s.revision === 0 && s.snapshot.subject === "Erection of line" && s.snapshot.status === "issued" && s.revised_by === ADM && /rate per MT/.test(s.reason), "the version that was issued is kept whole, with the reason");
await db.exec(`update quotations set subject = 'Erection and alignment of line', revision = 9 where id = ${Q}`);
q = await one(`select subject, revision from quotations where id = ${Q}`);
ok(q.subject === "Erection and alignment of line" && q.revision === 1, "the draft is edited; the revision cannot be typed");
ok(/cannot be deleted/.test(await err(`delete from quotations where id = ${Q}`)), "a revision in progress cannot be deleted");

// discard: the issued version comes back
ok((await one(`select quotation_restore(${Q}) r`)).r === 0, "discarded: back to the version as first issued");
q = await one(`select status, subject, revision from quotations where id = ${Q}`);
ok(q.status === "issued" && q.subject === "Erection of line" && q.revision === 0, "issued again, with its old wording");
ok((await one(`select count(*)::int n from quotation_revisions where quotation_id = ${Q}`)).n === 0, "and no revision left on record");
ok(/no revision in progress/.test(await err(`select quotation_restore(${Q})`)), "nothing more to discard");

// revise twice, issuing in between
await one(`select quotation_reopen(${Q}, 'First change')`); await db.exec(`update quotations set subject = 'v1', status = 'issued' where id = ${Q}`);
ok((await one(`select quotation_reopen(${Q}, 'Second change') r`)).r === 2, "revised again: revision 2");
ok((await all(`select revision, snapshot ->> 'subject' s from quotation_revisions where quotation_id = ${Q} order by revision`)).map((x) => x.revision + ":" + x.s).join() === "0:Erection of line,1:v1", "each issued version is kept");

// rework: a new quotation that says what it supersedes
const n = (await one(`insert into quotations (client_name, subject, supersedes_id, supersedes_ref, supersedes_date) values ('Client', 'Reworked offer', ${Q}, 'CIPCO/OPS/QTN/2026/0106', '2026-12-25') returning id, ref_no, revision`));
ok(n.ref_no === null && n.revision === 0, "a rework starts as a new draft, with no number yet");
ok((await one(`select count(*)::int n from quotations where supersedes_id = ${Q}`)).n === 1 && !(await err(`delete from quotations where id = '${n.id}'`)), "it points at the quotation it supersedes; as a draft without a number it can still be deleted");
t.done();
