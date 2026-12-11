-- =============================================================================
-- Chat between the owner and each employee. One conversation per employee
-- (employee_id); the owner sees every conversation in the business, an
-- employee only their own. Messages are sent and marked read through the
-- functions below, never written directly by the app.
-- =============================================================================

create table if not exists public.chat_messages (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  employee_id  uuid not null,
  sender_id    uuid references public.profiles (id) on delete set null,
  body         text not null check (length(btrim(body)) between 1 and 2000),
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  foreign key (employee_id, business_id)
    references public.profiles (id, business_id) on delete cascade
);
create index if not exists chat_messages_thread_idx on public.chat_messages (business_id, employee_id, created_at desc);
create index if not exists chat_messages_unread_idx on public.chat_messages (business_id, employee_id) where read_at is null;

alter table public.chat_messages enable row level security;
drop policy if exists chat_messages_select on public.chat_messages;
create policy chat_messages_select on public.chat_messages for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or employee_id = auth.uid()));
revoke insert, update, delete on public.chat_messages from anon, authenticated;

-- Send a message in an employee's conversation. Employees can only write in
-- their own; the owner in any active employee's conversation.
create or replace function public.send_chat_message(p_employee_id uuid, p_body text)
returns public.chat_messages language plpgsql security definer set search_path = '' as $$
declare
  v_biz  uuid := public.current_business_id();
  v_body text := btrim(coalesce(p_body, ''));
  v_row  public.chat_messages;
begin
  if v_biz is null then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  if length(v_body) = 0 or length(v_body) > 2000 then
    raise exception 'CHAT_BAD_MESSAGE' using errcode = '22023';
  end if;
  if public.is_owner() then
    if not exists (select 1 from public.profiles
                   where id = p_employee_id and business_id = v_biz and role = 'employee' and active) then
      raise exception 'CHAT_NO_EMPLOYEE' using errcode = 'P0002';
    end if;
  elsif p_employee_id is distinct from auth.uid() then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;

  insert into public.chat_messages (business_id, employee_id, sender_id, body)
  values (v_biz, p_employee_id, auth.uid(), v_body)
  returning * into v_row;
  return v_row;
end $$;

-- Mark the other side's messages in a conversation as read.
create or replace function public.mark_chat_read(p_employee_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_biz uuid := public.current_business_id();
  v_n   integer;
begin
  if v_biz is null or not (public.is_owner() or p_employee_id = auth.uid()) then
    raise exception 'NOT_ALLOWED' using errcode = '42501';
  end if;
  update public.chat_messages
     set read_at = now()
   where business_id = v_biz and employee_id = p_employee_id
     and read_at is null and sender_id is distinct from auth.uid();
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Owner's inbox: one row per employee with the last message and unread count.
create or replace function public.chat_threads()
returns table (
  employee_id uuid, full_name text, active boolean,
  last_body text, last_at timestamptz, last_sender_id uuid, unread integer
) language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.active,
         m.body, m.created_at, m.sender_id,
         (select count(*)::int from public.chat_messages u
           where u.business_id = p.business_id and u.employee_id = p.id
             and u.read_at is null and u.sender_id is distinct from auth.uid())
    from public.profiles p
    left join lateral (
      select body, created_at, sender_id from public.chat_messages c
       where c.business_id = p.business_id and c.employee_id = p.id
       order by c.created_at desc limit 1
    ) m on true
   where public.is_owner()
     and p.business_id = public.current_business_id()
     and p.role = 'employee'
     and (p.active or m.created_at is not null)
   order by m.created_at desc nulls last, p.full_name
$$;

revoke all on function public.send_chat_message(uuid, text) from public, anon;
revoke all on function public.mark_chat_read(uuid) from public, anon;
revoke all on function public.chat_threads() from public, anon;
grant execute on function public.send_chat_message(uuid, text) to authenticated;
grant execute on function public.mark_chat_read(uuid) to authenticated;
grant execute on function public.chat_threads() to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.chat_messages; exception when duplicate_object then null; end;
  end if;
end $$;
