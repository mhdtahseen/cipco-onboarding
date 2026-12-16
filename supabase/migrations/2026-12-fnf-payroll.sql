-- The full and final settlement, paid with the regular payroll. Run AFTER 2026-12-fnf-payment.sql. Safe to run again.
--
-- Most leavers are settled at month end with everyone else (one bulk transfer, one proof), not on the day. So:
--   * issuing the settlement letter while their last month's payroll is not approved puts the letter's other lines (ex-gratia, notice pay, unreturned items,
--     meals, travel…) into that month's payroll as adjustments tied to the exit (payroll_adjustments.exit_id). Issuing it again replaces them; an approved
--     month is never touched (fnf_sync_payroll, called by /api/exit-letters);
--   * when every payroll line the letter covers (the approved salaries it names and each month it estimated) is paid in full in Payroll → Pay, bulk or one by
--     one, the settlement is recorded as paid (exit_settlements.via_payroll) and "Final settlement paid" on the exit checklist is ticked (fnf_from_payroll);
--   * voiding one of those payroll payments takes the settlement back to unpaid. "Record payment" on the Exit tab still pays it on the day (terminations):
--     it first takes back what an earlier letter put in a payroll not approved yet, so nothing is counted twice.

alter table public.payroll_adjustments add column if not exists exit_id uuid references public.employee_exits(id) on delete set null;
create index if not exists payroll_adjustments_exit on public.payroll_adjustments (exit_id) where exit_id is not null;
alter table public.exit_settlements add column if not exists via_payroll boolean not null default false;

