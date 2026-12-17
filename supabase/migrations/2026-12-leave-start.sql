-- Leave begins on 1 Jan 2027 instead of 1 Dec 2026 (decided 2026-12-17). Run AFTER 2026-12-leave.sql. Safe to run again.
-- December 2026 earns no leave and its absences stay LOP, as before leave existed. Everyone starts at 0 on 1 Jan 2027 with the January credit
-- (someone joining in January gets the joining-month amount). Refused if a month before the new start is already frozen with an approved payroll.
do $$ begin
  if exists (select 1 from public.leave_months where month < '2027-01-01') then
    raise exception 'Leave for a month before 1 Jan 2027 is already frozen with an approved payroll. Reopen that payroll first.';
  end if;
  update public.leave_policy set start_date = '2027-01-01' where id = 1 and start_date <> '2027-01-01';
end $$;
