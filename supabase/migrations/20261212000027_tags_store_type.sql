-- =============================================================================
-- Tags and store type (for stores of unique pieces: jewelry, vintage…).
--
-- items.tags      Free tags on an item ("Gold", "Pearl", "Size 54"), picked by
--                 tapping chips. Stored as typed; built-in tags are translated
--                 for display by the app.
-- tag_options     The business's own tags, by group ("Metal", "Stone"…), so a
--                 tag typed once can be tapped next time. Built-in tags live
--                 in the app and aren't stored here.
-- store_type      What the business sells: 'catalog' (products in sizes and
--                 colours, the default), 'jewelry', 'vintage' or 'pieces'
--                 (other one-of-a-kind items). Sets the app's defaults only.
-- =============================================================================

alter table public.items add column if not exists tags text[] not null default '{}';
alter table public.items drop constraint if exists items_tags_check;
alter table public.items add constraint items_tags_check check (cardinality(tags) <= 40);
create index if not exists items_tags_idx on public.items using gin (tags);

-- The view lists items' columns as they were when it was made: recreate it.
drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;

alter table public.businesses add column if not exists store_type text not null default 'catalog';
alter table public.businesses drop constraint if exists businesses_store_type_check;
alter table public.businesses add constraint businesses_store_type_check
  check (store_type in ('catalog', 'jewelry', 'vintage', 'pieces'));

create table if not exists public.tag_options (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  grp          text not null check (length(btrim(grp)) between 1 and 40),
  name         text not null check (length(btrim(name)) between 1 and 40),
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);
create unique index if not exists tag_options_unique
  on public.tag_options (business_id, lower(btrim(grp)), lower(btrim(name)));

alter table public.tag_options enable row level security;
-- Everyone in the business sees and adds tags (employees tag pieces too);
-- only the owner removes them.
drop policy if exists tag_options_select on public.tag_options;
create policy tag_options_select on public.tag_options for select to authenticated
  using (business_id = public.current_business_id());
drop policy if exists tag_options_insert on public.tag_options;
create policy tag_options_insert on public.tag_options for insert to authenticated
  with check (business_id = public.current_business_id() and created_by = auth.uid());
drop policy if exists tag_options_delete on public.tag_options;
create policy tag_options_delete on public.tag_options for delete to authenticated
  using (business_id = public.current_business_id() and public.is_owner());
revoke all on public.tag_options from anon;
revoke update on public.tag_options from authenticated;
grant select, insert, delete on public.tag_options to authenticated;
