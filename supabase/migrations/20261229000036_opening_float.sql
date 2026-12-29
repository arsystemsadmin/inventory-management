-- Opening float: cash counted in the register at clock-in, stored on the
-- shift. Optional: null means skipped / not counted, 0 means counted empty.
-- Additive only. Until this runs, the app still clocks in normally and the
-- float prompt reports that a database update is needed.
alter table public.time_entries
  add column if not exists opening_float_cents integer
  check (opening_float_cents is null or opening_float_cents >= 0);

-- The view lists te.*, so it is rebuilt to pick up the new column.
drop view if exists public.time_entries_with_pay;
create view public.time_entries_with_pay
with (security_invoker = true) as
select
  te.*,
  (te.clock_out is null) as is_open,
  extract(epoch from (coalesce(te.clock_out, now()) - te.clock_in))::bigint / 60 as worked_minutes,
  round(
    extract(epoch from (coalesce(te.clock_out, now()) - te.clock_in)) / 3600.0
    * te.hourly_rate_cents_snapshot
  )::bigint as amount_cents
from public.time_entries te;
revoke all on public.time_entries_with_pay from anon;
grant select on public.time_entries_with_pay to authenticated;

-- Employees cannot update time_entries directly (owner-only RLS), so the
-- float is saved through this definer function, scoped to the caller's own
-- open shift in their business.
create or replace function public.set_opening_float(p_cents integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_cents is null or p_cents < 0 then
    raise exception 'INVALID_AMOUNT' using errcode = 'P0001';
  end if;
  update public.time_entries
  set opening_float_cents = p_cents
  where profile_id = auth.uid() and clock_out is null
    and business_id = public.current_business_id()
  returning id into v_id;
  if v_id is null then
    raise exception 'NOT_CLOCKED_IN' using errcode = 'P0001';
  end if;
  return v_id;
end $$;
revoke all on function public.set_opening_float(integer) from public, anon;
grant execute on function public.set_opening_float(integer) to authenticated;
