-- Subscription plans: Base / Standard / Pro / Ultra. Every feature in every
-- plan; plans only differ in how many open stores and active employees a
-- business may have. Plans are set by the developers (dev hub or SQL), never
-- by the business owner.
--   base      1 store,  3 employees   ₪199/mo
--   standard  3 stores, 10 employees  ₪349/mo
--   pro       5 stores, 20 employees  ₪599/mo
--   ultra     unlimited               ₪999/mo

-- Add the column once; existing businesses start on the smallest plan that
-- already fits them, so nobody is blocked the moment this runs.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'businesses' and column_name = 'plan') then
    alter table public.businesses
      add column plan text not null default 'base' check (plan in ('base', 'standard', 'pro', 'ultra'));
    update public.businesses b set plan = (
      select case
        when x.s <= 1 and x.e <= 3  then 'base'
        when x.s <= 3 and x.e <= 10 then 'standard'
        when x.s <= 5 and x.e <= 20 then 'pro'
        else 'ultra' end
      from (select
              (select count(*) from public.stores st where st.business_id = b.id and st.status <> 'closed') as s,
              (select count(*) from public.profiles p where p.business_id = b.id and p.role = 'employee' and p.active) as e) x);
  end if;
end $$;

-- Limit per plan; null = unlimited.
create or replace function public.plan_limit(p_plan text, p_kind text)
returns integer language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'stores'    then case p_plan when 'base' then 1 when 'standard' then 3 when 'pro' then 5 else null end
    when 'employees' then case p_plan when 'base' then 3 when 'standard' then 10 when 'pro' then 20 else null end
  end
$$;
grant execute on function public.plan_limit(text, text) to authenticated;

-- Owners may rename their business, but the plan only changes from the
-- developers' side (service role / SQL editor), never from a signed-in user.
create or replace function private.businesses_plan_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.plan is distinct from old.plan and coalesce(auth.role(), '') = 'authenticated' then
    raise exception 'PLAN_CHANGE_NOT_ALLOWED' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists businesses_plan_guard on public.businesses;
create trigger businesses_plan_guard before update on public.businesses
  for each row execute function private.businesses_plan_guard();

-- Open stores (anything not closed) count toward the plan.
create or replace function private.stores_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_plan text;
  v_max  integer;
  v_n    integer;
begin
  if new.status = 'closed' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'closed' then return new; end if; -- was already counted
  select plan into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'stores');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.stores
   where business_id = new.business_id and status <> 'closed' and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_STORES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;
drop trigger if exists stores_plan_limit on public.stores;
create trigger stores_plan_limit before insert or update of status on public.stores
  for each row execute function private.stores_plan_limit();

-- Active employees count toward the plan (deactivated ones don't).
create or replace function private.profiles_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_plan text;
  v_max  integer;
  v_n    integer;
begin
  if new.role <> 'employee' or not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.role = 'employee' and old.active then return new; end if; -- already counted
  select plan into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'employees');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.profiles
   where business_id = new.business_id and role = 'employee' and active and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_EMPLOYEES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;
drop trigger if exists profiles_plan_limit on public.profiles;
create trigger profiles_plan_limit before insert or update of role, active on public.profiles
  for each row execute function private.profiles_plan_limit();
