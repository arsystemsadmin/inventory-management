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
