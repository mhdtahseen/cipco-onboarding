// Statutory remittance files (2026-12-statutory-files.sql): challan / receipt / ECR rows per payment, carried-over proofs, the voided lock, the project check.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'";
const t = await setup(`
create table statutory_payments (id uuid primary key default gen_random_uuid(), project_id uuid not null, pay_month date, kind text, amount numeric, voided_at timestamptz, proof_path text);
create function public.perm_open_rank(m text) returns int language sql as $$ select case public.app_role() when 'admin' then 4 when 'staff' then 3 when 'entry' then 2 when 'viewer' then 0 else 0 end $$;
insert into statutory_payments (id, project_id, kind, amount, proof_path) values ('00000000-0000-0000-0000-0000000000d1', ${P}, 'pt', 1425, 'statutory/' || ${P} || '/old.pdf'), ('00000000-0000-0000-0000-0000000000d2', ${P}, 'pf', 900, null);
grant usage on schema public to authenticated; grant usage on schema auth to authenticated; grant all on all tables in schema public to authenticated;`);
const { db, ok, err, one } = t; const D1 = "'00000000-0000-0000-0000-0000000000d1'", D2 = "'00000000-0000-0000-0000-0000000000d2'";
await t.run("2026-12-statutory-files"); await db.exec(`grant all on all tables in schema public to authenticated; set role authenticated`);
await t.as("admin");
ok((await one(`select count(*)::int n from statutory_payment_files where payment_id = ${D1} and kind = 'other'`)).n === 1, "the proof attached earlier is carried over once (the migration ran twice)");
await t.as("entry");
await db.exec(`insert into statutory_payment_files (payment_id, kind, path, name) values (${D2}, 'challan', 'statutory/' || ${P} || '/c.pdf', 'c.pdf'), (${D2}, 'ecr', 'statutory/' || ${P} || '/e.pdf', 'e.pdf'), (${D2}, 'receipt', 'statutory/' || ${P} || '/r.pdf', 'r.pdf')`);
ok((await one(`select count(*)::int n from statutory_payment_files where payment_id = ${D2}`)).n === 3, "a PF payment holds its challan, ECR and receipt");
ok(/another project/.test(await err(`insert into statutory_payment_files (payment_id, kind, path) values (${D2}, 'challan', 'statutory/' || ${Q} || '/x.pdf')`)), "a file of another project is refused");
ok(/kind_check|check constraint/.test(await err(`insert into statutory_payment_files (payment_id, kind, path) values (${D2}, 'invoice', 'statutory/' || ${P} || '/x.pdf')`)), "only challan, receipt, ECR or other");
ok(/not edited/.test(await err(`update statutory_payment_files set kind = 'receipt' where kind = 'ecr'`)) || (await one(`select count(*)::int n from statutory_payment_files where kind = 'ecr'`)).n === 1, "a file is not edited");
await db.exec(`delete from statutory_payment_files where kind = 'ecr'`);
ok((await one(`select count(*)::int n from statutory_payment_files where payment_id = ${D2}`)).n === 3, "someone who can only add cannot remove a file");
await t.as("staff"); await db.exec(`delete from statutory_payment_files where kind = 'ecr'`);
ok((await one(`select count(*)::int n from statutory_payment_files where payment_id = ${D2}`)).n === 2, "Operations removes a wrong file");
await db.exec(`reset role; update statutory_payments set voided_at = now() where id = ${D2}; set role authenticated`);
ok(/voided/.test(await err(`insert into statutory_payment_files (payment_id, kind, path) values (${D2}, 'ecr', 'statutory/' || ${P} || '/e2.pdf')`)), "nothing is added to a voided payment");
ok(/voided/.test(await err(`delete from statutory_payment_files where payment_id = ${D2} and kind = 'challan'`)), "nor removed from one");
await t.as("viewer"); ok((await one(`select count(*)::int n from statutory_payment_files`)).n === 3, "the Viewer can see the files");
t.done();
