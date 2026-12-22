// Retention on an issued invoice (2026-12-invoice-retention.sql): the Admin adds, changes or removes it with a reason; only retention and payable change
// (number, taxable, GST, total never); every change is kept; not on drafts or cancelled invoices; the rest of the lock stays.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001", OPS = "00000000-0000-0000-0000-000000000053";
const t = await setup(`
create table projects (id uuid primary key, name text);
create table ref_counters (kind text, year int, last int, primary key (kind, year));`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-10-invoicing");
await as("admin", ADM);
await db.exec(`insert into clients (id, name, state_code) values ('00000000-0000-0000-0000-0000000000c1', 'Client', '24');
insert into work_orders (id, client_id, wo_no, title, retention_pct) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000c1', 'WO1', 'Piping', 10);`);
const WO = (await one(`select id from work_orders limit 1`)).id;
const bill = async (n, ret) => {
  const id = (await one(`insert into invoices (work_order_id, client_id, bill_no, invoice_date, gst_rate, place_of_supply_code, taxable, igst, total, retention_pct, retention, other_deduction, payable)
    values ('${WO}', '00000000-0000-0000-0000-0000000000c1', ${n}, '2026-12-22', 18, '24', 100000, 18000, 118000, ${ret}, ${ret * 1000}, 500, ${118000 - ret * 1000 - 500}) returning id`)).id;
  await db.exec(`insert into invoice_items (invoice_id, description, rate, qty, cum_qty, amount) values ('${id}', 'Piping', 1000, 100, 100, 100000)`);
  return id;
};
const D = await bill(1, 0);
await t.run("2026-12-invoice-retention");
ok(/draft/.test(await err(`select invoice_set_retention('${D}', 10, 'x')`)), "a draft uses its tick, not this");
ok(!(await err(`update invoices set notes = 'n' where id = '${D}'`)), "a draft can still be edited");
const no = await one(`select issue_invoice('${D}') n`);
const before = await one(`select * from invoices where id = '${D}'`);

await as("staff", OPS);
ok(/Only an Admin/.test(await err(`select invoice_set_retention('${D}', 10, 'Client holds 10%')`)), "Operations cannot change it");
await as("admin", ADM);
ok(/reason/.test(await err(`select invoice_set_retention('${D}', 10, ' ')`)), "a reason is needed");
ok(/below 100/.test(await err(`select invoice_set_retention('${D}', 100, 'x')`)), "100% or more is refused");
ok(/already 0%/.test(await err(`select invoice_set_retention('${D}', 0, 'x')`)), "no change is refused");
let r = await one(`select * from invoice_set_retention('${D}', 10, 'Client holds 10% as per the order')`);
ok(Number(r.retention) === 10000 && Number(r.payable) === 107500 && Number(r.retention_pct) === 10, "added: retention 10% of taxable = ₹10,000; payable = 1,18,000 - 10,000 - 500");
ok(r.invoice_no === no.n && Number(r.total) === 118000 && Number(r.taxable) === 100000 && Number(r.igst) === 18000 && r.status === "issued", "number, taxable, GST and total unchanged; still issued");
ok(String(r.issued_at) === String(before.issued_at), "issue time unchanged");
r = await one(`select * from invoice_set_retention('${D}', 5, 'Agreed 5%')`);
ok(Number(r.retention) === 5000 && Number(r.payable) === 112500, "changed to 5%");
r = await one(`select * from invoice_set_retention('${D}', 0, 'Client released it')`);
ok(Number(r.retention) === 0 && Number(r.payable) === 117500, "removed: payable is total less the other deduction");
const h = await all(`select from_pct, to_pct, to_amount, reason, changed_by from invoice_retention_changes where invoice_id = '${D}' order by changed_at, to_pct desc`);
ok(h.length === 3 && h.every((x) => x.changed_by === ADM && x.reason), "every change is kept, with who and why");
ok(Number(h[0].from_pct) === 0 && Number(h[0].to_pct) === 10 && Number(h[0].to_amount) === 10000, "the first change: 0% → 10%");

// the rest of the lock stays
ok(/cannot be edited/.test(await err(`update invoices set retention = 1, payable = 1 where id = '${D}'`)), "retention cannot be changed by hand, only through the function");
ok(/cannot be edited/.test(await err(`update invoices set total = 1 where id = '${D}'`)), "the total stays locked");
await db.exec(`select set_config('app.invoicing', 'retention', false)`);
ok(/Only the retention/.test(await err(`update invoices set total = 1, retention = 1 where id = '${D}'`)), "even through the retention door, nothing else can change");
await db.exec(`select set_config('app.invoicing', '', false)`);
await db.exec(`set role authenticated`); const herr = await err(`insert into invoice_retention_changes (invoice_id, from_pct, from_amount, to_pct, to_amount, reason) values ('${D}', 0, 0, 1, 1, 'x')`);
ok(/permission|row-level|denied/.test(herr), "the history cannot be written directly (only by the function)");
await db.exec(`reset role`);

// receipts still work against the total; cancelled invoices cannot change
await db.exec(`insert into invoice_receipts (invoice_id, amount, tds_amount) values ('${D}', 100000, 1000)`);
r = await one(`select * from invoice_set_retention('${D}', 10, 'Client held 10% when paying')`);
ok(Number(r.retention) === 10000, "retention can be added after a receipt (what the client actually paid)");
const C = await bill(2, 0); await one(`select issue_invoice('${C}') n`); await one(`select cancel_invoice('${C}', 'Wrong period')`);
ok(/cancelled/.test(await err(`select invoice_set_retention('${C}', 10, 'x')`)), "a cancelled invoice cannot change");
t.done();
