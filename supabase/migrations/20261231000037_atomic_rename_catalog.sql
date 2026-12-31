-- =============================================================================
-- Atomic rename + catalog propagation correctness (BIN-01/08/09, F-16).
--
-- Before this migration:
--  * A product rename looped variation by variation from the app; a clash
--    partway through left the product split across two names, and renaming
--    onto an existing product name silently merged the two products.
--  * Catalog propagation from the app was unchecked and RLS-filtered: a
--    copy in a store the caller cannot see silently kept the old name
--    while the UI reported success.
--  * An approved employee rename updated one row only; catalog copies
--    diverged. Brand/tags bypassed approval entirely (app and trigger).
--
-- This migration adds:
--  * private.assert_no_edit_clash: pre-flight collision check over the
--    whole moving set in every affected store. Raises RENAME_CLASH.
--  * public.apply_item_edit / public.apply_product_edit: one transaction
--    for a variation / whole-product edit, including catalog copies.
--  * private.do_edit_item: approved edits propagate shared fields to
--    catalog copies (and to sibling variations for product-wide edits).
--  * request_approval: brand, tags and the product-wide flags are valid
--    approval fields.
--  * items_before_write: brand/tags join the locked-store approval fields;
--    a transaction-local flag lets the functions above propagate shared
--    catalog fields into a locked store (shared product info follows the
--    origin store's permission, as app propagation always did), while
--    per-store fields (sku/size/color/threshold/quantity/archived) stay
--    locked. The flag is only set inside those security-definer functions
--    after their own permission checks; API callers cannot set it.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Pre-flight clash check. p_targets: [{id, store_id, name, size, color,
-- changed, name_changed}] with the values each row will have afterwards.
-- Rejects: two moving rows landing on one variation; a changed row landing
-- on an existing name+size+color; a rename onto any existing product name
-- in an affected store (that would merge two products).
-- ---------------------------------------------------------------------------
create or replace function private.assert_no_edit_clash(p_targets jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_existing text;
begin
  -- Two moving rows landing on the same variation in one store.
  select max(t.name) into v_existing
  from jsonb_to_recordset(p_targets)
    as t(id uuid, store_id uuid, name text, size text, color text,
         changed boolean, name_changed boolean)
  group by t.store_id, lower(btrim(t.name)),
           lower(btrim(coalesce(t.size, ''))), lower(btrim(coalesce(t.color, '')))
  having count(*) > 1 and bool_or(t.changed)
  limit 1;
  if found then
    raise exception 'RENAME_CLASH' using errcode = 'P0001', detail = v_existing;
  end if;

  -- Exact variation clash against a row that is not moving.
  select i.name into v_existing
  from jsonb_to_recordset(p_targets)
    as t(id uuid, store_id uuid, name text, size text, color text,
         changed boolean, name_changed boolean)
  join public.items i
    on i.store_id = t.store_id and not i.archived
   and i.id not in (select (e ->> 'id')::uuid from jsonb_array_elements(p_targets) e)
   and lower(btrim(i.name)) = lower(btrim(t.name))
   and lower(btrim(coalesce(i.size, ''))) = lower(btrim(coalesce(t.size, '')))
   and lower(btrim(coalesce(i.color, ''))) = lower(btrim(coalesce(t.color, '')))
  where t.changed
  limit 1;
  if found then
    raise exception 'RENAME_CLASH' using errcode = 'P0001', detail = v_existing;
  end if;

  -- Merge clash: renaming onto an existing product name in an affected
  -- store merges the two products, even with no size/color overlap.
  select i.name into v_existing
  from jsonb_to_recordset(p_targets)
    as t(id uuid, store_id uuid, name text, size text, color text,
         changed boolean, name_changed boolean)
  join public.items i
    on i.store_id = t.store_id and not i.archived
   and i.id not in (select (e ->> 'id')::uuid from jsonb_array_elements(p_targets) e)
   and lower(btrim(i.name)) = lower(btrim(t.name))
  where t.name_changed
  limit 1;
  if found then
    raise exception 'RENAME_CLASH' using errcode = 'P0001', detail = v_existing;
  end if;
end $$;

-- Rows a name change lands on: the item, its catalog copies, and (for a
-- whole-product rename) every sibling variation plus their catalog copies.
create or replace function private.name_rows(p_item_id uuid, p_whole_product boolean)
returns setof public.items
language sql stable security definer set search_path = ''
as $$
  select i.*
  from public.items i
  join public.items anchor on anchor.id = p_item_id
  where not i.archived
    and i.business_id = anchor.business_id
    and (
      i.id = anchor.id
      or (anchor.catalog_id is not null and i.catalog_id = anchor.catalog_id)
      or (p_whole_product
          and i.store_id = anchor.store_id
          and lower(btrim(i.name)) = lower(btrim(anchor.name)))
      or (p_whole_product and i.catalog_id is not null and i.catalog_id in (
            select s.catalog_id from public.items s
            where s.store_id = anchor.store_id and not s.archived
              and s.catalog_id is not null
              and lower(btrim(s.name)) = lower(btrim(anchor.name))))
    )
$$;

-- Build clash-check targets for a rename/size/color change on one item.
create or replace function private.edit_targets(
  p_item_id uuid, p_changes jsonb, p_whole_product boolean)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'store_id', r.store_id,
    'name', coalesce(p_changes ->> 'name', r.name),
    'size', case when r.id = p_item_id and p_changes ? 'size'
                 then p_changes ->> 'size' else r.size end,
    'color', case when r.id = p_item_id and p_changes ? 'color'
                  then p_changes ->> 'color' else r.color end,
    'changed', lower(btrim(coalesce(p_changes ->> 'name', r.name))) <> lower(btrim(r.name))
      or (r.id = p_item_id and p_changes ? 'size'
          and lower(btrim(coalesce(p_changes ->> 'size', ''))) <> lower(btrim(coalesce(r.size, ''))))
      or (r.id = p_item_id and p_changes ? 'color'
          and lower(btrim(coalesce(p_changes ->> 'color', ''))) <> lower(btrim(coalesce(r.color, '')))),
    'name_changed', lower(btrim(coalesce(p_changes ->> 'name', r.name))) <> lower(btrim(r.name))
  )), '[]'::jsonb)
  from private.name_rows(p_item_id, p_whole_product) r
  where p_changes ? 'name' or r.id = p_item_id
