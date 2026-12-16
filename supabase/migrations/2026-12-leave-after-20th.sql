-- Leaving after the 20th, like joining after the 20th (src/lib/payroll.ts, LEAVER_RULE_FROM): someone whose last working day is after the 20th
-- (from 1 Dec 2026) is not in that month's payroll; the next month's run pays their last month's days, and the full and final settlement goes with it.
-- Here: "Do not pay (forfeit)" on an exit leaves out that run (the month after for a late leaver), not the month they left in. Safe to run again.

create or replace function public.final_run_of(p_last date) returns date language sql immutable set search_path = public as $$
  select case when p_last >= date '2026-12-01' and extract(day from p_last) > 20 then (date_trunc('month', p_last) + interval '1 month')::date
              else date_trunc('month', p_last)::date end $$;

create or replace function public.exit_apply_pay(p_exit uuid) returns void language plpgsql security definer set search_path = public as $$
declare x public.employee_exits; want date; label text;
begin
  select * into x from public.employee_exits where id = p_exit;
  want := case when x.status <> 'cancelled' and x.pay_action = 'forfeit' then public.final_run_of(x.last_day) end;   -- the run to leave out, if any: the month after when they left after the 20th
  label := 'Exit: ' || case x.exit_type when 'absconded' then 'absconded' when 'terminated' then 'terminated' else 'left' end || coalesce(nullif(': ' || btrim(x.pay_reason), ': '), '');
  -- the forfeit marker: void the ones this exit no longer wants (a month already approved refuses, with its own message), add the one it does
  update public.payroll_adjustments set voided_at = now() where employee_id = x.employee_id and kind = 'no_pay' and voided_at is null and reason like 'Exit:%' and (want is null or pay_month <> want);
  if want is not null and not exists (select 1 from public.payroll_adjustments where employee_id = x.employee_id and kind = 'no_pay' and voided_at is null and pay_month = want) then
    insert into public.payroll_adjustments (project_id, employee_id, pay_month, kind, label, reason, amount)
    select coalesce(x.project_id, e.project_id), x.employee_id, want, 'no_pay', 'Salary not paid', label, 0 from public.employees e where e.id = x.employee_id and coalesce(x.project_id, e.project_id) is not null;
  end if;
  -- holds: release the ones this exit placed, then hold every unpaid salary again if the choice is hold or forfeit
  update public.payroll_lines set held = false, hold_reason = '' where employee_id = x.employee_id and held and hold_reason like 'Exit:%';
  if x.status = 'cancelled' or x.pay_action = 'pay' then return; end if;
  update public.payroll_lines set held = true, hold_reason = left(label, 300) where id in (select public.exit_unpaid_lines(x.employee_id)) and not held;
end $$;
