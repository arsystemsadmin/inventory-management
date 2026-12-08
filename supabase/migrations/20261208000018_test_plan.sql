-- Internal "test" plan: every feature, unlimited stores and staff, no charge,
-- for test accounts and for clients while we set up their business. Assigned
-- only by our team, always with an end date (plan_ends_at). After that date
-- the business keeps what it has but is held to Base limits until we assign
-- a paid plan.

alter table public.businesses add column if not exists plan_ends_at timestamptz;

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.businesses'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%plan%' and pg_get_constraintdef(oid) ilike '%base%'
  loop
    execute format('alter table public.businesses drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.businesses add constraint businesses_plan_check
  check (plan in ('base', 'standard', 'pro', 'ultra', 'test'));

-- The plan whose limits apply right now: an expired test plan counts as Base.
create or replace function public.effective_plan(p_plan text, p_ends_at timestamptz)
returns text language sql stable set search_path = ''
as $$
  select case when p_plan = 'test' and p_ends_at is not null and p_ends_at <= now() then 'base' else coalesce(p_plan, 'base') end
$$;
grant execute on function public.effective_plan(text, timestamptz) to authenticated;

-- Limits: test = unlimited (null), like ultra.
create or replace function public.plan_limit(p_plan text, p_kind text)
returns integer language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'stores'    then case p_plan when 'base' then 1 when 'standard' then 3 when 'pro' then 5 else null end
    when 'employees' then case p_plan when 'base' then 3 when 'standard' then 10 when 'pro' then 20 else null end
  end
$$;

-- Owners can't change the plan or its end date; only our team (server key / SQL editor).
create or replace function private.businesses_plan_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if (new.plan is distinct from old.plan or new.plan_ends_at is distinct from old.plan_ends_at)
     and coalesce(auth.role(), '') = 'authenticated' then
    raise exception 'PLAN_CHANGE_NOT_ALLOWED' using errcode = '42501';
  end if;
  return new;
end $$;

-- Limit triggers now use the effective plan.
create or replace function private.stores_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_plan text; v_max integer; v_n integer;
begin
  if new.status = 'closed' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'closed' then return new; end if;
  select public.effective_plan(plan, plan_ends_at) into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'stores');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.stores
   where business_id = new.business_id and status <> 'closed' and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_STORES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;

create or replace function private.profiles_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_plan text; v_max integer; v_n integer;
begin
  if new.role <> 'employee' or not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.role = 'employee' and old.active then return new; end if;
  select public.effective_plan(plan, plan_ends_at) into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'employees');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.profiles
   where business_id = new.business_id and role = 'employee' and active and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_EMPLOYEES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;
