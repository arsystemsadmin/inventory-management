-- =============================================================================
-- Stage 6: sales/reports aggregation (BIN-14).
--
-- The Sales screen used to ship up to 20,000 full sale rows to the phone so
-- the browser could add them up. These functions do the adding in SQL:
--   * sales_period_summary: totals, payment splits, voided totals and
--     time buckets for the chart, for one period (and optional store).
--   * report_sales_by_item: per-item units/revenue and the weighted
--     days-on-rack sums the pieces report needs.
-- Both are security invoker, so row-level security scopes them exactly like
-- the table reads they replace (employees only ever aggregate sales they
-- may see). The app falls back to row reads before this migration runs.
-- =============================================================================

create or replace function public.sales_period_summary(
  p_since timestamptz,
  p_until timestamptz default null,
  p_store uuid default null,
  p_bucket text default 'day'
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with scoped as (
    select s.*
    from public.sales s
    where s.created_at >= p_since
      and (p_until is null or s.created_at < p_until)
      and (p_store is null or s.store_id = p_store)
  ),
  valid as (select * from scoped where voided_at is null),
  tz as (
    select coalesce(
      (select b.timezone from public.businesses b where b.id = public.current_business_id()),
      'Asia/Jerusalem'
    ) as zone
  )
  select jsonb_build_object(
    'count', (select count(*) from valid),
    'total_cents', (select coalesce(sum(total_cents), 0) from valid),
    'units', (select coalesce(sum(quantity), 0) from valid),
    -- Payment splits mirror the app: a missing split on an old row counts
    -- the whole line as its method (cash when no method was recorded).
    'cash_cents', (select coalesce(sum(coalesce(cash_cents,
      case when payment_method in ('credit', 'other') then 0 else total_cents end)), 0) from valid),
    'credit_cents', (select coalesce(sum(coalesce(credit_cents,
      case when payment_method = 'credit' then total_cents else 0 end)), 0) from valid),
    'other_cents', (select coalesce(sum(coalesce(other_cents,
      case when payment_method = 'other' then total_cents else 0 end)), 0) from valid),
    'other_by_name', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'cents', cents) order by cents desc)
      from (
        select coalesce(nullif(btrim(payment_other), ''), '—') as name,
               sum(coalesce(other_cents,
                 case when payment_method = 'other' then total_cents else 0 end)) as cents
        from valid
        group by 1
        having sum(coalesce(other_cents,
                 case when payment_method = 'other' then total_cents else 0 end)) > 0
      ) named
    ), '[]'::jsonb),
    'voided_count', (select count(*) from scoped where voided_at is not null),
    'voided_total_cents', (select coalesce(sum(total_cents), 0) from scoped where voided_at is not null),
    'buckets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'start', start, 'revenue', revenue, 'units', units, 'count', n
      ) order by start)
      from (
        select (date_trunc(case when p_bucket = 'hour' then 'hour' else 'day' end,
                  v.created_at at time zone (select zone from tz))
                at time zone (select zone from tz)) as start,
               sum(v.total_cents) as revenue,
               sum(v.quantity) as units,
               count(*) as n
        from valid v
        group by 1
      ) b
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.sales_period_summary(timestamptz, timestamptz, uuid, text) from public, anon;
grant execute on function public.sales_period_summary(timestamptz, timestamptz, uuid, text) to authenticated;

create or replace function public.report_sales_by_item(
  p_since timestamptz,
  p_store uuid default null
)
returns table (
  item_id uuid,
  units bigint,
  cents bigint,
  day_sum bigint,
  day_n bigint
)
language sql
stable
set search_path = ''
as $$
  select s.item_id,
         sum(s.quantity)::bigint,
         sum(s.total_cents)::bigint,
         -- Weighted days from item creation to sale, as the report's
         -- daysOut() computes it per row: floor(days) * quantity.
         sum(greatest(0, floor(extract(epoch from (s.created_at - i.created_at)) / 86400))::bigint
             * s.quantity)::bigint,
         sum(s.quantity)::bigint
  from public.sales s
  join public.items i on i.id = s.item_id
  where s.voided_at is null
    and s.created_at >= p_since
    and (p_store is null or s.store_id = p_store)
  group by s.item_id;
$$;

revoke all on function public.report_sales_by_item(timestamptz, uuid) from public, anon;
grant execute on function public.report_sales_by_item(timestamptz, uuid) to authenticated;
