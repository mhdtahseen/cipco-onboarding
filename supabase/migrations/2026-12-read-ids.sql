-- Reading a new person's Aadhaar, PAN and bank proof with Gemini (the same free-tier key and daily cap as reading bills, 2026-12-gemini-bills.sql).
-- On the employee page, "Fill in from documents": the photos go to Gemini in one call, the details come back for the Admin / Operations to check and apply.
-- Every call is logged in ai_calls (feature 'id_read', with the employee). Run AFTER 2026-12-gemini-bills.sql. Safe to run again.

alter table public.ai_calls add column if not exists employee_id uuid references public.employees(id) on delete set null;

-- before a call: may change this person's record (Admin, or Employees at Edit), reading is switched on, under today's cap (shared with bills) and the per-minute limit
create or replace function public.ai_call_start_ids(p_employee uuid, p_model text, p_file_type text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.ai_settings; n int; recent int; cid uuid;
begin
  if auth.uid() is null or not (public.is_admin() or public.perm_rank('employees') >= 3) then raise exception 'Not allowed.'; end if;
  if not exists (select 1 from public.employees where id = p_employee) then raise exception 'Not found.'; end if;
  select * into s from public.ai_settings where id = 1 for update;   -- one at a time, so the cap holds
  if not found or not s.enabled then raise exception 'Reading with Gemini is switched off (Settings). Fill in the details by hand.'; end if;
  select count(*) into n from public.ai_calls where status <> 'busy' and created_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
  if n >= s.daily_cap then raise exception 'Today''s limit of % Gemini readings is used up (it resets at midnight). Fill in the details by hand.', s.daily_cap; end if;
  select count(*) into recent from public.ai_calls where created_at > now() - interval '1 minute';
  if recent >= 10 then raise exception 'Too many readings in the last minute. Wait a minute and try again.'; end if;
  insert into public.ai_calls (feature, employee_id, model, file_type) values ('id_read', p_employee, left(p_model, 60), left(coalesce(p_file_type, ''), 60)) returning id into cid;
  return cid;
end $$;
revoke all on function public.ai_call_start_ids(uuid, text, text) from public, anon;
grant execute on function public.ai_call_start_ids(uuid, text, text) to authenticated;

-- Another person already holding this Aadhaar, PAN or bank account (a re-joiner, or a typing / reading mistake). Names only, for the warning.
create or replace function public.id_duplicates(p_employee uuid, p_aadhaar text, p_pan text, p_account text) returns table (field text, id uuid, full_name text, emp_no text)
language sql stable security definer set search_path = public as $$
  select x.field, e.id, e.full_name, e.emp_no from public.employees e cross join lateral (values
    ('aadhaar', nullif(regexp_replace(coalesce(p_aadhaar, ''), '\D', '', 'g'), '') = nullif(regexp_replace(coalesce(e.aadhaar, ''), '\D', '', 'g'), '')),
    ('pan', nullif(upper(btrim(coalesce(p_pan, ''))), '') = nullif(upper(btrim(coalesce(e.pan, ''))), '')),
    ('account_no', nullif(regexp_replace(coalesce(p_account, ''), '\D', '', 'g'), '') = nullif(regexp_replace(coalesce(e.account_no, ''), '\D', '', 'g'), ''))
  ) as x(field, hit)
  where x.hit and e.id <> p_employee and (public.is_admin() or public.perm_rank('employees') >= 1) $$;
revoke all on function public.id_duplicates(uuid, text, text, text) from public, anon;
grant execute on function public.id_duplicates(uuid, text, text, text) to authenticated;
