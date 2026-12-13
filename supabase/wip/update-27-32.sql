-- =============================================================================
-- Binventory: update a database from migration 26 to 32 in one go.
-- Run once in the Supabase SQL editor (test or live project). Safe to run again.
--   27 tags, tag library, store type   28 store type per store, item location
--   29 rack photos                     30 item brand
--   31 split across several cards      32 Israel time zone
-- =============================================================================
begin;


-- ---------------------------------------------------------------------------
-- 20261212000027_tags_store_type.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- 20261213000028_store_type_per_store.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- 20261214000029_rack_photos.sql
-- ---------------------------------------------------------------------------
-- Rack photos: a photo of a physical rail / tray, with each item on it marked
-- by a box that links to that piece. Boxes are fractions of the photo
-- (0..1), so they fit the photo at any screen size.

create table if not exists public.rack_photos (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null default public.current_business_id(),
  store_id     uuid not null,
  name         text not null default '' check (length(name) <= 60),
  image_path   text not null check (length(image_path) between 1 and 300),
  -- Optional photo from behind the rack, used to fill in item sides hidden in front.
  back_image_path text check (back_image_path is null or length(back_image_path) between 1 and 300),
  -- [{ "item_id": uuid, "x": 0.1, "y": 0.2, "w": 0.15, "h": 0.6 }, …]
  spots        jsonb not null default '[]'::jsonb
               check (jsonb_typeof(spots) = 'array' and jsonb_array_length(spots) <= 80),
  created_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (store_id, business_id) references public.stores (id, business_id) on delete cascade
);
create index if not exists rack_photos_store_idx on public.rack_photos (store_id, created_at desc);

alter table public.rack_photos enable row level security;
revoke all on public.rack_photos from anon;
grant select, insert, update, delete on public.rack_photos to authenticated;

-- Same people who see and add the store's items.
drop policy if exists rack_photos_select on public.rack_photos;
create policy rack_photos_select on public.rack_photos for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id)));
drop policy if exists rack_photos_insert on public.rack_photos;
create policy rack_photos_insert on public.rack_photos for insert to authenticated
  with check (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id))
              and created_by = auth.uid());
drop policy if exists rack_photos_update on public.rack_photos;
create policy rack_photos_update on public.rack_photos for update to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id)))
  with check (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id)));
-- Removing a whole rack photo: the owner, or whoever took it.
drop policy if exists rack_photos_delete on public.rack_photos;
create policy rack_photos_delete on public.rack_photos for delete to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or created_by = auth.uid()));


-- ---------------------------------------------------------------------------
-- 20261215000030_item_brand.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- 20261216000031_split_cards.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- One sale paid with several cards (two cards, or cash plus cards).
-- The totals stay as they were (cash_cents / credit_cents per row); each row of
-- the sale also keeps the separate card amounts, so a card report can match
-- each card payment on its own.
-- =============================================================================
alter table public.sales add column if not exists card_parts integer[];
alter table public.sales drop constraint if exists sales_card_parts_check;
alter table public.sales add constraint sales_card_parts_check
  check (card_parts is null or (array_length(card_parts, 1) between 2 and 6 and 0 < all (card_parts)));

