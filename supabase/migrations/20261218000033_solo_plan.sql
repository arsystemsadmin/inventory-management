-- Solo plan: 1 store (stall), 2 employees, ₪99/mo. Every feature included,
-- like every other plan; only the limits differ. Existing businesses keep
-- their current plan — nobody is moved to Solo automatically.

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
  check (plan in ('solo', 'base', 'standard', 'pro', 'ultra', 'test'));

-- Limits: solo = 1 store / 2 employees; ultra and test stay unlimited (null).
create or replace function public.plan_limit(p_plan text, p_kind text)
returns integer language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'stores'    then case p_plan when 'solo' then 1 when 'base' then 1 when 'standard' then 3 when 'pro' then 5 else null end
    when 'employees' then case p_plan when 'solo' then 2 when 'base' then 3 when 'standard' then 10 when 'pro' then 20 else null end
  end
$$;
grant execute on function public.plan_limit(text, text) to authenticated;
