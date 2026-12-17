-- PPE register (PPE page). Run AFTER 2026-12-compoff.sql. Safe to run again.
--
-- Every piece of PPE is traced from the purchase bill to a named person. It builds on the Inventory register (tool_items / tool_moves): PPE stock at a
-- site is the same movement ledger, bills are received into it with their cost (tool_receive_from_bill), transfers work as before. Added here:
--   * the PPE catalogue (ppe_items): an Inventory item with its norm (expected life in days), whether it comes back on exit (returnable), whether the
--     old one must come back before a new one (exchange), whether it has a size (shoes), and a default cost for stock with no bill
--   * kits by role (ppe_kits): everyone / welders / work at height, matched from the designation (ppe_policy patterns)
--   * who hands it out, per project (ppe_sites, ppe_storekeepers): storekeepers named by the Admin, and/or the project's Site Engineers, and/or Supervisors;
--     Admin and Operations always can
--   * issuing to a person (ppe_issues, a tool_moves 'issued' entry each): reason (joining kit, worn out, damaged, lost, extra), the old one returned or not,
--     size, the cost per unit at that moment (the weighted bill cost at that site, else the default); returns (tool_moves 'returned') and losses
--   * requests and orders (ppe_requests): the site asks, an Admin approves (or trims), marks it ordered from a vendor; bills received into PPE stock are
--     matched to the open requests of that site, oldest first
--   * recovery of a lost or unreturned item through payroll (a deduction, the Admin's decision) or the full and final settlement (in the app)
--   * the Admins are told of an early reissue, use above the norm in a month, and stock running low
-- The analysis (how long each item lasted, flags, cost per head, stock reconciliation, the reorder forecast) is worked out in src/lib/ppe.ts.

-- ---------- stock movements: issued to a person, returned by a person ----------
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'public.tool_moves'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%';
  if c is not null then execute 'alter table public.tool_moves drop constraint ' || quote_ident(c); end if;
  alter table public.tool_moves add constraint tool_moves_kind_check check (kind in ('opening', 'received', 'used', 'damaged', 'repaired', 'lost', 'written_off', 'count', 'transfer_out', 'transfer_in', 'issued', 'returned'));
end $$;

-- ---------- the catalogue ----------
create table if not exists public.ppe_items (
  item_id uuid primary key references public.tool_items(id) on delete cascade,
  label text not null,
  life_days int not null check (life_days between 1 and 3650),   -- the norm: how long one should last
  returnable boolean not null default false,                     -- comes back when they leave
  exchange boolean not null default true,                        -- the old one comes back before a new one is given
  sized boolean not null default false,                          -- a size is asked (shoes)
  default_cost numeric(12,2) not null default 0,                 -- per unit, incl. GST, for stock with no bill behind it
  active boolean not null default true,
  sort_order int not null default 100
);
create table if not exists public.ppe_policy (
  id int primary key default 1 check (id = 1),
  welder_pattern text not null default 'weld',
  height_pattern text not null default 'rigg|scaffold|height|erect|fitter',
  low_weeks numeric(4,1) not null default 2,                     -- stock below this many weeks of use: tell the Admins
  early_pct numeric(4,2) not null default 0.5                    -- a reissue before this share of the norm: tell the Admins
);
insert into public.ppe_policy (id) values (1) on conflict (id) do nothing;
create table if not exists public.ppe_kits (
  kit text not null check (kit in ('all', 'welder', 'height')),
  item_id uuid not null references public.tool_items(id) on delete cascade,
  qty numeric(8,1) not null check (qty > 0),
  primary key (kit, item_id)
);

-- the nine items: an existing Inventory item of that name is used (the bills already recorded some), otherwise one is made in "Safety"
do $$
declare r record; tid uuid;
begin
  for r in select * from (values
    ('Safety helmet',                 'helmet',                                    'Pcs',  'tool',       365, true,  true,  false, 230, 10),
    ('Safety shoes',                  'safety shoe|shoes',                         'Pair', 'tool',       180, false, true,  true,  900, 20),
    ('Safety harness',                'harness',                                   'Nos',  'tool',       365, true,  true,  false, 0,   30),
    ('Reflective jacket',             'reflective|jacket',                         'Nos',  'tool',       180, true,  true,  false, 0,   40),
    ('Gloves (cotton, gel-coated)',   '^hand gloves|cotton glove|gel',             'Pair', 'consumable', 7,   false, true,  false, 30,  50),
    ('Goggles',                       'goggle',                                    'Nos',  'tool',       90,  false, true,  false, 0,   60),
    ('Welding mask',                  'welding mask|welding shield|welding helmet', 'Nos', 'tool',       365, true,  true,  false, 0,   70),
    ('Earplugs',                      'ear ?plug',                                 'Pair', 'consumable', 1,   false, false, false, 15,  80),
    ('Leather welding apron',         'apron',                                     'Nos',  'tool',       180, true,  true,  false, 480, 90)
  ) as t(label, pat, unit, kind, life, ret, exch, sized, cost, srt) loop
    if exists (select 1 from public.ppe_items where label = r.label) then continue; end if;
    select id into tid from public.tool_items where name ~* r.pat and name !~* 'electrical|rubber|holder|clamp|puller|paint' order by (category = 'Safety') desc, created_at limit 1;
    if tid is null then
      insert into public.tool_items (category, name, spec, unit, kind, sort_order) values ('Safety', r.label, '', r.unit, r.kind, 50)
        on conflict (lower(btrim(category)), lower(btrim(name)), lower(btrim(spec))) do nothing returning id into tid;
      if tid is null then select id into tid from public.tool_items where lower(category) = 'safety' and lower(name) = lower(r.label) limit 1; end if;
    end if;
    insert into public.ppe_items (item_id, label, life_days, returnable, exchange, sized, default_cost, sort_order)
      values (tid, r.label, r.life, r.ret, r.exch, r.sized, r.cost, r.srt) on conflict (item_id) do nothing;
  end loop;
end $$;
insert into public.ppe_kits (kit, item_id, qty)
  select k.kit, p.item_id, k.qty from (values ('all', 'Safety helmet', 1), ('all', 'Safety shoes', 1), ('all', 'Reflective jacket', 1), ('all', 'Gloves (cotton, gel-coated)', 2),
    ('all', 'Goggles', 1), ('all', 'Earplugs', 1), ('welder', 'Welding mask', 1), ('welder', 'Leather welding apron', 1), ('height', 'Safety harness', 1)) as k(kit, label, qty)
  join public.ppe_items p on p.label = k.label on conflict do nothing;

-- ---------- who hands it out, per project ----------
create table if not exists public.ppe_sites (
  project_id uuid primary key references public.projects(id) on delete cascade,
  by_site_engineer boolean not null default true,
  by_supervisor boolean not null default false
);
create table if not exists public.ppe_storekeepers (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null,
  primary key (project_id, user_id)
);
create or replace function public.ppe_can_issue(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff()
    or exists (select 1 from public.ppe_storekeepers s where s.project_id = p_project and s.user_id = auth.uid())
    or (exists (select 1 from public.user_projects up where up.user_id = auth.uid() and up.project_id = p_project) and (
         (public.app_role() = 'site_engineer' and coalesce((select by_site_engineer from public.ppe_sites where project_id = p_project), true))
      or (public.app_role() in ('supervisor', 'attendance') and coalesce((select by_supervisor from public.ppe_sites where project_id = p_project), false)))) $$;
-- who may see a project's PPE: anyone who can issue there, the office, the Viewer, and the project's site team
create or replace function public.ppe_can_see(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff() or public.is_viewer() or public.ppe_can_issue(p_project) or public.can_attend(p_project) $$;

-- ---------- issues ----------
create table if not exists public.ppe_issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  employee_id uuid not null references public.employees(id),
  item_id uuid not null references public.tool_items(id),
  qty numeric(8,1) not null check (qty > 0),
  size text not null default '',
  reason text not null check (reason in ('kit', 'worn', 'damaged', 'lost', 'extra')),
  old_returned boolean,                                          -- exchange items replaced (worn / damaged): did the old one come back?
  issued_on date not null,
  unit_cost numeric(12,2) not null default 0,                    -- incl. GST, when issued
  note text not null default '',
  move_id uuid references public.tool_moves(id),
  issued_by uuid default auth.uid(), created_at timestamptz not null default now(),
  returned_on date, returned_qty numeric(8,1), returned_condition text check (returned_condition in ('ok', 'damaged')), return_move_id uuid references public.tool_moves(id),
  lost_on date, lost_note text not null default '',
  recovery_adj_id uuid,                                          -- the payroll deduction that recovered it
  voided_at timestamptz, voided_by uuid, void_reason text not null default ''
);
create index if not exists ppe_issues_person on public.ppe_issues (employee_id, item_id, issued_on) where voided_at is null;
create index if not exists ppe_issues_site on public.ppe_issues (project_id, issued_on) where voided_at is null;

-- the cost of one unit at a site: what the bills received there cost (rate + GST, weighted by quantity), else the catalogue default
create or replace function public.ppe_unit_cost(p_item uuid, p_project uuid) returns numeric language sql stable security definer set search_path = public as $$
  select round(coalesce(
    (select sum(m.d_ok * bi.rate * (1 + bi.gst_pct / 100)) / nullif(sum(m.d_ok), 0) from public.tool_moves m join public.inventory_bill_items bi on bi.id = m.bill_item_id
      where m.item_id = p_item and m.project_id = p_project and m.kind = 'received' and m.voided_at is null and m.d_ok > 0),
    (select sum(m.d_ok * bi.rate * (1 + bi.gst_pct / 100)) / nullif(sum(m.d_ok), 0) from public.tool_moves m join public.inventory_bill_items bi on bi.id = m.bill_item_id
      where m.item_id = p_item and m.kind = 'received' and m.voided_at is null and m.d_ok > 0),
    (select default_cost from public.ppe_items where item_id = p_item), 0), 2) $$;

-- issue PPE to one person. p_lines: [{ "item_id", "qty", "size", "reason", "old_returned" }]
create or replace function public.ppe_issue(p_project uuid, p_employee uuid, p_lines jsonb, p_date date default null, p_note text default '') returns int
language plpgsql security definer set search_path = public as $$
declare e public.employees; l jsonb; it public.ppe_items; pol public.ppe_policy; d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
  q numeric; rs text; mid uuid; iid uuid; n int := 0; prev date; mo numeric; norm numeric; pname text; lbl text; wk numeric; st numeric; who text;
begin
  if not public.ppe_can_issue(p_project) then raise exception 'You cannot hand out PPE at this project. An Admin chooses who can (PPE → Settings).'; end if;
  if d > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future.'; end if;
  select * into e from public.employees where id = p_employee;
  if not found or e.stage <> 'onboarded' then raise exception 'Only onboarded employees get PPE.'; end if;
  if e.left_on is not null and e.left_on < d then raise exception '% left on %.', e.full_name, to_char(e.left_on, 'DD Mon'); end if;
  if e.project_id is distinct from p_project and not exists (select 1 from public.employee_projects ep where ep.employee_id = p_employee and ep.project_id = p_project) then
    raise exception '% is not on this project.', e.full_name; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Choose at least one item.'; end if;
  select * into pol from public.ppe_policy where id = 1; select name into pname from public.projects where id = p_project; who := coalesce(public.user_label(auth.uid()), 'Someone');
  for l in select x.v from jsonb_array_elements(p_lines) as x(v) loop
    select * into it from public.ppe_items where item_id = (l ->> 'item_id')::uuid and active; if not found then raise exception 'That is not a PPE item.'; end if;
    q := coalesce((l ->> 'qty')::numeric, 0); if q <= 0 or q > 100 then raise exception 'Enter how many % (1 to 100).', it.label; end if;
    rs := coalesce(l ->> 'reason', 'kit'); if rs not in ('kit', 'worn', 'damaged', 'lost', 'extra') then raise exception 'Choose why % is given.', it.label; end if;
    if it.sized and btrim(coalesce(l ->> 'size', '')) = '' then raise exception 'Give the size for %.', it.label; end if;
    if it.exchange and rs in ('worn', 'damaged') and (l ->> 'old_returned') is null then raise exception 'Say whether the old % came back.', it.label; end if;
    if it.exchange and rs in ('worn', 'damaged') and (l ->> 'old_returned')::boolean is false then rs := 'lost'; end if;   -- the old one did not come back: a loss against them
    insert into public.tool_moves (item_id, project_id, kind, d_ok, moved_on, note)
      values (it.item_id, p_project, 'issued', -q, d, 'To ' || e.full_name || ' (' || rs || ')') returning id into mid;
    perform public.tool_check(it.item_id, p_project);
    select max(i.issued_on) into prev from public.ppe_issues i where i.employee_id = p_employee and i.item_id = it.item_id and i.voided_at is null;
    insert into public.ppe_issues (project_id, employee_id, item_id, qty, size, reason, old_returned, issued_on, unit_cost, note, move_id)
      values (p_project, p_employee, it.item_id, q, btrim(coalesce(l ->> 'size', '')), rs,
              case when it.exchange and rs in ('worn', 'damaged') then (l ->> 'old_returned')::boolean when rs = 'lost' then false end,
              d, public.ppe_unit_cost(it.item_id, p_project), btrim(coalesce(p_note, '')), mid) returning id into iid;
    n := n + 1;
    -- tell the Admins: an early reissue, use above the norm this month, stock running low
    lbl := it.label || ' to ' || e.full_name || ' (' || pname || ')';
    if prev is not null and rs <> 'kit' and d - prev < it.life_days * pol.early_pct then
      perform public.notify(array(select public.notif_audience('admins')), 'purchases', 'PPE reissued early: ' || it.label,
        lbl || ': again after ' || (d - prev) || ' day' || case when d - prev = 1 then '' else 's' end || ' (norm ' || it.life_days || ' days), by ' || who || '.', '/ppe?tab=dashboard', p_project, 'ppeearly:' || iid);
    end if;
    select coalesce(sum(i.qty), 0) into mo from public.ppe_issues i where i.employee_id = p_employee and i.item_id = it.item_id and i.voided_at is null and i.reason <> 'kit'
      and date_trunc('month', i.issued_on) = date_trunc('month', d);
    norm := greatest(1, ceil(30.0 / it.life_days));
    if mo > norm and mo - q <= norm then
      perform public.notify(array(select public.notif_audience('admins')), 'purchases', 'PPE above the norm: ' || it.label,
        lbl || ': ' || mo || ' this month against a norm of ' || norm || '.', '/ppe?tab=dashboard', p_project, 'ppenorm:' || p_employee || ':' || it.item_id || ':' || to_char(d, 'YYYY-MM'));
    end if;
    select coalesce(sum(i.qty), 0) / 4 into wk from public.ppe_issues i where i.project_id = p_project and i.item_id = it.item_id and i.voided_at is null and i.issued_on > d - 28;
    select ok into st from public.tool_balance(it.item_id, p_project);
    if wk > 0 and st < wk * pol.low_weeks then
      perform public.notify(array(select public.notif_audience('admins')), 'purchases', 'PPE running low: ' || it.label || ' at ' || pname,
        st || ' left, about ' || round(st / wk, 1) || ' weeks at the current rate (' || round(wk, 1) || ' a week). Raise a PPE request.', '/ppe?tab=requests', p_project,
        'ppelow:' || p_project || ':' || it.item_id || ':' || to_char(d, 'IYYY-IW'));
    end if;
  end loop;
  return n;
end $$;

create or replace function public.ppe_issue_void(p_issue uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare i public.ppe_issues;
begin
  select * into i from public.ppe_issues where id = p_issue for update; if not found then raise exception 'Not found.'; end if;
  if i.voided_at is not null then raise exception 'Already void.'; end if;
  if not (public.is_staff() or (i.issued_by = auth.uid() and i.created_at > now() - interval '24 hours' and public.ppe_can_issue(i.project_id))) then
    raise exception 'Only Admin or Operations can void it (or whoever entered it, within a day).'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason.'; end if;
  if i.return_move_id is not null then raise exception 'It has been returned. Undo the return first.'; end if;
  if i.recovery_adj_id is not null then raise exception 'Its cost was recovered in payroll. Undo the recovery first.'; end if;
  update public.tool_moves set voided_at = now(), voided_by = auth.uid(), void_reason = 'PPE issue voided: ' || btrim(p_reason) where id = i.move_id;
  update public.ppe_issues set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = p_issue;
end $$;

-- a returnable item handed back (on leaving, or no longer needed): back into stock, good or damaged
create or replace function public.ppe_return(p_issue uuid, p_condition text, p_date date default null) returns void language plpgsql security definer set search_path = public as $$
declare i public.ppe_issues; mid uuid; d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  select * into i from public.ppe_issues where id = p_issue for update; if not found or i.voided_at is not null then raise exception 'Not found.'; end if;
  if not public.ppe_can_issue(i.project_id) then raise exception 'You cannot take PPE back at this project.'; end if;
  if p_condition is null then   -- undo
    if i.return_move_id is null then return; end if;
    update public.tool_moves set voided_at = now(), voided_by = auth.uid(), void_reason = 'PPE return undone' where id = i.return_move_id;
    perform public.tool_check(i.item_id, i.project_id);
    update public.ppe_issues set returned_on = null, returned_qty = null, returned_condition = null, return_move_id = null where id = p_issue; return;
  end if;
  if p_condition not in ('ok', 'damaged') then raise exception 'Good or damaged?'; end if;
  if i.return_move_id is not null then raise exception 'Already returned.'; end if;
  if i.lost_on is not null then raise exception 'It is marked lost. Undo that first.'; end if;
  insert into public.tool_moves (item_id, project_id, kind, d_ok, d_damaged, moved_on, note)
    values (i.item_id, i.project_id, 'returned', case when p_condition = 'ok' then i.qty else 0 end, case when p_condition = 'damaged' then i.qty else 0 end, d,
            'Returned by ' || (select full_name from public.employees where id = i.employee_id)) returning id into mid;
  update public.ppe_issues set returned_on = d, returned_qty = i.qty, returned_condition = p_condition, return_move_id = mid where id = p_issue;
end $$;

-- an item they hold that is lost (or not given back): kept against them, for the record and for recovery
create or replace function public.ppe_mark_lost(p_issue uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare i public.ppe_issues;
begin
  select * into i from public.ppe_issues where id = p_issue for update; if not found or i.voided_at is not null then raise exception 'Not found.'; end if;
  if not public.ppe_can_issue(i.project_id) then raise exception 'You cannot change PPE at this project.'; end if;
  if p_note is null then update public.ppe_issues set lost_on = null, lost_note = '' where id = p_issue; return; end if;
  if i.return_move_id is not null then raise exception 'It was returned.'; end if;
  update public.ppe_issues set lost_on = (now() at time zone 'Asia/Kolkata')::date, lost_note = btrim(p_note) where id = p_issue;
end $$;

-- recover the cost of a lost or unreturned item through payroll: a deduction on this month's payroll (the Admin's decision, never automatic)
create or replace function public.ppe_recover(p_issue uuid, p_amount numeric, p_note text default '') returns uuid language plpgsql security definer set search_path = public as $$
declare i public.ppe_issues; aid uuid; lbl text; m date := date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)::date;
begin
  if not public.is_admin() then raise exception 'Only an Admin can recover PPE costs.'; end if;
  select * into i from public.ppe_issues where id = p_issue for update; if not found or i.voided_at is not null then raise exception 'Not found.'; end if;
  if p_amount is null and i.recovery_adj_id is not null then   -- undo
    update public.payroll_adjustments set voided_at = now() where id = i.recovery_adj_id and voided_at is null;
    update public.ppe_issues set recovery_adj_id = null where id = p_issue; return null;
  end if;
  if i.recovery_adj_id is not null then raise exception 'Already recovered.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter the amount to recover.'; end if;
  if i.return_move_id is not null then raise exception 'It was returned: nothing to recover.'; end if;
  select 'PPE recovery: ' || p.label || case when i.lost_on is not null or i.reason = 'lost' then ' (lost)' else ' (not returned)' end into lbl from public.ppe_items p where p.item_id = i.item_id;
  insert into public.payroll_adjustments (project_id, employee_id, pay_month, kind, label, amount, reason)
    values (i.project_id, i.employee_id, m, 'deduction', lbl, round(p_amount, 2), coalesce(nullif(btrim(p_note), ''), 'PPE')) returning id into aid;
  update public.ppe_issues set recovery_adj_id = aid where id = p_issue;
  return aid;
end $$;

-- what a person holds now (not returned, not replaced), for the exit checklist and the settlement
create or replace function public.ppe_held(p_employee uuid) returns table (issue_id uuid, item_id uuid, label text, qty numeric, issued_on date, unit_cost numeric, returnable boolean, lost boolean, recovered boolean)
language sql stable security definer set search_path = public as $$
  select i.id, i.item_id, p.label, i.qty, i.issued_on, i.unit_cost, p.returnable, i.lost_on is not null, i.recovery_adj_id is not null
  from public.ppe_issues i join public.ppe_items p on p.item_id = i.item_id
  where i.employee_id = p_employee and i.voided_at is null and i.return_move_id is null and (public.is_staff() or public.is_viewer() or public.ppe_can_see(i.project_id))
    and not exists (select 1 from public.ppe_issues n where n.employee_id = i.employee_id and n.item_id = i.item_id and n.voided_at is null and n.issued_on >= i.issued_on and n.created_at > i.created_at
      and n.reason in ('worn', 'damaged', 'lost'))
  order by p.sort_order, i.issued_on $$;

-- a site's PPE stock and how it moved (any time up to now), for everyone who may see the site (the stock ledger itself is office-only)
create or replace function public.ppe_stock(p_project uuid) returns table (item_id uuid, ok numeric, damaged numeric, received numeric, issued numeric, returned numeric,
  counted numeric, lost numeric, moved numeric, unit_cost numeric)
language sql stable security definer set search_path = public as $$
  select p.item_id, coalesce(sum(m.d_ok), 0), coalesce(sum(m.d_damaged), 0),
    coalesce(sum(m.d_ok) filter (where m.kind in ('received', 'opening')), 0), coalesce(-sum(m.d_ok) filter (where m.kind = 'issued'), 0),
    coalesce(sum(m.d_ok + m.d_damaged) filter (where m.kind = 'returned'), 0), coalesce(sum(m.d_ok + m.d_damaged) filter (where m.kind = 'count'), 0),
    coalesce(-sum(m.d_ok + m.d_damaged) filter (where m.kind in ('lost', 'written_off', 'used')), 0), coalesce(sum(m.d_ok + m.d_damaged) filter (where m.kind in ('transfer_in', 'transfer_out')), 0),
    public.ppe_unit_cost(p.item_id, p_project)
  from public.ppe_items p left join public.tool_moves m on m.item_id = p.item_id and m.project_id = p_project and m.voided_at is null
  where public.ppe_can_see(p_project)
  group by p.item_id $$;

-- a site's PPE movements in a window, with the cost of each unit (a bill line's own rate + GST when received from a bill), for the dashboard
create or replace function public.ppe_moves(p_project uuid, p_from date, p_to date) returns table (item_id uuid, kind text, moved_on date, qty numeric, unit_cost numeric)
language sql stable security definer set search_path = public as $$
  select m.item_id, m.kind, m.moved_on, m.d_ok + m.d_damaged,
    round(coalesce(case when bi.id is not null then bi.rate * (1 + bi.gst_pct / 100) end, public.ppe_unit_cost(m.item_id, p_project)), 2)
  from public.tool_moves m join public.ppe_items p on p.item_id = m.item_id left join public.inventory_bill_items bi on bi.id = m.bill_item_id
  where m.project_id = p_project and m.voided_at is null and m.moved_on between p_from and p_to and public.ppe_can_see(p_project) $$;

-- ---------- requests and orders ----------
create table if not exists public.ppe_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id),
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'ordered', 'cancelled')),
  note text not null default '',
  requested_by uuid default auth.uid(), requested_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decide_note text not null default '',
  vendor_id uuid, vendor_name text not null default '', expected_on date, ordered_by uuid, ordered_at timestamptz
);
create table if not exists public.ppe_request_lines (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.ppe_requests(id) on delete cascade,
  item_id uuid not null references public.tool_items(id),
  qty_requested numeric(10,1) not null check (qty_requested > 0),
  qty_approved numeric(10,1) check (qty_approved >= 0)
);
create table if not exists public.ppe_request_receipts (          -- bill quantities received at the site, matched to the request lines they fill
  line_id uuid not null references public.ppe_request_lines(id) on delete cascade,
  move_id uuid not null references public.tool_moves(id) on delete cascade,
  qty numeric(10,1) not null check (qty > 0),
  primary key (line_id, move_id)
);