$$;

-- Apply the shared fields present in p_changes to a set of rows.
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
    image_path  = case when p_changes ? 'image_path' then p_changes ->> 'image_path' else image_path end
  where id = any (p_ids);
  perform set_config('app.catalog_propagation', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- Approved edit: applies to the item and propagates shared fields to its
-- catalog copies. Product-wide edits also land on sibling variations;
-- whole-product renames land the name on siblings and shared fields on
-- copies. A clash aborts the approval transaction, leaving the request
-- pending for the owner to reject or retry.
-- ---------------------------------------------------------------------------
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
    brand               = case when p_changes ? 'brand' then p_changes ->> 'brand' else brand end,
    tags                = case when p_changes ? 'tags'
                               then array(select jsonb_array_elements_text(p_changes -> 'tags'))
                               else tags end,
    quantity            = quantity + v_delta
  where id = p_item_id;

  if coalesce((p_changes ->> '_product_wide')::boolean, false) then
    select array_agg(id) into v_ids
    from private.name_rows(p_item_id, true) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, p_changes);
  elsif coalesce((p_changes ->> '_rename_product')::boolean, false) then
    select array_agg(id) into v_ids
    from private.name_rows(p_item_id, true) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, jsonb_build_object('name', p_changes -> 'name'));
    select array_agg(id) into v_ids
    from private.name_rows(p_item_id, false) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, p_changes);
  else
    select array_agg(id) into v_ids
    from private.name_rows(p_item_id, false) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, p_changes);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Direct variation edit in one transaction, catalog copies included.
