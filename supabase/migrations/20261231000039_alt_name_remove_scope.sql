-- =============================================================================
-- Stage 5: manual alt name (other-language product name) + removal scope.
--
-- items.alt_name / alt_lang / alt_source: the product name in the other
-- language, entered by hand (alt_source 'manual'; 'auto' reserved for a
-- future translator). The entered name is never auto-translated. Alt name
-- is a shared product field: it propagates to sibling variations and to
-- catalog copies in every store, archived copies included, so a restore
-- always shows current values. Duplicate alt names are allowed; the alt
-- name is never an identity. Renaming a product clears the alt name
-- unless a confirmed alt name rides in the same edit.
--
-- Removal scope: an employee archive request may carry
-- changes = {"scope": "variation-store" | "product-store" |
-- "variation-everywhere" | "product-everywhere"}; approving archives
-- exactly that scope. Nothing is ever hard-deleted; sales history stays.
--
-- The app degrades gracefully before this migration runs: alt fields are
-- hidden/disabled and wider removal scopes ask for the owner.
-- =============================================================================

alter table public.items add column if not exists alt_name text;
alter table public.items add column if not exists alt_lang text;
alter table public.items add column if not exists alt_source text;
alter table public.items drop constraint if exists items_alt_name_check;
alter table public.items add constraint items_alt_name_check
  check (alt_name is null or (btrim(alt_name) <> '' and char_length(alt_name) <= 200));
alter table public.items drop constraint if exists items_alt_lang_check;
alter table public.items add constraint items_alt_lang_check
  check (alt_lang is null or alt_lang in ('en', 'he'));
alter table public.items drop constraint if exists items_alt_source_check;
alter table public.items add constraint items_alt_source_check
  check (alt_source is null or alt_source in ('manual', 'auto'));

-- The view lists i.*, so it is rebuilt to pick up the new columns.
drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;

-- Archive requests may carry a removal scope object.
alter table public.approval_requests drop constraint if exists target_matches_kind;
alter table public.approval_requests add constraint target_matches_kind check (
  (kind = 'archive_item' and item_id is not null and sale_id is null
      and (changes is null or jsonb_typeof(changes) = 'object'))
  or (kind = 'edit_item' and item_id is not null and sale_id is null
      and changes is not null and jsonb_typeof(changes) = 'object')
  or (kind = 'void_sale' and sale_id is not null and changes is null)
  or (kind = 'exchange_sale' and sale_id is not null and changes is not null and jsonb_typeof(changes) = 'object')
);

-- Rows a shared product field lands on, archived copies included.
create or replace function private.name_rows_all(p_item_id uuid, p_whole_product boolean)
returns setof public.items
language sql stable security definer set search_path = ''
as $$
  select i.*
  from public.items i
  join public.items anchor on anchor.id = p_item_id
  where i.business_id = anchor.business_id
    and (
      i.id = anchor.id
      or (anchor.catalog_id is not null and i.catalog_id = anchor.catalog_id)
      or (p_whole_product
          and i.store_id = anchor.store_id
          and lower(btrim(i.name)) = lower(btrim(anchor.name)))
      or (p_whole_product and i.catalog_id is not null and i.catalog_id in (
            select s.catalog_id from public.items s
            where s.store_id = anchor.store_id
              and s.catalog_id is not null
              and lower(btrim(s.name)) = lower(btrim(anchor.name))))
    )
$$;

