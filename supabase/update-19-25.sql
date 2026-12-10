-- =============================================================================
-- Binventory: update the PRODUCTION database from migration 18 to 25.
-- Run once in the Supabase SQL editor of the production project.
-- Safe to run again.
--   19 card payments · 20 receipts · 21 barcodes · 22 employee invites
--   23 end-of-day closing · 24 card report import · 25 sale changes and refunds
-- =============================================================================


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


-- ---------------------------------------------------------------------------
-- 20261210000020_receipts.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Receipts: one receipt per sale (or per cart), issued through Morning (Green
-- Invoice) or as a built-in sales slip. Issuing happens on the server with the
-- service role, so the provider key never reaches a browser.
-- =============================================================================

-- Settings per business. No client access at all (no policies): the server
-- reads and writes it after checking the caller is the owner.
create table if not exists public.receipt_settings (
  business_id      uuid primary key references public.businesses (id) on delete cascade,
  provider         text not null default 'none' check (provider in ('none', 'builtin', 'morning')),
  auto_issue       boolean not null default true,
  -- Morning document type: 320 = tax invoice-receipt (licensed dealer), 400 = receipt (exempt dealer).
  doc_type         integer not null default 320 check (doc_type in (320, 400)),
  lang             text not null default 'he' check (lang in ('he', 'en')),
  morning_sandbox  boolean not null default false,
  morning_key_id   text check (morning_key_id is null or length(morning_key_id) <= 200),
  morning_secret   text check (morning_secret is null or length(morning_secret) <= 400),
  -- Shown on built-in slips: legal name, tax id, address, phone, footer.
  details          jsonb not null default '{}'::jsonb,
  next_number      integer not null default 1 check (next_number > 0),
  updated_at       timestamptz not null default now()
);
alter table public.receipt_settings enable row level security;
revoke all on public.receipt_settings from anon, authenticated;

create table if not exists public.receipts (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses (id) on delete cascade,
  store_id      uuid references public.stores (id) on delete set null,
  -- The cart id for cart sales, otherwise the sale id.
  sale_ref      uuid not null,
  provider      text not null check (provider in ('builtin', 'morning')),
  status        text not null default 'pending' check (status in ('pending', 'issued', 'failed')),
  number        text,
  url           text,
  external_id   text,
  error         text,
  total_cents   integer not null default 0,
  customer      jsonb,
  -- Opens the built-in slip without signing in (unguessable).
  public_token  text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  issued_by     uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (business_id, sale_ref)
);
create index if not exists receipts_business_created_idx on public.receipts (business_id, created_at desc);

alter table public.receipts enable row level security;
drop policy if exists receipts_select on public.receipts;
create policy receipts_select on public.receipts for select to authenticated
  using (business_id = public.current_business_id()
         and (public.is_owner() or store_id is null or public.can_access_store(store_id)));
revoke insert, update, delete on public.receipts from anon, authenticated;

-- Built-in slip numbers: 1, 2, 3… per business, never reused.
create or replace function public.take_receipt_number(p_business_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v integer;
begin
  insert into public.receipt_settings (business_id) values (p_business_id) on conflict do nothing;
  update public.receipt_settings set next_number = next_number + 1
   where business_id = p_business_id returning next_number - 1 into v;
  return v;
end $$;
revoke execute on function public.take_receipt_number(uuid) from public, anon, authenticated;
grant execute on function public.take_receipt_number(uuid) to service_role;

do $$ begin
  alter publication supabase_realtime add table public.receipts;
exception when duplicate_object then null; when undefined_object then null; end $$;


-- ---------------------------------------------------------------------------
-- 20261210000021_barcodes.sql
-- ---------------------------------------------------------------------------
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


-- ---------------------------------------------------------------------------
-- 20261210000022_employee_invites.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Employee invites: the owner shares a link (or QR code); a new employee opens
-- it, enters a name, email and password, and lands in the right stores.
-- Accepting runs on the server with the service role; the link token is the
-- only secret.
-- =============================================================================

create table if not exists public.employee_invites (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses (id) on delete cascade,
  token              text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  store_ids          uuid[] not null default '{}',
  hourly_rate_cents  integer not null default 0 check (hourly_rate_cents >= 0 and hourly_rate_cents <= 100000),
  max_uses           integer not null default 10 check (max_uses between 1 and 100),
  uses               integer not null default 0 check (uses >= 0),
  expires_at         timestamptz not null default now() + interval '14 days',
  revoked_at         timestamptz,
  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now()
);
create index if not exists employee_invites_business_idx on public.employee_invites (business_id, created_at desc);

alter table public.employee_invites enable row level security;

drop policy if exists employee_invites_owner_select on public.employee_invites;
create policy employee_invites_owner_select on public.employee_invites for select to authenticated
  using (business_id = public.current_business_id() and public.is_owner());

drop policy if exists employee_invites_owner_insert on public.employee_invites;
create policy employee_invites_owner_insert on public.employee_invites for insert to authenticated
  with check (business_id = public.current_business_id() and public.is_owner()
              and uses = 0 and revoked_at is null
              -- Every store must belong to this business.
              and not exists (select 1 from unnest(store_ids) s
                              where not exists (select 1 from public.stores st where st.id = s and st.business_id = employee_invites.business_id)));

drop policy if exists employee_invites_owner_update on public.employee_invites;
create policy employee_invites_owner_update on public.employee_invites for update to authenticated
  using (business_id = public.current_business_id() and public.is_owner())
  with check (business_id = public.current_business_id() and public.is_owner());

-- Owners may only revoke (or extend) an invite, not change its use count.
revoke update on public.employee_invites from authenticated;
grant update (revoked_at, expires_at) on public.employee_invites to authenticated;
revoke delete on public.employee_invites from anon, authenticated;


-- ---------------------------------------------------------------------------
-- 20261210000023_day_closing.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- End-of-day closing (Z report): per store and day, the sales totals by
-- payment, cash expected vs counted, and card terminal totals. Totals are
-- computed in the database from the sales themselves, never sent by the app.
-- "Day" follows the business time zone.
-- =============================================================================

create table if not exists public.store_closings (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null references public.businesses (id) on delete cascade,
  store_id             uuid not null references public.stores (id) on delete cascade,
  day                  date not null,
  sales_count          integer not null default 0,
  units                integer not null default 0,
  total_cents          integer not null default 0,
  cash_cents           integer not null default 0,
  credit_cents         integer not null default 0,
  other_cents          integer not null default 0,
  voided_count         integer not null default 0,
  terminal_cents       integer not null default 0,
  opening_cash_cents   integer not null default 0 check (opening_cash_cents >= 0),
  counted_cash_cents   integer not null check (counted_cash_cents >= 0),
  difference_cents     integer not null default 0,
  notes                text check (notes is null or length(notes) <= 1000),
  closed_by            uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (store_id, day)
);
create index if not exists store_closings_business_day_idx on public.store_closings (business_id, day desc);

alter table public.store_closings enable row level security;
drop policy if exists store_closings_select on public.store_closings;
create policy store_closings_select on public.store_closings for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.can_access_store(store_id)));
revoke insert, update, delete on public.store_closings from anon, authenticated;

