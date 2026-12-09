-- Notifications: one row per person per update, shown under the bell and on the Notifications page, each opening the screen it is about.
-- Who gets an update follows their role: the Permissions page's module levels (role_permissions), and for Supervisors / Site Engineers only their own projects.
-- Never the person who caused it, never a disabled login, never a category the person switched off. Updates come from database triggers below
-- (so no screen can forget them) and from the server's phone notifications (src/lib/push.ts records each one here too).
-- pushed_at is for the phone-notification sender (next step). Safe to run again.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  title text not null,
  body text not null default '',
  url text not null default '/',
  project_id uuid references public.projects(id) on delete set null,
  dedupe text,                                     -- the same update is never given twice to one person
  actor uuid,
  urgent boolean not null default false,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  pushed_at timestamptz
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;
create unique index if not exists notifications_dedupe_uq on public.notifications (user_id, dedupe) where dedupe is not null;
alter table public.notifications enable row level security;
drop policy if exists "own read" on public.notifications; create policy "own read" on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists "own mark" on public.notifications; create policy "own mark" on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke insert, update, delete on public.notifications from authenticated, anon;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;   -- marking read is the only change a person can make

create table if not exists public.notification_prefs (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  mode text not null check (mode in ('push', 'inapp', 'off')),   -- push: here and on the phone · inapp: here only · off: not at all
  updated_at timestamptz not null default now(),
  primary key (user_id, category)
);
alter table public.notification_prefs enable row level security;
drop policy if exists "own prefs" on public.notification_prefs; create policy "own prefs" on public.notification_prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.notification_prefs to authenticated;

-- live updates for the bell (Supabase Realtime; each person only receives their own rows)
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;

-- ---------- who ----------
-- the most a role can do anywhere in a module (like perm_open_rank, for any role)
create or replace function public.notif_role_rank(p_role text, p_module text) returns int language sql stable security definer set search_path = public as $$
  select case when p_role = 'admin' then 4 else coalesce((
    select max(array_position(array['none', 'view', 'create', 'edit', 'full'], rp.level)) - 1 from public.role_permissions rp
    where rp.role = (case p_role when 'attendance' then 'supervisor' else p_role end) and (rp.module = p_module or rp.module like p_module || '.%')), 0) end $$;

-- p_who: 'admins' · 'office' (Admin and Operations) · 'site' (the project's Supervisors and Site Engineers) · 'module' (anyone with p_module at p_min or more;
-- Supervisors and Site Engineers only for their own projects when p_project is given)
create or replace function public.notif_audience(p_who text, p_module text default null, p_project uuid default null, p_min int default 1) returns setof uuid
language sql stable security definer set search_path = public as $$
  select ur.user_id from public.user_roles ur
  where case p_who
    when 'admins' then ur.role = 'admin'
    when 'office' then ur.role in ('admin', 'staff')
    when 'site' then ur.role in ('supervisor', 'site_engineer', 'attendance') and p_project is not null and exists (select 1 from public.user_projects up where up.user_id = ur.user_id and up.project_id = p_project)
    when 'module' then public.notif_role_rank(ur.role, p_module) >= p_min
      and (ur.role not in ('supervisor', 'site_engineer', 'attendance') or p_project is null or exists (select 1 from public.user_projects up where up.user_id = ur.user_id and up.project_id = p_project))
    else false end $$;