create or replace function private.apply_shared_fields(p_ids uuid[], p_changes jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_ids is null or cardinality(p_ids) = 0 then return; end if;
  perform set_config('app.catalog_propagation', '1', true);
  update public.items set
    name        = coalesce(p_changes ->> 'name', name),
    category    = case when p_changes ? 'category' then p_changes ->> 'category' else category end,
    price_cents = coalesce((p_changes ->> 'price_cents')::integer, price_cents),
    cost_cents  = coalesce((p_changes ->> 'cost_cents')::integer, cost_cents),
    brand       = case when p_changes ? 'brand' then p_changes ->> 'brand' else brand end,
    tags        = case when p_changes ? 'tags'
                       then array(select jsonb_array_elements_text(p_changes -> 'tags'))
                       else tags end,
    image_path  = case when p_changes ? 'image_path' then p_changes ->> 'image_path' else image_path end,
    alt_name    = case when p_changes ? 'alt_name'
                       then nullif(btrim(p_changes ->> 'alt_name'), '') else alt_name end,
    alt_lang    = case when p_changes ? 'alt_lang' then p_changes ->> 'alt_lang' else alt_lang end,
    alt_source  = case when p_changes ? 'alt_source' then p_changes ->> 'alt_source' else alt_source end
  where id = any (p_ids);
  perform set_config('app.catalog_propagation', '', true);
end $$;

create or replace function private.do_edit_item(p_item_id uuid, p_changes jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_item  public.items%rowtype;
  v_delta integer := coalesce((p_changes ->> 'quantity_delta')::integer, 0);
  v_whole boolean := coalesce((p_changes ->> '_rename_product')::boolean, false)
                  or coalesce((p_changes ->> '_product_wide')::boolean, false);
  v_ids   uuid[];
begin
  select * into v_item from public.items where id = p_item_id for update;
  if not found or v_item.business_id <> public.current_business_id() then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_item.quantity + v_delta < 0 then
    raise exception 'OUT_OF_STOCK'
      using errcode = 'P0001',
            detail = format('Cannot remove %s, only %s left', -v_delta, v_item.quantity);
  end if;

  if p_changes ? 'name' or p_changes ? 'size' or p_changes ? 'color' then
    perform private.assert_no_edit_clash(
      private.edit_targets(p_item_id, p_changes, v_whole));
  end if;
  if coalesce(btrim(p_changes ->> 'sku'), '') <> '' and exists (
    select 1 from public.items
    where store_id = v_item.store_id and not archived and id <> p_item_id
      and lower(btrim(coalesce(sku, ''))) = lower(btrim(p_changes ->> 'sku'))
  ) then
    raise exception 'SKU_EXISTS' using errcode = 'P0001';
  end if;

  update public.items set
    name                = coalesce(p_changes ->> 'name', name),
    sku                 = case when p_changes ? 'sku' then p_changes ->> 'sku' else sku end,
    category            = case when p_changes ? 'category' then p_changes ->> 'category' else category end,
    size                = case when p_changes ? 'size' then p_changes ->> 'size' else size end,
    color               = case when p_changes ? 'color' then p_changes ->> 'color' else color end,
    price_cents         = coalesce((p_changes ->> 'price_cents')::integer, price_cents),
    cost_cents          = coalesce((p_changes ->> 'cost_cents')::integer, cost_cents),
    low_stock_threshold = coalesce((p_changes ->> 'low_stock_threshold')::integer, low_stock_threshold),
    alt_name    = case when p_changes ? 'alt_name'
                       then nullif(btrim(p_changes ->> 'alt_name'), '')
                       when p_changes ? 'name'
                            and lower(btrim(p_changes ->> 'name')) <> lower(btrim(name))
                       then null else alt_name end,
    alt_lang    = case when p_changes ? 'alt_lang' then p_changes ->> 'alt_lang'
                       when p_changes ? 'alt_name'
                            and nullif(btrim(p_changes ->> 'alt_name'), '') is null
                       then null
                       when p_changes ? 'name'
                            and lower(btrim(p_changes ->> 'name')) <> lower(btrim(name))
                       then null else alt_lang end,
    alt_source  = case when p_changes ? 'alt_source' then p_changes ->> 'alt_source'
                       when p_changes ? 'alt_name'
                            and nullif(btrim(p_changes ->> 'alt_name'), '') is null
                       then null
                       when p_changes ? 'alt_name' then 'manual'
                       when p_changes ? 'name'
                            and lower(btrim(p_changes ->> 'name')) <> lower(btrim(name))
                       then null else alt_source end,
    brand               = case when p_changes ? 'brand' then p_changes ->> 'brand' else brand end,
    tags                = case when p_changes ? 'tags'
                               then array(select jsonb_array_elements_text(p_changes -> 'tags'))
                               else tags end,
    quantity            = quantity + v_delta
  where id = p_item_id;

  if coalesce((p_changes ->> '_product_wide')::boolean, false)
     or p_changes ? 'alt_name' then
    select array_agg(id) into v_ids
    from private.name_rows_all(p_item_id, true) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, p_changes);
  elsif coalesce((p_changes ->> '_rename_product')::boolean, false) then
    select array_agg(id) into v_ids
    from private.name_rows_all(p_item_id, true) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, jsonb_build_object(
      'name', p_changes -> 'name',
      'alt_name', case when p_changes ? 'alt_name' then p_changes -> 'alt_name' else 'null'::jsonb end,
      'alt_lang', case when p_changes ? 'alt_lang' then p_changes -> 'alt_lang' else 'null'::jsonb end,
      'alt_source', case when p_changes ? 'alt_source' then p_changes -> 'alt_source' else 'null'::jsonb end));
    select array_agg(id) into v_ids
    from private.name_rows_all(p_item_id, false) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, p_changes);
  else
    select array_agg(id) into v_ids
    from private.name_rows_all(p_item_id, false) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, p_changes);
  end if;
