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
