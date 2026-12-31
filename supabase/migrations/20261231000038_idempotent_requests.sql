-- =============================================================================
-- Idempotent client requests (F-14): sell / add-stock retries after a
-- timeout or a lost response must not sell or restock twice.
--
-- The client generates one request id per checkout / add-stock intent and
-- reuses it on retry. The *_once wrappers record the id and the result in
-- the same transaction as the write itself:
--   * first call: claim the id, run the existing function, store its result;
--   * retry: return the stored result without running the write again;
--   * concurrent duplicate: the primary-key insert waits for the first
--     transaction, then returns its result (or proceeds if it rolled back).
-- A failed write rolls the claim back with it, so a corrected retry with
-- the same id still runs.
--
-- The app works before this migration runs: it tries the *_once function
-- and falls back to the plain one on PGRST202 (function not found), with
-- truthful "may have saved, check" copy on lost responses.
-- =============================================================================

create table if not exists private.client_requests (
  request_id  uuid primary key,
  business_id uuid not null,
  kind        text not null check (kind in ('sell_item', 'sell_cart', 'add_stock')),
  result      jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists client_requests_created_idx
  on private.client_requests (created_at);
-- No RLS policies: only the security-definer wrappers below touch this
-- table, and they scope every lookup to the caller's business.
revoke all on table private.client_requests from public, anon, authenticated;

-- Claim a request id for this business. Returns the stored result when the
-- request already completed, or null when the caller should do the work.
create or replace function private.claim_client_request(p_request_id uuid, p_kind text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_business uuid := public.current_business_id();
  v_claimed  uuid;
  v_existing private.client_requests%rowtype;
begin
  if p_request_id is null then
    return null;
  end if;
  if v_business is null then
    raise exception 'NOT_AUTHENTICATED' using errcode = '42501';
  end if;
  insert into private.client_requests (request_id, business_id, kind)
  values (p_request_id, v_business, p_kind)
  on conflict (request_id) do nothing
  returning request_id into v_claimed;
  if v_claimed is not null then
    return null; -- first time: caller runs the write, then stores the result
  end if;
  select * into v_existing from private.client_requests where request_id = p_request_id;
  -- Another business's id (or a different kind) is never revealed or reused.
  if v_existing.business_id <> v_business or v_existing.kind <> p_kind then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_existing.result is null then
    raise exception 'REQUEST_IN_PROGRESS' using errcode = 'P0001';
  end if;
  return v_existing.result;
end $$;

create or replace function private.finish_client_request(p_request_id uuid, p_result jsonb)
returns void
language sql security definer set search_path = ''
as $$
  update private.client_requests set result = p_result where request_id = p_request_id;
$$;

revoke execute on function private.claim_client_request(uuid, text) from public, anon, authenticated;
revoke execute on function private.finish_client_request(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- sell one --
create or replace function public.sell_item_once(
  p_request_id uuid, p_item_id uuid, p_qty integer,
  p_payment_method text default 'cash', p_cash_cents integer default null,
  p_payment_other text default null, p_proof_path text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb := private.claim_client_request(p_request_id, 'sell_item');
begin
  if v_result is not null then
    return v_result;
  end if;
  v_result := public.sell_item(p_item_id, p_qty, p_payment_method, p_cash_cents, p_payment_other, p_proof_path);
  perform private.finish_client_request(p_request_id, v_result);
  return v_result;
end $$;

-- ---------------------------------------------------------------- sell cart --
create or replace function public.sell_cart_once(
  p_request_id uuid, p_lines jsonb,
  p_payment_method text default 'cash', p_cash_cents integer default null,
  p_payment_other text default null, p_proof_path text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb := private.claim_client_request(p_request_id, 'sell_cart');
begin
  if v_result is not null then
    return v_result;
  end if;
  v_result := public.sell_cart(p_lines, p_payment_method, p_cash_cents, p_payment_other, p_proof_path);
  perform private.finish_client_request(p_request_id, v_result);
  return v_result;
end $$;

-- --------------------------------------------------------------- add stock --
-- add_stock is security invoker (RLS + setup-lock trigger apply). The
-- wrapper is definer only so it can reach private.client_requests; it
-- re-checks membership itself before updating, mirroring the RLS rule
-- that increases are allowed for store members and the owner.
create or replace function public.add_stock_once(
  p_request_id uuid, p_item_id uuid, p_qty integer)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb := private.claim_client_request(p_request_id, 'add_stock');
  v_item   public.items%rowtype;
  v_qty    integer;
begin
  if v_result is not null then
    return (v_result ->> 'quantity')::integer;
  end if;
  if p_qty is null or p_qty <= 0 or p_qty > 100000 then
    raise exception 'INVALID_QUANTITY' using errcode = '22023';
  end if;
  select * into v_item from public.items where id = p_item_id for update;
  if not found or v_item.business_id <> public.current_business_id() then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  if not (public.is_owner() or public.is_store_member(v_item.store_id)) then
    raise exception 'NOT_STORE_MEMBER' using errcode = '42501';
  end if;
  if v_item.archived then
    raise exception 'ITEM_NOT_FOUND' using errcode = 'P0002';
  end if;
  update public.items set quantity = quantity + p_qty
  where id = p_item_id
  returning quantity into v_qty;
  perform private.finish_client_request(
    p_request_id, jsonb_build_object('quantity', v_qty));
  return v_qty;
end $$;

revoke execute on function public.sell_item_once(uuid, uuid, integer, text, integer, text, text) from public, anon;
grant execute on function public.sell_item_once(uuid, uuid, integer, text, integer, text, text) to authenticated;
revoke execute on function public.sell_cart_once(uuid, jsonb, text, integer, text, text) from public, anon;
grant execute on function public.sell_cart_once(uuid, jsonb, text, integer, text, text) to authenticated;
revoke execute on function public.add_stock_once(uuid, uuid, integer) from public, anon;
grant execute on function public.add_stock_once(uuid, uuid, integer) to authenticated;