end $$;

create or replace function public.apply_item_edit(
  p_item_id uuid, p_changes jsonb, p_rename_product boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_item    public.items%rowtype;
  v_store   public.stores%rowtype;
  v_allowed text[] := array['name','sku','category','size','color','price_cents',
                            'cost_cents','low_stock_threshold','brand','tags',
                            'alt_name','alt_lang','alt_source',
                            'image_path','variant_image_path','variation_image_path','location'];
  v_key     text;
  v_ids     uuid[];
begin
  if public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'NO_CHANGES' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_changes) loop
    if not v_key = any (v_allowed) then
      raise exception 'INVALID_CHANGE_FIELD' using errcode = '22023', detail = v_key;
    end if;
  end loop;

  select * into v_item from public.items where id = p_item_id for update;
  if not found or v_item.business_id <> public.current_business_id()
     or not public.can_access_store(v_item.store_id) then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_store from public.stores where id = v_item.store_id;
  if not public.is_owner() and v_store.inventory_locked_at is not null
     and exists (select 1 from jsonb_object_keys(p_changes) k
                 where k not in ('image_path','variant_image_path',
                                 'variation_image_path','location')) then
    raise exception 'EDIT_REQUIRES_APPROVAL' using errcode = '42501';
  end if;

  if p_changes ? 'name' or p_changes ? 'size' or p_changes ? 'color' then
    perform private.assert_no_edit_clash(
      private.edit_targets(p_item_id, p_changes, coalesce(p_rename_product, false)));
  end if;
  if coalesce(btrim(p_changes ->> 'sku'), '') <> '' and exists (
    select 1 from public.items
    where store_id = v_item.store_id and not archived and id <> p_item_id
      and lower(btrim(coalesce(sku, ''))) = lower(btrim(p_changes ->> 'sku'))
  ) then
    raise exception 'SKU_EXISTS' using errcode = 'P0001';
  end if;

  update public.items set
    name                = coalesce(p_changes ->> 'name', name),
    sku                 = case when p_changes ? 'sku' then p_changes ->> 'sku' else sku end,
    category            = case when p_changes ? 'category' then p_changes ->> 'category' else category end,
    size                = case when p_changes ? 'size' then p_changes ->> 'size' else size end,
    color               = case when p_changes ? 'color' then p_changes ->> 'color' else color end,
    price_cents         = coalesce((p_changes ->> 'price_cents')::integer, price_cents),
    cost_cents          = coalesce((p_changes ->> 'cost_cents')::integer, cost_cents),
    low_stock_threshold = coalesce((p_changes ->> 'low_stock_threshold')::integer, low_stock_threshold),
    alt_name    = case when p_changes ? 'alt_name'
                       then nullif(btrim(p_changes ->> 'alt_name'), '')
                       when p_changes ? 'name'
                            and lower(btrim(p_changes ->> 'name')) <> lower(btrim(name))
                       then null else alt_name end,
    alt_lang    = case when p_changes ? 'alt_lang' then p_changes ->> 'alt_lang'
                       when p_changes ? 'alt_name'
                            and nullif(btrim(p_changes ->> 'alt_name'), '') is null
                       then null
                       when p_changes ? 'name'
                            and lower(btrim(p_changes ->> 'name')) <> lower(btrim(name))
                       then null else alt_lang end,
    alt_source  = case when p_changes ? 'alt_source' then p_changes ->> 'alt_source'
                       when p_changes ? 'alt_name'
                            and nullif(btrim(p_changes ->> 'alt_name'), '') is null
                       then null
                       when p_changes ? 'alt_name' then 'manual'
                       when p_changes ? 'name'
                            and lower(btrim(p_changes ->> 'name')) <> lower(btrim(name))
                       then null else alt_source end,
    brand               = case when p_changes ? 'brand' then p_changes ->> 'brand' else brand end,
    tags                = case when p_changes ? 'tags'
                               then array(select jsonb_array_elements_text(p_changes -> 'tags'))
                               else tags end,
    image_path          = case when p_changes ? 'image_path' then p_changes ->> 'image_path' else image_path end,
    variant_image_path  = case when p_changes ? 'variant_image_path' then p_changes ->> 'variant_image_path' else variant_image_path end,
    variation_image_path = case when p_changes ? 'variation_image_path' then p_changes ->> 'variation_image_path' else variation_image_path end,
    location            = case when p_changes ? 'location' then p_changes ->> 'location' else location end
  where id = p_item_id;

  if (coalesce(p_rename_product, false) and p_changes ? 'name')
     or p_changes ? 'alt_name' then
    -- Name and alt name are product-level: siblings and their copies,
    -- archived included. A rename without a confirmed alt name clears it.
    select array_agg(id) into v_ids
    from private.name_rows_all(p_item_id, true) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids,
      (case when p_changes ? 'name'
            then jsonb_build_object('name', p_changes -> 'name') else '{}'::jsonb end)
      || jsonb_build_object(
        'alt_name', case when p_changes ? 'alt_name' then p_changes -> 'alt_name'
                         when p_changes ? 'name' then 'null'::jsonb
                         else to_jsonb(v_item.alt_name) end,
        'alt_lang', case when p_changes ? 'alt_lang' then p_changes -> 'alt_lang'
                         when p_changes ? 'name' then 'null'::jsonb
                         else to_jsonb(v_item.alt_lang) end,
        'alt_source', case when p_changes ? 'alt_source' then p_changes -> 'alt_source'
                           when p_changes ? 'name' then 'null'::jsonb
                           else to_jsonb(v_item.alt_source) end));
  end if;
  select array_agg(id) into v_ids
  from private.name_rows_all(p_item_id, false) where id <> p_item_id;
  perform private.apply_shared_fields(v_ids, p_changes);
