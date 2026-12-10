-- =============================================================================
-- End-of-day closing (Z report): per store and day, the sales totals by
-- payment, cash expected vs counted, and card terminal totals. Totals are
-- computed in the database from the sales themselves, never sent by the app.
-- "Day" follows the business time zone.
-- =============================================================================

create table if not exists public.store_closings (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null references public.businesses (id) on delete cascade,
  store_id             uuid not null references public.stores (id) on delete cascade,
  day                  date not null,
  sales_count          integer not null default 0,
  units                integer not null default 0,
  total_cents          integer not null default 0,
  cash_cents           integer not null default 0,
  credit_cents         integer not null default 0,
  other_cents          integer not null default 0,
  voided_count         integer not null default 0,
  terminal_cents       integer not null default 0,
  opening_cash_cents   integer not null default 0 check (opening_cash_cents >= 0),
  counted_cash_cents   integer not null check (counted_cash_cents >= 0),
  difference_cents     integer not null default 0,
  notes                text check (notes is null or length(notes) <= 1000),
  closed_by            uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (store_id, day)
);
create index if not exists store_closings_business_day_idx on public.store_closings (business_id, day desc);

alter table public.store_closings enable row level security;
drop policy if exists store_closings_select on public.store_closings;
create policy store_closings_select on public.store_closings for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.can_access_store(store_id)));
revoke insert, update, delete on public.store_closings from anon, authenticated;

-- Totals for one store and day (preview before closing, and what is saved).
create or replace function public.store_day_summary(p_store_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_store public.stores%rowtype;
  v_tz    text;
  v_from  timestamptz;
  v_to    timestamptz;
  v       jsonb;
  v_people jsonb;
  v_term  bigint;
begin
  select * into v_store from public.stores where id = p_store_id;
  if not found or v_store.business_id <> public.current_business_id()
     or not (public.is_owner() or public.can_access_store(p_store_id)) then
    raise exception 'STORE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select timezone into v_tz from public.businesses where id = v_store.business_id;
  v_from := (p_day::timestamp) at time zone coalesce(v_tz, 'Asia/Jerusalem');
  v_to   := ((p_day + 1)::timestamp) at time zone coalesce(v_tz, 'Asia/Jerusalem');

  select jsonb_build_object(
    'sales_count', count(distinct coalesce(cart_id, id)) filter (where voided_at is null),
    'units',       coalesce(sum(quantity) filter (where voided_at is null), 0),
    'total_cents', coalesce(sum(total_cents) filter (where voided_at is null), 0),
    'cash_cents',  coalesce(sum(cash_cents) filter (where voided_at is null), 0),
    'credit_cents', coalesce(sum(credit_cents) filter (where voided_at is null), 0),
    'other_cents', coalesce(sum(other_cents) filter (where voided_at is null), 0),
    'voided_count', count(*) filter (where voided_at is not null)
  ) into v
  from public.sales where store_id = p_store_id and created_at >= v_from and created_at < v_to;

  select coalesce(jsonb_agg(jsonb_build_object('profile_id', sold_by, 'name', p.full_name, 'total_cents', t, 'count', c) order by t desc), '[]'::jsonb)
    into v_people
  from (select sold_by, sum(total_cents) t, count(distinct coalesce(cart_id, id)) c
          from public.sales where store_id = p_store_id and created_at >= v_from and created_at < v_to and voided_at is null
         group by sold_by) s
  left join public.profiles p on p.id = s.sold_by;

  -- Card terminal payments (migration 19), when that feature is installed.
  begin
    execute 'select coalesce(sum(amount_cents), 0) from public.payment_events
              where store_id = $1 and kind = ''payment'' and status in (''matched'', ''unmatched'')
                and occurred_at >= $2 and occurred_at < $3'
      into v_term using p_store_id, v_from, v_to;
  exception when undefined_table then v_term := 0;
  end;

  return v || jsonb_build_object('people', v_people, 'terminal_cents', v_term, 'day', p_day, 'store_id', p_store_id);
end $$;
revoke execute on function public.store_day_summary(uuid, date) from public, anon;
grant execute on function public.store_day_summary(uuid, date) to authenticated;

-- Save (or redo) the closing. Employees may close today and yesterday; owners any day.
create or replace function public.close_store_day(
  p_store_id uuid, p_day date, p_opening_cents integer, p_counted_cents integer, p_notes text default null)
returns public.store_closings language plpgsql security definer set search_path = '' as $$
declare
  v_sum  jsonb := public.store_day_summary(p_store_id, p_day);
  v_tz   text;
  v_row  public.store_closings;
begin
  if p_opening_cents is null or p_opening_cents < 0 or p_counted_cents is null or p_counted_cents < 0
     or p_opening_cents > 100000000 or p_counted_cents > 100000000 then
    raise exception 'INVALID_AMOUNT' using errcode = '22023';
  end if;
  select timezone into v_tz from public.businesses where id = public.current_business_id();
  if not public.is_owner() and (p_day > (now() at time zone coalesce(v_tz, 'Asia/Jerusalem'))::date
                                or p_day < (now() at time zone coalesce(v_tz, 'Asia/Jerusalem'))::date - 1) then
    raise exception 'CLOSING_DAY_NOT_ALLOWED' using errcode = '42501';
  end if;

  insert into public.store_closings as c (
    business_id, store_id, day, sales_count, units, total_cents, cash_cents, credit_cents, other_cents, voided_count,
    terminal_cents, opening_cash_cents, counted_cash_cents, difference_cents, notes, closed_by, updated_at)
  values (
    public.current_business_id(), p_store_id, p_day,
    (v_sum->>'sales_count')::int, (v_sum->>'units')::int, (v_sum->>'total_cents')::int,
    (v_sum->>'cash_cents')::int, (v_sum->>'credit_cents')::int, (v_sum->>'other_cents')::int,
    (v_sum->>'voided_count')::int, (v_sum->>'terminal_cents')::int,
    p_opening_cents, p_counted_cents, p_counted_cents - (p_opening_cents + (v_sum->>'cash_cents')::int),
    nullif(trim(coalesce(p_notes, '')), ''), auth.uid(), now())
  on conflict (store_id, day) do update set
    sales_count = excluded.sales_count, units = excluded.units, total_cents = excluded.total_cents,
    cash_cents = excluded.cash_cents, credit_cents = excluded.credit_cents, other_cents = excluded.other_cents,
    voided_count = excluded.voided_count, terminal_cents = excluded.terminal_cents,
    opening_cash_cents = excluded.opening_cash_cents, counted_cash_cents = excluded.counted_cash_cents,
    difference_cents = excluded.difference_cents, notes = excluded.notes, closed_by = excluded.closed_by, updated_at = now()
  returning * into v_row;
  return v_row;
end $$;
revoke execute on function public.close_store_day(uuid, date, integer, integer, text) from public, anon;
grant execute on function public.close_store_day(uuid, date, integer, integer, text) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.store_closings;
exception when duplicate_object then null; when undefined_object then null; end $$;