-- Totals for one store and day (preview before closing, and what is saved).
create or replace function public.store_day_summary(p_store_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_store public.stores%rowtype;
  v_tz    text;
  v_from  timestamptz;
  v_to    timestamptz;
  v       jsonb;
  v_people jsonb;
  v_term  bigint;
begin
  select * into v_store from public.stores where id = p_store_id;
  if not found or v_store.business_id <> public.current_business_id()
     or not (public.is_owner() or public.can_access_store(p_store_id)) then
    raise exception 'STORE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select timezone into v_tz from public.businesses where id = v_store.business_id;
  v_from := (p_day::timestamp) at time zone coalesce(v_tz, 'Asia/Jerusalem');
  v_to   := ((p_day + 1)::timestamp) at time zone coalesce(v_tz, 'Asia/Jerusalem');

  select jsonb_build_object(
    'sales_count', count(distinct coalesce(cart_id, id)) filter (where voided_at is null),
    'units',       coalesce(sum(quantity) filter (where voided_at is null), 0),
    'total_cents', coalesce(sum(total_cents) filter (where voided_at is null), 0),
    'cash_cents',  coalesce(sum(cash_cents) filter (where voided_at is null), 0),
    'credit_cents', coalesce(sum(credit_cents) filter (where voided_at is null), 0),
    'other_cents', coalesce(sum(other_cents) filter (where voided_at is null), 0),
    'voided_count', count(*) filter (where voided_at is not null)
  ) into v
  from public.sales where store_id = p_store_id and created_at >= v_from and created_at < v_to;

  select coalesce(jsonb_agg(jsonb_build_object('profile_id', sold_by, 'name', p.full_name, 'total_cents', t, 'count', c) order by t desc), '[]'::jsonb)
    into v_people
  from (select sold_by, sum(total_cents) t, count(distinct coalesce(cart_id, id)) c
          from public.sales where store_id = p_store_id and created_at >= v_from and created_at < v_to and voided_at is null
         group by sold_by) s
  left join public.profiles p on p.id = s.sold_by;

  -- Card terminal payments (migration 19), when that feature is installed.
  begin
    execute 'select coalesce(sum(amount_cents), 0) from public.payment_events
              where store_id = $1 and kind = ''payment'' and status in (''matched'', ''unmatched'')
                and occurred_at >= $2 and occurred_at < $3'
      into v_term using p_store_id, v_from, v_to;
  exception when undefined_table then v_term := 0;
  end;

  return v || jsonb_build_object('people', v_people, 'terminal_cents', v_term, 'day', p_day, 'store_id', p_store_id);
end $$;
revoke execute on function public.store_day_summary(uuid, date) from public, anon;
grant execute on function public.store_day_summary(uuid, date) to authenticated;

-- Save (or redo) the closing. Employees may close today and yesterday; owners any day.
create or replace function public.close_store_day(
  p_store_id uuid, p_day date, p_opening_cents integer, p_counted_cents integer, p_notes text default null)
returns public.store_closings language plpgsql security definer set search_path = '' as $$
declare
  v_sum  jsonb := public.store_day_summary(p_store_id, p_day);
  v_tz   text;
  v_row  public.store_closings;
begin
  if p_opening_cents is null or p_opening_cents < 0 or p_counted_cents is null or p_counted_cents < 0
     or p_opening_cents > 100000000 or p_counted_cents > 100000000 then
    raise exception 'INVALID_AMOUNT' using errcode = '22023';
  end if;
  select timezone into v_tz from public.businesses where id = public.current_business_id();
  if not public.is_owner() and (p_day > (now() at time zone coalesce(v_tz, 'Asia/Jerusalem'))::date
                                or p_day < (now() at time zone coalesce(v_tz, 'Asia/Jerusalem'))::date - 1) then
    raise exception 'CLOSING_DAY_NOT_ALLOWED' using errcode = '42501';
  end if;

  insert into public.store_closings as c (
    business_id, store_id, day, sales_count, units, total_cents, cash_cents, credit_cents, other_cents, voided_count,
    terminal_cents, opening_cash_cents, counted_cash_cents, difference_cents, notes, closed_by, updated_at)
  values (
    public.current_business_id(), p_store_id, p_day,
    (v_sum->>'sales_count')::int, (v_sum->>'units')::int, (v_sum->>'total_cents')::int,
    (v_sum->>'cash_cents')::int, (v_sum->>'credit_cents')::int, (v_sum->>'other_cents')::int,
    (v_sum->>'voided_count')::int, (v_sum->>'terminal_cents')::int,
    p_opening_cents, p_counted_cents, p_counted_cents - (p_opening_cents + (v_sum->>'cash_cents')::int),
    nullif(trim(coalesce(p_notes, '')), ''), auth.uid(), now())
  on conflict (store_id, day) do update set
    sales_count = excluded.sales_count, units = excluded.units, total_cents = excluded.total_cents,
    cash_cents = excluded.cash_cents, credit_cents = excluded.credit_cents, other_cents = excluded.other_cents,
    voided_count = excluded.voided_count, terminal_cents = excluded.terminal_cents,
    opening_cash_cents = excluded.opening_cash_cents, counted_cash_cents = excluded.counted_cash_cents,
    difference_cents = excluded.difference_cents, notes = excluded.notes, closed_by = excluded.closed_by, updated_at = now()
  returning * into v_row;
  return v_row;
end $$;
revoke execute on function public.close_store_day(uuid, date, integer, integer, text) from public, anon;
grant execute on function public.close_store_day(uuid, date, integer, integer, text) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.store_closings;
exception when duplicate_object then null; when undefined_object then null; end $$;


-- ---------------------------------------------------------------------------
-- 20261210000024_card_report_import.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- Card report import: the owner uploads the day's transactions exported from
-- any card provider's portal. Each payment is matched to a card sale in the
-- same store with the same amount close in time; the rest wait in the
-- Unmatched payments inbox. Works with any terminal, no provider API needed.
-- =============================================================================

-- A pseudo-provider for imported reports.
alter table public.payment_connections drop constraint if exists payment_connections_provider_check;
alter table public.payment_connections add constraint payment_connections_provider_check
  check (provider in ('simulator', 'nayax', 'tranzila', 'grow', 'import'));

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

    -- The closest card sale (or cart) with exactly this card amount, not yet linked to a payment.
    select g.ref into v_ref from (
      select coalesce(s.cart_id, s.id) as ref, sum(s.credit_cents) as credit, min(s.created_at) as at
        from public.sales s
       where s.store_id = p_store_id and s.voided_at is null and s.credit_cents > 0
         and s.created_at between v_at - make_interval(mins => p_window_minutes) and v_at + make_interval(mins => p_window_minutes)
       group by coalesce(s.cart_id, s.id)
    ) g
    where g.credit = v_amount
      and not exists (select 1 from public.payment_events e where e.business_id = v_biz and e.cart_id = g.ref and e.kind = 'payment')
    order by abs(extract(epoch from g.at - v_at))
    limit 1;

    if v_ref is not null then
      update public.payment_events set status = 'matched', cart_id = v_ref, note = 'Matched by report import.', handled_by = auth.uid()
       where id = v_event;
      v_matched := v_matched + 1;
    end if;
    v_event := null; v_ref := null;
  end loop;

  -- Card sales in the report's time span that no payment covers (worth a look).
  select count(*) into v_open from (
    select coalesce(s.cart_id, s.id) as ref
      from public.sales s
     where s.store_id = p_store_id and s.voided_at is null and s.credit_cents > 0
       and v_from is not null
       and s.created_at between v_from - make_interval(mins => p_window_minutes) and v_to + make_interval(mins => p_window_minutes)
     group by 1
  ) g where not exists (select 1 from public.payment_events e where e.business_id = v_biz and e.cart_id = g.ref and e.kind = 'payment');

  return jsonb_build_object('imported', v_imported, 'duplicates', v_dupes, 'matched', v_matched,
    'unmatched', v_imported - v_matched, 'skipped', v_skipped, 'card_sales_without_payment', v_open);
end $$;
revoke execute on function public.import_card_transactions(uuid, jsonb, integer) from public, anon;
grant execute on function public.import_card_transactions(uuid, jsonb, integer) to authenticated;


-- ---------------------------------------------------------------------------
-- 20261210000025_sale_edits_refunds.sql
-- ---------------------------------------------------------------------------
-- Change the items on a finished sale (exchange), and refunds.
--
-- Edit: the sale's current lines are voided (stock goes back) and the new
-- lines are written on the same sale (same cart_id / sale ref, same date and
-- seller). The customer's earlier payment carries over; a higher total adds
-- the difference in the chosen method, a lower one gives it back. Anyone can
-- edit to the same or a higher total; employees need the owner's approval for
-- a lower total. Every edit is logged in sale_edits.
--
-- Refund: return some or all units of a sale's lines. Stock goes back, the
-- money is logged in sale_refunds. The sale itself stays as it was, so the
-- Sales page shows refunds as their own total. Anyone with access to the store
-- can refund.

-- Stock movement reason for refunds.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.inventory_movements'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%reason%'
  loop
    execute format('alter table public.inventory_movements drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.inventory_movements add constraint inventory_movements_reason_check
  check (reason in ('initial', 'restock', 'edit', 'sale', 'void', 'refund'));

-- A line paid with any mix of cash, card and other is 'split' (an edit can mix them).
alter table public.sales drop constraint if exists payment_adds_up;
alter table public.sales add constraint payment_adds_up check (
  cash_cents + credit_cents + other_cents = total_cents
  and (payment_method <> 'cash'   or (credit_cents = 0 and other_cents = 0))
  and (payment_method <> 'credit' or (cash_cents = 0 and other_cents = 0))
  and (payment_method <> 'split'  or ((cash_cents > 0)::int + (credit_cents > 0)::int + (other_cents > 0)::int >= 2))
  and (payment_method <> 'other'  or (cash_cents = 0 and credit_cents = 0 and payment_other is not null))
  and (other_cents = 0 or payment_other is not null)
);

alter table public.sales
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid references public.profiles (id) on delete set null,
  add column if not exists refunded_qty integer not null default 0;
alter table public.sales drop constraint if exists refunded_qty_valid;
alter table public.sales add constraint refunded_qty_valid check (refunded_qty >= 0 and refunded_qty <= quantity);

-- ---------------------------------------------------------------------------
-- Logs
-- ---------------------------------------------------------------------------
create table if not exists public.sale_edits (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid not null references public.businesses (id) on delete cascade,
  store_id         uuid not null references public.stores (id) on delete cascade,
  sale_ref         uuid not null,
  sale_created_at  timestamptz not null,
  old_total_cents  integer not null,
  new_total_cents  integer not null,
  -- Money taken (+) or given back (-) at the time of the edit, by method.
  diff_cash_cents   integer not null default 0,
  diff_credit_cents integer not null default 0,
  diff_other_cents  integer not null default 0,
  payment_other    text,
  old_lines        jsonb not null,
  new_lines        jsonb not null,
  edited_by        uuid references public.profiles (id) on delete set null,
  requested_by     uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now()
);
create index if not exists sale_edits_store_created_idx on public.sale_edits (store_id, created_at desc);
create index if not exists sale_edits_ref_idx on public.sale_edits (sale_ref);

create table if not exists public.sale_refunds (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses (id) on delete cascade,
  store_id       uuid not null references public.stores (id) on delete cascade,
  sale_id        uuid not null references public.sales (id) on delete cascade,
  sale_ref       uuid not null,
  item_id        uuid not null,
  item_name      text not null,
  size           text,
  color          text,
  quantity       integer not null check (quantity > 0),
  amount_cents   integer not null check (amount_cents >= 0),
  method         text not null check (method in ('cash', 'credit', 'other')),
  payment_other  text check (payment_other is null or length(trim(payment_other)) between 1 and 60),
  reason         text check (reason is null or length(reason) <= 500),
  refunded_by    uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists sale_refunds_store_created_idx on public.sale_refunds (store_id, created_at desc);
create index if not exists sale_refunds_ref_idx on public.sale_refunds (sale_ref);

alter table public.sale_edits enable row level security;
alter table public.sale_refunds enable row level security;
drop policy if exists sale_edits_select on public.sale_edits;
create policy sale_edits_select on public.sale_edits for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.can_access_store(store_id)));
drop policy if exists sale_refunds_select on public.sale_refunds;
create policy sale_refunds_select on public.sale_refunds for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.can_access_store(store_id)));
revoke insert, update, delete on public.sale_edits, public.sale_refunds from anon, authenticated;

