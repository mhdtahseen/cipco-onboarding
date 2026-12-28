-- Quotation numbers by financial year and month (2026-12-28). Run AFTER 2026-10-function-permissions.sql. Safe to run again.
--
-- New quotations are numbered CIPCO/OPS/QTN/<FY>/<month>/<nnn>, e.g. CIPCO/OPS/QTN/26-27/12/001:
--   * FY: the Indian financial year of the quotation's date (April to March), as the invoices already are (CIPCO/26-27/002)
--   * month: the month of the date printed on the quotation (not the day it is issued)
--   * nnn: a running number through the financial year, three digits; it does not restart each month
-- Quotations issued before keep their numbers (…/2026/0104, 0105). Letter and HR reference numbers are unchanged.
-- next_ref takes the quotation's date as an optional second argument; the letter routes call it as before.
--
-- One-off (user's decisions, 28 Dec 2026, the quotation not yet sent): CIPCO/OPS/QTN/2026/0106, issued earlier that day, is renumbered into the new
-- series as running number 112 (CIPCO/OPS/QTN/26-27/12/112), so the series goes on from 113; and its opening says "most competitive offer".
-- Skipped when it has been done, or when that quotation is not there.

drop function if exists public.next_ref(text);
create or replace function public.next_ref(p_kind text, p_date date default null) returns text language plpgsql security definer set search_path = public as $$
declare d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date); y int := extract(year from now())::int; fy int; n int; code text;
begin
  if not public.is_staff() then raise exception 'Only staff can issue reference numbers.'; end if;
  if p_kind = 'quotation' then
    fy := case when extract(month from d) >= 4 then extract(year from d)::int else extract(year from d)::int - 1 end;
    insert into public.ref_counters(kind, year, last) values ('quotation_fy', fy, 1)
    on conflict (kind, year) do update set last = public.ref_counters.last + 1
    returning last into n;
    return 'CIPCO/OPS/QTN/' || lpad((fy % 100)::text, 2, '0') || '-' || lpad(((fy + 1) % 100)::text, 2, '0') || '/' || lpad(extract(month from d)::int::text, 2, '0') || '/' || lpad(n::text, 3, '0');
  end if;
  insert into public.ref_counters(kind, year, last) values (p_kind, y, 1)
  on conflict (kind, year) do update set last = public.ref_counters.last + 1
  returning last into n;
  code := case p_kind when 'offer' then 'OL' when 'appointment' then 'APPT' else upper(p_kind) end;
  return 'CIPCO/HR/' || code || '/' || y || '/' || lpad(n::text, 4, '0');
end $$;
revoke all on function public.next_ref(text, date) from public, anon;
grant execute on function public.next_ref(text, date) to authenticated;

-- the one-off: 0106 renumbered into the new series as 112 and its wording corrected (the lock on reference numbers is lifted for this statement only)
do $$
declare qid uuid; qd date; fy int; n int; ref text;
begin
  select id, quote_date into qid, qd from public.quotations where ref_no = 'CIPCO/OPS/QTN/2026/0106' and status = 'issued';
  if qid is null then return; end if;
  fy := case when extract(month from qd) >= 4 then extract(year from qd)::int else extract(year from qd)::int - 1 end;
  insert into public.ref_counters(kind, year, last) values ('quotation_fy', fy, 112)
  on conflict (kind, year) do update set last = greatest(public.ref_counters.last + 1, 112)
  returning last into n;   -- 112, as decided (or the next free number if 112 were already taken)
  ref := 'CIPCO/OPS/QTN/' || lpad((fy % 100)::text, 2, '0') || '-' || lpad(((fy + 1) % 100)::text, 2, '0') || '/' || lpad(extract(month from qd)::int::text, 2, '0') || '/' || lpad(n::text, 3, '0');
  alter table public.quotations disable trigger quotation_guard_trg;
  update public.quotations set ref_no = ref, intro = replace(intro, 'our lowest offer', 'our most competitive offer'), updated_at = now() where id = qid;
  alter table public.quotations enable trigger quotation_guard_trg;
end $$;
