// Rental vendors (2026-12-rental-vendors.sql): a third vendor type in Site supplies; Keshar Enterprise (rentals only) becomes one, a crane vendor stays;
// recording rented items needs a rental vendor. (The rest of rental_create is exercised by the app; here only its vendor check.)
import { setup } from "./lib.mjs";
const t = await setup(`
create table projects (id uuid primary key, status text default 'active', jsl_portal boolean default false);
create table gas_vendors (id uuid primary key default gen_random_uuid(), name text, kind text check (kind in ('gas', 'equipment')), active boolean default true);
create table gas_project_vendors (project_id uuid, vendor_id uuid, outside boolean default false, primary key (project_id, vendor_id));
create table equipment_items (id uuid primary key default gen_random_uuid(), vendor_id uuid);
create table equipment_hires (id uuid primary key default gen_random_uuid(), vendor_id uuid);
insert into projects (id) values ('00000000-0000-0000-0000-0000000000a1');
insert into gas_vendors (name, kind) values ('Patel Cranes', 'equipment'), ('Keshar Enterprise', 'equipment'), ('RK Gas World', 'gas');
insert into equipment_items (vendor_id) select id from gas_vendors where name = 'Patel Cranes';`);
const { ok, err, one, as } = t;
await t.run("2026-12-rental-vendors");
const kind = async (n) => (await one(`select kind from gas_vendors where name = '${n}'`)).kind;
ok(await kind("Keshar Enterprise") === "rental", "Keshar Enterprise (no machines) is a rental vendor");
ok(await kind("Patel Cranes") === "equipment" && await kind("RK Gas World") === "gas", "the crane and gas vendors are unchanged");
ok(!(await err(`insert into gas_vendors (name, kind) values ('New rentals', 'rental')`)), "a new rental vendor can be added");
ok(/check/.test(await err(`insert into gas_vendors (name, kind) values ('Odd', 'other')`)), "no other type");
await as("staff");
const P = "'00000000-0000-0000-0000-0000000000a1'";
const crane = (await one(`select id from gas_vendors where name = 'Patel Cranes'`)).id;
ok(/rental vendor/.test(await err(`select rental_create(${P}, '${crane}', current_date, '', '', null, '', '[]'::jsonb, null)`)), "rented items cannot be recorded against a crane vendor");
t.done();
