-- Full and final settlement: what is still to be paid on each approved salary slip of a person (net less the salary payments recorded against it),
-- so the F&F lists any approved month not paid yet. Admin and Operations (the Exit tab), like employee_slips. Safe to run again.
create or replace function public.employee_slip_dues(p_employee uuid) returns table (line_id uuid, pay_month date, net numeric, paid numeric, held boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return query select l.id, r.pay_month, l.net, coalesce((select sum(p.amount) from public.payroll_payments p where p.line_id = l.id and p.voided_at is null), 0)::numeric, l.held
    from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
   where l.employee_id = p_employee and r.status = 'approved' order by r.pay_month;
end $$;
revoke all on function public.employee_slip_dues(uuid) from public, anon;
grant execute on function public.employee_slip_dues(uuid) to authenticated;
