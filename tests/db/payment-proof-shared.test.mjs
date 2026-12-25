// Payment proofs shared across bills (2026-12-payment-proof-shared.sql): a proof belongs to the project and the salary month, not to one bill's pack.
// The proofs already uploaded move there (so a bill raised again has them), other pack files stay with their pack, and a proof survives its pack.
import { setup } from "./lib.mjs";
const P = "'00000000-0000-0000-0000-0000000000a1'", Q = "'00000000-0000-0000-0000-0000000000a2'", OLD = "'00000000-0000-0000-0000-0000000000b1'", NEW = "'00000000-0000-0000-0000-0000000000b2'";
const t = await setup(`
create table projects (id uuid primary key, name text); insert into projects values (${P}, 'JSL'), (${Q}, 'MAN');
create table compliance_packs (id uuid primary key, project_id uuid not null references projects(id), from_month date, to_month date);
create table compliance_files (id uuid primary key default gen_random_uuid(), pack_id uuid not null references compliance_packs(id) on delete cascade,
  item text not null check (item in ('undertaking', 'payment_proof', 'pf_challan', 'pf_ecr', 'pf_receipt', 'pt', 'other')), month date,
  path text not null check (path like 'compliance/%' and path not like '%..%'), name text not null default '', created_by uuid, created_at timestamptz not null default now());
insert into compliance_packs values (${OLD}, ${P}, '2026-10-01', '2026-11-01'), (${NEW}, ${P}, '2026-10-01', '2026-11-01');
insert into compliance_files (pack_id, item, month, path, name) values (${OLD}, 'payment_proof', '2026-10-01', 'compliance/x/oct', 'Oct statement'), (${OLD}, 'payment_proof', '2026-11-01', 'compliance/x/nov', 'Nov statement'),
  (${OLD}, 'undertaking', null, 'compliance/x/und', 'Undertaking');`);
const { db, ok, err, one, all } = t;
await t.run("2026-12-payment-proof-shared");   // (run twice)
const proofs = await all(`select month::text m, pack_id, project_id from compliance_files where item = 'payment_proof' order by month`);
ok(proofs.length === 2 && proofs.every((f) => f.pack_id === null && f.project_id === "00000000-0000-0000-0000-0000000000a1"), "the proofs already uploaded now belong to the project and month, not to the old bill's pack");
ok((await one(`select pack_id from compliance_files where item = 'undertaking'`)).pack_id === "00000000-0000-0000-0000-0000000000b1", "the HR undertaking stays with its own bill");
// what a pack shows: its own files, and its project's proofs for the months it covers (the query in complianceServer.packFiles)
const shows = (pack, proj) => all(`select item, month::text m from compliance_files where pack_id = ${pack} or (pack_id is null and project_id = ${proj} and item = 'payment_proof') order by month nulls first`);
ok((await shows(NEW, P)).map((f) => f.item + ":" + f.m).join() === "payment_proof:2026-10-01,payment_proof:2026-11-01", "the new bill's pack has both proofs without uploading again");
ok((await shows(OLD, P)).length === 3, "the old bill's pack still has them, with its undertaking");
await db.exec(`insert into compliance_packs values ('00000000-0000-0000-0000-0000000000b3', ${Q}, '2026-10-01', '2026-10-01')`);
ok((await shows("'00000000-0000-0000-0000-0000000000b3'", Q)).length === 0, "another project's bill does not get them");
ok(!(await err(`insert into compliance_files (pack_id, project_id, item, month, path) values (null, ${P}, 'payment_proof', '2026-12-01', 'compliance/x/dec')`)), "a new proof is saved on the project and month");
ok(/compliance_files_owner/.test(await err(`insert into compliance_files (pack_id, project_id, item, month, path) values (null, ${P}, 'undertaking', null, 'compliance/x/u2')`)), "only a payment proof can be without a pack");
ok(/compliance_files_owner/.test(await err(`insert into compliance_files (pack_id, project_id, item, month, path) values (null, ${P}, 'payment_proof', null, 'compliance/x/nomonth')`)), "a shared proof needs its month");
await db.exec(`delete from compliance_packs where id = ${OLD}`);
ok((await one(`select count(*)::int n from compliance_files where item = 'payment_proof'`)).n === 3 && (await one(`select count(*)::int n from compliance_files where item = 'undertaking'`)).n === 0, "a deleted pack takes its own files with it, never the shared proofs");
t.done();