create or replace function public.ppe_request_raise(p_project uuid, p_lines jsonb, p_note text default '') returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; l jsonb; n int := 0; pname text;
begin
  if not public.ppe_can_issue(p_project) then raise exception 'You cannot raise PPE requests for this project.'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one item.'; end if;
  insert into public.ppe_requests (project_id, note) values (p_project, btrim(coalesce(p_note, ''))) returning id into rid;
  for l in select x.v from jsonb_array_elements(p_lines) as x(v) loop
    if not exists (select 1 from public.ppe_items where item_id = (l ->> 'item_id')::uuid) then raise exception 'That is not a PPE item.'; end if;
    if coalesce((l ->> 'qty')::numeric, 0) <= 0 then raise exception 'Enter how many.'; end if;
    insert into public.ppe_request_lines (request_id, item_id, qty_requested) values (rid, (l ->> 'item_id')::uuid, (l ->> 'qty')::numeric); n := n + 1;
  end loop;
  select name into pname from public.projects where id = p_project;
  if not public.is_admin() then
    perform public.notify(array(select public.notif_audience('admins')), 'purchases', 'PPE request: ' || pname, n || ' item' || case when n = 1 then '' else 's' end || case when btrim(coalesce(p_note, '')) <> '' then ' · ' || btrim(p_note) else '' end,
      '/ppe?tab=requests', p_project, 'ppereq:' || rid);
  end if;
  return rid;