-- Called right after the sale is saved. p_ref is the cart id, or the sale id
-- for a single-item sale. The card amounts must add up to the sale's card total.
create or replace function public.set_card_parts(p_ref uuid, p_parts integer[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_store  uuid;
  v_credit bigint;
  v_at     timestamptz;
begin
  select min(s.store_id::text)::uuid, sum(s.credit_cents), min(s.created_at)
    into v_store, v_credit, v_at
    from public.sales s
   where s.business_id = public.current_business_id() and s.voided_at is null
     and coalesce(s.cart_id, s.id) = p_ref;
  if v_store is null or not public.can_access_store(v_store) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Only at checkout (the owner can fix older sales).
  if v_at < now() - interval '1 hour' and not public.is_owner() then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_parts is null or array_length(p_parts, 1) not between 2 and 6
     or exists (select 1 from unnest(p_parts) p where p is null or p <= 0)
     or (select sum(p) from unnest(p_parts) p) <> v_credit then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  update public.sales set card_parts = p_parts
   where business_id = public.current_business_id() and coalesce(cart_id, id) = p_ref;
end $$;
revoke execute on function public.set_card_parts(uuid, integer[]) from public, anon;
grant execute on function public.set_card_parts(uuid, integer[]) to authenticated;

-- Card report import: a sale paid on several cards matches one payment per card.
create or replace function public.import_card_transactions(p_store_id uuid, p_rows jsonb, p_window_minutes integer default 20)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_biz      uuid := public.current_business_id();
  v_conn     uuid;
  v_row      jsonb;
  v_ext      text;
  v_at       timestamptz;
  v_amount   integer;
  v_event    uuid;
  v_ref      uuid;
  v_imported integer := 0;
  v_dupes    integer := 0;
  v_matched  integer := 0;
  v_skipped  integer := 0;
  v_from     timestamptz;
  v_to       timestamptz;
  v_open     integer;
begin
  if v_biz is null or not public.is_owner() then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  if not exists (select 1 from public.stores where id = p_store_id and business_id = v_biz) then
    raise exception 'STORE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'INVALID_IMPORT' using errcode = '22023';
  end if;
  p_window_minutes := least(greatest(coalesce(p_window_minutes, 20), 1), 240);

  insert into public.payment_connections (business_id, provider) values (v_biz, 'import')
  on conflict (business_id, provider) do update set status = 'active'
  returning id into v_conn;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    begin
      v_at := (v_row->>'occurred_at')::timestamptz;
      v_amount := (v_row->>'amount_cents')::integer;
    exception when others then
      v_skipped := v_skipped + 1; continue;
    end;
    if v_at is null or v_amount is null or v_amount <= 0 or v_amount > 100000000 then
      v_skipped := v_skipped + 1; continue;
    end if;
    -- The provider's transaction number when there is one; otherwise a stable fingerprint.
    v_ext := nullif(left(trim(coalesce(v_row->>'external_id', '')), 150), '');
    v_ext := 'IMP-' || coalesce(v_ext, md5(p_store_id::text || v_at::text || v_amount::text || coalesce(v_row->>'card_last4', '')));
    v_from := least(coalesce(v_from, v_at), v_at);
    v_to   := greatest(coalesce(v_to, v_at), v_at);

    insert into public.payment_events (business_id, connection_id, store_id, provider, kind, external_id, amount_cents,
      card_brand, card_last4, occurred_at, raw)
    values (v_biz, v_conn, p_store_id, 'import', 'payment', v_ext, v_amount,
      nullif(left(v_row->>'card_brand', 40), ''), nullif(right(regexp_replace(coalesce(v_row->>'card_last4', ''), '\D', '', 'g'), 4), ''),
      v_at, v_row)
    on conflict (connection_id, kind, external_id) do nothing
    returning id into v_event;
    if v_event is null then v_dupes := v_dupes + 1; continue; end if;
    v_imported := v_imported + 1;

    -- The closest card sale (or cart) this payment belongs to, not yet fully covered:
    -- paid on one card, its whole card amount; paid on several, one of its card parts.
    select g.ref into v_ref from (
      select coalesce(s.cart_id, s.id) as ref, sum(s.credit_cents) as credit, min(s.created_at) as at,
             ((array_agg(s.card_parts::text) filter (where s.card_parts is not null))[1])::integer[] as parts
        from public.sales s
       where s.store_id = p_store_id and s.voided_at is null and s.credit_cents > 0
         and s.created_at between v_at - make_interval(mins => p_window_minutes) and v_at + make_interval(mins => p_window_minutes)
       group by coalesce(s.cart_id, s.id)
    ) g
    where case
      when g.parts is null then g.credit = v_amount
        and not exists (select 1 from public.payment_events e where e.business_id = v_biz and e.cart_id = g.ref and e.kind = 'payment')
      else (select count(*) from unnest(g.parts) p where p = v_amount)
         > (select count(*) from public.payment_events e where e.business_id = v_biz and e.cart_id = g.ref and e.kind = 'payment' and e.amount_cents = v_amount)
    end
    order by abs(extract(epoch from g.at - v_at))
    limit 1;

    if v_ref is not null then
      update public.payment_events set status = 'matched', cart_id = v_ref, note = 'Matched by report import.', handled_by = auth.uid()
       where id = v_event;
      v_matched := v_matched + 1;
    end if;
    v_event := null; v_ref := null;
  end loop;

  -- Card sales in the report's time span that payments don't fully cover (worth a look).
  select count(*) into v_open from (
    select coalesce(s.cart_id, s.id) as ref,
           ((array_agg(s.card_parts::text) filter (where s.card_parts is not null))[1])::integer[] as parts
      from public.sales s
     where s.store_id = p_store_id and s.voided_at is null and s.credit_cents > 0
       and v_from is not null
       and s.created_at between v_from - make_interval(mins => p_window_minutes) and v_to + make_interval(mins => p_window_minutes)
     group by 1
  ) g where (select count(*) from public.payment_events e where e.business_id = v_biz and e.cart_id = g.ref and e.kind = 'payment')
          < coalesce(array_length(g.parts, 1), 1);

  return jsonb_build_object('imported', v_imported, 'duplicates', v_dupes, 'matched', v_matched,
    'unmatched', v_imported - v_matched, 'skipped', v_skipped, 'card_sales_without_payment', v_open);
end $$;
revoke execute on function public.import_card_transactions(uuid, jsonb, integer) from public, anon;
grant execute on function public.import_card_transactions(uuid, jsonb, integer) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261217000032_israel_timezone.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Businesses default to Israel time. The original default was New York, so
-- every business created so far shows shift times, day closings (Z report),
-- week/month boundaries and payroll months seven hours off. Businesses still
-- on that old default are moved to Israel time.
-- =============================================================================
alter table public.businesses alter column timezone set default 'Asia/Jerusalem';

update public.businesses set timezone = 'Asia/Jerusalem' where timezone = 'America/New_York';

commit;
