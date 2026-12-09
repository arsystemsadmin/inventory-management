-- =============================================================================
-- Binventory — full database setup for an EMPTY Supabase project
-- (the test site, wip.binventory.arsystems.dev). Paste into the SQL editor and
-- run once. Then run supabase/wip/seed.sql for logins and demo data.
-- Generated from supabase/migrations (1–19). Do not run on production.
-- =============================================================================


-- ---------------------------------------------------------------------------
-- 20261119000001_schema.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Core schema for the multitenant pop-up inventory app.
--
-- Tenant isolation rules enforced by the schema itself (independent of RLS):
--   * Every tenant-owned row carries business_id.
--   * Cross-table references use composite foreign keys that include
--     business_id, so a row can never link to another tenant's data even if
--     an application bug tried to.
--   * Money is integer cents.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- Private schema for internal functions that must not be callable via the API.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- businesses (tenants)
-- -----------------------------------------------------------------------------
create table public.businesses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 200),
  -- Used for "today" / "this week" boundaries on the dashboard.
  timezone    text not null default 'America/New_York',
  created_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- profiles (one per auth user)
-- -----------------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  business_id  uuid not null references public.businesses (id) on delete cascade,
  full_name    text not null check (length(trim(full_name)) between 1 and 200),
  email        text not null,
  role         text not null check (role in ('owner', 'employee')),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (id, business_id)
);
-- Exactly one owner per business for now (multiple owners/managers are future work;
-- dropping this index is all it takes to allow them).
create unique index profiles_one_owner_per_business
  on public.profiles (business_id) where role = 'owner';
create index profiles_business_idx on public.profiles (business_id);

-- -----------------------------------------------------------------------------
-- employee_pay: kept out of profiles so RLS can restrict it independently.
-- Owner: read/write all in business. Employee: read own row only.
-- -----------------------------------------------------------------------------
create table public.employee_pay (
  profile_id         uuid primary key,
  business_id        uuid not null,
  hourly_rate_cents  integer not null check (hourly_rate_cents >= 0),
  updated_at         timestamptz not null default now(),
  foreign key (profile_id, business_id)
    references public.profiles (id, business_id) on delete cascade
);

-- -----------------------------------------------------------------------------
-- stores
-- -----------------------------------------------------------------------------
create table public.stores (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses (id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 200),
  type         text not null check (type in ('popup', 'permanent')),
  address      text,
  starts_at    timestamptz,
  ends_at      timestamptz,
  status       text not null default 'active'
               check (status in ('upcoming', 'active', 'closed')),
  -- NULL = setup/onboarding mode: members may add and edit items freely.
  -- Once set, employees may only add items/stock and sell; edits, stock
  -- removal and archiving need owner approval.
  inventory_locked_at  timestamptz,
  inventory_locked_by  uuid,
  created_at   timestamptz not null default now(),
  unique (id, business_id),
  constraint popup_needs_dates check (
    type = 'permanent'
    or (starts_at is not null and ends_at is not null and ends_at > starts_at)
  )
);
create index stores_business_idx on public.stores (business_id);

-- -----------------------------------------------------------------------------
-- store_members: which employees work at which store.
-- -----------------------------------------------------------------------------
create table public.store_members (
  store_id     uuid not null,
  profile_id   uuid not null,
  business_id  uuid not null,
  created_at   timestamptz not null default now(),
  primary key (store_id, profile_id),
  foreign key (store_id, business_id)
    references public.stores (id, business_id) on delete cascade,
  foreign key (profile_id, business_id)
    references public.profiles (id, business_id) on delete cascade
);
create index store_members_profile_idx on public.store_members (profile_id);

-- -----------------------------------------------------------------------------
-- items: each item belongs to exactly one store.
-- -----------------------------------------------------------------------------
create table public.items (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null,
  store_id             uuid not null,
  name                 text not null check (length(trim(name)) between 1 and 200),
  sku                  text check (sku is null or length(sku) <= 64),
  category             text check (category is null or length(category) <= 100),
  -- Each row is one sellable variant (e.g. "Linen shirt", size M, color Navy).
  size                 text check (size is null or length(size) <= 40),
  color                text check (color is null or length(color) <= 40),
  price_cents          integer not null default 0 check (price_cents >= 0),
  cost_cents           integer not null default 0 check (cost_cents >= 0),
  quantity             integer not null default 0 check (quantity >= 0),
  low_stock_threshold  integer not null default 5 check (low_stock_threshold >= 0),
  archived             boolean not null default false,
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (id, business_id),
  unique (id, store_id, business_id),
  foreign key (store_id, business_id)
    references public.stores (id, business_id) on delete restrict
);
create index items_store_idx on public.items (store_id) where not archived;
create unique index items_store_sku_unique
  on public.items (store_id, lower(sku)) where sku is not null and not archived;

-- -----------------------------------------------------------------------------
-- sales: inserted only by sell_item(); voided only by owner paths.
-- -----------------------------------------------------------------------------
create table public.sales (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null,
  store_id          uuid not null,
  item_id           uuid not null,
  sold_by           uuid not null,
  -- Snapshot of what was sold, so history survives later item edits.
  item_name         text not null,
  size              text,
  color             text,
  quantity          integer not null check (quantity > 0),
  unit_price_cents  integer not null check (unit_price_cents >= 0),
  total_cents       integer not null check (total_cents >= 0),
  created_at        timestamptz not null default now(),
  voided_at         timestamptz,
  voided_by         uuid references public.profiles (id) on delete set null,
  constraint total_matches check (total_cents = quantity * unit_price_cents),
  foreign key (item_id, store_id, business_id)
    references public.items (id, store_id, business_id) on delete restrict,
  foreign key (sold_by, business_id)
    references public.profiles (id, business_id) on delete restrict
);
create index sales_store_created_idx on public.sales (store_id, created_at desc);
create index sales_business_created_idx on public.sales (business_id, created_at desc);
create index sales_item_idx on public.sales (item_id);

-- -----------------------------------------------------------------------------
-- inventory_movements: append-only audit of every quantity change.
-- Written exclusively by the items trigger (no client insert policy).
-- -----------------------------------------------------------------------------
create table public.inventory_movements (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null,
  store_id        uuid not null,
  item_id         uuid not null,
  delta           integer not null,
  quantity_after  integer not null,
  reason          text not null
                  check (reason in ('initial', 'restock', 'edit', 'sale', 'void')),
  sale_id         uuid references public.sales (id) on delete set null,
  actor_id        uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  foreign key (item_id, store_id, business_id)
    references public.items (id, store_id, business_id) on delete cascade
);
create index inventory_movements_item_idx on public.inventory_movements (item_id, created_at desc);
create index inventory_movements_store_idx on public.inventory_movements (store_id, created_at desc);

-- -----------------------------------------------------------------------------
-- time_entries: rate is snapshotted at clock-in so later rate changes never
-- rewrite past pay. Employees may read their own rows (including the
-- snapshot) but can only create/close them through clock_in()/clock_out().
-- -----------------------------------------------------------------------------
create table public.time_entries (
  id                           uuid primary key default gen_random_uuid(),
  business_id                  uuid not null,
  store_id                     uuid not null,
  profile_id                   uuid not null,
  clock_in                     timestamptz not null default now(),
  clock_out                    timestamptz,
  hourly_rate_cents_snapshot   integer not null check (hourly_rate_cents_snapshot >= 0),
  note                         text check (note is null or length(note) <= 500),
  edited_by                    uuid references public.profiles (id) on delete set null,
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),
  constraint clock_out_after_in check (clock_out is null or clock_out > clock_in),
  foreign key (store_id, business_id)
    references public.stores (id, business_id) on delete restrict,
  foreign key (profile_id, business_id)
    references public.profiles (id, business_id) on delete cascade
);
-- At most one open shift per person.
create unique index time_entries_one_open_shift
  on public.time_entries (profile_id) where clock_out is null;
create index time_entries_business_clock_in_idx on public.time_entries (business_id, clock_in);
create index time_entries_profile_idx on public.time_entries (profile_id, clock_in desc);

-- -----------------------------------------------------------------------------
-- approval_requests: employees can't archive items or void sales themselves;
-- they file a request that the owner approves or rejects.
-- -----------------------------------------------------------------------------
create table public.approval_requests (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null,
  store_id        uuid not null,
  kind            text not null check (kind in ('archive_item', 'void_sale', 'edit_item')),
  item_id         uuid,
  sale_id         uuid references public.sales (id) on delete cascade,
  -- For edit_item: proposed new field values, plus optional "quantity_delta"
  -- (negative) to remove stock. Applied verbatim on approval.
  changes         jsonb,
  reason          text check (reason is null or length(reason) <= 500),
  status          text not null default 'pending'
                  check (status in ('pending', 'approved', 'rejected')),
  requested_by    uuid not null,
  requested_at    timestamptz not null default now(),
  decided_by      uuid references public.profiles (id) on delete set null,
  decided_at      timestamptz,
  decision_note   text check (decision_note is null or length(decision_note) <= 500),
  constraint target_matches_kind check (
    (kind = 'archive_item' and item_id is not null and sale_id is null and changes is null)
    or (kind = 'edit_item' and item_id is not null and sale_id is null
        and changes is not null and jsonb_typeof(changes) = 'object')
    or (kind = 'void_sale' and sale_id is not null and changes is null)
  ),
  foreign key (store_id, business_id)
    references public.stores (id, business_id) on delete cascade,
  foreign key (item_id, store_id, business_id)
    references public.items (id, store_id, business_id) on delete cascade,
  foreign key (requested_by, business_id)
    references public.profiles (id, business_id) on delete cascade
);
create unique index approval_one_pending_archive
  on public.approval_requests (item_id) where status = 'pending' and kind = 'archive_item';
create unique index approval_one_pending_edit
  on public.approval_requests (item_id) where status = 'pending' and kind = 'edit_item';