-- Give one update to these people (not the one who caused it, not disabled logins, not anyone who switched the category off). Returns how many got it.
create or replace function public.notify(p_users uuid[], p_category text, p_title text, p_body text, p_url text, p_project uuid default null, p_dedupe text default null, p_urgent boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.notifications (user_id, category, title, body, url, project_id, dedupe, actor, urgent)
  select distinct u, p_category, left(p_title, 160), left(coalesce(p_body, ''), 500), coalesce(nullif(p_url, ''), '/'), p_project, p_dedupe, auth.uid(), p_urgent
    from unnest(p_users) u
   where u is not null and u is distinct from auth.uid()
     and not exists (select 1 from public.user_profiles pr where pr.user_id = u and pr.disabled_at is not null)
     and not exists (select 1 from public.notification_prefs np where np.user_id = u and np.category = p_category and np.mode = 'off')
  on conflict (user_id, dedupe) where dedupe is not null do nothing;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.notify(uuid[], text, text, text, text, uuid, text, boolean), public.notif_audience(text, text, uuid, int), public.notif_role_rank(text, text) from public, anon, authenticated;

-- every one of these people, as one list
create or replace function public.notif_union(a uuid[], b uuid[]) returns uuid[] language sql immutable as $$ select array(select distinct x from unnest(coalesce(a, '{}') || coalesce(b, '{}')) x where x is not null) $$;

-- the person's own read state: mark some or all read
create or replace function public.notif_mark_all() returns int language sql security definer set search_path = public as $$
  with u as (update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null returning 1) select count(*)::int from u $$;
revoke all on function public.notif_mark_all() from public, anon; grant execute on function public.notif_mark_all() to authenticated;

-- read updates older than 90 days (and any older than a year) are cleared by the daily job
create or replace function public.notif_prune() returns int language sql security definer set search_path = public as $$
  with d as (delete from public.notifications where (read_at is not null and created_at < now() - interval '90 days') or created_at < now() - interval '365 days' returning 1) select count(*)::int from d $$;
revoke all on function public.notif_prune() from public, anon, authenticated;

-- ---------- what: the updates ----------
create or replace function public.notif_emp(p_id uuid) returns text language sql stable security definer set search_path = public as $$ select full_name from public.employees where id = p_id $$;
create or replace function public.notif_proj(p_id uuid) returns text language sql stable security definer set search_path = public as $$ select name from public.projects where id = p_id $$;
create or replace function public.notif_day(d date) returns text language sql immutable as $$ select to_char(d, 'FMDD Mon') $$;

-- People: the self-fill form filled in, a joiner from the site QR, a joiner's form sent back / approved / not approved, the site confirming they joined
create or replace function public.notif_invites() returns trigger language plpgsql security definer set search_path = public as $$
declare nm text := public.notif_emp(new.employee_id); src text := coalesce(to_jsonb(new) ->> 'source', 'office'); pid uuid := (to_jsonb(new) ->> 'project_id')::uuid;
  creator uuid := (to_jsonb(new) ->> 'created_by')::uuid; pr text := coalesce(public.notif_proj(pid), 'the site'); site_joiner boolean := src in ('supervisor', 'site_link');
begin
  if tg_op = 'INSERT' then
    if src = 'site_link' then
      perform public.notify(array(select public.notif_audience('site', null, pid)), 'people', 'New joiner at ' || pr || ': ' || nm, 'Joined through the site QR. Confirm they have joined.', '/joiners', pid, 'inv-start:' || new.id);
    end if;
    return new;
  end if;
  if new.status = 'submitted' and old.status is distinct from 'submitted' then
    if site_joiner then
      perform public.notify(array(select public.notif_audience('admins')), 'people', 'Joiner to approve: ' || nm, pr || ': they have filled in their details and documents.', '/employees/' || new.employee_id, pid, 'inv-sub:' || new.id || ':' || coalesce(new.submitted_at::text, ''));
    else
      perform public.notify(array(select public.notif_audience('module', 'employees', null, 2)), 'people', nm || ' filled in the self-fill form', 'Check the answers and apply them to their record.', '/employees/' || new.employee_id, null, 'inv-sub:' || new.id || ':' || coalesce(new.submitted_at::text, ''));
    end if;
  end if;
  if site_joiner and new.status is distinct from old.status then
    if new.status = 'returned' then
      perform public.notify(array[creator], 'people', 'Sent back: ' || nm, coalesce(nullif(btrim(to_jsonb(new) ->> 'return_note'), ''), 'The office asked for a correction.'), '/joiners', pid, 'inv-ret:' || new.id || ':' || now()::text);
    elsif new.status = 'applied' then
      perform public.notify(public.notif_union(array[creator], array(select public.notif_audience('site', null, pid))), 'people', nm || ' is approved',
        'On ' || pr || '''s attendance' || coalesce(' from ' || public.notif_day((select join_date from public.employees where id = new.employee_id)), '') || '.', '/attendance?p=' || pid, pid, 'inv-ok:' || new.id);
    elsif new.status = 'rejected' then
      perform public.notify(array[creator], 'people', 'Not approved: ' || nm, coalesce(nullif(btrim(to_jsonb(new) ->> 'return_note'), ''), ''), '/joiners', pid, 'inv-no:' || new.id);
    end if;
  end if;
  if site_joiner and (to_jsonb(new) ->> 'confirmed_at') is not null and (to_jsonb(old) ->> 'confirmed_at') is null then
    perform public.notify(array(select public.notif_audience('admins')), 'people', 'Site confirmed ' || nm || ' joined', pr, '/employees/' || new.employee_id, pid, 'inv-conf:' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists notif_invites_trg on public.form_invites;
create trigger notif_invites_trg after insert or update on public.form_invites for each row execute function public.notif_invites();

-- People: someone added by the office becomes onboarded on a site (New joiners get "approved" above instead)
create or replace function public.notif_onboarded() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage = 'onboarded' and new.outcome = 'active' and old.stage is distinct from 'onboarded' and new.project_id is not null and coalesce(to_jsonb(new) ->> 'stationed_at', 'site') <> 'head_office'
     and not exists (select 1 from public.form_invites i where i.employee_id = new.id and coalesce(to_jsonb(i) ->> 'source', '') in ('supervisor', 'site_link')) then
    perform public.notify(array(select public.notif_audience('site', null, new.project_id)), 'people', new.full_name || ' joins ' || coalesce(public.notif_proj(new.project_id), 'your site'),
      coalesce(new.designation || ' · ', '') || 'on attendance' || coalesce(' from ' || public.notif_day(coalesce((to_jsonb(new) ->> 'arrived_on')::date, new.join_date)), '') || '.', '/attendance?p=' || new.project_id, new.project_id, 'onb:' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists notif_onboarded_trg on public.employees;
create trigger notif_onboarded_trg after update of stage on public.employees for each row execute function public.notif_onboarded();

-- People: an exit recorded (the office, and the person's site), and the full and final settlement issued
create or replace function public.notif_exit() returns trigger language plpgsql security definer set search_path = public as $$
declare e public.employees;
begin
  select * into e from public.employees where id = new.employee_id;
  perform public.notify(public.notif_union(array(select public.notif_audience('office')), array(select public.notif_audience('site', null, e.project_id))), 'people', e.full_name || ' is leaving',
    initcap(replace(new.exit_type, '_', ' ')) || ' · last working day ' || public.notif_day(new.last_day) || '.', '/employees/' || e.id || '?tab=exit', e.project_id, 'exit:' || new.id);
  return new;
end $$;
drop trigger if exists notif_exit_trg on public.employee_exits;
create trigger notif_exit_trg after insert on public.employee_exits for each row execute function public.notif_exit();

create or replace function public.notif_letter() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'settlement' then
    perform public.notify(array(select public.notif_audience('office')), 'people', 'F&F issued: ' || public.notif_emp(new.employee_id), new.ref_no, '/employees/' || new.employee_id || '?tab=exit', null, 'fnf:' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists notif_letter_trg on public.letters;
create trigger notif_letter_trg after insert on public.letters for each row execute function public.notif_letter();

-- Attendance: a day opened for someone ("Let someone edit this day")
create or replace function public.notif_day_grant() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(array[new.user_id], 'attendance', 'You can edit ' || coalesce(public.notif_proj(new.project_id), 'the site') || '''s attendance for ' || public.notif_day(new.work_date),
    'Open until ' || to_char(new.expires_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI am') || coalesce('. ' || nullif(btrim(new.reason), ''), '') || '.', '/attendance?p=' || new.project_id || '&d=' || new.work_date, new.project_id, 'grant:' || new.id, true);
  return new;
end $$;
drop trigger if exists notif_day_grant_trg on public.attendance_day_grants;
create trigger notif_day_grant_trg after insert on public.attendance_day_grants for each row execute function public.notif_day_grant();

-- Payroll: a month approved; an advance given
create or replace function public.notif_payroll() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    perform public.notify(array(select public.notif_audience('module', 'payroll', new.project_id)), 'payroll', coalesce(public.notif_proj(new.project_id), 'Project') || ' payroll approved', to_char(new.pay_month, 'FMMonth YYYY') || ': salaries can be paid.', '/payroll', new.project_id, 'pay-ok:' || new.id || ':' || coalesce(new.approved_at::text, ''));
  end if;
  return new;
end $$;
drop trigger if exists notif_payroll_trg on public.payroll_runs;
create trigger notif_payroll_trg after update of status on public.payroll_runs for each row execute function public.notif_payroll();

create or replace function public.notif_advance() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.notify(array(select public.notif_audience('module', 'payroll', new.project_id)), 'payroll', 'Advance given: ' || public.notif_emp(new.employee_id), '₹' || to_char(new.amount, 'FM99,99,99,990') || ' · recovered ₹' || to_char(new.instalment, 'FM99,99,99,990') || ' a month.', '/payroll', new.project_id, 'adv:' || new.id);
  return new;
end $$;
drop trigger if exists notif_advance_trg on public.employee_advances;
create trigger notif_advance_trg after insert on public.employee_advances for each row execute function public.notif_advance();

-- Purchases: an entry sent for review (Operations and Admin), sent back or approved (whoever submitted it)
create or replace function public.notif_purchase() returns trigger language plpgsql security definer set search_path = public as $$
declare b record; who uuid; what text;
begin
  select * into b from public.inventory_bills where id = new.bill_id; if b.id is null then return new; end if;
  what := b.vendor_name || ' · ' || b.bill_no;
  select e.created_by into who from public.inventory_bill_events e where e.bill_id = b.id and e.kind = 'submitted' order by e.created_at desc limit 1;
  who := coalesce(who, (to_jsonb(b) ->> 'created_by')::uuid);
  if new.kind = 'submitted' then
    perform public.notify(array(select public.notif_audience('office')), 'purchases', 'Purchase to review: ' || what, coalesce(public.notif_proj(b.project_id), '') || ' · ₹' || to_char(b.bill_total, 'FM99,99,99,990'), '/inventory', b.project_id, 'pur-sub:' || new.id);
  elsif new.kind = 'returned' then
    perform public.notify(array[who], 'purchases', 'Sent back: ' || what, coalesce(nullif(btrim(new.note), ''), 'See what needs fixing.'), '/inventory', b.project_id, 'pur-ret:' || new.id);
  elsif new.kind in ('approved', 'recorded') then
    perform public.notify(array[who], 'purchases', 'Approved: ' || what, coalesce(public.notif_proj(b.project_id), ''), '/inventory', b.project_id, 'pur-ok:' || b.id);
  end if;
  return new;
end $$;
drop trigger if exists notif_purchase_trg on public.inventory_bill_events;
create trigger notif_purchase_trg after insert on public.inventory_bill_events for each row execute function public.notif_purchase();

-- Expenses: travel a person paid for, to reimburse directly (Mobilisation)
create or replace function public.notif_mobilisation() returns trigger language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if new.paid_by is not null and new.settle = 'direct' then
    select project_id into pid from public.mobilisations where id = new.mobilisation_id;
    perform public.notify(array(select public.notif_audience('admins')), 'expenses', 'Travel to reimburse: ' || public.notif_emp(new.paid_by), '₹' || to_char(new.amount, 'FM99,99,99,990') || ' they paid · ' || coalesce(public.notif_proj(pid), ''), '/expenses?tab=mobilisation' || coalesce('&project=' || pid, ''), pid, 'mob:' || new.id);
  end if;
  return new;
end $$;
do $$ begin
  if to_regclass('public.mobilisation_lines') is not null then
    execute 'drop trigger if exists notif_mobilisation_trg on public.mobilisation_lines';
    execute 'create trigger notif_mobilisation_trg after insert on public.mobilisation_lines for each row execute function public.notif_mobilisation()';
  end if;
end $$;

-- Invoices: a bill issued without its compliance pack complete (the other Admins)
create or replace function public.notif_pack_override() returns trigger language plpgsql security definer set search_path = public as $$
declare inv record;
begin
  if new.override_reason is not null and old.override_reason is null then
    select invoice_no, bill_no into inv from public.invoices where id = new.invoice_id;
    perform public.notify(array(select public.notif_audience('admins')), 'invoices', 'Bill issued without its compliance pack', coalesce(public.notif_proj(new.project_id), '') || ' · bill ' || coalesce(inv.bill_no::text, '') || ': ' || new.override_reason, '/invoices/' || new.invoice_id, new.project_id, 'pack-ovr:' || new.id);
  end if;
  return new;
end $$;
do $$ begin
  if to_regclass('public.compliance_packs') is not null then
    execute 'drop trigger if exists notif_pack_override_trg on public.compliance_packs';
    execute 'create trigger notif_pack_override_trg after update of override_reason on public.compliance_packs for each row execute function public.notif_pack_override()';
  end if;
end $$;

revoke all on function public.notif_emp(uuid), public.notif_proj(uuid) from public, anon, authenticated;
