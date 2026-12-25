// Reopening an issued invoice (2026-12-invoice-reopen.sql): back to a draft with the same number, items and measurements editable again, issued again
// as the next revision without taking a new number; every reopening kept; refused with a receipt or a later bill; a reopened invoice is never deleted.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001", OPS = "00000000-0000-0000-0000-000000000053", C = "'00000000-0000-0000-0000-0000000000c1'", WO = "'00000000-0000-0000-0000-0000000000a1'", IT = "'00000000-0000-0000-0000-0000000000b1'";
const t = await setup(`create table projects (id uuid primary key, name text); create table ref_counters (kind text, year int, last int, primary key (kind, year));`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-10-invoicing"); await t.run("2026-12-invoice-retention"); await t.run("2026-12-abstract"); await t.run("2026-12-invoice-reopen");
await as("admin", ADM);
await db.exec(`insert into clients (id, name, state_code) values (${C}, 'Client', '24'); insert into work_orders (id, client_id, wo_no, title) values (${WO}, ${C}, 'PO1', 'SGL');
insert into work_order_items (id, work_order_id, sort, description, unit, qty, rate) values (${IT}, ${WO}, 1, 'Erection', 'MT', 130, 9500);`);
const bill = async (n, qty) => { const id = (await one(`insert into invoices (work_order_id, client_id, bill_no, invoice_date, taxable, total) values (${WO}, ${C}, ${n}, '2026-12-25', ${qty * 9500}, ${qty * 9500 * 1.18}) returning id`)).id;
  await db.exec(`insert into invoice_items (invoice_id, work_order_item_id, description, unit, rate, qty, cum_qty, amount) values ('${id}', ${IT}, 'Erection', 'MT', 9500, ${qty}, ${qty}, ${qty * 9500})`); return id; };
const B = await bill(1, 65);
await db.exec(`insert into wo_measurements (work_order_id, work_order_item_id, kind, label, unit_wt) values (${WO}, ${IT}, 'weight', 'Uncoiler', 65000)`);
await one(`select invoice_take_measurements('${B}') n`);
ok(/Only an issued/.test(await err(`select reopen_invoice('${B}', 'Engineer cut the weight')`)), "a draft is not reopened");
const no = (await one(`select issue_invoice('${B}') n`)).n;
ok(/issued invoice/.test(await err(`update wo_measurements set unit_wt = 60000 where label = 'Uncoiler'`)), "issued: its measurements are locked");

await as("staff", OPS);
ok(/Only an Admin/.test(await err(`select reopen_invoice('${B}', 'Engineer cut the weight')`)), "Operations cannot reopen");
await as("admin", ADM);
ok(/reason/.test(await err(`select reopen_invoice('${B}', 'no')`)), "a reason is needed");
ok((await one(`select reopen_invoice('${B}', 'Engineer in charge reduced the uncoiler weight') r`)).r === 1, "reopened: revision 1");
let v = await one(`select status, invoice_no, revision, issued_at from invoices where id = '${B}'`);
ok(v.status === "draft" && v.invoice_no === no && v.revision === 1, "back to a draft with the same invoice number");
const h = await one(`select revision, reason, taxable, lines, reopened_by from invoice_reopens where invoice_id = '${B}'`);
ok(h.revision === 0 && Number(h.taxable) === 617500 && h.reopened_by === ADM && h.lines.length === 1 && Number(h.lines[0].qty) === 65, "the reopening is kept: what it was worth, its lines, who and why");
ok(!(await err(`update wo_measurements set unit_wt = 60000 where label = 'Uncoiler'`)), "its measurements can be corrected again");
ok(!(await err(`update invoice_items set qty = 60, cum_qty = 60, amount = 570000 where invoice_id = '${B}'`)) && !(await err(`update invoices set taxable = 570000, total = 672600 where id = '${B}'`)), "and its items and totals");
await db.exec(`update invoices set invoice_no = 'CIPCO/99-00/999', revision = 7 where id = '${B}'`);
v = await one(`select invoice_no, revision from invoices where id = '${B}'`);
ok(v.invoice_no === no && v.revision === 1, "the number and the revision cannot be changed by hand");
ok(/cannot be deleted/.test(await err(`delete from invoices where id = '${B}'`)), "a reopened invoice cannot be deleted: its number is in the register");
const last = (await one(`select last from ref_counters where kind = 'invoice'`)).last;
ok((await one(`select issue_invoice('${B}') n`)).n === no && (await one(`select last from ref_counters where kind = 'invoice'`)).last === last, "issued again under the same number: no new number is taken");
v = await one(`select status, revision, taxable from invoices where id = '${B}'`);
ok(v.status === "issued" && v.revision === 1 && Number(v.taxable) === 570000, "issued as revision 1, with the corrected value");
ok(/issued invoice/.test(await err(`update wo_measurements set unit_wt = 1 where label = 'Uncoiler'`)), "locked again");

// refused with a receipt, or when a later bill follows
await db.exec(`insert into invoice_receipts (invoice_id, amount) values ('${B}', 1000)`);
ok(/receipt/.test(await err(`select reopen_invoice('${B}', 'Another correction')`)), "a receipt recorded: not reopened");
await db.exec(`update invoice_receipts set voided_at = now() where invoice_id = '${B}'`);
const B2 = await bill(2, 5);
ok(/Bill 2/.test(await err(`select reopen_invoice('${B}', 'Another correction')`)), "a later bill follows: not reopened");
await db.exec(`delete from invoices where id = '${B2}'`);
ok((await one(`select reopen_invoice('${B}', 'Second correction by the engineer') r`)).r === 2, "reopened again: revision 2");
ok((await all(`select revision from invoice_reopens where invoice_id = '${B}' order by reopened_at, revision`)).map((x) => x.revision).join() === "0,1", "both reopenings are kept");

// a reopened invoice that will not be issued again is cancelled, and gives its measurements back
ok(/reason/.test(await err(`select cancel_invoice('${B}', '')`)), "cancelling needs a reason");
await one(`select cancel_invoice('${B}', 'Replaced by a fresh bill')`);
v = await one(`select status, invoice_no from invoices where id = '${B}'`);
ok(v.status === "cancelled" && v.invoice_no === no, "cancelled from its reopened state: the number stays in the register");
ok((await one(`select count(*)::int n from wo_measurements where invoice_id is not null`)).n === 0, "its measurements are released");
const D = await bill(1, 1);
ok(/Only an issued/.test(await err(`select cancel_invoice('${D}', 'x')`)) && !(await err(`delete from invoices where id = '${D}'`)), "an ordinary draft (no number) is deleted, not cancelled, as before");
t.done();