create unique index approval_one_pending_void
  on public.approval_requests (sale_id) where status = 'pending' and kind = 'void_sale';
create index approval_business_status_idx on public.approval_requests (business_id, status, requested_at desc);


-- ---------------------------------------------------------------------------
-- 20261119000002_security.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Security helpers, integrity triggers and row level security.
--
-- Helpers are SECURITY DEFINER so policies can consult profiles/store_members
-- without recursing through those tables' own RLS. Each pins search_path to ''
-- and fully qualifies every object to prevent search_path hijacking.
-- A deactivated profile resolves to NULL business -> sees nothing.
-- =============================================================================

create or replace function public.current_business_id()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select p.business_id
  from public.profiles p
  where p.id = auth.uid() and p.active
$$;

create or replace function public.is_owner()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.active and p.role = 'owner'
  )
$$;

create or replace function public.is_store_member(p_store_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.store_members sm
    join public.profiles p
      on p.id = sm.profile_id and p.business_id = sm.business_id
    where sm.store_id = p_store_id
      and sm.profile_id = auth.uid()
      and p.active
  )
$$;

-- Owner of the store's business, or an active member of the store.
create or replace function public.can_access_store(p_store_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.stores s
    where s.id = p_store_id
      and s.business_id = public.current_business_id()
      and (public.is_owner() or public.is_store_member(s.id))
  )
$$;

-- True if the caller shares at least one store with p_profile_id
-- (lets employees see coworkers' names, e.g. "sold by").
create or replace function public.shares_store_with(p_profile_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.store_members mine
    join public.store_members theirs on theirs.store_id = mine.store_id
    where mine.profile_id = auth.uid()
      and theirs.profile_id = p_profile_id
      and mine.business_id = public.current_business_id()
  )
$$;

-- OUT (0), CRITICAL (<= half threshold), LOW (<= threshold), OK.
create or replace function public.stock_status(p_quantity integer, p_threshold integer)
returns text
language sql immutable
as $$
  select case
    when p_quantity <= 0 then 'OUT'
    when p_quantity <= p_threshold / 2.0 then 'CRITICAL'
    when p_quantity <= p_threshold then 'LOW'
    else 'OK'
  end
$$;

-- =============================================================================
-- Integrity triggers
-- =============================================================================

create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- profiles: identity, tenant and role are immutable from the API;
-- an owner can't deactivate themselves.
create or replace function private.profiles_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.id <> old.id or new.business_id <> old.business_id or new.role <> old.role then
    raise exception 'PROFILE_IMMUTABLE_FIELDS' using errcode = '42501';
  end if;
  if old.role = 'owner' and not new.active then
    raise exception 'CANNOT_DEACTIVATE_OWNER' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function private.profiles_guard();

-- items: fill business_id from the store, stamp actors, and enforce the
-- setup-lock rules for non-owners.
create or replace function private.items_before_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_store   public.stores%rowtype;
  v_owner   boolean := public.is_owner();
  v_reason  text := nullif(current_setting('app.movement_reason', true), '');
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
    if (new.name, new.sku, new.category, new.size, new.color, new.price_cents,
        new.cost_cents, new.low_stock_threshold)
       is distinct from
       (old.name, old.sku, old.category, old.size, old.color, old.price_cents,
        old.cost_cents, old.low_stock_threshold) then
      raise exception 'EDIT_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
    if new.quantity < old.quantity then
      raise exception 'STOCK_REMOVAL_REQUIRES_APPROVAL' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

create trigger items_before_write before insert or update on public.items
  for each row execute function private.items_before_write();

-- Every quantity change lands in inventory_movements. The reason/sale id are
-- passed via transaction-local settings by sell_item/void_sale/approvals.
create or replace function private.items_log_movement()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_reason text := nullif(current_setting('app.movement_reason', true), '');
  v_sale   uuid := nullif(current_setting('app.movement_sale_id', true), '')::uuid;
  v_delta  integer;
begin
  if tg_op = 'INSERT' then
    v_delta := new.quantity;
    v_reason := 'initial';
  else
    v_delta := new.quantity - old.quantity;
    if v_delta = 0 then
      return null;
    end if;
    v_reason := coalesce(v_reason, case when v_delta > 0 then 'restock' else 'edit' end);
  end if;

  insert into public.inventory_movements
    (business_id, store_id, item_id, delta, quantity_after, reason, sale_id, actor_id)
  values
    (new.business_id, new.store_id, new.id, v_delta, new.quantity, v_reason, v_sale,
     auth.uid());
  return null;
end $$;

create trigger items_log_movement after insert or update of quantity on public.items
  for each row execute function private.items_log_movement();

-- time_entries: snapshot the hourly rate if not given; stamp editor.
create or replace function private.time_entries_before_write()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.hourly_rate_cents_snapshot is null then
    select ep.hourly_rate_cents into new.hourly_rate_cents_snapshot
    from public.employee_pay ep where ep.profile_id = new.profile_id;
    new.hourly_rate_cents_snapshot := coalesce(new.hourly_rate_cents_snapshot, 0);
  end if;
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.edited_by := coalesce(auth.uid(), new.edited_by);
  end if;
  return new;
end $$;

create trigger time_entries_before_write before insert or update on public.time_entries
  for each row execute function private.time_entries_before_write();

create trigger employee_pay_touch before update on public.employee_pay
  for each row execute function private.touch_updated_at();

-- =============================================================================
-- Row level security
-- =============================================================================

alter table public.businesses          enable row level security;
alter table public.profiles            enable row level security;
alter table public.employee_pay        enable row level security;
alter table public.stores              enable row level security;
alter table public.store_members       enable row level security;
alter table public.items               enable row level security;
alter table public.sales               enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.time_entries        enable row level security;
alter table public.approval_requests   enable row level security;

-- businesses ---------------------------------------------------------------
create policy businesses_select on public.businesses for select to authenticated
  using (id = public.current_business_id());
create policy businesses_update on public.businesses for update to authenticated
  using (id = public.current_business_id() and public.is_owner())
  with check (id = public.current_business_id());

-- profiles -----------------------------------------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or id = auth.uid() or public.shares_store_with(id))
  );
create policy profiles_update_owner on public.profiles for update to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id());
-- No insert/delete: profiles are created by the auth trigger only.

-- employee_pay: owners manage; employees read their own rate only ----------
create policy employee_pay_select on public.employee_pay for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or profile_id = auth.uid())
  );
create policy employee_pay_owner_insert on public.employee_pay for insert to authenticated
  with check (business_id = public.current_business_id() and public.is_owner());
create policy employee_pay_owner_update on public.employee_pay for update to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id());
create policy employee_pay_owner_delete on public.employee_pay for delete to authenticated
  using (business_id = public.current_business_id() and public.is_owner());

-- stores -------------------------------------------------------------------
create policy stores_select on public.stores for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(id))
  );
create policy stores_owner_insert on public.stores for insert to authenticated
  with check (business_id = public.current_business_id() and public.is_owner());
create policy stores_owner_update on public.stores for update to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id());
create policy stores_owner_delete on public.stores for delete to authenticated
  using (business_id = public.current_business_id() and public.is_owner());

-- store_members --------------------------------------------------------------
create policy store_members_select on public.store_members for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or profile_id = auth.uid())
  );
create policy store_members_owner_insert on public.store_members for insert to authenticated
  with check (business_id = public.current_business_id() and public.is_owner());
create policy store_members_owner_delete on public.store_members for delete to authenticated
  using (business_id = public.current_business_id() and public.is_owner());

-- items: owner + store members; no hard delete (archive instead) ------------
create policy items_select on public.items for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(store_id))
  );
create policy items_insert on public.items for insert to authenticated
  with check (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(store_id))
  );
create policy items_update on public.items for update to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(store_id))
  )
  with check (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(store_id))
  );

-- sales: read in scope; writes only through functions --------------------
create policy sales_select on public.sales for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(store_id))
  );

-- inventory_movements: read in scope; written only by trigger -------------
create policy inventory_movements_select on public.inventory_movements for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or public.is_store_member(store_id))
  );

-- time_entries: owner manages all; employee reads own ----------------------
create policy time_entries_select on public.time_entries for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or profile_id = auth.uid())
  );
create policy time_entries_owner_insert on public.time_entries for insert to authenticated
  with check (business_id = public.current_business_id() and public.is_owner());
create policy time_entries_owner_update on public.time_entries for update to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id());
create policy time_entries_owner_delete on public.time_entries for delete to authenticated
  using (business_id = public.current_business_id() and public.is_owner());

-- approval_requests: owner sees all; requester sees own; writes via functions
create policy approval_requests_select on public.approval_requests for select to authenticated
  using (
    business_id = public.current_business_id()
    and (public.is_owner() or requested_by = auth.uid())
  );

