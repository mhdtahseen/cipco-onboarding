-- Hired machines, step 1 of 4 (docs/HIRED_MACHINES.md): hires, machine and operator swaps, documents for outside vendors. Run AFTER 2026-11-consumables.sql
-- and 2026-11-equipment-claims.sql. Safe to run again.
--   * equipment_hires: one vendor supplying a job on one project from an on-hire date (to an off-hire date). On call (hourly / daily, today's rates) or monthly.
--   * equipment_hire_units: which machine is on the hire, with dates. The vendor swapping the machine = this unit ends, another starts; the hire goes on.
--   * equipment_operators (per vendor) and equipment_operator_stints (who operates on a hire, with dates; changing the operator = a new stint).
--   * gas_project_vendors.outside: the vendor is from outside this plant (set per project: Patel Cranes is inside JSL, but outside at another plant).
--     Outside hires need documents: machine RC, insurance, Form 10, PUC; operator licence and Aadhaar. Missing or expired = a warning on Start (the site can
--     still start; the Admin is told). The Admin can mark a document (or all of them) "allowed without", with a reason.
--   * Every hour log is tied to the hire the machine was on that day; a machine that is on no hire cannot be logged.
-- Existing data: every equipment vendor linked to a project becomes an on-call, inside hire with its machines, from its first log; old logs are tied to it.

alter table public.equipment_items drop constraint if exists equipment_items_type_check;
alter table public.equipment_items add constraint equipment_items_type_check check (type in ('crane', 'farana', 'forklift', 'manlift', 'truck', 'other'));
alter table public.gas_project_vendors add column if not exists outside boolean not null default false;

create table if not exists public.equipment_hires (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  vendor_id uuid not null references public.gas_vendors(id),
  basis text not null default 'on_call' check (basis in ('on_call', 'monthly')),
  title text not null default '',                       -- e.g. "Farana for pipe rack erection"
  on_hire date not null,
  off_hire date,                                        -- empty: still on hire
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  check (off_hire is null or off_hire >= on_hire)
);
create index if not exists equipment_hires_project on public.equipment_hires (project_id, on_hire desc);

create table if not exists public.equipment_hire_units (
  id uuid primary key default gen_random_uuid(),
  hire_id uuid not null references public.equipment_hires(id) on delete cascade,
  item_id uuid not null references public.equipment_items(id),
  from_date date not null,
  to_date date,                                         -- empty: on site now
  note text not null default '',                        -- e.g. "swapped: hydraulic leak"
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (to_date is null or to_date >= from_date)
);
create index if not exists equipment_hire_units_hire on public.equipment_hire_units (hire_id);
create index if not exists equipment_hire_units_item on public.equipment_hire_units (item_id);

create table if not exists public.equipment_operators (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.gas_vendors(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  phone text not null default '',
  licence_no text not null default '',
  aadhaar_last4 text not null default '' check (aadhaar_last4 ~ '^([0-9]{4})?$'),   -- only the last 4 digits are kept; the card itself is a document
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists public.equipment_operator_stints (
  id uuid primary key default gen_random_uuid(),
  hire_id uuid not null references public.equipment_hires(id) on delete cascade,
  operator_id uuid not null references public.equipment_operators(id),
  item_id uuid references public.equipment_items(id),   -- the machine they operate (empty: any machine on the hire)
  from_date date not null,
  to_date date,
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (to_date is null or to_date >= from_date)
);
create index if not exists equipment_operator_stints_hire on public.equipment_operator_stints (hire_id);

-- one row per uploaded copy; the newest one not archived is the current one
create table if not exists public.equipment_docs (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.equipment_items(id) on delete cascade,
  operator_id uuid references public.equipment_operators(id) on delete cascade,
  kind text not null,
  doc_no text not null default '',
  valid_until date,
  file_path text not null check (file_path ~ '^machines/[0-9a-f-]{36}/'),
  file_name text not null default '',
  uploaded_by uuid default auth.uid(),
  uploaded_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint equipment_docs_owner check ((item_id is null) <> (operator_id is null)),
  constraint equipment_docs_kind check ((item_id is not null and kind in ('rc', 'insurance', 'form10', 'puc')) or (operator_id is not null and kind in ('licence', 'aadhaar'))),
  constraint equipment_docs_valid check (kind not in ('insurance', 'form10', 'puc', 'licence') or valid_until is not null)
);
create index if not exists equipment_docs_item on public.equipment_docs (item_id) where item_id is not null;
create index if not exists equipment_docs_operator on public.equipment_docs (operator_id) where operator_id is not null;

create table if not exists public.equipment_doc_waivers (
  id uuid primary key default gen_random_uuid(),
  item_id uuid references public.equipment_items(id) on delete cascade,
  operator_id uuid references public.equipment_operators(id) on delete cascade,
  kind text not null check (kind in ('rc', 'insurance', 'form10', 'puc', 'licence', 'aadhaar', 'all')),
  reason text not null check (btrim(reason) <> ''),
  waived_by uuid default auth.uid(),
  waived_at timestamptz not null default now(),
  revoked_by uuid,
  revoked_at timestamptz,
  constraint equipment_doc_waivers_owner check ((item_id is null) <> (operator_id is null))
);

create table if not exists public.equipment_doc_notices (   -- expiry reminders already sent (30 days, 7 days, on the day): written by the 5-minute job only
  doc_id uuid not null references public.equipment_docs(id) on delete cascade,
  kind text not null check (kind in ('30', '7', '0')),
  sent_at timestamptz not null default now(),
  primary key (doc_id, kind)
);

alter table public.equipment_logs add column if not exists hire_id uuid references public.equipment_hires(id);
alter table public.equipment_logs add column if not exists docs_warning text;   -- what was missing or expired when it was started (outside hires)

-- ---------- who ----------
create or replace function public.hire_project(p_hire uuid) returns uuid language sql stable security definer set search_path = public as $$
  select project_id from public.equipment_hires where id = p_hire $$;
-- adding machines, operators, documents and swaps on a project: the Site Engineer, Operations, Admin
create or replace function public.machines_can_site(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('site_engineer', 'staff', 'admin'), false) and public.can_attend(p_project) $$;
-- a vendor's machines and operators: anyone who can work on a project that vendor is linked to (or Operations / Admin)
create or replace function public.machines_vendor_site(p_vendor uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff() or exists (select 1 from public.gas_project_vendors pv where pv.vendor_id = p_vendor and public.machines_can_site(pv.project_id)) $$;
create or replace function public.machines_vendor_see(p_vendor uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff() or public.is_viewer() or exists (select 1 from public.gas_project_vendors pv where pv.vendor_id = p_vendor and public.can_attend(pv.project_id)) $$;

-- ---------- documents: what is missing or expired on a day ----------
create or replace function public.machine_doc_label(k text) returns text language sql immutable as $$
  select case k when 'rc' then 'RC' when 'insurance' then 'Insurance' when 'form10' then 'Form 10' when 'puc' then 'PUC' when 'licence' then 'Licence' when 'aadhaar' then 'Aadhaar' else k end $$;
create or replace function public.machine_doc_issues_of(p_item uuid, p_operator uuid, p_date date) returns text[] language plpgsql stable security definer set search_path = public as $$
declare k text; d record; out text[] := '{}';
begin
  if exists (select 1 from public.equipment_doc_waivers w where w.revoked_at is null and w.kind = 'all' and (w.item_id = p_item or w.operator_id = p_operator)) then return out; end if;
  foreach k in array case when p_item is not null then array['rc', 'insurance', 'form10', 'puc'] else array['licence', 'aadhaar'] end loop
    if exists (select 1 from public.equipment_doc_waivers w where w.revoked_at is null and w.kind = k and (w.item_id = p_item or w.operator_id = p_operator)) then continue; end if;
    select * into d from public.equipment_docs x where x.kind = k and x.archived_at is null and (x.item_id = p_item or x.operator_id = p_operator) order by x.uploaded_at desc limit 1;
    if not found then out := out || (public.machine_doc_label(k) || ' missing');
    elsif d.valid_until is not null and d.valid_until < p_date then out := out || (public.machine_doc_label(k) || ' expired ' || to_char(d.valid_until, 'FMDD Mon YYYY')); end if;
  end loop;
  return out;
end $$;
/** An outside hire's machine on a day: its own documents, and those of whoever operates it then (or "no operator recorded"). Inside: nothing. */
create or replace function public.machine_doc_issues(p_project uuid, p_item uuid, p_date date) returns text[] language plpgsql stable security definer set search_path = public as $$
declare v uuid; h uuid; o record; out text[]; n int := 0;
begin
  select vendor_id into v from public.equipment_items where id = p_item;
  if not coalesce((select outside from public.gas_project_vendors where project_id = p_project and vendor_id = v), false) then return '{}'; end if;
  out := public.machine_doc_issues_of(p_item, null, p_date);
  select hr.id into h from public.equipment_hires hr join public.equipment_hire_units u on u.hire_id = hr.id
   where hr.project_id = p_project and u.item_id = p_item and hr.voided_at is null and p_date between hr.on_hire and coalesce(hr.off_hire, 'infinity'::date)
     and p_date between u.from_date and coalesce(u.to_date, 'infinity'::date) limit 1;
  for o in select op.id, op.name from public.equipment_operator_stints s join public.equipment_operators op on op.id = s.operator_id
            where s.hire_id = h and (s.item_id is null or s.item_id = p_item) and p_date between s.from_date and coalesce(s.to_date, 'infinity'::date) loop
    n := n + 1; out := out || array(select o.name || ': ' || lower(x) from unnest(public.machine_doc_issues_of(null, o.id, p_date)) x);
  end loop;
  if n = 0 then out := out || 'No operator recorded'::text; end if;
  return out;
end $$;

-- ---------- guards ----------
-- a hire's vendor is linked to its project; only Operations / Admin open, change or end a hire
create or replace function public.equipment_hire_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('cipco.machines_seed', true), '') = 'on' then return new; end if;   -- the set-up of existing data below
  if not public.is_staff() then raise exception 'Only Operations or the Admin can open or change a hire.'; end if;
  if tg_op = 'UPDATE' and (new.project_id <> old.project_id or new.vendor_id <> old.vendor_id) then raise exception 'A hire cannot move to another project or vendor: end it and open a new one.'; end if;
  if not exists (select 1 from public.gas_vendors where id = new.vendor_id and kind = 'equipment') then raise exception 'That is not an equipment vendor.'; end if;
  insert into public.gas_project_vendors (project_id, vendor_id) values (new.project_id, new.vendor_id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists equipment_hire_guard_trg on public.equipment_hires;
create trigger equipment_hire_guard_trg before insert or update on public.equipment_hires for each row execute function public.equipment_hire_guard();

-- machines on a hire: the vendor's own machines, inside the hire's dates, one hire at a time per machine
create or replace function public.equipment_unit_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare h record;
begin
  if coalesce(current_setting('cipco.machines_seed', true), '') = 'on' then return new; end if;   -- the set-up of existing data below
  select * into h from public.equipment_hires where id = new.hire_id;
  if h.voided_at is not null then raise exception 'That hire is void.'; end if;
  if not public.machines_can_site(h.project_id) then raise exception 'Only the Site Engineer, Operations or the Admin can change the machines on a hire.'; end if;
  if (select vendor_id from public.equipment_items where id = new.item_id) is distinct from h.vendor_id then raise exception 'That machine belongs to another vendor.'; end if;
  if new.from_date < h.on_hire or (h.off_hire is not null and new.from_date > h.off_hire) then raise exception 'The machine must arrive within the hire''s dates.'; end if;
  if exists (select 1 from public.equipment_hire_units u join public.equipment_hires x on x.id = u.hire_id where u.item_id = new.item_id and u.id <> new.id and x.voided_at is null
              and daterange(u.from_date, coalesce(u.to_date, 'infinity'::date), '[]') && daterange(new.from_date, coalesce(new.to_date, 'infinity'::date), '[]')) then
    raise exception 'That machine is already on a hire on those dates.'; end if;
  return new;
end $$;
drop trigger if exists equipment_unit_guard_trg on public.equipment_hire_units;
create trigger equipment_unit_guard_trg before insert or update on public.equipment_hire_units for each row execute function public.equipment_unit_guard();

create or replace function public.equipment_stint_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare h record;
begin
  select * into h from public.equipment_hires where id = new.hire_id;
  if h.voided_at is not null then raise exception 'That hire is void.'; end if;
  if not public.machines_can_site(h.project_id) then raise exception 'Only the Site Engineer, Operations or the Admin can change the operators on a hire.'; end if;
  if (select vendor_id from public.equipment_operators where id = new.operator_id) is distinct from h.vendor_id then raise exception 'That operator is with another vendor.'; end if;
  if new.from_date < h.on_hire or (h.off_hire is not null and new.from_date > h.off_hire) then raise exception 'The operator must start within the hire''s dates.'; end if;
  return new;
end $$;
drop trigger if exists equipment_stint_guard_trg on public.equipment_operator_stints;
create trigger equipment_stint_guard_trg before insert or update on public.equipment_operator_stints for each row execute function public.equipment_stint_guard();

-- the "allowed without" is the Admin's alone
create or replace function public.equipment_waiver_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only the Admin can allow a machine or operator without a document.'; end if;
  if tg_op = 'INSERT' then new.waived_by := auth.uid(); new.waived_at := now(); new.revoked_by := null; new.revoked_at := null;
  else
    if new.reason <> old.reason or new.kind <> old.kind or new.item_id is distinct from old.item_id or new.operator_id is distinct from old.operator_id then raise exception 'Withdraw it and add a new one.'; end if;
    if new.revoked_at is not null and old.revoked_at is null then new.revoked_by := auth.uid(); new.revoked_at := now(); end if;
  end if;
  return new;
end $$;
drop trigger if exists equipment_waiver_guard_trg on public.equipment_doc_waivers;
create trigger equipment_waiver_guard_trg before insert or update on public.equipment_doc_waivers for each row execute function public.equipment_waiver_guard();

create or replace function public.equipment_doc_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.uploaded_by := auth.uid(); new.uploaded_at := now(); new.archived_at := null;
    -- the copy it replaces is kept, archived
    update public.equipment_docs set archived_at = now() where kind = new.kind and archived_at is null and (item_id = new.item_id or operator_id = new.operator_id);
  elsif new.file_path <> old.file_path or new.kind <> old.kind or new.item_id is distinct from old.item_id or new.operator_id is distinct from old.operator_id then
    raise exception 'Upload a new copy instead.';
  end if;
  return new;
end $$;
drop trigger if exists equipment_doc_guard_trg on public.equipment_docs;
create trigger equipment_doc_guard_trg before insert or update on public.equipment_docs for each row execute function public.equipment_doc_guard();

-- an hour log belongs to the hire the machine was on that day (runs after equipment_log_guard_trg, which sets work_date)
create or replace function public.equipment_log_hire() returns trigger language plpgsql security definer set search_path = public as $$
declare hid uuid;
begin
  if tg_op = 'UPDATE' and new.work_date is not distinct from old.work_date then return new; end if;
  select hr.id into hid from public.equipment_hires hr join public.equipment_hire_units u on u.hire_id = hr.id
   where hr.project_id = new.project_id and u.item_id = new.item_id and hr.voided_at is null
     and new.work_date between hr.on_hire and coalesce(hr.off_hire, 'infinity'::date) and new.work_date between u.from_date and coalesce(u.to_date, 'infinity'::date) limit 1;
  if tg_op = 'INSERT' then
    if hid is null then raise exception 'This machine is not on a hire on this project on %. Operations puts machines on a hire under Hires.', to_char(new.work_date, 'FMDD Mon'); end if;
    new.docs_warning := nullif(array_to_string(public.machine_doc_issues(new.project_id, new.item_id, new.work_date), ' · '), '');
  end if;
  if hid is not null then new.hire_id := hid; end if;
  return new;
end $$;
drop trigger if exists equipment_log_hire_trg on public.equipment_logs;
create trigger equipment_log_hire_trg before insert or update on public.equipment_logs for each row execute function public.equipment_log_hire();

-- started with documents missing: the Admin is told (once per machine per day)
create or replace function public.equipment_log_docs_notify() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.docs_warning is not null then
    perform public.notify(array(select public.notif_audience('admins')), 'site_supplies',
      coalesce(public.notif_proj(new.project_id), 'Site') || ': ' || (select name || coalesce(' · ' || nullif(identifier, ''), '') from public.equipment_items where id = new.item_id) || ' started without all documents',
      new.docs_warning, '/site-supplies', new.project_id, 'machine-docs:' || new.item_id || ':' || new.work_date, true);
  end if;
  return null;
end $$;
drop trigger if exists equipment_log_docs_notify_trg on public.equipment_logs;
create trigger equipment_log_docs_notify_trg after insert on public.equipment_logs for each row execute function public.equipment_log_docs_notify();
revoke all on function public.equipment_hire_guard(), public.equipment_unit_guard(), public.equipment_stint_guard(), public.equipment_waiver_guard(), public.equipment_doc_guard(),
  public.equipment_log_hire(), public.equipment_log_docs_notify() from public, anon, authenticated;

-- ---------- access ----------
alter table public.equipment_hires enable row level security;
alter table public.equipment_hire_units enable row level security;
alter table public.equipment_operators enable row level security;
alter table public.equipment_operator_stints enable row level security;
alter table public.equipment_docs enable row level security;
alter table public.equipment_doc_waivers enable row level security;
alter table public.equipment_doc_notices enable row level security;
do $$ declare t text; p text; begin
  foreach t in array array['equipment_hires','equipment_hire_units','equipment_operators','equipment_operator_stints','equipment_docs','equipment_doc_waivers'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop execute format('drop policy %I on public.%I', p, t); end loop;
  end loop;
end $$;
create policy "hires read" on public.equipment_hires for select to authenticated using (public.can_attend(project_id) or public.is_viewer());
create policy "hires write" on public.equipment_hires for all to authenticated using (public.is_staff()) with check (public.is_staff());
create policy "units read" on public.equipment_hire_units for select to authenticated using (public.can_attend(public.hire_project(hire_id)) or public.is_viewer());
create policy "units ins" on public.equipment_hire_units for insert to authenticated with check (public.machines_can_site(public.hire_project(hire_id)));
create policy "units upd" on public.equipment_hire_units for update to authenticated using (public.machines_can_site(public.hire_project(hire_id))) with check (public.machines_can_site(public.hire_project(hire_id)));
create policy "units del" on public.equipment_hire_units for delete to authenticated using (public.is_staff() and not exists (select 1 from public.equipment_logs l where l.hire_id = equipment_hire_units.hire_id and l.item_id = equipment_hire_units.item_id));
create policy "operators read" on public.equipment_operators for select to authenticated using (public.machines_vendor_see(vendor_id));
create policy "operators ins" on public.equipment_operators for insert to authenticated with check (public.machines_vendor_site(vendor_id));
create policy "operators upd" on public.equipment_operators for update to authenticated using (public.machines_vendor_site(vendor_id)) with check (public.machines_vendor_site(vendor_id));
create policy "stints read" on public.equipment_operator_stints for select to authenticated using (public.can_attend(public.hire_project(hire_id)) or public.is_viewer());
create policy "stints ins" on public.equipment_operator_stints for insert to authenticated with check (public.machines_can_site(public.hire_project(hire_id)));
create policy "stints upd" on public.equipment_operator_stints for update to authenticated using (public.machines_can_site(public.hire_project(hire_id))) with check (public.machines_can_site(public.hire_project(hire_id)));
create policy "stints del" on public.equipment_operator_stints for delete to authenticated using (public.is_staff());
create policy "docs read" on public.equipment_docs for select to authenticated using (public.machines_vendor_see(coalesce((select vendor_id from public.equipment_items where id = item_id), (select vendor_id from public.equipment_operators where id = operator_id))));
create policy "docs ins" on public.equipment_docs for insert to authenticated with check (public.machines_vendor_site(coalesce((select vendor_id from public.equipment_items where id = item_id), (select vendor_id from public.equipment_operators where id = operator_id))));
create policy "docs upd" on public.equipment_docs for update to authenticated using (public.machines_vendor_site(coalesce((select vendor_id from public.equipment_items where id = item_id), (select vendor_id from public.equipment_operators where id = operator_id))));
create policy "waivers read" on public.equipment_doc_waivers for select to authenticated using (public.app_role() is not null and public.app_role() <> 'none');
create policy "waivers write" on public.equipment_doc_waivers for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- the Site Engineer adds the vendor's replacement machine himself (no rates: those stay with Operations / Admin)
drop policy if exists "equipment_items site ins" on public.equipment_items;
create policy "equipment_items site ins" on public.equipment_items for insert to authenticated with check (public.machines_vendor_site(vendor_id));
drop policy if exists "equipment_items site upd" on public.equipment_items;
create policy "equipment_items site upd" on public.equipment_items for update to authenticated using (public.machines_vendor_site(vendor_id)) with check (public.machines_vendor_site(vendor_id));

-- ---------- expiry reminders (the 5-minute job, 9 am to 9 pm India time): 30 days, 7 days and on the day, only for documents of machines and operators on an outside hire now ----------
create or replace function public.machine_doc_reminders(p_now timestamptz default now()) returns int language plpgsql security definer set search_path = public as $$
declare loc timestamp := p_now at time zone 'Asia/Kolkata'; d date := loc::date; r record; k text; sent int := 0; who uuid[];
begin
  if extract(hour from loc) < 9 or extract(hour from loc) >= 21 then return 0; end if;
  for r in
    with cur as (select distinct on (coalesce(x.item_id, x.operator_id), x.kind) x.* from public.equipment_docs x where x.archived_at is null and x.valid_until is not null
                  order by coalesce(x.item_id, x.operator_id), x.kind, x.uploaded_at desc),
         live as (select hr.project_id, u.item_id, null::uuid operator_id from public.equipment_hires hr join public.equipment_hire_units u on u.hire_id = hr.id
                   join public.gas_project_vendors pv on pv.project_id = hr.project_id and pv.vendor_id = hr.vendor_id and pv.outside
                   where hr.voided_at is null and coalesce(hr.off_hire, d) >= d and coalesce(u.to_date, d) >= d
                  union
                  select hr.project_id, null, s.operator_id from public.equipment_hires hr join public.equipment_operator_stints s on s.hire_id = hr.id
                   join public.gas_project_vendors pv on pv.project_id = hr.project_id and pv.vendor_id = hr.vendor_id and pv.outside
                   where hr.voided_at is null and coalesce(hr.off_hire, d) >= d and coalesce(s.to_date, d) >= d)
    select distinct on (c.id) c.*, l.project_id, (c.valid_until - d) left_days,
      coalesce((select name || coalesce(' · ' || nullif(identifier, ''), '') from public.equipment_items where id = c.item_id), (select name from public.equipment_operators where id = c.operator_id)) who_name
    from cur c join live l on l.item_id = c.item_id or l.operator_id = c.operator_id
    where c.valid_until - d <= 30
  loop
    k := case when r.left_days <= 0 then '0' when r.left_days <= 7 then '7' else '30' end;
    if exists (select 1 from public.equipment_doc_notices where doc_id = r.id and kind = k) then continue; end if;
    insert into public.equipment_doc_notices (doc_id, kind) values (r.id, k);
    who := public.notif_union(array(select public.notif_audience('admins')), public.project_site_engineers(r.project_id));
    perform public.notify(who, 'site_supplies',
      r.who_name || ': ' || public.machine_doc_label(r.kind) || case when r.left_days < 0 then ' expired on ' when r.left_days = 0 then ' expires today' else ' expires on ' end || case when r.left_days = 0 then '' else to_char(r.valid_until, 'FMDD Mon') end,
      'Upload the renewed copy under Site supplies → Equipment → Hires.', '/site-supplies', r.project_id, 'machine-doc:' || r.id || ':' || k, k = '0');
    sent := sent + 1;
  end loop;
  return sent;
end $$;
revoke all on function public.machine_doc_reminders(timestamptz) from public, anon, authenticated;

-- ---------- existing data: each linked equipment vendor with machines becomes an on-call, inside hire ----------
do $$ declare l record; hid uuid; first date; begin
  perform set_config('cipco.machines_seed', 'on', true);
  for l in select pv.project_id, pv.vendor_id from public.gas_project_vendors pv join public.gas_vendors v on v.id = pv.vendor_id
            where v.kind = 'equipment' and exists (select 1 from public.equipment_items i where i.vendor_id = pv.vendor_id)
              and not exists (select 1 from public.equipment_hires h where h.project_id = pv.project_id and h.vendor_id = pv.vendor_id) loop
    select min(work_date) into first from public.equipment_logs where project_id = l.project_id and vendor_id = l.vendor_id;
    first := coalesce(first, (now() at time zone 'Asia/Kolkata')::date);
    insert into public.equipment_hires (project_id, vendor_id, basis, title, on_hire, note, created_by) values (l.project_id, l.vendor_id, 'on_call', '', first, 'Set up from the machines already in use', null)
      returning id into hid;
    insert into public.equipment_hire_units (hire_id, item_id, from_date, created_by)
      select hid, i.id, coalesce((select min(work_date) from public.equipment_logs g where g.project_id = l.project_id and g.item_id = i.id), first), null
      from public.equipment_items i where i.vendor_id = l.vendor_id and (i.active or exists (select 1 from public.equipment_logs g where g.project_id = l.project_id and g.item_id = i.id))
        and not exists (select 1 from public.equipment_hire_units u where u.item_id = i.id);
    update public.equipment_logs set hire_id = hid where project_id = l.project_id and vendor_id = l.vendor_id and hire_id is null;
  end loop;
  perform set_config('cipco.machines_seed', '', true);
end $$;
