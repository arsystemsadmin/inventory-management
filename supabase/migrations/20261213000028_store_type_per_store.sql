-- Store type per store (a business can run a vintage pop-up and a retail
-- store side by side), and a rack / bin location on each piece.
-- businesses.store_type stays as the default for new stores.

alter table public.stores add column if not exists store_type text;
update public.stores s
   set store_type = coalesce(b.store_type, 'catalog')
  from public.businesses b
 where b.id = s.business_id and s.store_type is null;
update public.stores set store_type = 'catalog' where store_type is null;
alter table public.stores alter column store_type set default 'catalog';
alter table public.stores alter column store_type set not null;
alter table public.stores drop constraint if exists stores_store_type_check;
alter table public.stores add constraint stores_store_type_check
  check (store_type in ('catalog', 'jewelry', 'vintage', 'pieces'));

-- Where the piece hangs or sits ("Rack 2", "Bin B"). Free text, optional.
alter table public.items add column if not exists location text;
alter table public.items drop constraint if exists items_location_check;
alter table public.items add constraint items_location_check
  check (location is null or length(location) <= 40);

-- The view lists i.*, so it is rebuilt to pick up the new column.
drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;