-- =============================================================================
-- Views (security_invoker => the caller's RLS applies)
-- =============================================================================

create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;

-- Live pay: open shifts accrue up to now().
create view public.time_entries_with_pay
with (security_invoker = true) as
select
  te.*,
  (te.clock_out is null) as is_open,
  extract(epoch from (coalesce(te.clock_out, now()) - te.clock_in))::bigint / 60 as worked_minutes,
  round(
    extract(epoch from (coalesce(te.clock_out, now()) - te.clock_in)) / 3600.0
    * te.hourly_rate_cents_snapshot
  )::bigint as amount_cents
from public.time_entries te;


-- ---------------------------------------------------------------------------
-- 20261119000003_functions.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Business logic functions. All writes that need to bypass RLS are
-- SECURITY DEFINER and re-check tenant, role and membership explicitly.
-- Errors use stable uppercase codes in the message so the UI can map them.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Signup: one trigger on auth.users.
--  * raw_app_meta_data.business_id present  -> user created server-side by an
--    owner (service role). app_metadata can't be set by end users.
--  * otherwise -> public signup: create a business + owner profile.
-- -----------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_business_id uuid := nullif(new.raw_app_meta_data ->> 'business_id', '')::uuid;
  v_role        text := coalesce(new.raw_app_meta_data ->> 'role', 'employee');
  v_full_name   text := coalesce(
                          nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
                          nullif(trim(new.raw_app_meta_data ->> 'full_name'), ''),
                          split_part(new.email, '@', 1));
  v_biz_name    text := nullif(trim(new.raw_user_meta_data ->> 'business_name'), '');
begin
  if v_business_id is null then
    insert into public.businesses (name)
    values (coalesce(v_biz_name, v_full_name || '''s business'))
    returning id into v_business_id;
    v_role := 'owner';
  end if;

  insert into public.profiles (id, business_id, full_name, email, role)
  values (new.id, v_business_id, v_full_name, coalesce(new.email, ''), v_role);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- -----------------------------------------------------------------------------
-- sell_item: atomic, race-safe sale.
-- SELECT ... FOR UPDATE serialises concurrent sellers on the item row; under
-- READ COMMITTED the second waiter re-reads the committed quantity, so if the
-- first took the last unit the second sees 0 and gets OUT_OF_STOCK.
-- -----------------------------------------------------------------------------
create or replace function public.sell_item(p_item_id uuid, p_qty integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_item    public.items%rowtype;
  v_store   public.stores%rowtype;
  v_sale_id uuid;
  v_before  text;
  v_after   text;
begin
  if v_uid is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty > 10000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;

  select * into v_item from public.items where id = p_item_id for update;

  -- Same error for "doesn't exist" and "other tenant" so IDs can't be probed.
  if not found or v_item.business_id <> public.current_business_id() then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not (public.is_owner() or public.is_store_member(v_item.store_id)) then
    raise exception 'NOT_STORE_MEMBER' using errcode = '42501';
  end if;
  if v_item.archived then
    raise exception 'ITEM_ARCHIVED' using errcode = 'P0001';
  end if;

  select * into v_store from public.stores where id = v_item.store_id;
  if v_store.status = 'closed' then
    raise exception 'STORE_CLOSED' using errcode = 'P0001';
  end if;

  if v_item.quantity < p_qty then
    raise exception 'OUT_OF_STOCK'
      using errcode = 'P0001',
            detail = format('Requested %s, only %s left', p_qty, v_item.quantity);
  end if;

  v_before := public.stock_status(v_item.quantity, v_item.low_stock_threshold);

  insert into public.sales
    (business_id, store_id, item_id, sold_by, item_name, size, color,
     quantity, unit_price_cents, total_cents)
  values
    (v_item.business_id, v_item.store_id, v_item.id, v_uid, v_item.name,
     v_item.size, v_item.color, p_qty, v_item.price_cents, p_qty * v_item.price_cents)
  returning id into v_sale_id;

  perform set_config('app.movement_reason', 'sale', true);
  perform set_config('app.movement_sale_id', v_sale_id::text, true);
  update public.items set quantity = quantity - p_qty where id = v_item.id;
  perform set_config('app.movement_reason', '', true);
  perform set_config('app.movement_sale_id', '', true);

  v_after := public.stock_status(v_item.quantity - p_qty, v_item.low_stock_threshold);

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'item_id', v_item.id,
    'item_name', v_item.name,
    'size', v_item.size,
    'color', v_item.color,
    'quantity_sold', p_qty,
    'total_cents', p_qty * v_item.price_cents,
    'quantity_after', v_item.quantity - p_qty,
    'status_before', v_before,
    'status_after', v_after
  );
end $$;

-- -----------------------------------------------------------------------------
-- Internal actions shared by owner direct calls and approval decisions.
-- -----------------------------------------------------------------------------
create or replace function private.do_void_sale(p_sale_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
begin
  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found or v_sale.business_id <> public.current_business_id() then
    raise exception 'SALE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_sale.voided_at is not null then
    raise exception 'SALE_ALREADY_VOIDED' using errcode = 'P0001';
  end if;

  update public.sales set voided_at = now(), voided_by = auth.uid() where id = p_sale_id;

  perform set_config('app.movement_reason', 'void', true);
  perform set_config('app.movement_sale_id', p_sale_id::text, true);
  update public.items set quantity = quantity + v_sale.quantity where id = v_sale.item_id;
  perform set_config('app.movement_reason', '', true);
  perform set_config('app.movement_sale_id', '', true);
end $$;

create or replace function private.do_edit_item(p_item_id uuid, p_changes jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_item  public.items%rowtype;
  v_delta integer := coalesce((p_changes ->> 'quantity_delta')::integer, 0);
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

  update public.items set
    name                = coalesce(p_changes ->> 'name', name),
    sku                 = case when p_changes ? 'sku' then p_changes ->> 'sku' else sku end,
    category            = case when p_changes ? 'category' then p_changes ->> 'category' else category end,
    size                = case when p_changes ? 'size' then p_changes ->> 'size' else size end,
    color               = case when p_changes ? 'color' then p_changes ->> 'color' else color end,
    price_cents         = coalesce((p_changes ->> 'price_cents')::integer, price_cents),
    cost_cents          = coalesce((p_changes ->> 'cost_cents')::integer, cost_cents),
    low_stock_threshold = coalesce((p_changes ->> 'low_stock_threshold')::integer, low_stock_threshold),
    quantity            = quantity + v_delta
  where id = p_item_id;
end $$;

-- Owner: void a sale directly (restores stock, logs a 'void' movement).
create or replace function public.void_sale(p_sale_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'OWNER_ONLY' using errcode = '42501';
  end if;
  perform private.do_void_sale(p_sale_id);
end $$;

-- -----------------------------------------------------------------------------
-- Approval workflow
-- -----------------------------------------------------------------------------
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
                             'cost_cents','low_stock_threshold','quantity_delta'];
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

create or replace function public.decide_approval(
  p_request_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.approval_requests%rowtype;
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
      update public.items set archived = true where id = v_req.item_id;
    elsif v_req.kind = 'edit_item' then
      perform private.do_edit_item(v_req.item_id, v_req.changes);
    end if;
  end if;

  update public.approval_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(),
      decided_at = now(),
      decision_note = nullif(trim(p_note), '')
  where id = p_request_id;
end $$;

-- -----------------------------------------------------------------------------
-- Setup lock: any member (or the owner) can finish setup; only the owner can
-- reopen it (via a normal stores update, which RLS restricts to owners).
-- -----------------------------------------------------------------------------
create or replace function public.finish_store_setup(p_store_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_access_store(p_store_id) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  update public.stores
  set inventory_locked_at = now(), inventory_locked_by = auth.uid()
  where id = p_store_id and inventory_locked_at is null;
end $$;

-- -----------------------------------------------------------------------------
-- Clock in / out. Definer so the rate can be snapshotted from employee_pay.
-- -----------------------------------------------------------------------------
create or replace function public.clock_in(p_store_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_store public.stores%rowtype;
  v_id    uuid;
begin
  if not public.can_access_store(p_store_id) then
    raise exception 'NOT_STORE_MEMBER' using errcode = '42501';
  end if;
  select * into v_store from public.stores where id = p_store_id;
  if v_store.status = 'closed' then
    raise exception 'STORE_CLOSED' using errcode = 'P0001';
  end if;

  insert into public.time_entries (business_id, store_id, profile_id, clock_in, hourly_rate_cents_snapshot)
  values (
    v_store.business_id, p_store_id, auth.uid(), now(),
    coalesce((select hourly_rate_cents from public.employee_pay where profile_id = auth.uid()), 0)
  )
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'ALREADY_CLOCKED_IN' using errcode = 'P0001';
end $$;

create or replace function public.clock_out()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.time_entries
  set clock_out = now()
  where profile_id = auth.uid() and clock_out is null
    and business_id = public.current_business_id()
  returning id into v_id;
  if v_id is null then
    raise exception 'NOT_CLOCKED_IN' using errcode = 'P0001';
  end if;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- Reporting (SECURITY INVOKER: callers' RLS decides what is counted).
-- -----------------------------------------------------------------------------

-- Non-voided sales today and this week (business timezone), per visible store.
create or replace function public.sales_summary()
returns table (
  store_id uuid, store_name text, store_type text, store_status text,
  today_cents bigint, today_units bigint, today_count bigint,
  week_cents bigint, week_units bigint, week_count bigint)
language sql stable security invoker set search_path = ''
as $$
  with tz as (
    select b.timezone as tz from public.businesses b where b.id = public.current_business_id()
  ), bounds as (
    select
      (date_trunc('day',  now() at time zone tz.tz)) at time zone tz.tz as day_start,
      (date_trunc('week', now() at time zone tz.tz)) at time zone tz.tz as week_start
    from tz
  )
  select
    s.id, s.name, s.type, s.status,
    coalesce(sum(sa.total_cents) filter (where sa.created_at >= b.day_start), 0)::bigint,
    coalesce(sum(sa.quantity)    filter (where sa.created_at >= b.day_start), 0)::bigint,
    count(sa.id)                 filter (where sa.created_at >= b.day_start),
    coalesce(sum(sa.total_cents), 0)::bigint,
    coalesce(sum(sa.quantity), 0)::bigint,
    count(sa.id)
  from public.stores s
  cross join bounds b
  left join public.sales sa
    on sa.store_id = s.id and sa.voided_at is null and sa.created_at >= b.week_start
  group by s.id, s.name, s.type, s.status
  order by s.name
$$;

-- Payroll for a period. Shifts are attributed by clock_in; open shifts accrue
-- up to now() and are counted in open_shifts so the UI can flag them.
create or replace function public.payroll_report(p_from timestamptz, p_to timestamptz)
returns table (
  profile_id uuid, full_name text, active boolean,
  current_rate_cents integer, shifts bigint, open_shifts bigint,
  worked_minutes bigint, amount_cents bigint)
language sql stable security invoker set search_path = ''
as $$
  select
    p.id, p.full_name, p.active,
    ep.hourly_rate_cents,
    count(te.id),
    count(te.id) filter (where te.is_open),
    coalesce(sum(te.worked_minutes), 0)::bigint,
    coalesce(sum(te.amount_cents), 0)::bigint
  from public.profiles p
  left join public.employee_pay ep on ep.profile_id = p.id
  left join public.time_entries_with_pay te
    on te.profile_id = p.id and te.clock_in >= p_from and te.clock_in < p_to
  where p.business_id = public.current_business_id()
  group by p.id, p.full_name, p.active, ep.hourly_rate_cents
  having count(te.id) > 0 or p.active
  order by p.full_name
$$;

-- =============================================================================
-- Privileges: nothing for anon; functions callable by signed-in users only.
-- =============================================================================
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

alter default privileges in schema public revoke execute on functions from public, anon;

-- Writes to these tables only happen through SECURITY DEFINER functions/triggers.
revoke insert, update, delete on public.sales, public.inventory_movements,
  public.approval_requests from authenticated;
revoke insert, delete on public.profiles from authenticated;
revoke delete on public.items, public.businesses from authenticated;
revoke insert on public.businesses from authenticated;

-- =============================================================================
-- Realtime: stream changes (RLS-filtered per subscriber) for live screens.
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.sales, public.items, public.time_entries, public.approval_requests, public.stores;
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- 20261119000004_add_stock.sql
-- ---------------------------------------------------------------------------
-- Atomic restock. SECURITY INVOKER: the caller's RLS and the items trigger
-- (setup-lock rules) apply exactly as for a direct update; increases are
-- always allowed for store members, so this works after setup is locked.
create or replace function public.add_stock(p_item_id uuid, p_qty integer)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_qty integer;
begin
  if p_qty is null or p_qty <= 0 or p_qty > 100000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  update public.items set quantity = quantity + p_qty
  where id = p_item_id and not archived
  returning quantity into v_qty;
  if v_qty is null then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_qty;
end $$;

revoke execute on function public.add_stock(uuid, integer) from public, anon;
grant execute on function public.add_stock(uuid, integer) to authenticated;

-- Atomic stock removal (damaged, miscounted...). SECURITY INVOKER, so the
-- items trigger allows it only for owners or while the store is in setup
-- mode; otherwise employees must use request_approval('edit_item', ...).
create or replace function public.remove_stock(p_item_id uuid, p_qty integer)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_qty integer;
begin
  if p_qty is null or p_qty <= 0 or p_qty > 100000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  update public.items set quantity = quantity - p_qty
  where id = p_item_id and quantity >= p_qty
  returning quantity into v_qty;
  if v_qty is null then
    if exists (select 1 from public.items where id = p_item_id) then
      raise exception 'OUT_OF_STOCK' using errcode = 'P0001';
    end if;
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  return v_qty;
end $$;

revoke execute on function public.remove_stock(uuid, integer) from public, anon;
grant execute on function public.remove_stock(uuid, integer) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261119000005_period_helpers.sql
-- ---------------------------------------------------------------------------
-- Start of the current day/week in the caller's business timezone.
create or replace function public.business_period_start(p_period text)
returns timestamptz
language sql stable security invoker set search_path = ''
as $$
  select (date_trunc(
            case when p_period = 'week' then 'week' else 'day' end,
            now() at time zone b.timezone)
         ) at time zone b.timezone
  from public.businesses b
  where b.id = public.current_business_id()
$$;

create or replace function public.business_timezone()
returns text
language sql stable security invoker set search_path = ''
as $$
  select b.timezone from public.businesses b where b.id = public.current_business_id()
$$;

revoke execute on function public.business_period_start(text), public.business_timezone() from public, anon;
grant execute on function public.business_period_start(text), public.business_timezone() to authenticated;


-- ---------------------------------------------------------------------------
-- 20261119000006_fix_employee_signup_trigger.sql
-- ---------------------------------------------------------------------------
-- Fix: Supabase Auth's admin.createUser() INSERTs the auth.users row first and
-- writes custom app_metadata in a later UPDATE. The original insert trigger
-- therefore saw no business_id and treated server-created employees as public
-- signups (creating a new business owned by the employee).
--
-- New rules:
--  * INSERT with app_metadata.business_id         -> employee profile
--  * INSERT with user_metadata.business_name       -> public signup: business + owner
--  * INSERT with neither                           -> no profile (sees nothing)
--  * UPDATE that adds app_metadata.business_id to a
--    user without a profile                        -> employee profile
-- app_metadata is only writable with the service role, so end users can never
-- attach themselves to an existing business.

create or replace function private.create_profile_for_user(
  p_user_id uuid, p_email text, p_app jsonb, p_user jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_business_id uuid := nullif(p_app ->> 'business_id', '')::uuid;
  v_full_name   text := coalesce(
                          nullif(trim(p_user ->> 'full_name'), ''),
                          nullif(trim(p_app ->> 'full_name'), ''),
                          split_part(p_email, '@', 1));
  v_biz_name    text := nullif(trim(p_user ->> 'business_name'), '');
  v_role        text := 'employee';
begin
  if exists (select 1 from public.profiles where id = p_user_id) then
    return;
  end if;

  if v_business_id is not null then
    if not exists (select 1 from public.businesses where id = v_business_id) then
      raise exception 'UNKNOWN_BUSINESS';
    end if;
    -- Only the server (service role) can set app_metadata.role.
    v_role := case when p_app ->> 'role' = 'owner' then 'owner' else 'employee' end;
  elsif v_biz_name is not null then
    insert into public.businesses (name) values (v_biz_name) returning id into v_business_id;
    v_role := 'owner';
  else
    return;
  end if;

  insert into public.profiles (id, business_id, full_name, email, role)
  values (p_user_id, v_business_id, v_full_name, coalesce(p_email, ''), v_role);
end $$;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.create_profile_for_user(new.id, new.email, new.raw_app_meta_data, new.raw_user_meta_data);
  return new;
end $$;

create or replace function private.handle_user_app_metadata()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (new.raw_app_meta_data ->> 'business_id') is not null
     and (old.raw_app_meta_data ->> 'business_id') is distinct from (new.raw_app_meta_data ->> 'business_id') then
    perform private.create_profile_for_user(new.id, new.email, new.raw_app_meta_data, new.raw_user_meta_data);
  end if;
  return new;
end $$;

drop trigger if exists on_auth_user_app_metadata on auth.users;
create trigger on_auth_user_app_metadata
  after update of raw_app_meta_data on auth.users
  for each row execute function private.handle_user_app_metadata();

revoke execute on all functions in schema private from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 20261119000007_item_images.sql
-- ---------------------------------------------------------------------------
-- Optional photo per item.
-- Files live in the "item-images" Storage bucket at
--   <business_id>/<store_id>/<random uuid>.<ext>
-- Uploads/changes are limited to the owner or members of that store (same
-- rules as items). Reads are public-by-URL: product photos aren't sensitive
-- and the random file names aren't guessable.

alter table public.items
  add column image_path text
  check (image_path is null or (length(image_path) <= 300 and image_path !~ '^data:'));

-- items_with_status selects i.*, so recreate it to include the new column.
drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-images', 'item-images', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Path segment 1 = business, segment 2 = store. A malformed store segment
-- fails the uuid cast, which also denies the write.
create policy item_images_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'item-images'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid)
  );
create policy item_images_update on storage.objects for update to authenticated
  using (
    bucket_id = 'item-images'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid)
  );
create policy item_images_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'item-images'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid)
  );


-- ---------------------------------------------------------------------------
-- 20261119000008_unique_variations.sql
-- ---------------------------------------------------------------------------
-- Variations are grouped into products by name within a store. A product can't
-- have the same size + color twice (use "Add stock" instead).
create unique index items_variant_unique
  on public.items (store_id, lower(btrim(name)), lower(coalesce(size, '')), lower(coalesce(color, '')))
  where not archived;


-- ---------------------------------------------------------------------------
-- 20261119000009_size_photos.sql
-- ---------------------------------------------------------------------------
-- Optional photo per size. Stored on each variation row of that size (so
-- every color of size S shares it), separate from the product photo in
-- image_path. Same bucket and path rules as product photos.
alter table public.items
  add column variant_image_path text
  check (variant_image_path is null or (length(variant_image_path) <= 300 and variant_image_path !~ '^data:'));

drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;


-- ---------------------------------------------------------------------------
-- 20261120000010_variation_photos.sql
-- ---------------------------------------------------------------------------
-- Optional photo for one specific variation (one size in one color).
-- Display priority: variation photo -> size photo -> product photo.
alter table public.items
  add column variation_image_path text
  check (variation_image_path is null or (length(variation_image_path) <= 300 and variation_image_path !~ '^data:'));

drop view if exists public.items_with_status;
create view public.items_with_status
with (security_invoker = true) as
select i.*, public.stock_status(i.quantity, i.low_stock_threshold) as stock_status
from public.items i;
revoke all on public.items_with_status from anon;
grant select on public.items_with_status to authenticated;


-- ---------------------------------------------------------------------------
-- 20261126000011_payment_methods.sql
-- ---------------------------------------------------------------------------
-- Payment method per sale: cash, credit, or split (part cash, part credit).
-- cash_cents + credit_cents always equals total_cents.

alter table public.sales
  add column payment_method text not null default 'cash' check (payment_method in ('cash', 'credit', 'split')),
  add column cash_cents integer not null default 0 check (cash_cents >= 0),
  add column credit_cents integer not null default 0 check (credit_cents >= 0);

-- Existing sales were all treated as cash.
update public.sales set cash_cents = total_cents, credit_cents = 0, payment_method = 'cash';

alter table public.sales add constraint payment_adds_up check (
  cash_cents + credit_cents = total_cents
  and (payment_method <> 'cash' or credit_cents = 0)
  and (payment_method <> 'credit' or cash_cents = 0)
  and (payment_method <> 'split' or (cash_cents > 0 and credit_cents > 0))
);

-- sell_item gains the payment details (defaults keep old 2-argument calls working as cash).
drop function if exists public.sell_item(uuid, integer);

create or replace function public.sell_item(
  p_item_id uuid, p_qty integer, p_payment_method text default 'cash', p_cash_cents integer default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_item    public.items%rowtype;
  v_store   public.stores%rowtype;
  v_sale_id uuid;
  v_before  text;
  v_after   text;
  v_total   integer;
  v_cash    integer;
  v_credit  integer;
begin
  if v_uid is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty > 10000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'credit', 'split') then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;

  select * into v_item from public.items where id = p_item_id for update;

  -- Same error for "doesn't exist" and "other tenant" so IDs can't be probed.
  if not found or v_item.business_id <> public.current_business_id() then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not (public.is_owner() or public.is_store_member(v_item.store_id)) then
    raise exception 'NOT_STORE_MEMBER' using errcode = '42501';
  end if;
  if v_item.archived then
    raise exception 'ITEM_ARCHIVED' using errcode = 'P0001';
  end if;

  select * into v_store from public.stores where id = v_item.store_id;
  if v_store.status = 'closed' then
    raise exception 'STORE_CLOSED' using errcode = 'P0001';
  end if;

  if v_item.quantity < p_qty then
    raise exception 'OUT_OF_STOCK'
      using errcode = 'P0001',
            detail = format('Requested %s, only %s left', p_qty, v_item.quantity);
  end if;

  v_total := p_qty * v_item.price_cents;
  if p_payment_method = 'cash' then
    v_cash := v_total; v_credit := 0;
  elsif p_payment_method = 'credit' then
    v_cash := 0; v_credit := v_total;
  else
    -- Split: the cash part is given, credit is the rest; both must be > 0.
    if p_cash_cents is null or p_cash_cents <= 0 or p_cash_cents >= v_total then
      raise exception 'INVALID_PAYMENT' using errcode = '22023';
    end if;
    v_cash := p_cash_cents; v_credit := v_total - p_cash_cents;
  end if;

  v_before := public.stock_status(v_item.quantity, v_item.low_stock_threshold);

  insert into public.sales
    (business_id, store_id, item_id, sold_by, item_name, size, color,
     quantity, unit_price_cents, total_cents, payment_method, cash_cents, credit_cents)
  values
    (v_item.business_id, v_item.store_id, v_item.id, v_uid, v_item.name,
     v_item.size, v_item.color, p_qty, v_item.price_cents, v_total, p_payment_method, v_cash, v_credit)
  returning id into v_sale_id;

  perform set_config('app.movement_reason', 'sale', true);
  perform set_config('app.movement_sale_id', v_sale_id::text, true);
  update public.items set quantity = quantity - p_qty where id = v_item.id;
  perform set_config('app.movement_reason', '', true);
  perform set_config('app.movement_sale_id', '', true);

  v_after := public.stock_status(v_item.quantity - p_qty, v_item.low_stock_threshold);

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'item_id', v_item.id,
    'item_name', v_item.name,
    'size', v_item.size,
    'color', v_item.color,
    'quantity_sold', p_qty,
    'total_cents', v_total,
    'payment_method', p_payment_method,
    'cash_cents', v_cash,
    'credit_cents', v_credit,
    'quantity_after', v_item.quantity - p_qty,
    'status_before', v_before,
    'status_after', v_after
  );
end $$;

revoke execute on function public.sell_item(uuid, integer, text, integer) from public, anon;
grant execute on function public.sell_item(uuid, integer, text, integer) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261126000012_error_log.sql
-- ---------------------------------------------------------------------------
-- Developer-only error log. Written by the server with the service-role key;
-- no policies exist, so owners and employees can neither read nor write it.
create table public.error_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  business_id uuid references public.businesses (id) on delete set null,
  user_id     uuid,                     -- auth user id (no FK: logs outlive accounts)
  user_email  text check (user_email is null or length(user_email) <= 320),
  user_role   text check (user_role is null or length(user_role) <= 20),
  source      text not null default 'server' check (source in ('server', 'client')),
  action      text not null check (length(action) <= 100),
  path        text check (path is null or length(path) <= 500),
  message     text check (message is null or length(message) <= 2000),
  code        text check (code is null or length(code) <= 100),
  details     jsonb,
  user_agent  text check (user_agent is null or length(user_agent) <= 400)
);

alter table public.error_log enable row level security;   -- and no policies on purpose
revoke all on public.error_log from anon, authenticated;

create index error_log_created_idx  on public.error_log (created_at desc);
create index error_log_user_idx     on public.error_log (user_id, created_at desc);
create index error_log_business_idx on public.error_log (business_id, created_at desc);


-- ---------------------------------------------------------------------------
-- 20261126000013_optional_store_dates.sql
-- ---------------------------------------------------------------------------
-- Pop-up dates are optional. When both are given, the end must be after the start.
alter table public.stores drop constraint if exists popup_needs_dates;
alter table public.stores add constraint store_dates_order
  check (starts_at is null or ends_at is null or ends_at > starts_at);


-- ---------------------------------------------------------------------------
-- 20261126000014_user_settings.sql
-- ---------------------------------------------------------------------------
-- User settings: a saved default store, and a safe way for anyone (owner or
-- employee) to update their own name and default store. Everything else on
-- the profile stays owner-only.
alter table public.profiles
  add column if not exists default_store_id uuid references public.stores (id) on delete set null;

create or replace function public.update_my_settings(p_full_name text, p_default_store_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_default_store_id is not null and not public.can_access_store(p_default_store_id) then
    raise exception 'STORE_NOT_ACCESSIBLE' using errcode = '42501';
  end if;
  update public.profiles
     set full_name = trim(p_full_name),
         default_store_id = p_default_store_id
   where id = auth.uid();
end $$;

revoke all on function public.update_my_settings(text, uuid) from public, anon;
grant execute on function public.update_my_settings(text, uuid) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261127000015_sell_cart.sql
-- ---------------------------------------------------------------------------
-- Multi-item sales ("cart"): several variations sold in one checkout, all or
-- nothing. Each line is still its own row in sales (so stock, voids and
-- reports work as before), tied together by cart_id.
alter table public.sales add column if not exists cart_id uuid;
create index if not exists sales_cart_idx on public.sales (cart_id) where cart_id is not null;

-- p_lines: [{"item_id": uuid, "quantity": int}, ...] (max 50 lines).
-- One payment for the whole cart. For a split, the cash part is spread over
-- the lines in order: lines fully paid in cash are 'cash', at most one line is
-- 'split', the rest are 'credit' - so every row still adds up on its own.
create or replace function public.sell_cart(
  p_lines jsonb, p_payment_method text default 'cash', p_cash_cents integer default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_cart  uuid := gen_random_uuid();
  v_line  record;
  v_price integer;
  v_total bigint := 0;
  v_left  bigint;
  v_lt    integer;
  v_res   jsonb;
  v_out   jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'credit', 'split') then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;

  -- Lock every row first (in a fixed order, so two carts can't deadlock) and
  -- work out the total. sell_item re-checks access, stock and store per line.
  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select price_cents into v_price from public.items
     where id = v_line.item_id and business_id = public.current_business_id() for update;
    if not found then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_total := v_total + coalesce(v_line.qty, 0) * v_price;
  end loop;

  if p_payment_method = 'split' and (p_cash_cents is null or p_cash_cents <= 0 or p_cash_cents >= v_total) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  v_left := case p_payment_method when 'cash' then v_total when 'credit' then 0 else p_cash_cents end;

  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select price_cents into v_price from public.items where id = v_line.item_id;
    v_lt := coalesce(v_line.qty, 0) * v_price;
    if p_payment_method <> 'split' then
      v_res := public.sell_item(v_line.item_id, v_line.qty, p_payment_method, null);
    elsif v_left >= v_lt then
      v_res := public.sell_item(v_line.item_id, v_line.qty, 'cash', null);
      v_left := v_left - v_lt;
    elsif v_left > 0 then
      v_res := public.sell_item(v_line.item_id, v_line.qty, 'split', v_left::integer);
      v_left := 0;
    else
      v_res := public.sell_item(v_line.item_id, v_line.qty, 'credit', null);
    end if;
    update public.sales set cart_id = v_cart where id = (v_res->>'sale_id')::uuid;
    v_out := v_out || jsonb_build_array(v_res);
  end loop;

  return jsonb_build_object('cart_id', v_cart, 'total_cents', v_total, 'lines', v_out);
end $$;

revoke execute on function public.sell_cart(jsonb, text, integer) from public, anon;
grant execute on function public.sell_cart(jsonb, text, integer) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261128000016_other_payment_and_proof.sql
-- ---------------------------------------------------------------------------
-- 1) Payment method "other" with its name (e.g. Bit, PayBox, bank transfer).
-- 2) Optional proof-of-payment photo per sale, in a PRIVATE bucket.

alter table public.sales drop constraint if exists payment_adds_up;
-- Drop the old payment_method check whatever it is named.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.sales'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%payment_method%'
  loop
    execute format('alter table public.sales drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.sales add constraint sales_payment_method_check
  check (payment_method in ('cash', 'credit', 'split', 'other'));
alter table public.sales
  add column if not exists other_cents integer not null default 0 check (other_cents >= 0),
  add column if not exists payment_other text check (payment_other is null or length(trim(payment_other)) between 1 and 60),
  add column if not exists proof_path text check (proof_path is null or (length(proof_path) <= 300 and proof_path !~ '^data:'));
alter table public.sales add constraint payment_adds_up check (
  cash_cents + credit_cents + other_cents = total_cents
  and (payment_method <> 'cash'   or (credit_cents = 0 and other_cents = 0))
  and (payment_method <> 'credit' or (cash_cents = 0 and other_cents = 0))
  and (payment_method <> 'split'  or (cash_cents > 0 and credit_cents > 0 and other_cents = 0))
  and (payment_method <> 'other'  or (cash_cents = 0 and credit_cents = 0 and payment_other is not null))
);

-- Private bucket: receipts and transfer screenshots are personal data. Paths:
--   <business_id>/<store_id>/<uuid>.jpg ; read/write only for people with access to that store.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sale-proofs', 'sale-proofs', false, 4194304, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists sale_proofs_select on storage.objects;
drop policy if exists sale_proofs_insert on storage.objects;
drop policy if exists sale_proofs_update on storage.objects;
drop policy if exists sale_proofs_delete on storage.objects;
create policy sale_proofs_select on storage.objects for select to authenticated
  using (bucket_id = 'sale-proofs'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid));
create policy sale_proofs_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'sale-proofs'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid));
create policy sale_proofs_update on storage.objects for update to authenticated
  using (bucket_id = 'sale-proofs'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid));
create policy sale_proofs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sale-proofs'
    and (storage.foldername(name))[1] = public.current_business_id()::text
    and public.can_access_store(((storage.foldername(name))[2])::uuid));

-- sell_item gains the "other" name and the proof. The old 4-argument version
-- is dropped so calls can't be ambiguous (old callers still work: new args default).
drop function if exists public.sell_item(uuid, integer, text, integer);

create or replace function public.sell_item(
  p_item_id uuid, p_qty integer, p_payment_method text default 'cash', p_cash_cents integer default null,
  p_payment_other text default null, p_proof_path text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_item    public.items%rowtype;
  v_store   public.stores%rowtype;
  v_sale_id uuid;
  v_before  text;
  v_after   text;
  v_total   integer;
  v_cash    integer := 0;
  v_credit  integer := 0;
  v_other   integer := 0;
  v_name    text := nullif(trim(coalesce(p_payment_other, '')), '');
begin
  if v_uid is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_qty is null or p_qty <= 0 or p_qty > 10000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'credit', 'split', 'other')
     or (p_payment_method = 'other' and (v_name is null or length(v_name) > 60)) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found or v_item.business_id <> public.current_business_id() then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not (public.is_owner() or public.is_store_member(v_item.store_id)) then
    raise exception 'NOT_STORE_MEMBER' using errcode = '42501';
  end if;
  if v_item.archived then
    raise exception 'ITEM_ARCHIVED' using errcode = 'P0001';
  end if;
  -- A proof must live in this business's folder.
  if p_proof_path is not null and p_proof_path not like v_item.business_id::text || '/%' then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;

  select * into v_store from public.stores where id = v_item.store_id;
  if v_store.status = 'closed' then
    raise exception 'STORE_CLOSED' using errcode = 'P0001';
  end if;
  if v_item.quantity < p_qty then
    raise exception 'OUT_OF_STOCK'
      using errcode = 'P0001', detail = format('Requested %s, only %s left', p_qty, v_item.quantity);
  end if;

  v_total := p_qty * v_item.price_cents;
  if p_payment_method = 'cash' then
    v_cash := v_total;
  elsif p_payment_method = 'credit' then
    v_credit := v_total;
  elsif p_payment_method = 'other' then
    v_other := v_total;
  else
    if p_cash_cents is null or p_cash_cents <= 0 or p_cash_cents >= v_total then
      raise exception 'INVALID_PAYMENT' using errcode = '22023';
    end if;
    v_cash := p_cash_cents; v_credit := v_total - p_cash_cents;
  end if;

  v_before := public.stock_status(v_item.quantity, v_item.low_stock_threshold);

  insert into public.sales
    (business_id, store_id, item_id, sold_by, item_name, size, color, quantity, unit_price_cents, total_cents,
     payment_method, cash_cents, credit_cents, other_cents, payment_other, proof_path)
  values
    (v_item.business_id, v_item.store_id, v_item.id, v_uid, v_item.name, v_item.size, v_item.color, p_qty,
     v_item.price_cents, v_total, p_payment_method, v_cash, v_credit, v_other,
     case when p_payment_method = 'other' then v_name end, p_proof_path)
  returning id into v_sale_id;

  perform set_config('app.movement_reason', 'sale', true);
  perform set_config('app.movement_sale_id', v_sale_id::text, true);
  update public.items set quantity = quantity - p_qty where id = v_item.id;
  perform set_config('app.movement_reason', '', true);
  perform set_config('app.movement_sale_id', '', true);

  v_after := public.stock_status(v_item.quantity - p_qty, v_item.low_stock_threshold);

  return jsonb_build_object(
    'sale_id', v_sale_id, 'item_id', v_item.id, 'item_name', v_item.name, 'size', v_item.size, 'color', v_item.color,
    'quantity_sold', p_qty, 'total_cents', v_total, 'payment_method', p_payment_method,
    'cash_cents', v_cash, 'credit_cents', v_credit, 'other_cents', v_other,
    'payment_other', case when p_payment_method = 'other' then v_name end,
    'quantity_after', v_item.quantity - p_qty, 'status_before', v_before, 'status_after', v_after
  );
end $$;

revoke execute on function public.sell_item(uuid, integer, text, integer, text, text) from public, anon;
grant execute on function public.sell_item(uuid, integer, text, integer, text, text) to authenticated;

-- sell_cart: same, one payment (and one proof) for the whole cart.
drop function if exists public.sell_cart(jsonb, text, integer);

create or replace function public.sell_cart(
  p_lines jsonb, p_payment_method text default 'cash', p_cash_cents integer default null,
  p_payment_other text default null, p_proof_path text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_cart  uuid := gen_random_uuid();
  v_line  record;
  v_price integer;
  v_total bigint := 0;
  v_left  bigint;
  v_lt    integer;
  v_res   jsonb;
  v_out   jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if p_payment_method is null or p_payment_method not in ('cash', 'credit', 'split', 'other') then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;

  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select price_cents into v_price from public.items
     where id = v_line.item_id and business_id = public.current_business_id() for update;
    if not found then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_total := v_total + coalesce(v_line.qty, 0) * v_price;
  end loop;

  if p_payment_method = 'split' and (p_cash_cents is null or p_cash_cents <= 0 or p_cash_cents >= v_total) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  v_left := case p_payment_method when 'cash' then v_total when 'split' then p_cash_cents else 0 end;

  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select price_cents into v_price from public.items where id = v_line.item_id;
    v_lt := coalesce(v_line.qty, 0) * v_price;
    if p_payment_method <> 'split' then
      v_res := public.sell_item(v_line.item_id, v_line.qty, p_payment_method, null, p_payment_other, p_proof_path);
    elsif v_left >= v_lt then
      v_res := public.sell_item(v_line.item_id, v_line.qty, 'cash', null, null, p_proof_path);
      v_left := v_left - v_lt;
    elsif v_left > 0 then
      v_res := public.sell_item(v_line.item_id, v_line.qty, 'split', v_left::integer, null, p_proof_path);
      v_left := 0;
    else
      v_res := public.sell_item(v_line.item_id, v_line.qty, 'credit', null, null, p_proof_path);
    end if;
    update public.sales set cart_id = v_cart where id = (v_res->>'sale_id')::uuid;
    v_out := v_out || jsonb_build_array(v_res);
  end loop;

  return jsonb_build_object('cart_id', v_cart, 'total_cents', v_total, 'lines', v_out);
end $$;

revoke execute on function public.sell_cart(jsonb, text, integer, text, text) from public, anon;
grant execute on function public.sell_cart(jsonb, text, integer, text, text) to authenticated;

-- Add, replace or remove the proof after the sale. Anyone who can see the
-- sale's store may do it; a checkout's lines (same cart) share one proof.
create or replace function public.set_sale_proof(p_sale_id uuid, p_proof_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sale public.sales%rowtype;
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  select * into v_sale from public.sales where id = p_sale_id;
  if not found or v_sale.business_id <> public.current_business_id() or not public.can_access_store(v_sale.store_id) then
    raise exception 'SALE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_proof_path is not null and p_proof_path not like v_sale.business_id::text || '/%' then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  update public.sales set proof_path = p_proof_path
   where id = p_sale_id or (v_sale.cart_id is not null and cart_id = v_sale.cart_id);
end $$;

revoke execute on function public.set_sale_proof(uuid, text) from public, anon;
grant execute on function public.set_sale_proof(uuid, text) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261202000017_plans.sql
-- ---------------------------------------------------------------------------
-- Subscription plans: Base / Standard / Pro / Ultra. Every feature in every
-- plan; plans only differ in how many open stores and active employees a
-- business may have. Plans are set by the developers (dev hub or SQL), never
-- by the business owner.
--   base      1 store,  3 employees   ₪199/mo
--   standard  3 stores, 10 employees  ₪349/mo
--   pro       5 stores, 20 employees  ₪599/mo
--   ultra     unlimited               ₪999/mo

-- Add the column once; existing businesses start on the smallest plan that
-- already fits them, so nobody is blocked the moment this runs.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'businesses' and column_name = 'plan') then
    alter table public.businesses
      add column plan text not null default 'base' check (plan in ('base', 'standard', 'pro', 'ultra'));
    update public.businesses b set plan = (
      select case
        when x.s <= 1 and x.e <= 3  then 'base'
        when x.s <= 3 and x.e <= 10 then 'standard'
        when x.s <= 5 and x.e <= 20 then 'pro'
        else 'ultra' end
      from (select
              (select count(*) from public.stores st where st.business_id = b.id and st.status <> 'closed') as s,
              (select count(*) from public.profiles p where p.business_id = b.id and p.role = 'employee' and p.active) as e) x);
  end if;
end $$;

-- Limit per plan; null = unlimited.
create or replace function public.plan_limit(p_plan text, p_kind text)
returns integer language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'stores'    then case p_plan when 'base' then 1 when 'standard' then 3 when 'pro' then 5 else null end
    when 'employees' then case p_plan when 'base' then 3 when 'standard' then 10 when 'pro' then 20 else null end
  end
$$;
grant execute on function public.plan_limit(text, text) to authenticated;

-- Owners may rename their business, but the plan only changes from the
-- developers' side (service role / SQL editor), never from a signed-in user.
create or replace function private.businesses_plan_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.plan is distinct from old.plan and coalesce(auth.role(), '') = 'authenticated' then
    raise exception 'PLAN_CHANGE_NOT_ALLOWED' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists businesses_plan_guard on public.businesses;
create trigger businesses_plan_guard before update on public.businesses
  for each row execute function private.businesses_plan_guard();

-- Open stores (anything not closed) count toward the plan.
create or replace function private.stores_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_plan text;
  v_max  integer;
  v_n    integer;
begin
  if new.status = 'closed' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'closed' then return new; end if; -- was already counted
  select plan into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'stores');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.stores
   where business_id = new.business_id and status <> 'closed' and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_STORES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;
drop trigger if exists stores_plan_limit on public.stores;
create trigger stores_plan_limit before insert or update of status on public.stores
  for each row execute function private.stores_plan_limit();

-- Active employees count toward the plan (deactivated ones don't).
create or replace function private.profiles_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_plan text;
  v_max  integer;
  v_n    integer;
begin
  if new.role <> 'employee' or not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.role = 'employee' and old.active then return new; end if; -- already counted
  select plan into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'employees');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.profiles
   where business_id = new.business_id and role = 'employee' and active and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_EMPLOYEES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;
drop trigger if exists profiles_plan_limit on public.profiles;
create trigger profiles_plan_limit before insert or update of role, active on public.profiles
  for each row execute function private.profiles_plan_limit();


-- ---------------------------------------------------------------------------
-- 20261208000018_test_plan.sql
-- ---------------------------------------------------------------------------
-- Internal "test" plan: every feature, unlimited stores and staff, no charge,
-- for test accounts and for clients while we set up their business. Assigned
-- only by our team, always with an end date (plan_ends_at). After that date
-- the business keeps what it has but is held to Base limits until we assign
-- a paid plan.

alter table public.businesses add column if not exists plan_ends_at timestamptz;

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.businesses'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%plan%' and pg_get_constraintdef(oid) ilike '%base%'
  loop
    execute format('alter table public.businesses drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.businesses add constraint businesses_plan_check
  check (plan in ('base', 'standard', 'pro', 'ultra', 'test'));

-- The plan whose limits apply right now: an expired test plan counts as Base.
create or replace function public.effective_plan(p_plan text, p_ends_at timestamptz)
returns text language sql stable set search_path = ''
as $$
  select case when p_plan = 'test' and p_ends_at is not null and p_ends_at <= now() then 'base' else coalesce(p_plan, 'base') end
$$;
grant execute on function public.effective_plan(text, timestamptz) to authenticated;

-- Limits: test = unlimited (null), like ultra.
create or replace function public.plan_limit(p_plan text, p_kind text)
returns integer language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'stores'    then case p_plan when 'base' then 1 when 'standard' then 3 when 'pro' then 5 else null end
    when 'employees' then case p_plan when 'base' then 3 when 'standard' then 10 when 'pro' then 20 else null end
  end
$$;

-- Owners can't change the plan or its end date; only our team (server key / SQL editor).
create or replace function private.businesses_plan_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if (new.plan is distinct from old.plan or new.plan_ends_at is distinct from old.plan_ends_at)
     and coalesce(auth.role(), '') = 'authenticated' then
    raise exception 'PLAN_CHANGE_NOT_ALLOWED' using errcode = '42501';
  end if;
  return new;
end $$;

-- Limit triggers now use the effective plan.
create or replace function private.stores_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_plan text; v_max integer; v_n integer;
begin
  if new.status = 'closed' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'closed' then return new; end if;
  select public.effective_plan(plan, plan_ends_at) into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'stores');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.stores
   where business_id = new.business_id and status <> 'closed' and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_STORES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;

create or replace function private.profiles_plan_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_plan text; v_max integer; v_n integer;
begin
  if new.role <> 'employee' or not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.role = 'employee' and old.active then return new; end if;
  select public.effective_plan(plan, plan_ends_at) into v_plan from public.businesses where id = new.business_id;
  v_max := public.plan_limit(coalesce(v_plan, 'base'), 'employees');
  if v_max is null then return new; end if;
  select count(*) into v_n from public.profiles
   where business_id = new.business_id and role = 'employee' and active and id <> new.id;
  if v_n >= v_max then
    raise exception 'PLAN_LIMIT_EMPLOYEES' using errcode = 'P0001', detail = format('%s of %s', v_n, v_max);
  end if;
  return new;
end $$;


-- ---------------------------------------------------------------------------
-- 20261209000019_payments.sql
-- ---------------------------------------------------------------------------
-- Card terminals (Nayax first; Tranzila, Grow/Bit next; a Simulator for testing).
--
-- Two ways a card payment becomes a sale:
--   1. Binventory first: staff pick items, create a payment_request for a
--      terminal; when the provider reports the payment approved, the sale is
--      recorded automatically (complete_payment_request).
--   2. Terminal first: a payment charged directly on a terminal arrives as an
--      "unmatched" payment_event; staff assign items to it (assign_payment_event)
--      or dismiss it.
-- Refunds void the sales they belong to and return the stock.
--
-- Provider messages are written by the server with the service-role key only.

create table if not exists public.payment_connections (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses (id) on delete cascade,
  provider       text not null check (provider in ('simulator', 'nayax', 'tranzila', 'grow')),
  status         text not null default 'active' check (status in ('active', 'disabled')),
  -- Non-secret provider settings (account ids, merchant numbers...).
  settings       jsonb not null default '{}'::jsonb,
  -- Shared secret used to verify messages from the provider.
  webhook_secret text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  created_at     timestamptz not null default now(),
  unique (business_id, provider)
);

create table if not exists public.payment_terminals (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  connection_id uuid not null references public.payment_connections (id) on delete cascade,
  store_id      uuid references public.stores (id) on delete set null,
  name          text not null check (length(trim(name)) between 1 and 100),
  -- The provider's id for the device (serial / terminal number).
  external_id   text not null check (length(external_id) between 1 and 200),
  active        boolean not null default true,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now(),
  unique (connection_id, external_id)
);
create index if not exists payment_terminals_store_idx on public.payment_terminals (store_id);

create table if not exists public.payment_requests (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  store_id      uuid not null references public.stores (id) on delete cascade,
  terminal_id   uuid not null references public.payment_terminals (id) on delete cascade,
  requested_by  uuid not null references public.profiles (id) on delete cascade,
  -- [{"item_id": uuid, "quantity": int}, ...]
  lines         jsonb not null,
  amount_cents  integer not null check (amount_cents >= 0),
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'declined', 'cancelled', 'expired', 'failed')),
  cart_id       uuid,
  error         text,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz
);
create index if not exists payment_requests_terminal_idx on public.payment_requests (terminal_id, created_at desc);

create table if not exists public.payment_events (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses (id) on delete cascade,
  connection_id      uuid not null references public.payment_connections (id) on delete cascade,
  terminal_id        uuid references public.payment_terminals (id) on delete set null,
  store_id           uuid references public.stores (id) on delete set null,
  provider           text not null,
  kind               text not null check (kind in ('payment', 'refund')),
  -- The provider's transaction id: the same message twice is stored once.
  external_id        text not null check (length(external_id) between 1 and 200),
  original_event_id  uuid references public.payment_events (id) on delete set null, -- refunds
  amount_cents       integer not null check (amount_cents >= 0),
  currency           text not null default 'ILS',
  card_brand         text,
  card_last4         text check (card_last4 is null or card_last4 ~ '^[0-9]{4}$'),
  occurred_at        timestamptz not null default now(),
  request_id         uuid references public.payment_requests (id) on delete set null,
  cart_id            uuid,
  status             text not null default 'unmatched'
                     check (status in ('unmatched', 'matched', 'dismissed', 'refunded')),
  note               text,
  handled_by         uuid references public.profiles (id) on delete set null,
  raw                jsonb,
  created_at         timestamptz not null default now(),
  unique (connection_id, kind, external_id)
);
create index if not exists payment_events_business_idx on public.payment_events (business_id, status, occurred_at desc);

-- ------------------------------------------------------------------ RLS ---
alter table public.payment_connections enable row level security;
alter table public.payment_terminals   enable row level security;
alter table public.payment_requests    enable row level security;
alter table public.payment_events      enable row level security;

drop policy if exists payment_connections_owner on public.payment_connections;
create policy payment_connections_owner on public.payment_connections for all to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id() and public.is_owner());

drop policy if exists payment_terminals_select on public.payment_terminals;
create policy payment_terminals_select on public.payment_terminals for select to authenticated
  using (business_id = public.current_business_id()
         and (public.is_owner() or (store_id is not null and public.can_access_store(store_id))));
drop policy if exists payment_terminals_owner_write on public.payment_terminals;
create policy payment_terminals_owner_write on public.payment_terminals for all to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id() and public.is_owner()
              and (store_id is null or public.can_access_store(store_id)));

drop policy if exists payment_requests_select on public.payment_requests;
create policy payment_requests_select on public.payment_requests for select to authenticated
  using (business_id = public.current_business_id() and public.can_access_store(store_id));

drop policy if exists payment_events_select on public.payment_events;
create policy payment_events_select on public.payment_events for select to authenticated
  using (business_id = public.current_business_id()
         and (public.is_owner() or (store_id is not null and public.can_access_store(store_id))));

revoke insert, update, delete on public.payment_requests, public.payment_events from anon, authenticated;

-- Live updates (waiting screen, unmatched inbox).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.payment_requests, public.payment_events;
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ------------------------------------------------------------ functions ---

-- Run the rest of this transaction as a given user, so sell_cart / void
-- rules (access checks, sold_by, voided_by) apply exactly as for that user.
create or replace function private.act_as(p_user uuid)
returns void language plpgsql set search_path = ''
as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

-- Staff: ask a terminal to charge for these items. One open request per terminal.
create or replace function public.create_payment_request(p_terminal_id uuid, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_term  public.payment_terminals%rowtype;
  v_line  record;
  v_item  public.items%rowtype;
  v_total bigint := 0;
  v_id    uuid;
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  select * into v_term from public.payment_terminals where id = p_terminal_id;
  if not found or v_term.business_id <> public.current_business_id() or not v_term.active or v_term.store_id is null
     or not public.can_access_store(v_term.store_id) then
    raise exception 'TERMINAL_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::integer)::integer as qty
    from jsonb_array_elements(p_lines) e group by 1
  loop
    select * into v_item from public.items where id = v_line.item_id;
    if not found or v_item.business_id <> v_term.business_id or v_item.archived or v_item.store_id <> v_term.store_id then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_line.qty is null or v_line.qty <= 0 then raise exception 'INVALID_QUANTITY' using errcode = '22023'; end if;
    if v_item.quantity < v_line.qty then
      raise exception 'OUT_OF_STOCK' using errcode = 'P0001', detail = format('Requested %s, only %s left', v_line.qty, v_item.quantity);
    end if;
    v_total := v_total + v_line.qty * v_item.price_cents;
  end loop;

  -- Old open requests on this terminal lapse; a fresh one blocks a second sale.
  update public.payment_requests set status = 'expired', decided_at = now()
   where terminal_id = p_terminal_id and status = 'pending' and created_at < now() - interval '5 minutes';
  if exists (select 1 from public.payment_requests where terminal_id = p_terminal_id and status = 'pending') then
    raise exception 'TERMINAL_BUSY' using errcode = 'P0001';
  end if;

  insert into public.payment_requests (business_id, store_id, terminal_id, requested_by, lines, amount_cents)
  values (v_term.business_id, v_term.store_id, p_terminal_id, auth.uid(), p_lines, v_total)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'amount_cents', v_total);
end $$;
revoke execute on function public.create_payment_request(uuid, jsonb) from public, anon;
grant execute on function public.create_payment_request(uuid, jsonb) to authenticated;

create or replace function public.cancel_payment_request(p_request_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.payment_requests set status = 'cancelled', decided_at = now()
   where id = p_request_id and status = 'pending'
     and business_id = public.current_business_id()
     and (requested_by = auth.uid() or public.is_owner());
end $$;
revoke execute on function public.cancel_payment_request(uuid) from public, anon;
grant execute on function public.cancel_payment_request(uuid) to authenticated;

-- Server (provider message): an approved payment for a request -> record the sale
-- as the person who asked for it. If the sale can't be recorded (e.g. stock ran
-- out meanwhile) the payment stays as an unmatched payment for staff to sort out.
create or replace function public.complete_payment_request(p_request_id uuid, p_event_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.payment_requests%rowtype;
  v_ev  public.payment_events%rowtype;
  v_res jsonb;
begin
  select * into v_ev from public.payment_events where id = p_event_id for update;
  select * into v_req from public.payment_requests where id = p_request_id for update;
  if not found or v_ev.id is null or v_req.business_id <> v_ev.business_id then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_ev.status <> 'unmatched' then
    return jsonb_build_object('status', 'already_handled');
  end if;
  if v_req.status <> 'pending' then
    update public.payment_events set request_id = p_request_id,
      note = format('Paid after the request was %s — assign it to items or refund it.', v_req.status)
     where id = p_event_id;
    return jsonb_build_object('status', 'late');
  end if;
  begin
    perform private.act_as(v_req.requested_by);
    v_res := public.sell_cart(v_req.lines, 'credit', null, null, null);
    update public.payment_requests set status = 'approved', decided_at = now(), cart_id = (v_res->>'cart_id')::uuid
     where id = p_request_id;
    update public.payment_events set status = 'matched', request_id = p_request_id, cart_id = (v_res->>'cart_id')::uuid,
      handled_by = v_req.requested_by,
      note = case when v_ev.amount_cents <> v_req.amount_cents
                  then format('Charged %s, items total %s.', v_ev.amount_cents, v_req.amount_cents) end
     where id = p_event_id;
    return jsonb_build_object('status', 'matched', 'cart_id', v_res->>'cart_id');
  exception when others then
    update public.payment_requests set status = 'failed', decided_at = now(), error = sqlerrm where id = p_request_id;
    update public.payment_events set request_id = p_request_id,
      note = 'Paid, but the sale could not be recorded (' || sqlerrm || '). Assign it to items or refund it.'
     where id = p_event_id;
    return jsonb_build_object('status', 'failed', 'error', sqlerrm);
  end;
end $$;

-- Server (provider message): a declined payment closes the request.
create or replace function public.decline_payment_request(p_request_id uuid, p_reason text)
returns void language sql security definer set search_path = ''
as $$
  update public.payment_requests set status = 'declined', decided_at = now(), error = left(p_reason, 300)
   where id = p_request_id and status = 'pending';
$$;

-- Server (provider message): a refund voids the original sale(s) when it
-- covers the whole payment; partial refunds are left for staff.
create or replace function public.apply_payment_refund(p_refund_event_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_ref   public.payment_events%rowtype;
  v_orig  public.payment_events%rowtype;
  v_owner uuid;
  v_sale  record;
begin
  select * into v_ref from public.payment_events where id = p_refund_event_id for update;
  if not found or v_ref.kind <> 'refund' or v_ref.status <> 'unmatched' then return jsonb_build_object('status', 'skipped'); end if;
  select * into v_orig from public.payment_events where id = v_ref.original_event_id for update;
  if not found then
    update public.payment_events set note = 'Refund for a payment Binventory never received.' where id = p_refund_event_id;
    return jsonb_build_object('status', 'unknown_original');
  end if;
  if v_ref.amount_cents <> v_orig.amount_cents then
    update public.payment_events set note = 'Partial refund — adjust the sale by hand if needed.' where id = p_refund_event_id;
    return jsonb_build_object('status', 'partial');
  end if;
  if v_orig.status = 'matched' and v_orig.cart_id is not null then
    select id into v_owner from public.profiles where business_id = v_orig.business_id and role = 'owner' limit 1;
    perform private.act_as(v_owner);
    for v_sale in select id from public.sales where cart_id = v_orig.cart_id and voided_at is null loop
      perform private.do_void_sale(v_sale.id);
    end loop;
  end if;
  update public.payment_events set status = 'refunded' where id = v_orig.id;
  update public.payment_events set status = 'matched', cart_id = v_orig.cart_id,
    note = case when v_orig.status = 'matched' then 'Sale voided and stock returned.' else 'Refund of a payment that had no sale.' end
   where id = p_refund_event_id;
  return jsonb_build_object('status', 'applied');
end $$;

revoke execute on function public.complete_payment_request(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.decline_payment_request(uuid, text) from public, anon, authenticated;
revoke execute on function public.apply_payment_refund(uuid) from public, anon, authenticated;
grant execute on function public.complete_payment_request(uuid, uuid) to service_role;
grant execute on function public.decline_payment_request(uuid, text) to service_role;
grant execute on function public.apply_payment_refund(uuid) to service_role;
revoke execute on function private.act_as(uuid) from public, anon, authenticated;

-- Staff: turn an unmatched payment into a sale of these items.
create or replace function public.assign_payment_event(p_event_id uuid, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_ev  public.payment_events%rowtype;
  v_res jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  select * into v_ev from public.payment_events where id = p_event_id for update;
  if not found or v_ev.business_id <> public.current_business_id() or v_ev.kind <> 'payment'
     or not (public.is_owner() or (v_ev.store_id is not null and public.can_access_store(v_ev.store_id))) then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_ev.status <> 'unmatched' then raise exception 'PAYMENT_ALREADY_HANDLED' using errcode = 'P0001'; end if;
  v_res := public.sell_cart(p_lines, 'credit', null, null, null);
  update public.payment_events set status = 'matched', cart_id = (v_res->>'cart_id')::uuid, handled_by = auth.uid(),
    note = case when (v_res->>'total_cents')::bigint <> v_ev.amount_cents
                then format('Charged %s, items total %s.', v_ev.amount_cents, v_res->>'total_cents') else v_ev.note end
   where id = p_event_id;
  return v_res;
end $$;
revoke execute on function public.assign_payment_event(uuid, jsonb) from public, anon;
grant execute on function public.assign_payment_event(uuid, jsonb) to authenticated;

create or replace function public.dismiss_payment_event(p_event_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_ev public.payment_events%rowtype;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED' using errcode = '42501'; end if;
  select * into v_ev from public.payment_events where id = p_event_id for update;
  if not found or v_ev.business_id <> public.current_business_id()
     or not (public.is_owner() or (v_ev.store_id is not null and public.can_access_store(v_ev.store_id))) then
    raise exception 'PAYMENT_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_ev.status <> 'unmatched' then raise exception 'PAYMENT_ALREADY_HANDLED' using errcode = 'P0001'; end if;
  update public.payment_events set status = 'dismissed', handled_by = auth.uid(), note = left(coalesce(nullif(trim(p_reason), ''), note), 300)
   where id = p_event_id;
end $$;
revoke execute on function public.dismiss_payment_event(uuid, text) from public, anon;
grant execute on function public.dismiss_payment_event(uuid, text) to authenticated;