end $$;

create or replace function public.apply_product_edit(
  p_store_id uuid, p_item_ids uuid[], p_changes jsonb, p_photo_item_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_store   public.stores%rowtype;
  v_allowed text[] := array['name','category','image_path','price_cents',
                            'cost_cents','low_stock_threshold','brand','tags',
                            'alt_name','alt_lang','alt_source'];
  v_key     text;
  v_origin  uuid[];
  v_targets uuid[];
  v_photo   uuid[];
  v_shared  jsonb;
begin
  if public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'NO_CHANGES' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_changes) loop
    if not v_key = any (v_allowed) then
      raise exception 'INVALID_CHANGE_FIELD' using errcode = '22023', detail = v_key;
    end if;
  end loop;
  if not public.can_access_store(p_store_id) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  select * into v_store from public.stores where id = p_store_id;
  if not public.is_owner() and v_store.inventory_locked_at is not null
     and exists (select 1 from jsonb_object_keys(p_changes) k where k <> 'image_path') then
    raise exception 'EDIT_REQUIRES_APPROVAL' using errcode = '42501';
  end if;

  select array_agg(id) into v_origin
  from public.items
  where id = any (p_item_ids) and store_id = p_store_id and not archived
    and business_id = public.current_business_id();
  if v_origin is null or cardinality(v_origin) <> cardinality(p_item_ids) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Origin variations plus every catalog copy, locked in id order so two
  -- concurrent product edits serialize instead of deadlocking.
  -- Archived copies and archived siblings are propagation targets too, so
  -- a later restore shows current shared values, never stale ones.
  select array_agg(i.id) into v_targets
  from public.items i
  where i.business_id = public.current_business_id()
    and (i.id = any (v_origin)
         or (i.catalog_id is not null and i.catalog_id in (
               select o.catalog_id from public.items o
               where o.id = any (v_origin) and o.catalog_id is not null))
         or (i.store_id = p_store_id and lower(btrim(i.name)) in (
               select lower(btrim(o.name)) from public.items o
               where o.id = any (v_origin))));
  perform 1 from public.items where id = any (v_targets) order by id for update;

  if p_changes ? 'name' then
    perform private.assert_no_edit_clash((
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'store_id', i.store_id,
        'name', p_changes ->> 'name', 'size', i.size, 'color', i.color,
        'changed', lower(btrim(p_changes ->> 'name')) <> lower(btrim(i.name)),
        'name_changed', lower(btrim(p_changes ->> 'name')) <> lower(btrim(i.name))
      )), '[]'::jsonb)
      from public.items i where i.id = any (v_targets) and not i.archived
    ));
  end if;

  v_shared := p_changes - 'low_stock_threshold';
  if p_changes ? 'name' and not (p_changes ? 'alt_name') then
    -- Rename without a confirmed alt name clears it everywhere.
    v_shared := v_shared || jsonb_build_object(
      'alt_name', null, 'alt_lang', null, 'alt_source', null);
  end if;
  if p_photo_item_id is not null then
    v_shared := v_shared - 'image_path';
  end if;
  perform private.apply_shared_fields(v_targets, v_shared);

  if p_photo_item_id is not null and p_changes ? 'image_path' then
    select array_agg(i.id) into v_photo
    from public.items i
    where i.id = any (v_targets)
      and (i.id = p_photo_item_id
           or (i.catalog_id is not null and i.catalog_id = (
                 select catalog_id from public.items where id = p_photo_item_id)));
    perform private.apply_shared_fields(
      v_photo, jsonb_build_object('image_path', p_changes -> 'image_path'));
  end if;

  if p_changes ? 'low_stock_threshold' then
    perform set_config('app.catalog_propagation', '1', true);
    update public.items i
    set low_stock_threshold = (p_changes ->> 'low_stock_threshold')::integer
    from public.stores s
    where s.id = i.store_id
      and i.id = any (v_targets) and not i.archived
      and (public.is_owner() or s.inventory_locked_at is null);
    perform set_config('app.catalog_propagation', '', true);
  end if;