-- Approval requests can carry a sale edit.
alter table public.approval_requests drop constraint if exists approval_requests_kind_check;
alter table public.approval_requests add constraint approval_requests_kind_check
  check (kind in ('archive_item', 'void_sale', 'edit_item', 'exchange_sale'));
alter table public.approval_requests drop constraint if exists target_matches_kind;
alter table public.approval_requests add constraint target_matches_kind check (
  (kind = 'archive_item' and item_id is not null and sale_id is null and changes is null)
  or (kind = 'edit_item' and item_id is not null and sale_id is null
      and changes is not null and jsonb_typeof(changes) = 'object')
  or (kind = 'void_sale' and sale_id is not null and changes is null)
  or (kind = 'exchange_sale' and sale_id is not null and changes is not null and jsonb_typeof(changes) = 'object')
);
create unique index if not exists approval_one_pending_exchange
  on public.approval_requests (sale_id) where status = 'pending' and kind = 'exchange_sale';

-- ---------------------------------------------------------------------------
-- Edit
-- ---------------------------------------------------------------------------
-- p_lines: [{"item_id": uuid, "quantity": int}, ...]. p_method: how the
-- difference is paid or given back (cash/credit/other). p_actor: who does it.
create or replace function private.do_exchange_sale(
  p_ref uuid, p_lines jsonb, p_method text, p_other_name text, p_actor uuid,
  p_allow_lower boolean, p_requested_by uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_old      record;
  v_first    public.sales%rowtype;
  v_old_total bigint := 0;
  v_cash     bigint := 0;
  v_credit   bigint := 0;
  v_other    bigint := 0;
  v_name     text;
  v_old_lines jsonb := '[]'::jsonb;
  v_new_lines jsonb := '[]'::jsonb;
  v_line     record;
  v_item     public.items%rowtype;
  v_new_total bigint := 0;
  v_diff     bigint;
  v_left     bigint;
  v_take     bigint;
  v_lt       bigint;
  v_c bigint; v_k bigint; v_o bigint;
  v_n        int;
  v_sale_id  uuid;
  v_dc bigint := 0; v_dk bigint := 0; v_do bigint := 0;
  v_method   text := coalesce(p_method, 'cash');
begin
  if v_method not in ('cash', 'credit', 'other') then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50
     or exists (select 1 from jsonb_array_elements(p_lines) e
                where coalesce((e->>'quantity')::int, 0) <= 0 or (e->>'quantity')::int > 1000) then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;

  -- Current lines of the sale, locked.
  select * into v_first from public.sales
   where business_id = public.current_business_id() and coalesce(cart_id, id) = p_ref and voided_at is null
   order by created_at, id limit 1 for update;
  if not found then
    raise exception 'SALE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.sales where business_id = v_first.business_id
             and coalesce(cart_id, id) = p_ref and voided_at is null and refunded_qty > 0) then
    raise exception 'SALE_HAS_REFUNDS' using errcode = 'P0001';
  end if;

  for v_old in
    select * from public.sales
     where business_id = v_first.business_id and coalesce(cart_id, id) = p_ref and voided_at is null
     order by created_at, id for update
  loop
    v_old_total := v_old_total + v_old.total_cents;
    v_cash := v_cash + v_old.cash_cents;
    v_credit := v_credit + v_old.credit_cents;
    v_other := v_other + v_old.other_cents;
    v_name := coalesce(v_name, v_old.payment_other);
    v_old_lines := v_old_lines || jsonb_build_array(jsonb_build_object(
      'item_id', v_old.item_id, 'item_name', v_old.item_name, 'size', v_old.size, 'color', v_old.color,
      'quantity', v_old.quantity, 'unit_price_cents', v_old.unit_price_cents, 'total_cents', v_old.total_cents));
    -- Void the line and put its stock back.
    update public.sales set voided_at = now(), voided_by = p_actor where id = v_old.id;
    perform set_config('app.movement_reason', 'void', true);
    perform set_config('app.movement_sale_id', v_old.id::text, true);
    update public.items set quantity = quantity + v_old.quantity where id = v_old.item_id;
  end loop;

  -- Price the new lines (same store, current prices, enough stock).
  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::int)::int as qty
      from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select * into v_item from public.items
     where id = v_line.item_id and business_id = v_first.business_id for update;
    if not found or v_item.store_id <> v_first.store_id then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_item.archived then
      raise exception 'ITEM_ARCHIVED' using errcode = 'P0001';
    end if;
    if v_item.quantity < v_line.qty then
      raise exception 'OUT_OF_STOCK' using errcode = 'P0001',
        detail = format('%s: only %s left', v_item.name, v_item.quantity);
    end if;
    v_new_total := v_new_total + v_line.qty::bigint * v_item.price_cents;
  end loop;

  v_diff := v_new_total - v_old_total;
  if v_diff < 0 and not p_allow_lower then
    raise exception 'EXCHANGE_REQUIRES_APPROVAL' using errcode = '42501';
  end if;
  if v_method = 'other' and v_diff <> 0 then
    v_name := coalesce(nullif(trim(coalesce(p_other_name, '')), ''), v_name);
    if v_name is null then
      raise exception 'INVALID_PAYMENT' using errcode = '22023';
    end if;
    v_name := left(v_name, 60);
  end if;

  -- Money in (or back) for the difference.
  if v_diff > 0 then
    if v_method = 'cash' then v_dc := v_diff; elsif v_method = 'credit' then v_dk := v_diff; else v_do := v_diff; end if;
  elsif v_diff < 0 then
    -- Give back in the chosen method first, then whatever the customer paid with.
    v_left := -v_diff;
    if v_method = 'cash' then v_take := least(v_left, v_cash); v_dc := -v_take; v_left := v_left - v_take;
    elsif v_method = 'credit' then v_take := least(v_left, v_credit); v_dk := -v_take; v_left := v_left - v_take;
    else v_take := least(v_left, v_other); v_do := -v_take; v_left := v_left - v_take; end if;
    v_take := least(v_left, v_cash + v_dc);   v_dc := v_dc - v_take; v_left := v_left - v_take;
    v_take := least(v_left, v_credit + v_dk); v_dk := v_dk - v_take; v_left := v_left - v_take;
    v_take := least(v_left, v_other + v_do);  v_do := v_do - v_take; v_left := v_left - v_take;
  end if;
  v_cash := v_cash + v_dc; v_credit := v_credit + v_dk; v_other := v_other + v_do;

  -- Write the new lines, spreading the payment over them (cash, then card, then other).
  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::int)::int as qty
      from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select * into v_item from public.items where id = v_line.item_id;
    v_lt := v_line.qty::bigint * v_item.price_cents;
    v_c := least(v_lt, v_cash);             v_cash := v_cash - v_c;
    v_k := least(v_lt - v_c, v_credit);     v_credit := v_credit - v_k;
    v_o := v_lt - v_c - v_k;                v_other := v_other - v_o;
    v_n := (v_c > 0)::int + (v_k > 0)::int + (v_o > 0)::int;
    insert into public.sales
      (business_id, store_id, item_id, sold_by, item_name, size, color, quantity, unit_price_cents, total_cents,
       payment_method, cash_cents, credit_cents, other_cents, payment_other, proof_path, cart_id, created_at,
       edited_at, edited_by)
    values
      (v_first.business_id, v_first.store_id, v_item.id, v_first.sold_by, v_item.name, v_item.size, v_item.color,
       v_line.qty, v_item.price_cents, v_lt,
       case when v_n >= 2 then 'split' when v_k > 0 then 'credit' when v_o > 0 then 'other' else 'cash' end,
       v_c, v_k, v_o, case when v_o > 0 then coalesce(v_name, 'Other') end, v_first.proof_path, p_ref,
       v_first.created_at, now(), p_actor)
    returning id into v_sale_id;
    perform set_config('app.movement_reason', 'sale', true);
    perform set_config('app.movement_sale_id', v_sale_id::text, true);
    update public.items set quantity = quantity - v_line.qty where id = v_item.id;
    v_new_lines := v_new_lines || jsonb_build_array(jsonb_build_object(
      'item_id', v_item.id, 'item_name', v_item.name, 'size', v_item.size, 'color', v_item.color,
      'quantity', v_line.qty, 'unit_price_cents', v_item.price_cents, 'total_cents', v_lt));
  end loop;
  perform set_config('app.movement_reason', '', true);
  perform set_config('app.movement_sale_id', '', true);

  -- Leftover only when the old payment was over the new total (refund
  -- couldn't be placed); cannot happen, but never write a broken sale.
  if v_cash <> 0 or v_credit <> 0 or v_other <> 0 then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;

  insert into public.sale_edits
    (business_id, store_id, sale_ref, sale_created_at, old_total_cents, new_total_cents,
     diff_cash_cents, diff_credit_cents, diff_other_cents, payment_other, old_lines, new_lines, edited_by, requested_by)
  values
    (v_first.business_id, v_first.store_id, p_ref, v_first.created_at, v_old_total, v_new_total,
     v_dc, v_dk, v_do, case when v_do <> 0 then v_name end, v_old_lines, v_new_lines, p_actor, p_requested_by);

  return jsonb_build_object('sale_ref', p_ref, 'old_total_cents', v_old_total, 'new_total_cents', v_new_total,
    'difference_cents', v_diff, 'cash_cents', v_dc, 'credit_cents', v_dk, 'other_cents', v_do);
end $$;
revoke execute on function private.do_exchange_sale(uuid, jsonb, text, text, uuid, boolean, uuid) from public, anon, authenticated;

create or replace function public.exchange_sale(
  p_sale_ref uuid, p_lines jsonb, p_payment_method text default 'cash', p_payment_other text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_store uuid;
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  select store_id into v_store from public.sales
   where business_id = public.current_business_id() and coalesce(cart_id, id) = p_sale_ref and voided_at is null limit 1;
  if v_store is null or not (public.is_owner() or public.can_access_store(v_store)) then
    raise exception 'SALE_NOT_FOUND' using errcode = 'P0002';
  end if;
  return private.do_exchange_sale(p_sale_ref, p_lines, p_payment_method, p_payment_other, auth.uid(), public.is_owner());
end $$;
revoke execute on function public.exchange_sale(uuid, jsonb, text, text) from public, anon;
grant execute on function public.exchange_sale(uuid, jsonb, text, text) to authenticated;

-- Employees: ask the owner for an edit that lowers the total.
create or replace function public.request_sale_exchange(
  p_sale_ref uuid, p_lines jsonb, p_payment_method text default 'cash', p_payment_other text default null,
  p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_sale  public.sales%rowtype;
  v_old   bigint;
  v_new   bigint := 0;
  v_lines jsonb := '[]'::jsonb;
  v_line  record;
  v_item  public.items%rowtype;
  v_id    uuid;
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if coalesce(p_payment_method, 'cash') not in ('cash', 'credit', 'other') then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  select * into v_sale from public.sales
   where business_id = public.current_business_id() and coalesce(cart_id, id) = p_sale_ref and voided_at is null
   order by created_at, id limit 1;
  if not found or not (public.is_owner() or public.can_access_store(v_sale.store_id)) then
    raise exception 'SALE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50
     or exists (select 1 from jsonb_array_elements(p_lines) e
                where coalesce((e->>'quantity')::int, 0) <= 0 or (e->>'quantity')::int > 1000) then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  select sum(total_cents) into v_old from public.sales
   where business_id = v_sale.business_id and coalesce(cart_id, id) = p_sale_ref and voided_at is null;
  for v_line in
    select (e->>'item_id')::uuid as item_id, sum((e->>'quantity')::int)::int as qty
      from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select * into v_item from public.items where id = v_line.item_id and business_id = v_sale.business_id;
    if not found or v_item.store_id <> v_sale.store_id then
      raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
    end if;
    v_new := v_new + v_line.qty::bigint * v_item.price_cents;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'item_id', v_item.id, 'quantity', v_line.qty, 'item_name', v_item.name, 'size', v_item.size,
      'color', v_item.color, 'unit_price_cents', v_item.price_cents));
  end loop;

  insert into public.approval_requests (business_id, store_id, kind, sale_id, reason, changes, requested_by)
  values (v_sale.business_id, v_sale.store_id, 'exchange_sale', v_sale.id, nullif(trim(coalesce(p_reason, '')), ''),
          jsonb_build_object('sale_ref', p_sale_ref, 'lines', v_lines, 'payment_method', coalesce(p_payment_method, 'cash'),
                             'payment_other', p_payment_other, 'old_total_cents', v_old, 'new_total_cents', v_new),
          auth.uid())
  returning id into v_id;
  return v_id;
exception
  when unique_violation then
    raise exception 'REQUEST_ALREADY_PENDING' using errcode = 'P0001';
end $$;
revoke execute on function public.request_sale_exchange(uuid, jsonb, text, text, text) from public, anon;
grant execute on function public.request_sale_exchange(uuid, jsonb, text, text, text) to authenticated;

-- decide_approval: now also applies sale edits.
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

-- ---------------------------------------------------------------------------
-- Refund
-- ---------------------------------------------------------------------------
-- p_lines: [{"sale_id": uuid (a line of the sale), "quantity": int}, ...].
-- Amount = units × the line's unit price. p_method: how the money goes back.
create or replace function public.refund_sale(
  p_sale_ref uuid, p_lines jsonb, p_method text default 'cash', p_payment_other text default null,
  p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_line   record;
  v_sale   public.sales%rowtype;
  v_total  bigint := 0;
  v_units  int := 0;
  v_name   text := nullif(trim(coalesce(p_payment_other, '')), '');
begin
  if auth.uid() is null or public.current_business_id() is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  if coalesce(p_method, '') not in ('cash', 'credit', 'other') or (p_method = 'other' and v_name is null) then
    raise exception 'INVALID_PAYMENT' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;

  for v_line in
    select (e->>'sale_id')::uuid as sale_id, sum((e->>'quantity')::int)::int as qty
      from jsonb_array_elements(p_lines) e group by 1 order by 1
  loop
    select * into v_sale from public.sales where id = v_line.sale_id for update;
    if not found or v_sale.business_id <> public.current_business_id()
       or coalesce(v_sale.cart_id, v_sale.id) <> p_sale_ref or v_sale.voided_at is not null
       or not (public.is_owner() or public.can_access_store(v_sale.store_id)) then
      raise exception 'SALE_NOT_FOUND' using errcode = 'P0002';
    end if;
    if v_line.qty is null or v_line.qty <= 0 or v_line.qty > v_sale.quantity - v_sale.refunded_qty then
      raise exception 'INVALID_QUANTITY' using errcode = '22023';
    end if;

    update public.sales set refunded_qty = refunded_qty + v_line.qty where id = v_sale.id;
    insert into public.sale_refunds
      (business_id, store_id, sale_id, sale_ref, item_id, item_name, size, color, quantity, amount_cents,
       method, payment_other, reason, refunded_by)
    values
      (v_sale.business_id, v_sale.store_id, v_sale.id, p_sale_ref, v_sale.item_id, v_sale.item_name, v_sale.size,
       v_sale.color, v_line.qty, v_line.qty * v_sale.unit_price_cents, p_method,
       case when p_method = 'other' then left(v_name, 60) end, left(nullif(trim(coalesce(p_reason, '')), ''), 500), auth.uid());

    perform set_config('app.movement_reason', 'refund', true);
    perform set_config('app.movement_sale_id', v_sale.id::text, true);
    update public.items set quantity = quantity + v_line.qty where id = v_sale.item_id;
    v_total := v_total + v_line.qty * v_sale.unit_price_cents;
    v_units := v_units + v_line.qty;
  end loop;
  perform set_config('app.movement_reason', '', true);
  perform set_config('app.movement_sale_id', '', true);

  return jsonb_build_object('sale_ref', p_sale_ref, 'amount_cents', v_total, 'units', v_units, 'method', p_method);
end $$;
revoke execute on function public.refund_sale(uuid, jsonb, text, text, text) from public, anon;
grant execute on function public.refund_sale(uuid, jsonb, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- End-of-day closing: count refunds and edit differences on the day they
-- happened (an edit keeps the sale's original date, so its difference is
-- moved from that day to the day of the edit).
-- ---------------------------------------------------------------------------
alter table public.store_closings
  add column if not exists refund_cents integer not null default 0,
  add column if not exists refund_cash_cents integer not null default 0;

create or replace function public.store_day_summary(p_store_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_store public.stores%rowtype;
  v_tz    text;
  v_from  timestamptz;
  v_to    timestamptz;
  v       jsonb;
  v_people jsonb;
  v_term  bigint;
  v_adj   record;
  v_ref   record;
begin
  select * into v_store from public.stores where id = p_store_id;
  if not found or v_store.business_id <> public.current_business_id()
     or not (public.is_owner() or public.can_access_store(p_store_id)) then
    raise exception 'STORE_NOT_FOUND' using errcode = 'P0002';
  end if;
  select timezone into v_tz from public.businesses where id = v_store.business_id;
  v_from := (p_day::timestamp) at time zone coalesce(v_tz, 'Asia/Jerusalem');
  v_to   := ((p_day + 1)::timestamp) at time zone coalesce(v_tz, 'Asia/Jerusalem');

  -- Edit differences: + edits made today, - edits of sales dated today made on another day.
  select
    coalesce(sum(case when in_today then 1 else -1 end * (diff_cash_cents + diff_credit_cents + diff_other_cents)), 0) as total,
    coalesce(sum(case when in_today then 1 else -1 end * diff_cash_cents), 0) as cash,
    coalesce(sum(case when in_today then 1 else -1 end * diff_credit_cents), 0) as credit,
    coalesce(sum(case when in_today then 1 else -1 end * diff_other_cents), 0) as other
  into v_adj
  from (
    select *, (created_at >= v_from and created_at < v_to) as in_today
      from public.sale_edits
     where store_id = p_store_id
       and ((created_at >= v_from and created_at < v_to) <> (sale_created_at >= v_from and sale_created_at < v_to))
  ) e;

  select coalesce(sum(amount_cents), 0) as total,
         coalesce(sum(amount_cents) filter (where method = 'cash'), 0) as cash,
         count(*) as n
    into v_ref
    from public.sale_refunds where store_id = p_store_id and created_at >= v_from and created_at < v_to;

  select jsonb_build_object(
    'sales_count', count(distinct coalesce(cart_id, id)) filter (where voided_at is null),
    'units',       coalesce(sum(quantity) filter (where voided_at is null), 0),
    'total_cents', coalesce(sum(total_cents) filter (where voided_at is null), 0) + v_adj.total,
    'cash_cents',  coalesce(sum(cash_cents) filter (where voided_at is null), 0) + v_adj.cash,
    'credit_cents', coalesce(sum(credit_cents) filter (where voided_at is null), 0) + v_adj.credit,
    'other_cents', coalesce(sum(other_cents) filter (where voided_at is null), 0) + v_adj.other,
    'voided_count', count(*) filter (where voided_at is not null and edited_at is null
                                     and not exists (select 1 from public.sales n
                                                      where n.cart_id = coalesce(s.cart_id, s.id) and n.edited_at is not null)),
    'refund_cents', v_ref.total,
    'refund_cash_cents', v_ref.cash,
    'refund_count', v_ref.n
  ) into v
  from public.sales s where store_id = p_store_id and created_at >= v_from and created_at < v_to;

  select coalesce(jsonb_agg(jsonb_build_object('profile_id', sold_by, 'name', p.full_name, 'total_cents', t, 'count', c) order by t desc), '[]'::jsonb)
    into v_people
  from (select sold_by, sum(total_cents) t, count(distinct coalesce(cart_id, id)) c
          from public.sales where store_id = p_store_id and created_at >= v_from and created_at < v_to and voided_at is null
         group by sold_by) s
  left join public.profiles p on p.id = s.sold_by;

  begin
    execute 'select coalesce(sum(amount_cents), 0) from public.payment_events
              where store_id = $1 and kind = ''payment'' and status in (''matched'', ''unmatched'')
                and occurred_at >= $2 and occurred_at < $3'
      into v_term using p_store_id, v_from, v_to;
  exception when undefined_table then v_term := 0;
  end;

  return v || jsonb_build_object('people', v_people, 'terminal_cents', v_term, 'day', p_day, 'store_id', p_store_id);
end $$;
revoke execute on function public.store_day_summary(uuid, date) from public, anon;
grant execute on function public.store_day_summary(uuid, date) to authenticated;

-- Expected cash in the drawer = opening + cash sales - cash refunds.
create or replace function public.close_store_day(
  p_store_id uuid, p_day date, p_opening_cents integer, p_counted_cents integer, p_notes text default null)
returns public.store_closings language plpgsql security definer set search_path = '' as $$
declare
  v_sum  jsonb := public.store_day_summary(p_store_id, p_day);
  v_tz   text;
  v_row  public.store_closings;
  v_net_cash integer := (v_sum->>'cash_cents')::int - (v_sum->>'refund_cash_cents')::int;
begin
  if p_opening_cents is null or p_opening_cents < 0 or p_counted_cents is null or p_counted_cents < 0
     or p_opening_cents > 100000000 or p_counted_cents > 100000000 then
    raise exception 'INVALID_AMOUNT' using errcode = '22023';
  end if;
  select timezone into v_tz from public.businesses where id = public.current_business_id();
  if not public.is_owner() and (p_day > (now() at time zone coalesce(v_tz, 'Asia/Jerusalem'))::date
                                or p_day < (now() at time zone coalesce(v_tz, 'Asia/Jerusalem'))::date - 1) then
    raise exception 'CLOSING_DAY_NOT_ALLOWED' using errcode = '42501';
  end if;

  insert into public.store_closings as c (
    business_id, store_id, day, sales_count, units, total_cents, cash_cents, credit_cents, other_cents, voided_count,
    terminal_cents, refund_cents, refund_cash_cents, opening_cash_cents, counted_cash_cents, difference_cents, notes,
    closed_by, updated_at)
  values (
    public.current_business_id(), p_store_id, p_day,
    (v_sum->>'sales_count')::int, (v_sum->>'units')::int, (v_sum->>'total_cents')::int,
    (v_sum->>'cash_cents')::int, (v_sum->>'credit_cents')::int, (v_sum->>'other_cents')::int,
    (v_sum->>'voided_count')::int, (v_sum->>'terminal_cents')::int,
    (v_sum->>'refund_cents')::int, (v_sum->>'refund_cash_cents')::int,
    p_opening_cents, p_counted_cents, p_counted_cents - (p_opening_cents + v_net_cash),
    nullif(trim(coalesce(p_notes, '')), ''), auth.uid(), now())
  on conflict (store_id, day) do update set
    sales_count = excluded.sales_count, units = excluded.units, total_cents = excluded.total_cents,
    cash_cents = excluded.cash_cents, credit_cents = excluded.credit_cents, other_cents = excluded.other_cents,
    voided_count = excluded.voided_count, terminal_cents = excluded.terminal_cents,
    refund_cents = excluded.refund_cents, refund_cash_cents = excluded.refund_cash_cents,
    opening_cash_cents = excluded.opening_cash_cents, counted_cash_cents = excluded.counted_cash_cents,
    difference_cents = excluded.difference_cents, notes = excluded.notes, closed_by = excluded.closed_by, updated_at = now()
  returning * into v_row;
  return v_row;
end $$;
revoke execute on function public.close_store_day(uuid, date, integer, integer, text) from public, anon;
grant execute on function public.close_store_day(uuid, date, integer, integer, text) to authenticated;

-- Live updates on the Sales page.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.sale_refunds; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.sale_edits; exception when duplicate_object then null; end;
  end if;
end $$;
