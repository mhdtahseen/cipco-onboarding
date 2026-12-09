-- Catch-up for everyone added by the office too (Employees tab, self-fill link on WhatsApp), not only New joiners: when a person becomes onboarded
-- with a joining date already past, the days from joining to yesterday are opened for their site team for 3 days (their attendance and meals only),
-- exactly as joiner_approve does. Up to the last 31 days. Not for head-office people (no attendance), and not for New joiners (joiner_approve opens theirs).
-- Run AFTER 2026-12-new-joiners.sql. Safe to run again.
create or replace function public.catchup_on_onboard() returns trigger language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date; f date;
begin
  if new.stage <> 'onboarded' or new.outcome <> 'active' or new.project_id is null or new.join_date is null or new.join_date >= today then return new; end if;
  if coalesce(to_jsonb(new) ->> 'stationed_at', 'site') = 'head_office' then return new; end if;
  if tg_op = 'UPDATE' and old.stage = 'onboarded' and old.outcome = 'active' and old.join_date is not distinct from new.join_date and old.project_id is not distinct from new.project_id then return new; end if;
  if exists (select 1 from public.form_invites i where i.employee_id = new.id and coalesce(to_jsonb(i) ->> 'source', '') in ('supervisor', 'site_link')) then return new; end if;
  f := greatest(new.join_date, today - 31);
  if exists (select 1 from public.attendance_catchups c where c.employee_id = new.id and c.project_id = new.project_id and c.from_date <= f and c.to_date >= today - 1) then return new; end if;
  insert into public.attendance_catchups (employee_id, project_id, from_date, to_date, open_until, created_by)
    values (new.id, new.project_id, f, today - 1, now() + interval '3 days', auth.uid());
  return new;
end $$;
drop trigger if exists catchup_on_onboard_trg on public.employees;
create trigger catchup_on_onboard_trg after insert or update of stage, outcome, join_date, project_id on public.employees
  for each row execute function public.catchup_on_onboard();
