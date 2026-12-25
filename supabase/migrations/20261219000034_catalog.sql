-- Shared shop catalog: items.catalog_id links the per-store copies of the
-- same product variation. Product info is entered once; each store keeps
-- its own row (own quantity, sales, restock). Additive only: no rows move,
-- quantities and sales history are untouched.
alter table public.items add column if not exists catalog_id uuid;

-- Backfill: existing copies of the same variation (same business, name,
-- size, color) share one catalog_id, so they are linked from day one.
with groups as (
  select business_id, lower(trim(name)) as n,
         lower(coalesce(trim(size), '')) as sz,
         lower(coalesce(trim(color), '')) as cl,
         gen_random_uuid() as cid
  from public.items
  where catalog_id is null
  group by business_id, lower(trim(name)),
           lower(coalesce(trim(size), '')), lower(coalesce(trim(color), ''))
)
update public.items i set catalog_id = g.cid
from groups g
where i.catalog_id is null
  and i.business_id = g.business_id
  and lower(trim(i.name)) = g.n
  and lower(coalesce(trim(i.size), '')) = g.sz
  and lower(coalesce(trim(i.color), '')) = g.cl;

create index if not exists items_catalog_idx
  on public.items (business_id, catalog_id) where catalog_id is not null;
-- One copy of a catalog variation per store.
create unique index if not exists items_store_catalog_unique
  on public.items (store_id, catalog_id)
  where catalog_id is not null and not archived;

-- The view lists i.*, so it is rebuilt to pick up the new column.
drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;