-- the letter's lines, safely
create or replace function public.fnf_rows(p_letter uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  begin select coalesce(nullif(vars ->> 'rows', '')::jsonb, '[]'::jsonb) into r from public.letters where id = p_letter; exception when others then r := '[]'::jsonb; end;
  return coalesce(r, '[]'::jsonb);
end $$;

-- the exit a settlement letter belongs to
create or replace function public.fnf_exit_of(p_letter uuid) returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(l.exit_id, (select x.id from public.employee_exits x where x.employee_id = l.employee_id and x.status <> 'cancelled' order by x.created_at desc limit 1))
  from public.letters l where l.id = p_letter and l.kind = 'settlement' $$;

-- ---------- 1. on issuing the letter: its other lines go into the last month's payroll ----------
-- returns 'added:<n>:<YYYY-MM>', 'approved' (every month is approved: nothing can go in), 'paid' (already paid) or 'none'
create or replace function public.fnf_sync_payroll(p_letter uuid) returns text language plpgsql security definer set search_path = public as $$
declare xid uuid; x public.employee_exits; e public.employees; rows jsonb; rw jsonb; tag text; amt numeric; lbl text; months date[]; last_m date; proj uuid; n int := 0;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can do this.'; end if;
  xid := public.fnf_exit_of(p_letter); if xid is null then return 'none'; end if;
  select * into x from public.employee_exits where id = xid; select * into e from public.employees where id = x.employee_id;
  if exists (select 1 from public.exit_settlements where exit_id = xid and voided_at is null) then return 'paid'; end if;
  proj := coalesce(x.project_id, e.project_id); if proj is null then return 'none'; end if;
  rows := public.fnf_rows(p_letter);
  select coalesce(array_agg(distinct (substr(v ->> 'tag', 5) || '-01')::date), '{}') into months from jsonb_array_elements(rows) v where coalesce(v ->> 'tag', '') ~ '^est:\d{4}-\d{2}$';
  select max(m) into last_m from unnest(months) m;
  -- what an earlier letter put in a payroll not approved yet: the latest letter replaces it
  update public.payroll_adjustments a set voided_at = now() where a.exit_id = xid and a.voided_at is null
    and not exists (select 1 from public.payroll_runs r where r.project_id = a.project_id and r.pay_month = a.pay_month and r.status = 'approved');
  if last_m is null or exists (select 1 from public.payroll_runs r where r.project_id = proj and r.pay_month = any(months) and r.status = 'approved') then return 'approved'; end if;
  for rw in select * from jsonb_array_elements(rows) loop
    tag := coalesce(rw ->> 'tag', ''); amt := round(coalesce((rw ->> 'amount')::numeric, 0), 2);
    if amt = 0 or tag ~ '^(due:|est:)' or tag = 'advance' then continue; end if;   -- salary is worked out by payroll; the advance is recovered by it
    lbl := btrim(regexp_replace(coalesce(rw ->> 'label', ''), '^\s*Less:\s*', '', 'i')); if lbl = '' then lbl := 'Full and final settlement'; end if;
    insert into public.payroll_adjustments (project_id, employee_id, pay_month, kind, label, amount, reason, exit_id)
      values (proj, x.employee_id, last_m, case when amt > 0 then 'earning' else 'deduction' end, left(lbl, 200), abs(amt), 'Full and final settlement', xid);
    n := n + 1;
  end loop;
  return 'added:' || n || ':' || to_char(last_m, 'YYYY-MM');
end $$;

-- ---------- 2. paid with payroll: once every line the letter covers is paid in full ----------
create or replace function public.fnf_from_payroll(p_line uuid) returns void language plpgsql security definer set search_path = public as $$
declare ln public.payroll_lines; x public.employee_exits; e public.employees; lt public.letters; rows jsonb; m date; lid uuid; lines uuid[] := '{}'; proj uuid;
  l2 public.payroll_lines; st text; paid numeric; net numeric; last public.payroll_payments;
begin
  select * into ln from public.payroll_lines where id = p_line; if not found then return; end if;
  select * into x from public.employee_exits where employee_id = ln.employee_id and status <> 'cancelled' order by created_at desc limit 1; if not found then return; end if;
  if exists (select 1 from public.exit_settlements where exit_id = x.id and voided_at is null) then return; end if;
  select * into lt from public.letters where employee_id = ln.employee_id and kind = 'settlement' and (exit_id is null or exit_id = x.id) order by created_at desc limit 1; if not found then return; end if;
  select * into e from public.employees where id = x.employee_id; proj := coalesce(x.project_id, e.project_id);
  rows := public.fnf_rows(lt.id);
  select round(coalesce(sum((v ->> 'amount')::numeric), 0)) into net from jsonb_array_elements(rows) v; if net <= 0 then return; end if;
  -- the approved salaries the letter names, and the line of each month it estimated (that month must be approved by now)
  select coalesce(array_agg(substr(v ->> 'tag', 5)::uuid), '{}') into lines from jsonb_array_elements(rows) v where coalesce(v ->> 'tag', '') ~ '^due:[0-9a-f-]{36}$' and (v ->> 'amount')::numeric <> 0;
  for m in select distinct (substr(v ->> 'tag', 5) || '-01')::date from jsonb_array_elements(rows) v where coalesce(v ->> 'tag', '') ~ '^est:\d{4}-\d{2}$' loop
    lid := null;
    select l.id into lid from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id where r.project_id = proj and r.pay_month = m and r.status = 'approved' and l.employee_id = x.employee_id;
    if lid is null then return; end if; lines := lines || lid;
  end loop;
  if not (p_line = any(lines)) then return; end if;
  for lid in select unnest(lines) loop
    select * into l2 from public.payroll_lines where id = lid; if not found or l2.held then return; end if;
    select status into st from public.payroll_runs where id = l2.run_id; if st is distinct from 'approved' then return; end if;
    select coalesce(sum(amount), 0) into paid from public.payroll_payments where line_id = lid and voided_at is null;
    if paid < l2.net - 0.5 then return; end if;
  end loop;
  select * into last from public.payroll_payments where line_id = any(lines) and voided_at is null order by paid_on desc, created_at desc limit 1;
  insert into public.exit_settlements (exit_id, employee_id, project_id, letter_id, amount, mode, paid_on, reference, payment_ids, adjustment_ids, via_payroll)
    values (x.id, x.employee_id, proj, lt.id, net, case when last.mode in ('bank', 'upi', 'cash') then last.mode else 'bank' end, coalesce(last.paid_on, (now() at time zone 'Asia/Kolkata')::date),
      btrim(coalesce(last.reference, '')),
      (select coalesce(array_agg(id), '{}') from public.payroll_payments where line_id = any(lines) and voided_at is null),
      (select coalesce(array_agg(id), '{}') from public.payroll_adjustments where exit_id = x.id and voided_at is null), true);
  if x.status = 'open' then
    insert into public.employee_exit_items (exit_id, item, state, done_on, note, done_by, updated_at)
      values (x.id, 'settlement', 'done', coalesce(last.paid_on, (now() at time zone 'Asia/Kolkata')::date), 'Paid with the payroll', auth.uid(), now())
    on conflict (exit_id, item) do nothing;
  end if;
end $$;

create or replace function public.fnf_payroll_paid() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.voided_at is null then perform public.fnf_from_payroll(new.line_id); end if;
  -- a payment it relied on is voided: the settlement is unpaid again (and the checklist tick it made is taken back)
  if tg_op = 'UPDATE' and new.voided_at is not null and old.voided_at is null then
    delete from public.employee_exit_items i using public.exit_settlements s, public.employee_exits x
      where s.via_payroll and s.voided_at is null and new.id = any(s.payment_ids) and i.exit_id = s.exit_id and i.item = 'settlement' and i.note = 'Paid with the payroll'
        and x.id = s.exit_id and x.status = 'open';
    update public.exit_settlements set voided_at = now(), voided_by = auth.uid(), void_reason = 'A payroll payment it was paid with was voided'
      where via_payroll and voided_at is null and new.id = any(payment_ids);
  end if;
  return null;
end $$;
drop trigger if exists zz_fnf_payroll_paid on public.payroll_payments;
create trigger zz_fnf_payroll_paid after insert or update on public.payroll_payments for each row execute function public.fnf_payroll_paid();

-- ---------- 3. paying it on the day: take back what an earlier letter put in a payroll not approved yet ----------
create or replace function public.fnf_pay(p_exit uuid, p_letter uuid, p_paid_on date, p_mode text, p_reference text default '', p_proof text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare x public.employee_exits; lt public.letters; e public.employees; rows jsonb; rw jsonb; tag text; amt numeric; total numeric := 0; proj uuid; last_m date; months date[] := '{}';
  pend numeric := 0; pids uuid[] := '{}'; aids uuid[] := '{}'; ln public.payroll_lines; st text; paid numeric; nid uuid; pid uuid; lbl text; refx text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can record the full and final payment.'; end if;
  select * into x from public.employee_exits where id = p_exit; if not found or x.status = 'cancelled' then raise exception 'Exit not found.'; end if;
  if exists (select 1 from public.exit_settlements where exit_id = p_exit and voided_at is null) then raise exception 'The full and final payment is already recorded. Void it first to record it again.'; end if;
  select * into lt from public.letters where id = p_letter and employee_id = x.employee_id and kind = 'settlement'; if not found then raise exception 'Issue the full and final settlement letter first.'; end if;
  select * into e from public.employees where id = x.employee_id; proj := coalesce(x.project_id, e.project_id);
  if p_mode not in ('bank', 'upi', 'cash') then raise exception 'Choose how it was paid.'; end if;
  if p_paid_on is null then raise exception 'Enter the day it was paid.'; end if;
  if p_paid_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date is in the future.'; end if;
  begin rows := coalesce(nullif(lt.vars ->> 'rows', '')::jsonb, '[]'::jsonb); exception when others then rows := '[]'::jsonb; end;
  select coalesce(sum((v ->> 'amount')::numeric), 0) into total from jsonb_array_elements(rows) v;
  if total <= 0 then raise exception 'Nothing is payable to them in this settlement (net ₹%).', total; end if;
  select coalesce(array_agg(distinct (substr(v ->> 'tag', 5) || '-01')::date), '{}') into months from jsonb_array_elements(rows) v where v ->> 'tag' ~ '^est:\d{4}-\d{2}$' and (v ->> 'amount')::numeric <> 0;
  select max(m) into last_m from unnest(months) m;
  if exists (select 1 from public.payroll_runs r where r.project_id = proj and r.pay_month = any(months) and r.status = 'approved') then
    raise exception 'A month in this settlement has had its payroll approved since the letter was issued. Issue the settlement letter again.'; end if;
  if last_m is null and exists (select 1 from jsonb_array_elements(rows) v where coalesce(v ->> 'tag', '') !~ '^due:' and (v ->> 'amount')::numeric <> 0) then
    raise exception 'Every month of their salary is already approved, so the notice pay and recoveries cannot go into a payroll. Record this settlement in Payroll → Pay instead.'; end if;
  -- the lines the letter put in a payroll not approved yet (2026-12-fnf-payroll.sql) are entered again below, with this payment
  update public.payroll_adjustments a set voided_at = now() where a.exit_id = p_exit and a.voided_at is null
    and not exists (select 1 from public.payroll_runs r where r.project_id = a.project_id and r.pay_month = a.pay_month and r.status = 'approved');
  refx := left('F&F' || coalesce(nullif(' ' || btrim(coalesce(p_reference, '')), ' '), ''), 200);
  insert into public.exit_settlements (exit_id, employee_id, project_id, letter_id, amount, mode, paid_on, reference, proof_path)
    values (p_exit, x.employee_id, proj, p_letter, round(total, 2), p_mode, p_paid_on, btrim(coalesce(p_reference, '')), nullif(p_proof, '')) returning id into nid;
  for rw in select * from jsonb_array_elements(rows) loop
    tag := coalesce(rw ->> 'tag', ''); amt := round(coalesce((rw ->> 'amount')::numeric, 0), 2); if amt = 0 then continue; end if;
    if tag ~ '^due:[0-9a-f-]{36}$' then
      select * into ln from public.payroll_lines where id = substr(tag, 5)::uuid and employee_id = x.employee_id; if not found then raise exception 'A salary in this settlement is no longer in payroll. Issue the settlement letter again.'; end if;
      select status into st from public.payroll_runs where id = ln.run_id; if st <> 'approved' then raise exception 'A salary in this settlement is no longer approved. Issue the settlement letter again.'; end if;
      if ln.held then raise exception 'Their salary is on hold (%). Release it in Payroll → Pay, or change Salary on the exit to Pay, first.', coalesce(nullif(ln.hold_reason, ''), 'no reason'); end if;
      select coalesce(sum(amount), 0) into paid from public.payroll_payments where line_id = ln.id and voided_at is null;
      if amt > ln.net - paid + 0.005 then raise exception 'A salary line in the settlement (₹%) is more than what is unpaid on it (₹%). Issue the settlement letter again.', amt, ln.net - paid; end if;
      insert into public.payroll_payments (line_id, amount, mode, paid_on, reference) values (ln.id, amt, p_mode, p_paid_on, refx) returning id into pid; pids := pids || pid;
    elsif tag ~ '^est:' or tag = 'advance' then
      pend := pend + amt;
    else
      lbl := btrim(regexp_replace(coalesce(rw ->> 'label', ''), '^\s*Less:\s*', '', 'i')); if lbl = '' then lbl := 'Full and final settlement'; end if;
      insert into public.payroll_adjustments (project_id, employee_id, pay_month, kind, label, amount, reason, exit_id)
        values (proj, x.employee_id, last_m, case when amt > 0 then 'earning' else 'deduction' end, left(lbl, 200), abs(amt), 'Full and final settlement', p_exit) returning id into pid;
      aids := aids || pid; pend := pend + amt;
    end if;
  end loop;
  update public.exit_settlements set payment_ids = pids, adjustment_ids = aids, pending_months = months, pending_amount = greatest(0, pend) where id = nid;
  return nid;
end $$;

-- voiding: one paid with payroll is undone from Payroll → Pay (void the payment there), never from here
create or replace function public.fnf_void(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare s public.exit_settlements;
begin
  if not public.is_admin() then raise exception 'Only an Admin can void it.'; end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Give the reason for voiding it.'; end if;
  select * into s from public.exit_settlements where id = p_id and voided_at is null for update; if not found then raise exception 'Not found, or already voided.'; end if;
  if s.via_payroll then raise exception 'This was paid with the payroll. To undo it, void the payment in Payroll → Pay.'; end if;
  if exists (select 1 from public.payroll_adjustments a join public.payroll_runs r on r.project_id = a.project_id and r.pay_month = a.pay_month and r.status = 'approved' where a.id = any(s.adjustment_ids) and a.voided_at is null) then
    raise exception 'The month with its notice pay and recoveries has been approved in payroll. On Payroll → Pay, void the F&F payment of that month, reopen that payroll, then void this.'; end if;
  update public.payroll_payments set voided_at = now() where id = any(s.payment_ids) and voided_at is null;
  update public.payroll_adjustments set voided_at = now() where id = any(s.adjustment_ids) and voided_at is null;
  update public.exit_settlements set voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = p_id;
end $$;

revoke all on function public.fnf_rows(uuid), public.fnf_exit_of(uuid), public.fnf_from_payroll(uuid), public.fnf_payroll_paid() from public, anon, authenticated;
revoke all on function public.fnf_sync_payroll(uuid) from public, anon;
grant execute on function public.fnf_sync_payroll(uuid) to authenticated;

-- ---------- 4. settlements already paid with payroll ----------
select public.fnf_from_payroll(l.id) from public.payroll_lines l join public.employees e on e.id = l.employee_id
  where e.left_on is not null and exists (select 1 from public.letters t where t.employee_id = l.employee_id and t.kind = 'settlement');
