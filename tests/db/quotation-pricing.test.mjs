// Quotation pricing (2026-12-quotation-pricing.sql): the "supplied by the client, at our cost" list and how its cost is settled; three more library kinds;
// discarding a revision brings the list back with the rest of the issued version, including a version kept before the migration.
import { setup } from "./lib.mjs";
const ADM = "00000000-0000-0000-0000-000000000001";
const t = await setup(`create table projects (id uuid primary key); create table clients (id uuid primary key);
create table quotations (id uuid primary key default gen_random_uuid(), ref_no text unique, status text not null default 'draft' check (status in ('draft','issued')), quote_date date not null default current_date,
  client_name text not null, client_short text not null default '', client_address text not null default '', kind_attn text not null default '', subject text not null default '', intro text not null default '',
  items jsonb not null default '[]', show_total boolean not null default false, show_gst boolean not null default false, notes jsonb not null default '[]', terms jsonb not null default '[]',
  include_scope boolean not null default false, scope jsonb not null default '[]', client_supply jsonb not null default '[]', our_supply jsonb not null default '[]', signatory text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), client_id uuid, project_id uuid);
create table quote_library (id uuid primary key default gen_random_uuid(), kind text not null check (kind in ('scope','client_supply','our_supply','note','payment_terms')), tag text, body text not null, default_on boolean not null default false, sort_order int not null default 100, active boolean not null default true);`);
const { db, ok, err, one, as } = t;
await t.run("2026-12-quotation-revise");
await as("staff", ADM);
// a quotation issued and revised BEFORE this migration: its kept version has no client_cost
const old = (await one(`insert into quotations (client_name, subject) values ('Client', 'Old offer') returning id`)).id;
await db.exec(`update quotations set status = 'issued', ref_no = 'Q/OLD' where id = '${old}'`);
await one(`select quotation_reopen('${old}', 'Before the pricing migration') r`);

await t.run("2026-12-quotation-pricing");
await as("staff", ADM);
const id = (await one(`insert into quotations (client_name, subject) values ('Client', 'New offer') returning id, client_cost, client_cost_mode`));
ok(Array.isArray(id.client_cost) && id.client_cost.length === 0 && id.client_cost_mode === "either", "a new quotation: an empty at-our-cost list, settled either way as agreed");
ok(/check/i.test(await err(`update quotations set client_cost_mode = 'barter' where id = '${id.id}'`)), "the settlement is one of direct, deduct or either");
for (const k of ["client_cost", "item_includes", "item_excludes"]) ok(!(await err(`insert into quote_library (kind, tag, body) values ('${k}', 'Dismantling of equipment', 'x')`)), `the library takes ${k}`);
ok(/check/i.test(await err(`insert into quote_library (kind, body) values ('anything', 'x')`)), "and still refuses an unknown kind");

// issued with the list, revised, changed, then the revision discarded: the list comes back as issued
const Q = `'${id.id}'`;
await db.exec(`update quotations set client_cost = '["Oxygen and LPG cylinders","Use of the canteen"]', client_cost_mode = 'deduct' where id = ${Q}`);
await db.exec(`update quotations set status = 'issued', ref_no = 'Q/NEW' where id = ${Q}`);
await one(`select quotation_reopen(${Q}, 'Gas paid directly') r`);
await db.exec(`update quotations set client_cost = '["Oxygen and LPG cylinders"]', client_cost_mode = 'direct' where id = ${Q}`);
await one(`select quotation_restore(${Q}) r`);
let q = await one(`select status, client_cost, client_cost_mode from quotations where id = ${Q}`);
ok(q.status === "issued" && q.client_cost.length === 2 && q.client_cost_mode === "deduct", "discarding the revision brings back the at-our-cost list and its settlement as issued");

// the version kept before the migration has no such keys: it comes back with an empty list
await db.exec(`update quotations set client_cost = '["Something added in the revision"]' where id = '${old}'`);
await one(`select quotation_restore('${old}') r`);
q = await one(`select status, client_cost, client_cost_mode from quotations where id = '${old}'`);
ok(q.status === "issued" && q.client_cost.length === 0 && q.client_cost_mode === "either", "a version kept before the migration comes back with an empty list");
t.done();
