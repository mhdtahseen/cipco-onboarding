import { PGlite } from "@electric-sql/pglite";
import { migration, payrollGuards } from "./lib.mjs";
const db = new PGlite();
await db.exec(`create role authenticated; create role anon; create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.app_role() returns text language sql as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.is_admin() returns boolean language sql as $$ select public.app_role() = 'admin' $$;
create function public.is_staff() returns boolean language sql as $$ select public.app_role() in ('admin','staff') $$;
create function public.can_attend(p uuid) returns boolean language sql as $$ select public.app_role() in ('admin','staff','attendance') $$;
create function public.inventory_on_portal(p uuid) returns boolean language sql as $$ select false $$;
create table taken (bill uuid, reason text);
create function public.inventory_take_back(p uuid, r text) returns void language sql as $$ insert into taken values (p, r) $$;
create table notes (who uuid, title text, body text);
create function public.notify(u uuid[], c text, t text, b text, url text, p uuid default null, d text default null, x boolean default false) returns void language sql as $$ insert into notes select unnest(u), t, b $$;
create function public.notif_audience(w text, m text default null, p uuid default null, n int default 1) returns setof uuid language sql as $$ select null::uuid where false $$;
create function public.notif_proj(p uuid) returns text language sql as $$ select 'JSL' $$;
create table inventory_bills (id uuid primary key default gen_random_uuid(), project_id uuid, vendor_name text, vendor_gstin text default '', bill_no text, bill_date date, bill_total numeric, status text, kind text default 'bill', jsl_status text default 'none', voided_at timestamptz, void_reason text, created_by uuid);
create table inventory_bill_events (id uuid primary key default gen_random_uuid(), bill_id uuid references inventory_bills(id), kind text not null check (kind in ('submitted','returned','approved','recorded','reopened','voided')), note text default '', created_by uuid default auth.uid(), created_at timestamptz default now());
create trigger notif_purchase_trg after insert on inventory_bill_events for each row execute function public.inventory_dummy();`.replace(/create trigger[^;]+;/, ""));
const mig = migration("2026-12-bill-reject"); await db.exec(mig); await db.exec(mig);
await db.exec(`create trigger notif_purchase_trg after insert on inventory_bill_events for each row execute function public.notif_purchase();`);
let pass = 0, fail = 0; const ok = (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } };
const err = async (q) => { try { await db.query(q); return ""; } catch (e) { return e.message; } };
const one = async (q) => (await db.query(q)).rows[0];
const P = "00000000-0000-0000-0000-0000000000a1", SUP = "00000000-0000-0000-0000-000000000055";
await db.exec(`insert into inventory_bills (id, project_id, vendor_name, vendor_gstin, bill_no, bill_date, bill_total, status) values
 ('00000000-0000-0000-0000-000000000001', '${P}', 'Arihant Trade World', '24AAXFA5297L1ZN', '26-27/4042', '2026-12-13', 8956, 'recorded'),
 ('00000000-0000-0000-0000-000000000002', '${P}', 'arihant trade world.', '', '4042', '2026-12-14', 8956, 'submitted'),
 ('00000000-0000-0000-0000-000000000003', '${P}', 'S.M.B. Trading', '', 'No.1', '2026-12-05', 1360, 'recorded'),
 ('00000000-0000-0000-0000-000000000004', '${P}', 'SMB TRADING', '', 'No.2', '2026-12-09', 500, 'submitted'),
 ('00000000-0000-0000-0000-000000000005', '${P}', 'Other Shop', '', '4042', '2026-12-14', 8956, 'submitted');
insert into inventory_bill_events (bill_id, kind, created_by) values ('00000000-0000-0000-0000-000000000002', 'submitted', '${SUP}')`);
await db.exec(`select set_config('test.role', 'attendance', false)`);
const d = (await db.query(`select * from inventory_bill_dupes('00000000-0000-0000-0000-000000000002')`)).rows;
ok(d.length === 1 && d[0].bill_no === "26-27/4042", "4042 matches 26-27/4042 (dots and case ignored)");
ok((await db.query(`select * from inventory_bill_dupes('00000000-0000-0000-0000-000000000004')`)).rows.length === 0, "No.2 is not No.1 (single digits ignored, totals differ)");
ok((await db.query(`select * from inventory_bill_dupes('00000000-0000-0000-0000-000000000005')`)).rows.length === 0, "same number from another vendor is not a duplicate");
await db.exec(`select set_config('test.role', 'staff', false)`);
ok(/Only an Admin can reject/.test(await err(`select inventory_reject_bill('00000000-0000-0000-0000-000000000002', 'duplicate', '', '00000000-0000-0000-0000-000000000001')`)), "Operations cannot reject");
ok(/Only an Admin can void/.test(await err(`select inventory_void_bill('00000000-0000-0000-0000-000000000001', 'x')`)), "Operations cannot void a recorded bill");
await db.exec(`select set_config('test.role', 'admin', false); select set_config('test.uid', '00000000-0000-0000-0000-000000000099', false)`);
ok(/Choose the bill it duplicates/.test(await err(`select inventory_reject_bill('00000000-0000-0000-0000-000000000002', 'duplicate', '', null)`)), "a duplicate needs the bill");
ok(/Only an entry sent for approval/.test(await err(`select inventory_reject_bill('00000000-0000-0000-0000-000000000001', 'not_ours', '', null)`)), "a recorded bill is voided, not rejected");
ok(/Give the reason/.test(await err(`select inventory_reject_bill('00000000-0000-0000-0000-000000000004', 'other', ' ', null)`)), "other needs a reason");
ok(!(await err(`select inventory_reject_bill('00000000-0000-0000-0000-000000000002', 'duplicate', '', '00000000-0000-0000-0000-000000000001')`)), "an Admin rejects as duplicate");
const b = await one(`select * from inventory_bills where id='00000000-0000-0000-0000-000000000002'`);
ok(b.voided_at && b.duplicate_of === "00000000-0000-0000-0000-000000000001" && /Rejected: Duplicate of bill 26-27\/4042 \(Arihant Trade World, 13 Dec 2026, ₹8,956.00\), already recorded/.test(b.void_reason), "kept, void, with the reason: " + b.void_reason);
ok((await one(`select count(*) n from inventory_bill_events where kind='rejected'`)).n == 1, "in the history");
const n = await one(`select * from notes`); ok(n && n.who === SUP && /^Rejected:/.test(n.title), "the submitter is told: " + (n && n.title + " — " + n.body));
ok(/already void/.test(await err(`select inventory_reject_bill('00000000-0000-0000-0000-000000000002', 'not_ours', '', null)`)), "cannot reject twice");
ok(!(await err(`select inventory_void_bill('00000000-0000-0000-0000-000000000001', 'x')`)), "an Admin can still void a recorded bill");
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
process.exitCode = typeof fail !== "undefined" && fail ? 1 : 0;
