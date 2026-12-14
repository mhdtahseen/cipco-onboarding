-- Sharing an employee's police verification form by link: anyone with the link can view and download the filled PDF, for 1 hour, and the office can end
-- the link at any time (Terminate). Admin and Operations make and end links. The link's secret lives only here; the public page looks it up with the
-- server key and checks expiry and termination on every open. Opens are counted. Safe to run again.

create table if not exists public.form_shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,                                  -- the secret in the link (64 hex characters, from two random UUIDs)
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null default 'pcc' check (kind in ('pcc')),
  project_id uuid references public.projects(id) on delete set null,   -- head office: the gate-pass project whose site details are printed
  with_pan boolean not null default false,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz, revoked_by uuid,
  opens int not null default 0, last_opened_at timestamptz
);
create index if not exists form_shares_employee on public.form_shares (employee_id, created_at desc);

alter table public.form_shares enable row level security;
drop policy if exists "staff read" on public.form_shares;
create policy "staff read" on public.form_shares for select to authenticated using (public.is_staff());
-- no insert/update/delete policies: links are made and ended only through the functions below

create or replace function public.form_share_create(p_employee uuid, p_project uuid, p_pan boolean) returns public.form_shares
language plpgsql security definer set search_path = public as $$
declare r public.form_shares;
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can share a form.'; end if;
  if not exists (select 1 from public.employees where id = p_employee) then raise exception 'Employee not found.'; end if;
  insert into public.form_shares (token, employee_id, kind, project_id, with_pan, expires_at)
  values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), p_employee, 'pcc', p_project, coalesce(p_pan, false), now() + interval '1 hour')
  returning * into r;
  return r;
end $$;
revoke all on function public.form_share_create(uuid, uuid, boolean) from public, anon;
grant execute on function public.form_share_create(uuid, uuid, boolean) to authenticated;

create or replace function public.form_share_revoke(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Only Admin or Operations can end a shared link.'; end if;
  update public.form_shares set revoked_at = now(), revoked_by = auth.uid() where id = p_id and revoked_at is null;
end $$;
revoke all on function public.form_share_revoke(uuid) from public, anon;
grant execute on function public.form_share_revoke(uuid) to authenticated;
