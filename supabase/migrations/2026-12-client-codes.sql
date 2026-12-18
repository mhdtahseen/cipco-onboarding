-- Client employee codes. Run AFTER 2026-12-ppe.sql. Safe to run again.
--
-- A client (JSL: Chromeni Steels) gives each of our people its own employee number once their gate pass is issued, serial: CIPCO001, CIPCO002…
-- The client's registers (Employee Register Form IV, Wage Register Form I, left workmen) and the ImportEmployee sheet sent to its HR use that code,
-- not our CIP-EMP number.
--   * a client that numbers our people has a prefix (clients.emp_code_prefix, e.g. CIPCO) and a number of digits (3)
--   * one code per person per client (employee_client_codes); no two people share a code at one client
--   * new codes are made when the ImportEmployee sheet is exported for chosen people: the next numbers after the highest code in use at that client,
--     in order of joining (client_codes_assign). Anyone already holding a code keeps it
--   * a code can also be typed in for someone who has none (client_code_set): the codes issued before the app
--   * once a person has a code it is frozen: it cannot be changed or removed (it is on the client's records)

alter table public.clients add column if not exists emp_code_prefix text check (emp_code_prefix is null or emp_code_prefix ~ '^[A-Z][A-Z0-9-]{0,11}$');
alter table public.clients add column if not exists emp_code_digits int not null default 3 check (emp_code_digits between 2 and 6);
-- JSL's client numbers our people CIPCO001, CIPCO002…
update public.clients set emp_code_prefix = 'CIPCO' where emp_code_prefix is null and id in (select client_id from public.projects where code = 'JSL' and client_id is not null);

create table if not exists public.employee_client_codes (
  employee_id uuid not null references public.employees(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  code text not null check (code = upper(btrim(code)) and code <> ''),
  source text not null check (source in ('generated', 'entered')),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  primary key (employee_id, client_id)
);
create unique index if not exists employee_client_codes_one on public.employee_client_codes (client_id, code);
alter table public.employee_client_codes enable row level security;
drop policy if exists "read client codes" on public.employee_client_codes;
create policy "read client codes" on public.employee_client_codes for select to authenticated using (public.is_staff() or public.is_viewer());

-- frozen: a code once given is never changed or removed
create or replace function public.client_code_frozen() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'DELETE' and old.employee_id not in (select id from public.employees) then return old; end if;   -- the employee record itself was deleted
  raise exception 'A client employee code cannot be changed or removed once it is given (%).', old.code;
end $$;
drop trigger if exists client_code_frozen_trg on public.employee_client_codes;
create trigger client_code_frozen_trg before update or delete on public.employee_client_codes for each row execute function public.client_code_frozen();

-- the client a person works for: their project's client
create or replace function public.client_of(p_employee uuid) returns uuid language sql stable security definer set search_path = public as $$
  select p.client_id from public.employees e join public.projects p on p.id = e.project_id where e.id = p_employee $$;

-- type in a code someone already has from the client (issued before the app). Only for someone with no code yet.
create or replace function public.client_code_set(p_employee uuid, p_code text) returns text language plpgsql security definer set search_path = public as $$
declare cid uuid := public.client_of(p_employee); c text := upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g')); cl public.clients; who text;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can enter client employee codes.'; end if;
  if cid is null then raise exception 'They are not on a client''s project.'; end if;
  if c = '' then raise exception 'Enter the code.'; end if;
  select * into cl from public.clients where id = cid;
  if cl.emp_code_prefix is not null and c !~ ('^' || cl.emp_code_prefix || '[0-9]+$') then raise exception '% codes look like %001.', cl.name, cl.emp_code_prefix; end if;
  if exists (select 1 from public.employee_client_codes where employee_id = p_employee and client_id = cid) then raise exception 'They already have a code at %; it cannot be changed.', cl.name; end if;
  select e.full_name into who from public.employee_client_codes k join public.employees e on e.id = k.employee_id where k.client_id = cid and k.code = c;
  if who is not null then raise exception '% is already % at %.', c, who, cl.name; end if;
  insert into public.employee_client_codes (employee_id, client_id, code, source) values (p_employee, cid, c, 'entered');
  return c;
end $$;

-- give the next codes to the chosen people who have none (p_dry: only say what they would be). Returns everyone chosen who has (or would have) a code.
create or replace function public.client_codes_assign(p_employees uuid[], p_dry boolean default false)
returns table (employee_id uuid, full_name text, client text, code text, is_new boolean)
language plpgsql security definer set search_path = public as $$
declare r record; cl public.clients; nxt int; c text; seen jsonb := '{}';   -- seen: how many each client has been given in this dry run
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can give client employee codes.'; end if;
  for r in select e.id, e.full_name, p.client_id from public.employees e join public.projects p on p.id = e.project_id
           where e.id = any(p_employees) and e.outcome <> 'rejected' and p.client_id is not null
           order by e.join_date nulls last, e.created_at, e.id loop
    select * into cl from public.clients where id = r.client_id;
    select k.code into c from public.employee_client_codes k where k.employee_id = r.id and k.client_id = r.client_id;
    if c is not null then employee_id := r.id; full_name := r.full_name; client := cl.name; code := c; is_new := false; return next; continue; end if;
    if cl.emp_code_prefix is null then continue; end if;   -- this client does not number our people
    if not p_dry then perform pg_advisory_xact_lock(hashtext('client_codes:' || cl.id)); end if;
    select coalesce(max(substr(k.code, length(cl.emp_code_prefix) + 1)::int), 0) + 1 into nxt from public.employee_client_codes k
      where k.client_id = cl.id and k.code ~ ('^' || cl.emp_code_prefix || '[0-9]+$');
    if p_dry then nxt := nxt + coalesce((seen ->> cl.id::text)::int, 0); seen := seen || jsonb_build_object(cl.id::text, coalesce((seen ->> cl.id::text)::int, 0) + 1); end if;
    c := cl.emp_code_prefix || lpad(nxt::text, cl.emp_code_digits, '0');
    if not p_dry then insert into public.employee_client_codes (employee_id, client_id, code, source) values (r.id, cl.id, c, 'generated'); end if;
    employee_id := r.id; full_name := r.full_name; client := cl.name; code := c; is_new := true; return next;
  end loop;
end $$;

revoke all on function public.client_code_frozen(), public.client_of(uuid) from public, anon, authenticated;
revoke all on function public.client_code_set(uuid, text), public.client_codes_assign(uuid[], boolean) from public, anon;
grant execute on function public.client_code_set(uuid, text), public.client_codes_assign(uuid[], boolean) to authenticated;