end $$;

-- the Admin approves (p_qty: { line_id: approved qty }, missing = as requested), or turns it down
create or replace function public.ppe_request_decide(p_id uuid, p_approve boolean, p_qty jsonb default '{}', p_note text default '') returns void language plpgsql security definer set search_path = public as $$
declare r public.ppe_requests;
begin
  if not public.is_admin() then raise exception 'Only an Admin can approve PPE requests.'; end if;
  select * into r from public.ppe_requests where id = p_id for update; if not found then raise exception 'Not found.'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %.', r.status; end if;
  if not p_approve and length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Say why it is turned down.'; end if;
  if p_approve then update public.ppe_request_lines set qty_approved = coalesce((p_qty ->> id::text)::numeric, qty_requested) where request_id = p_id; end if;
  update public.ppe_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decide_note = btrim(coalesce(p_note, '')) where id = p_id;
  if r.requested_by is not null then
    perform public.notify(array[r.requested_by], 'purchases', 'PPE request ' || case when p_approve then 'approved' else 'not approved' end, coalesce(nullif(btrim(p_note), ''), ''), '/ppe?tab=requests', r.project_id, 'ppedec:' || p_id);
  end if;
end $$;

create or replace function public.ppe_request_order(p_id uuid, p_vendor uuid, p_vendor_name text, p_expected date) returns void language plpgsql security definer set search_path = public as $$
declare r public.ppe_requests; vn text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can mark PPE ordered.'; end if;
  select * into r from public.ppe_requests where id = p_id for update; if not found then raise exception 'Not found.'; end if;
  if r.status not in ('approved', 'ordered') then raise exception 'Approve it first.'; end if;
  vn := coalesce((select name from public.purchase_vendors where id = p_vendor), btrim(coalesce(p_vendor_name, '')));
  if vn = '' then raise exception 'Choose the vendor.'; end if;
  update public.ppe_requests set status = 'ordered', vendor_id = p_vendor, vendor_name = vn, expected_on = p_expected, ordered_by = auth.uid(), ordered_at = now() where id = p_id;
