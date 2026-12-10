-- =============================================================================
-- Barcodes: every item gets a scannable code in its SKU. New codes are EAN-13
-- numbers starting with 2 (the range reserved for in-store use), which every
-- scanner and phone camera reads. Items keep any code they already have, so a
-- maker's barcode typed or scanned into the SKU works too.
-- =============================================================================

create or replace function private.ean13(p12 text) returns text
language sql immutable set search_path = '' as $$
  select p12 || ((10 - (
    sum(substr(p12, i, 1)::int * case when i % 2 = 0 then 3 else 1 end) % 10)) % 10)::text
  from generate_series(1, 12) i
$$;

create or replace function private.new_item_code(p_store_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v text;
begin
  for i in 1 .. 8 loop
    v := private.ean13('2' || lpad((floor(random() * 1e11))::bigint::text, 11, '0'));
    if not exists (select 1 from public.items where store_id = p_store_id and lower(sku) = v and not archived) then
      return v;
    end if;
  end loop;
  return v;
end $$;

-- Definer: signed-in users have no access to the private schema.
create or replace function private.items_auto_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.sku is null or trim(new.sku) = '' then
    new.sku := private.new_item_code(new.store_id);
  end if;
  return new;
end $$;

drop trigger if exists items_auto_code on public.items;
create trigger items_auto_code before insert on public.items
  for each row execute function private.items_auto_code();

-- Existing items without a code get one now.
update public.items set sku = private.new_item_code(store_id) where sku is null or trim(sku) = '';
