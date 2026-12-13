-- Brand on each item ("Levi's", "Zara"). Free text, optional. The item's
-- title stays in items.name.
alter table public.items add column if not exists brand text;
alter table public.items drop constraint if exists items_brand_check;
alter table public.items add constraint items_brand_check
  check (brand is null or length(brand) <= 60);

-- Brand filters and suggestions per store.
create index if not exists items_store_brand_idx
  on public.items (store_id, lower(brand)) where brand is not null;

-- The view lists i.*, so it is rebuilt to pick up the new column.
drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;