end $$;

create or replace function public.ppe_request_cancel(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r public.ppe_requests;
begin
  select * into r from public.ppe_requests where id = p_id for update; if not found then raise exception 'Not found.'; end if;
  if not (public.is_admin() or (r.requested_by = auth.uid() and r.status = 'requested')) then raise exception 'Only an Admin (or whoever raised it, before approval) can cancel it.'; end if;
  if r.status in ('cancelled', 'rejected') then return; end if;
  update public.ppe_requests set status = 'cancelled', decide_note = btrim(coalesce(p_reason, '')), decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

-- a bill line received into PPE stock fills the open (approved or ordered) request lines of that site and item, oldest first
create or replace function public.ppe_fill_requests() returns trigger language plpgsql security definer set search_path = public as $$
declare left_q numeric := new.d_ok; ln record; got numeric; take numeric;
begin
  if new.kind <> 'received' or new.d_ok <= 0 or not exists (select 1 from public.ppe_items where item_id = new.item_id) then return null; end if;
  for ln in select l.id, l.qty_approved from public.ppe_request_lines l join public.ppe_requests r on r.id = l.request_id
            where r.project_id = new.project_id and l.item_id = new.item_id and r.status in ('approved', 'ordered') order by r.requested_at, l.id loop
    exit when left_q <= 0;
    select coalesce(sum(x.qty), 0) into got from public.ppe_request_receipts x join public.tool_moves m on m.id = x.move_id and m.voided_at is null where x.line_id = ln.id;
    take := least(left_q, coalesce(ln.qty_approved, 0) - got);
    if take > 0 then insert into public.ppe_request_receipts (line_id, move_id, qty) values (ln.id, new.id, take); left_q := left_q - take; end if;
  end loop;
  return null;
end $$;
drop trigger if exists ppe_fill_requests_trg on public.tool_moves;
create trigger ppe_fill_requests_trg after insert on public.tool_moves for each row execute function public.ppe_fill_requests();

-- requests with what has been received against them (a voided receipt no longer counts)
create or replace function public.ppe_request_list(p_project uuid, p_from date default null)
returns table (id uuid, status text, note text, requested_by uuid, requested_at timestamptz, decided_at timestamptz, decide_note text, vendor_name text, expected_on date, ordered_at timestamptz,
  line_id uuid, item_id uuid, qty_requested numeric, qty_approved numeric, qty_received numeric)
language sql stable security definer set search_path = public as $$
  select r.id, r.status, r.note, r.requested_by, r.requested_at, r.decided_at, r.decide_note, r.vendor_name, r.expected_on, r.ordered_at, l.id, l.item_id, l.qty_requested, l.qty_approved,
    coalesce((select sum(x.qty) from public.ppe_request_receipts x join public.tool_moves m on m.id = x.move_id and m.voided_at is null where x.line_id = l.id), 0)
  from public.ppe_requests r join public.ppe_request_lines l on l.request_id = r.id
  where r.project_id = p_project and (p_from is null or r.requested_at >= p_from) and public.ppe_can_see(p_project)
  order by r.requested_at desc, l.id $$;

-- ---------- the Admin's settings ----------
create or replace function public.ppe_site_set(p_project uuid, p_by_site_engineer boolean, p_by_supervisor boolean, p_storekeepers uuid[]) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can choose who hands out PPE.'; end if;
  insert into public.ppe_sites (project_id, by_site_engineer, by_supervisor) values (p_project, coalesce(p_by_site_engineer, true), coalesce(p_by_supervisor, false))
    on conflict (project_id) do update set by_site_engineer = excluded.by_site_engineer, by_supervisor = excluded.by_supervisor;
  delete from public.ppe_storekeepers where project_id = p_project and not (user_id = any(coalesce(p_storekeepers, '{}')));
  insert into public.ppe_storekeepers (project_id, user_id) select p_project, u from unnest(coalesce(p_storekeepers, '{}')) u on conflict do nothing;
end $$;

create or replace function public.ppe_item_set(p_item uuid, p_life int, p_returnable boolean, p_exchange boolean, p_sized boolean, p_default_cost numeric, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can change the PPE norms.'; end if;
  update public.ppe_items set life_days = coalesce(p_life, life_days), returnable = coalesce(p_returnable, returnable), exchange = coalesce(p_exchange, exchange),
    sized = coalesce(p_sized, sized), default_cost = coalesce(p_default_cost, default_cost), active = coalesce(p_active, active) where item_id = p_item;
  if not found then raise exception 'Not a PPE item.'; end if;
end $$;

-- ---------- reading ----------
alter table public.ppe_items enable row level security; alter table public.ppe_policy enable row level security; alter table public.ppe_kits enable row level security;
alter table public.ppe_sites enable row level security; alter table public.ppe_storekeepers enable row level security; alter table public.ppe_issues enable row level security;
alter table public.ppe_requests enable row level security; alter table public.ppe_request_lines enable row level security; alter table public.ppe_request_receipts enable row level security;
drop policy if exists "ppe items read" on public.ppe_items; create policy "ppe items read" on public.ppe_items for select to authenticated using (true);
drop policy if exists "ppe policy read" on public.ppe_policy; create policy "ppe policy read" on public.ppe_policy for select to authenticated using (true);
drop policy if exists "ppe kits read" on public.ppe_kits; create policy "ppe kits read" on public.ppe_kits for select to authenticated using (true);
drop policy if exists "ppe sites read" on public.ppe_sites; create policy "ppe sites read" on public.ppe_sites for select to authenticated using (true);
drop policy if exists "ppe storekeepers read" on public.ppe_storekeepers; create policy "ppe storekeepers read" on public.ppe_storekeepers for select to authenticated using (true);
drop policy if exists "ppe issues read" on public.ppe_issues; create policy "ppe issues read" on public.ppe_issues for select to authenticated using (public.ppe_can_see(project_id));
drop policy if exists "ppe requests read" on public.ppe_requests; create policy "ppe requests read" on public.ppe_requests for select to authenticated using (public.ppe_can_see(project_id));
drop policy if exists "ppe request lines read" on public.ppe_request_lines; create policy "ppe request lines read" on public.ppe_request_lines for select to authenticated using (exists (select 1 from public.ppe_requests r where r.id = request_id and public.ppe_can_see(r.project_id)));
-- (the tool items and the people's names for the screens: tool_items is office-only, so the screen reads labels from ppe_items, names from attendance_roster)

revoke all on function public.ppe_fill_requests() from public, anon, authenticated;
revoke all on function public.ppe_can_issue(uuid), public.ppe_can_see(uuid), public.ppe_unit_cost(uuid, uuid), public.ppe_issue(uuid, uuid, jsonb, date, text), public.ppe_issue_void(uuid, text),
  public.ppe_return(uuid, text, date), public.ppe_mark_lost(uuid, text), public.ppe_recover(uuid, numeric, text), public.ppe_held(uuid), public.ppe_stock(uuid), public.ppe_moves(uuid, date, date),
  public.ppe_request_raise(uuid, jsonb, text), public.ppe_request_decide(uuid, boolean, jsonb, text), public.ppe_request_order(uuid, uuid, text, date), public.ppe_request_cancel(uuid, text),
  public.ppe_request_list(uuid, date), public.ppe_site_set(uuid, boolean, boolean, uuid[]), public.ppe_item_set(uuid, int, boolean, boolean, boolean, numeric, boolean) from public, anon;
grant execute on function public.ppe_can_issue(uuid), public.ppe_can_see(uuid), public.ppe_unit_cost(uuid, uuid), public.ppe_issue(uuid, uuid, jsonb, date, text), public.ppe_issue_void(uuid, text),
  public.ppe_return(uuid, text, date), public.ppe_mark_lost(uuid, text), public.ppe_recover(uuid, numeric, text), public.ppe_held(uuid), public.ppe_stock(uuid), public.ppe_moves(uuid, date, date),
  public.ppe_request_raise(uuid, jsonb, text), public.ppe_request_decide(uuid, boolean, jsonb, text), public.ppe_request_order(uuid, uuid, text, date), public.ppe_request_cancel(uuid, text),
  public.ppe_request_list(uuid, date), public.ppe_site_set(uuid, boolean, boolean, uuid[]), public.ppe_item_set(uuid, int, boolean, boolean, boolean, numeric, boolean) to authenticated;

-- ---------- the PPE page in the permissions matrix: Operations full, the site roles Edit (who may actually hand out is chosen per project), Viewer view ----------
insert into public.role_permissions (role, module, level)
  select r, 'ppe', l from (values ('staff', 'full'), ('site_engineer', 'edit'), ('supervisor', 'edit'), ('viewer', 'view')) as x(r, l)
  where exists (select 1 from public.role_permissions limit 1)
on conflict do nothing;