-- Permission mirrors the app: owner, or the store is still in setup mode;
-- photo/location-only changes are always allowed for store members.
-- ---------------------------------------------------------------------------
create or replace function public.apply_item_edit(
  p_item_id uuid, p_changes jsonb, p_rename_product boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_item    public.items%rowtype;
  v_store   public.stores%rowtype;
  v_allowed text[] := array['name','sku','category','size','color','price_cents',
                            'cost_cents','low_stock_threshold','brand','tags',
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
    brand               = case when p_changes ? 'brand' then p_changes ->> 'brand' else brand end,
    tags                = case when p_changes ? 'tags'
                               then array(select jsonb_array_elements_text(p_changes -> 'tags'))
                               else tags end,
    image_path          = case when p_changes ? 'image_path' then p_changes ->> 'image_path' else image_path end,
    variant_image_path  = case when p_changes ? 'variant_image_path' then p_changes ->> 'variant_image_path' else variant_image_path end,
    variation_image_path = case when p_changes ? 'variation_image_path' then p_changes ->> 'variation_image_path' else variation_image_path end,
    location            = case when p_changes ? 'location' then p_changes ->> 'location' else location end
  where id = p_item_id;

  if coalesce(p_rename_product, false) and p_changes ? 'name' then
    select array_agg(id) into v_ids
    from private.name_rows(p_item_id, true) where id <> p_item_id;
    perform private.apply_shared_fields(v_ids, jsonb_build_object('name', p_changes -> 'name'));
  end if;
  select array_agg(id) into v_ids
  from private.name_rows(p_item_id, false) where id <> p_item_id;
  perform private.apply_shared_fields(v_ids, p_changes);
end $$;

-- ---------------------------------------------------------------------------
-- Direct whole-product edit in one transaction. p_item_ids are the origin
-- variations (stable ids, all in p_store_id); catalog copies in other
-- stores are expanded here so copies the caller cannot see under RLS are
-- still updated. Shared fields follow the origin store's permission; the
-- per-store alert level only lands where the caller could edit directly.
-- p_photo_item_id: image_path applies to that variation and its copies
-- only; null means every row.
-- ---------------------------------------------------------------------------
create or replace function public.apply_product_edit(
  p_store_id uuid, p_item_ids uuid[], p_changes jsonb, p_photo_item_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_store   public.stores%rowtype;
  v_allowed text[] := array['name','category','image_path','price_cents',
                            'cost_cents','low_stock_threshold','brand','tags'];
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
  select array_agg(i.id) into v_targets
  from public.items i
  where not i.archived and i.business_id = public.current_business_id()
    and (i.id = any (v_origin)
         or (i.catalog_id is not null and i.catalog_id in (
               select o.catalog_id from public.items o
               where o.id = any (v_origin) and o.catalog_id is not null)));
  perform 1 from public.items where id = any (v_targets) order by id for update;

  if p_changes ? 'name' then
    perform private.assert_no_edit_clash((
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'store_id', i.store_id,
        'name', p_changes ->> 'name', 'size', i.size, 'color', i.color,
        'changed', lower(btrim(p_changes ->> 'name')) <> lower(btrim(i.name)),
        'name_changed', lower(btrim(p_changes ->> 'name')) <> lower(btrim(i.name))
      )), '[]'::jsonb)
      from public.items i where i.id = any (v_targets)
    ));
  end if;

  v_shared := p_changes - 'low_stock_threshold';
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
      and i.id = any (v_targets)
      and (public.is_owner() or s.inventory_locked_at is null);
    perform set_config('app.catalog_propagation', '', true);
  end if;
end $$;

revoke execute on function public.apply_item_edit(uuid, jsonb, boolean) from public, anon;
grant execute on function public.apply_item_edit(uuid, jsonb, boolean) to authenticated;
revoke execute on function public.apply_product_edit(uuid, uuid[], jsonb, uuid) from public, anon;
grant execute on function public.apply_product_edit(uuid, uuid[], jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Approval requests may carry brand, tags and the product-wide flags.
-- (Same function as migration 03, wider allowed-field list.)
-- ---------------------------------------------------------------------------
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
                             'brand','tags','_rename_product','_product_wide'];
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
     case when p_kind = 'edit_item' then p_changes end,
     auth.uid())
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'REQUEST_ALREADY_PENDING' using errcode = 'P0001';
end $$;

-- ---------------------------------------------------------------------------
-- Setup-lock trigger: brand/tags join the approval fields, and shared
-- catalog propagation (flag set only inside the functions above, after
-- their permission checks) may update shared fields in a locked store.
-- Per-store fields stay locked even under the flag.
-- ---------------------------------------------------------------------------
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
        new.cost_cents, new.low_stock_threshold, new.brand, new.tags)
       is distinct from
       (old.name, old.sku, old.category, old.size, old.color, old.price_cents,
        old.cost_cents, old.low_stock_threshold, old.brand, old.tags) then
      raise exception 'EDIT_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
    if new.quantity < old.quantity then
      raise exception 'STOCK_REMOVAL_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
