// Measurements and the abstract (2026-12-abstract.sql): the weight and quantity are worked out per kind in the line's unit (never typed), parts and notes
// count nothing, a share (pct) scales a row, a draft bill takes the unbilled rows, an issued bill locks them, and a cancelled bill releases them.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001", C = "'00000000-0000-0000-0000-0000000000c1'", WO = "'00000000-0000-0000-0000-0000000000a1'";
const MT = "'00000000-0000-0000-0000-0000000000b1'", IND = "'00000000-0000-0000-0000-0000000000b2'", EA = "'00000000-0000-0000-0000-0000000000b3'";
const t = await setup(`create table projects (id uuid primary key, name text); create table ref_counters (kind text, year int, last int, primary key (kind, year));`);
const { db, ok, err, one, all, as } = t;
await t.run("2026-10-invoicing"); await t.run("2026-12-abstract");
await as("admin", ADM);
await db.exec(`insert into clients (id, name, state_code) values (${C}, 'Client', '24');
insert into work_orders (id, client_id, wo_no, title) values (${WO}, ${C}, 'PO1', 'SGL line'), ('00000000-0000-0000-0000-0000000000a2', ${C}, 'PO2', 'Other');
insert into work_order_items (id, work_order_id, sort, description, unit, qty, rate) values (${MT}, ${WO}, 1, 'Trench covers', 'MT', 12, 15000), (${IND}, ${WO}, 2, 'Pipeline', 'ind', 6060, 160), (${EA}, ${WO}, 3, 'Valves', 'EA', 20, 200),
  ('00000000-0000-0000-0000-0000000000b9', '00000000-0000-0000-0000-0000000000a2', 1, 'Other', 'MT', 5, 100);`);
const add = (item, cols, vals) => one(`insert into wo_measurements (work_order_id, work_order_item_id, ${cols}) values (${WO}, ${item}, ${vals}) returning *`);

// the sums of the site notebook's trench cover sheet
let r = await add(MT, "kind, label, l_mm, b_mm, t_mm, nos", "'plate', 'Chequer plate', 895, 1265, 6, 36");
ok(Number(r.weight_kg) === 1919.72 && Number(r.qty) === 1.91972, "plate: 36 x 895 x 1265 x 6 mm = 1,919.72 kg = 1.91972 MT");
r = await add(MT, "kind, label, l_mm, unit_wt, nos", "'length', 'Bar 12 dia', 450, 0.888, 72");
ok(Number(r.weight_kg) === 28.77, "length: 72 x 450 mm x 0.888 kg/m = 28.77 kg");
r = await add(MT, "kind, label, unit_wt, nos, ref", "'weight', 'Uncoiler', 12500, 1, 'PL-7'");
ok(Number(r.weight_kg) === 12500 && Number(r.qty) === 12.5, "weight: 12,500 kg from the packing list = 12.5 MT");
r = await add(MT, "kind, label", "'weight', 'Welder unit'");
ok(Number(r.weight_kg) === 0 && Number(r.qty) === 0, "equipment listed without a weight counts nothing yet");
r = await add(MT, "kind, label, unit_wt, is_part", "'weight', 'Coil skid', 900, true");
ok(Number(r.weight_kg) === 900 && Number(r.qty) === 0, "a part of the row above is listed with its weight but not counted");
r = await add(MT, "kind, label, unit_wt, pct", "'weight', 'Recoiler', 10000, 70");
ok(Number(r.weight_kg) === 7000 && Number(r.qty) === 7, "a 70% share of 10,000 kg = 7 MT");
r = await add(MT, "kind, label", "'note', 'Hold-up: angle not available at site'");
ok(Number(r.qty) === 0, "a note counts nothing");
r = await add(IND, "kind, label, dia_in, length_m", "'pipe', '8 inch fire hydrant line', 8, 650");
ok(Number(r.qty) === 5200, "pipe: 8 inch x 650 m = 5,200 inch-dia-metre");
r = await add(EA, "kind, label, nos", "'count', 'Valve 6 inch', 4");
ok(Number(r.qty) === 4, "count: 4");
ok(/length, breadth and thickness/.test(await err(`insert into wo_measurements (work_order_id, work_order_item_id, kind, label, l_mm, b_mm) values (${WO}, ${MT}, 'plate', 'x', 1, 1)`)), "a plate needs all three sizes");
ok(/not by weight/.test(await err(`insert into wo_measurements (work_order_id, work_order_item_id, kind, label, unit_wt) values (${WO}, ${IND}, 'weight', 'x', 5)`)), "a weight row on a line measured in ind is refused");
ok(/not on this work order/.test(await err(`insert into wo_measurements (work_order_id, work_order_item_id, kind, label) values (${WO}, '00000000-0000-0000-0000-0000000000b9', 'note', 'x')`)), "a line of another work order is refused");
await db.exec(`update wo_measurements set qty = 999, weight_kg = 999 where label = 'Chequer plate'`);
ok(Number((await one(`select qty from wo_measurements where label = 'Chequer plate'`)).qty) === 1.91972, "the quantity cannot be typed: it is worked out again");