end $$;

revoke execute on function public.apply_item_edit(uuid, jsonb, boolean) from public, anon;
grant execute on function public.apply_item_edit(uuid, jsonb, boolean) to authenticated;
revoke execute on function public.apply_product_edit(uuid, uuid[], jsonb, uuid) from public, anon;
grant execute on function public.apply_product_edit(uuid, uuid[], jsonb, uuid) to authenticated;

create or replace function public.request_approval(
  p_kind text, p_target_id uuid, p_reason text default null, p_changes jsonb default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_store_id uuid;
  v_id       uuid;
  v_voided   timestamptz;
  v_allowed  text[] := array['name','sku','category','size','color','price_cents',
                             'cost_cents','low_stock_threshold','quantity_delta',
                             'brand','tags','alt_name','alt_lang','alt_source',
                             '_rename_product','_product_wide'];
  v_key      text;
begin
  if public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;

  if p_kind in ('archive_item', 'edit_item') then
    select store_id into v_store_id from public.items
      where id = p_target_id and business_id = public.current_business_id();
  elsif p_kind = 'void_sale' then
    select store_id, voided_at into v_store_id, v_voided from public.sales
      where id = p_target_id and business_id = public.current_business_id();
    if v_voided is not null then
      raise exception 'SALE_ALREADY_VOIDED' using errcode = 'P0001';
    end if;
  else
    raise exception 'INVALID_REQUEST_KIND' using errcode = '22023';
  end if;

  if v_store_id is null or not public.can_access_store(v_store_id) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;

  if p_kind = 'archive_item' and p_changes is not null then
    if jsonb_typeof(p_changes) <> 'object'
       or coalesce(p_changes ->> 'scope', 'variation-store') not in
          ('variation-store','product-store','variation-everywhere','product-everywhere') then
      raise exception 'INVALID_CHANGE_FIELD' using errcode = '22023', detail = 'scope';
    end if;
  end if;

  if p_kind = 'edit_item' then
    if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
      raise exception 'NO_CHANGES' using errcode = '22023';
    end if;
    for v_key in select jsonb_object_keys(p_changes) loop
      if not v_key = any (v_allowed) then
        raise exception 'INVALID_CHANGE_FIELD' using errcode = '22023', detail = v_key;
      end if;
    end loop;
    if p_changes ? 'tags' and jsonb_typeof(p_changes -> 'tags') <> 'array' then
      raise exception 'INVALID_CHANGE_FIELD' using errcode = '22023', detail = 'tags';
    end if;
  end if;

  insert into public.approval_requests
    (business_id, store_id, kind, item_id, sale_id, reason, changes, requested_by)
  values
    (public.current_business_id(), v_store_id, p_kind,
     case when p_kind <> 'void_sale' then p_target_id end,
     case when p_kind = 'void_sale' then p_target_id end,
     nullif(trim(p_reason), ''),
     case when p_kind in ('edit_item', 'archive_item') then p_changes end,
     auth.uid())
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'REQUEST_ALREADY_PENDING' using errcode = 'P0001';
end $$;

-- decide_approval: archive requests apply their removal scope.
-- (Same function as migration 25; only the archive branch widens.)
create or replace function public.decide_approval(
  p_request_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_req   public.approval_requests%rowtype;
  v_item  public.items%rowtype;
  v_scope text;
begin
  if not public.is_owner() then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;

  select * into v_req from public.approval_requests where id = p_request_id for update;
  if not found or v_req.business_id <> public.current_business_id() then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'ALREADY_DECIDED' using errcode = 'P0001';
  end if;

  if p_approve then
    if v_req.kind = 'void_sale' then
      perform private.do_void_sale(v_req.sale_id);
    elsif v_req.kind = 'archive_item' then
      v_scope := coalesce(v_req.changes ->> 'scope', 'variation-store');
      select * into v_item from public.items where id = v_req.item_id;
      if v_scope = 'variation-store' then
        update public.items set archived = true where id = v_req.item_id;
      elsif v_scope = 'product-store' then
        update public.items set archived = true
        where store_id = v_item.store_id and not archived
          and lower(btrim(name)) = lower(btrim(v_item.name));
      elsif v_scope = 'variation-everywhere' then
        update public.items i set archived = true
        where not i.archived and i.business_id = v_item.business_id
          and ((v_item.catalog_id is not null and i.catalog_id = v_item.catalog_id)
               or (v_item.catalog_id is null
                   and lower(btrim(i.name)) = lower(btrim(v_item.name))
                   and lower(btrim(coalesce(i.size, ''))) = lower(btrim(coalesce(v_item.size, '')))
                   and lower(btrim(coalesce(i.color, ''))) = lower(btrim(coalesce(v_item.color, '')))));
      elsif v_scope = 'product-everywhere' then
        update public.items i set archived = true
        where not i.archived and i.business_id = v_item.business_id
          and (lower(btrim(i.name)) = lower(btrim(v_item.name))
               or (i.catalog_id is not null and i.catalog_id in (
                     select s.catalog_id from public.items s
                     where s.store_id = v_item.store_id and s.catalog_id is not null
                       and lower(btrim(s.name)) = lower(btrim(v_item.name)))));
      else
        raise exception 'INVALID_CHANGE_FIELD' using errcode = '22023', detail = 'scope';
      end if;
    elsif v_req.kind = 'edit_item' then
      perform private.do_edit_item(v_req.item_id, v_req.changes);
    elsif v_req.kind = 'exchange_sale' then
      perform private.do_exchange_sale(
        (v_req.changes->>'sale_ref')::uuid,
        (select coalesce(jsonb_agg(jsonb_build_object('item_id', l->'item_id', 'quantity', l->'quantity')), '[]'::jsonb)
           from jsonb_array_elements(v_req.changes->'lines') l),
        v_req.changes->>'payment_method', v_req.changes->>'payment_other', auth.uid(), true, v_req.requested_by);
    end if;
  end if;

  update public.approval_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(),
      decided_at = now(),
      decision_note = nullif(trim(p_note), '')
  where id = p_request_id;
end $$;

create or replace function private.items_before_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_store   public.stores%rowtype;
  v_owner   boolean := public.is_owner();
  v_reason  text := nullif(current_setting('app.movement_reason', true), '');
  v_propagating boolean := coalesce(current_setting('app.catalog_propagation', true), '') = '1';
begin
  select * into v_store from public.stores where id = new.store_id;
  if not found then
    raise exception 'STORE_NOT_FOUND' using errcode = 'P0002';
  end if;

  if tg_op = 'INSERT' then
    new.business_id := v_store.business_id;
    new.created_by  := coalesce(auth.uid(), new.created_by);
    new.updated_by  := new.created_by;
    if new.archived and not v_owner and auth.uid() is not null then
      raise exception 'ARCHIVE_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.store_id <> old.store_id or new.business_id <> old.business_id then
    raise exception 'ITEM_STORE_IMMUTABLE' using errcode = '42501';
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := now();

  -- Owners (and server-side jobs with no auth context) may do anything.
  if v_owner or auth.uid() is null then
    return new;
  end if;

  if new.archived is distinct from old.archived then
    raise exception 'ARCHIVE_REQUIRES_APPROVAL' using errcode = '42501';
  end if;

  -- Sales (via sell_item) may always decrement.
  if v_reason = 'sale' then
    return new;
  end if;

  if v_store.inventory_locked_at is not null then
    if v_propagating then
      -- Shared catalog fields may follow the origin store's edit; every
      -- per-store field must stay exactly as it was.
      if (new.sku, new.size, new.color, new.low_stock_threshold, new.quantity)
         is distinct from
         (old.sku, old.size, old.color, old.low_stock_threshold, old.quantity) then
        raise exception 'EDIT_REQUIRES_APPROVAL' using errcode = '42501';
      end if;
      return new;
    end if;
    if (new.name, new.sku, new.category, new.size, new.color, new.price_cents,
        new.cost_cents, new.low_stock_threshold, new.brand, new.tags,
        new.alt_name, new.alt_lang, new.alt_source)
       is distinct from
       (old.name, old.sku, old.category, old.size, old.color, old.price_cents,
        old.cost_cents, old.low_stock_threshold, old.brand, old.tags,
        old.alt_name, old.alt_lang, old.alt_source) then
      raise exception 'EDIT_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
    if new.quantity < old.quantity then
      raise exception 'STOCK_REMOVAL_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
