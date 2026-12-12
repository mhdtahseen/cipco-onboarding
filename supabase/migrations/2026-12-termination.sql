-- Termination and discipline (Admin only). Run AFTER 2026-11-offboarding.sql and 2026-12-site-dates.sql. Safe to run again.
--
-- DISCIPLINE (employee_discipline): a warning, a show cause notice or a suspension, each recorded when its letter is issued (Exit tab → letters).
--   A show cause notice has a reply-by date; its reply is recorded later (received, with a summary, or no reply). Records can be withdrawn (voided), with a reason.
--   Each record has a cause (insubordination, safety violation… src/lib/termination.ts), so the next notice can say how many times it has happened before.
-- TERMINATION on the exit (employee_exits.term_*): the cause, the incident, how notice is handled, and whether it is instant (with immediate effect).
--   notice: 'served' (they work out one month), 'pay_in_lieu' (one month's pay instead, in the F&F) or 'none' (dismissal for misconduct: no notice, no notice pay).
--   An instant termination for misconduct without a show cause notice answered (or its reply date passed) needs the Admin's reason (term_skip_reason).
-- Only an Admin can record or change a termination, and only an Admin issues these letters (the letters route checks that).

-- ── the letter kinds ──
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.letters'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%appointment%' loop
    execute format('alter table public.letters drop constraint %I', c);
  end loop;
  alter table public.letters add constraint letters_kind_check check (kind in ('offer', 'appointment', 'relieving', 'experience', 'recommendation', 'settlement', 'absconding_notice',
    'warning', 'show_cause', 'suspension', 'termination'));
end $$;

-- ── discipline records ──
create table if not exists public.employee_discipline (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid references public.projects(id),
  kind text not null check (kind in ('warning', 'show_cause', 'suspension')),
  cause text not null default '',
  incident_on date,
  details text not null default '',
  reply_by date,                                     -- show cause: the reply is due by this day
  from_on date,                                      -- suspension: from this day
  show_cause_id uuid references public.employee_discipline(id) on delete set null,   -- suspension: pending the enquiry into this notice
  letter_id uuid references public.letters(id) on delete set null,
  reply_state text check (reply_state in ('received', 'none')),
  reply_on date, reply_note text not null default '',
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  voided_at timestamptz, voided_by uuid, void_reason text not null default ''
);
create index if not exists employee_discipline_emp on public.employee_discipline (employee_id, created_at desc);
alter table public.employee_discipline enable row level security;
drop policy if exists "staff read discipline" on public.employee_discipline;
create policy "staff read discipline" on public.employee_discipline for select to authenticated using (public.is_staff());
-- written only by the functions below (Admin)

create or replace function public.discipline_add(p_employee uuid, p_kind text, p_cause text, p_incident_on date, p_details text, p_reply_by date default null,
  p_from_on date default null, p_show_cause uuid default null, p_letter uuid default null) returns uuid language plpgsql security definer set search_path = public as $$
declare e public.employees; nid uuid;
begin
  if not public.is_admin() then raise exception 'Only an Admin can issue warnings, show cause notices and suspensions.'; end if;
  select * into e from public.employees where id = p_employee; if not found then raise exception 'Employee not found.'; end if;
  if p_kind not in ('warning', 'show_cause', 'suspension') then raise exception 'Bad kind.'; end if;
  if p_kind <> 'suspension' and btrim(coalesce(p_cause, '')) = '' then raise exception 'Choose the cause.'; end if;
  if p_kind = 'show_cause' and p_reply_by is null then raise exception 'Enter the date the reply is due by.'; end if;
  if p_kind = 'suspension' and p_from_on is null then raise exception 'Enter the date the suspension starts.'; end if;
  if p_show_cause is not null and not exists (select 1 from public.employee_discipline where id = p_show_cause and employee_id = p_employee and kind = 'show_cause') then raise exception 'That show cause notice is not theirs.'; end if;
  insert into public.employee_discipline (employee_id, project_id, kind, cause, incident_on, details, reply_by, from_on, show_cause_id, letter_id)
    values (p_employee, e.project_id, p_kind, coalesce(p_cause, ''), p_incident_on, left(coalesce(p_details, ''), 2000), p_reply_by, p_from_on, p_show_cause, p_letter) returning id into nid;
  return nid;
end $$;

-- the reply to a show cause notice: 'received' (with the day and a summary), 'none', or null to clear it
create or replace function public.discipline_reply(p_id uuid, p_state text, p_on date default null, p_note text default '') returns void language plpgsql security definer set search_path = public as $$
declare d public.employee_discipline;
begin
  if not public.is_admin() then raise exception 'Only an Admin can record the reply.'; end if;
  select * into d from public.employee_discipline where id = p_id; if not found or d.kind <> 'show_cause' then raise exception 'Show cause notice not found.'; end if;
  if p_state is not null and p_state not in ('received', 'none') then raise exception 'Bad state.'; end if;
  if p_state = 'received' and p_on is null then raise exception 'Enter the day the reply was received.'; end if;
  if p_state = 'none' and d.reply_by >= (now() at time zone 'Asia/Kolkata')::date then raise exception 'The reply is due by %. Record "no reply" after that day.', to_char(d.reply_by, 'DD Mon YYYY'); end if;
  update public.employee_discipline set reply_state = p_state, reply_on = case when p_state = 'received' then p_on end, reply_note = case when p_state is null then '' else left(coalesce(p_note, ''), 2000) end where id = p_id;
end $$;

create or replace function public.discipline_void(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can withdraw it.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for withdrawing it.'; end if;
  update public.employee_discipline set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = p_id and voided_at is null;
  if not found then raise exception 'Not found, or already withdrawn.'; end if;
end $$;

-- ── termination on the exit ──
alter table public.employee_exits add column if not exists term_cause text not null default '';
alter table public.employee_exits add column if not exists term_notice text check (term_notice in ('served', 'pay_in_lieu', 'none'));
alter table public.employee_exits add column if not exists term_instant boolean not null default false;
alter table public.employee_exits add column if not exists term_incident_on date;
alter table public.employee_exits add column if not exists term_details text not null default '';
alter table public.employee_exits add column if not exists term_show_cause uuid references public.employee_discipline(id) on delete set null;
alter table public.employee_exits add column if not exists term_skip_reason text not null default '';

-- terminating someone (or changing a termination) is for an Admin
create or replace function public.exit_check_args(p_type text, p_last date, p_resigned date, p_rehire text, p_pay text, p_pay_reason text) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_type not in ('resigned', 'contract_end', 'terminated', 'absconded') then raise exception 'Choose how they are leaving.'; end if;
  if p_type = 'terminated' and not public.is_admin() then raise exception 'Only an Admin can terminate someone.'; end if;
  if p_last is null then raise exception 'Enter the last working day.'; end if;
  if p_resigned is not null and p_resigned > p_last then raise exception 'The resignation date is after the last working day.'; end if;
  if p_rehire not in ('yes', 'no', 'conditional') then raise exception 'Choose whether they can be rehired.'; end if;
  if p_pay not in ('pay', 'hold', 'forfeit') then raise exception 'Choose what happens to their pay.'; end if;
  if p_pay = 'forfeit' and not public.is_admin() then raise exception 'Only an Admin can forfeit salary.'; end if;
  if p_pay = 'forfeit' and btrim(coalesce(p_pay_reason, '')) = '' then raise exception 'Give the reason for not paying the salary.'; end if;
end $$;
revoke all on function public.exit_check_args(text, date, date, text, text, text) from public, anon, authenticated;

-- p_misconduct: the cause is misconduct (src/lib/termination.ts decides which causes are). Called by the Exit tab right after the exit is saved.
create or replace function public.exit_set_termination(p_exit uuid, p_cause text, p_misconduct boolean, p_notice text, p_instant boolean, p_incident_on date, p_details text,
  p_show_cause uuid default null, p_skip_reason text default '') returns void language plpgsql security definer set search_path = public as $$
declare x public.employee_exits; sc public.employee_discipline; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.is_admin() then raise exception 'Only an Admin can record a termination.'; end if;
  select * into x from public.employee_exits where id = p_exit; if not found or x.status = 'cancelled' then raise exception 'Exit not found.'; end if;
  if x.status <> 'open' then raise exception 'This exit is closed. It can no longer be changed.'; end if;
  if x.exit_type <> 'terminated' then
    update public.employee_exits set term_cause = '', term_notice = null, term_instant = false, term_incident_on = null, term_details = '', term_show_cause = null, term_skip_reason = '' where id = p_exit;
    return;
  end if;
  if btrim(coalesce(p_cause, '')) = '' then raise exception 'Choose the cause of the termination.'; end if;
  if p_notice not in ('served', 'pay_in_lieu', 'none') then raise exception 'Choose how notice is handled.'; end if;
  if not p_misconduct and p_notice = 'none' then raise exception 'Without misconduct, give one month''s notice or one month''s pay instead of notice.'; end if;
  if p_instant and p_notice = 'served' then raise exception 'An instant termination cannot have notice served. Choose pay instead of notice, or no notice for misconduct.'; end if;
  if p_show_cause is not null then
    select * into sc from public.employee_discipline where id = p_show_cause and employee_id = x.employee_id and kind = 'show_cause' and voided_at is null;
    if not found then raise exception 'That show cause notice is not theirs (or was withdrawn).'; end if;
  end if;
  -- dismissal for misconduct without a show cause notice answered (or its reply date passed): the Admin says why
  if p_misconduct and (p_show_cause is null or (sc.reply_state is null and sc.reply_by >= today)) and btrim(coalesce(p_skip_reason, '')) = '' then
    raise exception 'No show cause notice has been answered (or its reply date passed). Give the reason for terminating without one.';
  end if;
  update public.employee_exits set term_cause = btrim(p_cause), term_notice = p_notice, term_instant = coalesce(p_instant, false), term_incident_on = p_incident_on,
    term_details = left(coalesce(p_details, ''), 2000), term_show_cause = p_show_cause, term_skip_reason = btrim(coalesce(p_skip_reason, '')), updated_by = auth.uid(), updated_at = now() where id = p_exit;
end $$;

revoke all on function public.discipline_add(uuid, text, text, date, text, date, date, uuid, uuid), public.discipline_reply(uuid, text, date, text), public.discipline_void(uuid, text),
  public.exit_set_termination(uuid, text, boolean, text, boolean, date, text, uuid, text) from public, anon;
grant execute on function public.discipline_add(uuid, text, text, date, text, date, date, uuid, uuid), public.discipline_reply(uuid, text, date, text), public.discipline_void(uuid, text),
  public.exit_set_termination(uuid, text, boolean, text, boolean, date, text, uuid, text) to authenticated;
