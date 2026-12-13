-- Reading a bill with Google Gemini (gemini-3.5-flash-lite, free tier): the bill entry form's "Read the bill" button fills in the bill's details and items
-- for the person to check. Every call is logged with its tokens, and the app stops at a daily cap so usage stays inside the free tier.
-- Safe to run again.

-- one row: on/off and the daily cap (Admin, Settings → Bill reading)
create table if not exists public.ai_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  daily_cap int not null default 200 check (daily_cap between 0 and 5000),
  updated_by uuid, updated_at timestamptz not null default now()
);
insert into public.ai_settings (id) values (1) on conflict (id) do nothing;
alter table public.ai_settings enable row level security;
drop policy if exists "signed in read ai settings" on public.ai_settings;
create policy "signed in read ai settings" on public.ai_settings for select to authenticated using (true);
drop policy if exists "admin updates ai settings" on public.ai_settings;
create policy "admin updates ai settings" on public.ai_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- every call: who, for which project / bill, the tokens and what it would cost on the paid tier
create table if not exists public.ai_calls (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  feature text not null default 'bill_read',
  project_id uuid references public.projects(id) on delete set null,
  bill_id uuid references public.inventory_bills(id) on delete set null,
  model text not null default '',
  status text not null default 'running' check (status in ('running', 'ok', 'error', 'busy')),
  input_tokens int not null default 0, output_tokens int not null default 0, thinking_tokens int not null default 0, total_tokens int not null default 0,
  usd numeric(12, 6) not null default 0,   -- what it would cost on the paid tier; on the free tier nothing is charged
  ms int, error text not null default '', file_type text not null default ''
);
create index if not exists ai_calls_created on public.ai_calls (created_at desc);
alter table public.ai_calls enable row level security;
drop policy if exists "admin reads ai calls" on public.ai_calls;
create policy "admin reads ai calls" on public.ai_calls for select to authenticated using (public.is_admin());

-- before a call: allowed on this project, switched on, under today's cap (India time) and not too many in the last minute
create or replace function public.ai_call_start(p_feature text, p_project uuid, p_bill uuid, p_model text, p_file_type text) returns uuid
language plpgsql security definer set search_path = public as $$
declare s public.ai_settings; n int; recent int; cid uuid;
begin
  if auth.uid() is null or not public.can_attend(p_project) then raise exception 'Not allowed.'; end if;
  select * into s from public.ai_settings where id = 1 for update;   -- one at a time, so the cap holds
  if not found or not s.enabled then raise exception 'Reading bills with Gemini is switched off. Enter the bill by hand.'; end if;
  select count(*) into n from public.ai_calls where status <> 'busy' and created_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
  if n >= s.daily_cap then raise exception 'Today''s limit of % bill readings is used up (it resets at midnight). Enter the bill by hand.', s.daily_cap; end if;
  select count(*) into recent from public.ai_calls where created_at > now() - interval '1 minute';
  if recent >= 10 then raise exception 'Too many bills read in the last minute. Wait a minute and try again.'; end if;
  insert into public.ai_calls (feature, project_id, bill_id, model, file_type) values (left(p_feature, 40), p_project, p_bill, left(p_model, 60), left(coalesce(p_file_type, ''), 60)) returning id into cid;
  return cid;
end $$;
revoke all on function public.ai_call_start(text, uuid, uuid, text, text) from public, anon;
grant execute on function public.ai_call_start(text, uuid, uuid, text, text) to authenticated;

-- after a call: its result, on the caller's own running call
create or replace function public.ai_call_finish(p_id uuid, p_status text, p_in int, p_out int, p_think int, p_usd numeric, p_ms int, p_error text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('ok', 'error', 'busy') then raise exception 'Bad status.'; end if;
  update public.ai_calls set status = p_status, input_tokens = greatest(coalesce(p_in, 0), 0), output_tokens = greatest(coalesce(p_out, 0), 0), thinking_tokens = greatest(coalesce(p_think, 0), 0),
    total_tokens = greatest(coalesce(p_in, 0), 0) + greatest(coalesce(p_out, 0), 0) + greatest(coalesce(p_think, 0), 0), usd = greatest(coalesce(p_usd, 0), 0), ms = p_ms, error = left(coalesce(p_error, ''), 500)
  where id = p_id and user_id = auth.uid() and status = 'running';
end $$;
revoke all on function public.ai_call_finish(uuid, text, int, int, int, numeric, int, text) from public, anon;
grant execute on function public.ai_call_finish(uuid, text, int, int, int, numeric, int, text) to authenticated;