// a draft bill takes the unbilled rows; a held row waits
await db.exec(`update wo_measurements set hold = true where label = 'Valve 6 inch'`);
const bill = async (n) => { const id = (await one(`insert into invoices (work_order_id, client_id, bill_no, invoice_date, total) values (${WO}, ${C}, ${n}, '2026-12-24', 100) returning id`)).id;
  await db.exec(`insert into invoice_items (invoice_id, work_order_item_id, description, rate, qty, cum_qty, amount) values ('${id}', ${MT}, 'Trench covers', 15000, 1, 1, 15000)`); return id; };
const B1 = await bill(1);
await as("staff", "00000000-0000-0000-0000-000000000053");
ok(/Only an Admin/.test(await err(`select invoice_take_measurements('${B1}')`)), "Operations cannot prepare a bill");
await as("admin", ADM);
ok((await one(`select invoice_take_measurements('${B1}') n`)).n === 7, "the draft takes the 7 rows that count: not billed, not held, weighed");
const left = (await all(`select label from wo_measurements where invoice_id is null order by label`)).map((x) => x.label).join(", ");
ok(left === "Valve 6 inch, Welder unit", "the held row and the equipment without a weight stay for a later bill");
ok(!(await err(`update wo_measurements set nos = 35 where label = 'Chequer plate'`)), "on a draft the rows can still be corrected");
await db.exec(`update wo_measurements set nos = 36 where label = 'Chequer plate'`);
await one(`select issue_invoice('${B1}') n`);
ok(/issued invoice/.test(await err(`update wo_measurements set nos = 1 where label = 'Chequer plate'`)), "issued: its measurements are locked");
ok(/issued invoice/.test(await err(`delete from wo_measurements where label = 'Recoiler'`)), "issued: they cannot be removed");
ok(/draft bill/.test(await err(`update wo_measurements set invoice_id = '${B1}' where label = 'Valve 6 inch'`)), "nothing can be added to an issued bill");
ok(/Only a draft/.test(await err(`select invoice_take_measurements('${B1}')`)), "an issued bill takes nothing more");

// cancelled: released, and the corrected bill takes them again
await one(`select cancel_invoice('${B1}', 'Quantities corrected to the measurements')`);
ok((await one(`select count(*)::int n from wo_measurements where invoice_id is not null`)).n === 0, "cancelled: the measurements are released");
ok(!(await err(`update wo_measurements set nos = 2 where label = 'Recoiler'`)), "and can be corrected");
const B2 = await bill(1);
ok((await one(`select invoice_take_measurements('${B2}') n`)).n === 7, "the corrected Bill 1 takes them again");
// a line with nothing measured yet stays whole: its list, parts and notes are not taken
await db.exec(`insert into work_order_items (id, work_order_id, sort, description, unit, qty, rate) values ('00000000-0000-0000-0000-0000000000b4', ${WO}, 4, 'Erection', 'MT', 130, 9500);
insert into wo_measurements (work_order_id, work_order_item_id, kind, label, is_part) values (${WO}, '00000000-0000-0000-0000-0000000000b4', 'weight', 'Entry coil car', false), (${WO}, '00000000-0000-0000-0000-0000000000b4', 'weight', 'Coil skid', true), (${WO}, '00000000-0000-0000-0000-0000000000b4', 'note', 'Weights to follow', false)`);
ok((await one(`select invoice_take_measurements('${B2}') n`)).n === 0, "a line with nothing measured yet is left alone");
await db.exec(`delete from invoices where id = '${B2}'`);
ok((await one(`select count(*)::int n from wo_measurements where invoice_id is null`)).n === 12, "a deleted draft gives them back");
t.done();
