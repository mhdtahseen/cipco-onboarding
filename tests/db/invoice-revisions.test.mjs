// Earlier revisions of an invoice are kept whole (2026-12-invoice-revisions.sql): reopening stores the invoice, its lines and its abstract's rows as
// they were issued, so that revision can be printed again; a later change does not touch the kept copy; each reopening keeps its own.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001", C = "'00000000-0000-0000-0000-0000000000c1'", WO = "'00000000-0000-0000-0000-0000000000a1'", IT = "'00000000-0000-0000-0000-0000000000b1'";
const t = await setup(`create table projects (id uuid primary key, name text); create table ref_counters (kind text, year int, last int, primary key (kind, year));`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-10-invoicing"); await t.run("2026-12-invoice-retention"); await t.run("2026-12-abstract"); await t.run("2026-12-invoice-reopen"); await t.run("2026-12-abstract-sections"); await t.run("2026-12-invoice-revisions");
await as("admin", ADM);
await db.exec(`insert into clients (id, name, state_code) values (${C}, 'Client', '24'); insert into work_orders (id, client_id, wo_no, title) values (${WO}, ${C}, 'PO1', 'SGL');
insert into work_order_items (id, work_order_id, sort, description, unit, qty, rate) values (${IT}, ${WO}, 1, 'Loading', 'MT', 360, 900);`);
const B = (await one(`insert into invoices (work_order_id, client_id, bill_no, invoice_date, taxable, total) values (${WO}, ${C}, 1, '2026-12-25', 22500, 26550) returning id`)).id;
await db.exec(`insert into invoice_items (invoice_id, work_order_item_id, description, unit, rate, qty, cum_qty, amount) values ('${B}', ${IT}, 'Loading', 'MT', 900, 25, 25, 22500);
insert into wo_measurements (work_order_id, work_order_item_id, kind, label, unit_wt) values (${WO}, ${IT}, 'weight', 'Uncoiler', 12830), (${WO}, ${IT}, 'weight', 'Steel plates', 12170);`);
await one(`select invoice_take_measurements('${B}') n`);
const no = (await one(`select issue_invoice('${B}') n`)).n;

ok((await one(`select reopen_invoice('${B}', 'Steel kept for a later bill') r`)).r === 1, "reopened: revision 1 in progress");
let s = (await one(`select snapshot from invoice_reopens where invoice_id = '${B}' and revision = 0`)).snapshot;
ok(s.invoice.invoice_no === no && s.invoice.status === "issued" && Number(s.invoice.taxable) === 22500 && s.invoice.revision === 0, "the invoice is kept as it was issued: number, status, value");
ok(s.items.length === 1 && Number(s.items[0].qty) === 25 && s.items[0].work_order_item_id === IT.replace(/'/g, ""), "its lines are kept, tied to their work-order lines");
ok(s.measurements.length === 2 && s.measurements.map((m) => m.label).sort().join() === "Steel plates,Uncoiler" && Number(s.measurements.find((m) => m.label === "Uncoiler").weight_kg) === 12830, "the abstract's rows are kept with their weights");

// the revision is changed: steel off the bill, the rest under a sub-section, the value lower; the kept copy does not move
await db.exec(`update wo_measurements set invoice_id = null, hold = true where label = 'Steel plates'; update wo_measurements set section = 'Equipment' where label = 'Uncoiler';
update invoice_items set qty = 12.83, cum_qty = 12.83, amount = 11547 where invoice_id = '${B}'; update invoices set taxable = 11547, total = 13625 where id = '${B}';`);
s = (await one(`select snapshot from invoice_reopens where invoice_id = '${B}' and revision = 0`)).snapshot;
ok(s.measurements.length === 2 && Number(s.items[0].qty) === 25 && Number(s.invoice.taxable) === 22500 && !s.measurements.some((m) => m.section), "changing the reopened bill leaves the kept revision as it was");

await one(`select issue_invoice('${B}') n`);
ok((await one(`select reopen_invoice('${B}', 'Pipeline cut to what was agreed') r`)).r === 2, "issued as revision 1, reopened again");
const rows = await all(`select revision, snapshot from invoice_reopens where invoice_id = '${B}' order by revision`);
ok(rows.length === 2 && rows[1].revision === 1 && Number(rows[1].snapshot.invoice.taxable) === 11547 && rows[1].snapshot.measurements.length === 1 && rows[1].snapshot.measurements[0].section === "Equipment", "revision 1 is kept in its own right: one row, under its sub-section, at its own value");
ok(Number(rows[0].snapshot.invoice.taxable) === 22500 && rows[0].snapshot.measurements.length === 2, "and the first issue is still there beside it");
// read by Admins only (the test database's own user is above row-level security, so the check is made as a signed-in user)
await db.exec(`grant usage on schema auth to authenticated; set role authenticated`);
ok((await all(`select 1 from invoice_reopens`)).length === 2, "an Admin reads the kept revisions");
await as("staff", "00000000-0000-0000-0000-000000000053");
ok((await all(`select 1 from invoice_reopens`)).length === 0, "Operations does not");
await db.exec(`reset role`);
t.done();
