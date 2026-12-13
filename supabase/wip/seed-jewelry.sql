-- =============================================================================
-- Test-site jewelry data — run AFTER the migrations (through 30) and seed.sql.
-- Adds a jewelry pop-up to the test business: rings, necklaces, bracelets and
-- earrings (one-of-a-kind pieces plus a few repeated designs), with metal,
-- stone, size and style tags, brands, display spots, and three weeks of sales.
-- No photos: pieces show the placeholder until you take or upload one.
--
-- Safe to re-run: it does nothing if the store already exists.
-- =============================================================================
do $$
declare
  -- ▼ The test owner from seed.sql (change if you used another email).
  v_owner_email text := 'internaldev@arsystems.dev';
  v_store_name  text := 'Sarona Jewelry Pop-up';
  -- ▲
  v_owner uuid;
  v_staff uuid;
  v_biz   uuid;
  v_store uuid;
  v_item  uuid;
  v_n     jsonb := '{}';
  v_no    integer;
  v_name  text;
  v_at    timestamptz;
  v_sold  timestamptz;
  v_pay   text;
  r       record;
  k       integer := 0;
begin
  select id into v_owner from auth.users where lower(email) = lower(v_owner_email);
  if v_owner is null then
    raise exception 'Owner % not found — run seed.sql first (or change v_owner_email).', v_owner_email;
  end if;
  select business_id into v_biz from public.profiles where id = v_owner;
  if exists (select 1 from public.stores where business_id = v_biz and name = v_store_name) then
    raise notice 'Store "%" already exists — nothing to do.', v_store_name;
    return;
  end if;
  select p.id into v_staff from public.profiles p where p.business_id = v_biz and p.role = 'employee' order by p.created_at limit 1;

  insert into public.stores (business_id, name, type, address, starts_at, ends_at, status, store_type)
  values (v_biz, v_store_name, 'popup', 'Sarona Market, Tel Aviv', now() - interval '25 days', now() + interval '35 days', 'active', 'jewelry')
  returning id into v_store;
  if v_staff is not null then
    insert into public.store_members (store_id, profile_id, business_id) values (v_store, v_staff, v_biz);
  end if;

  -- Pieces: category, piece name ("Ring" → "Ring #3"), brand, price/cost (agorot),
  -- quantity, display spot, tags, days since added, sold days ago (null = still on display).
  for r in
    select * from (values
      -- Rings
      ('Rings', 'Ring', 'Mira Studio',   42000, 15000, 1, 'Stand 1', array['Gold','14K','Diamond','Ring size 52','Dainty'],             40, null::int),
      ('Rings', 'Ring', 'Mira Studio',   38000, 13000, 1, 'Stand 1', array['Gold','14K','Zirconia','Ring size 54','Classic'],           40, 6),
      ('Rings', 'Ring', 'Lune',          18000,  5500, 1, 'Stand 1', array['Sterling silver 925','Moonstone','Ring size 54','Boho'],    33, null),
      ('Rings', 'Ring', 'Lune',          16000,  5000, 1, 'Stand 1', array['Sterling silver 925','Turquoise','Ring size 56','Boho'],    33, 2),
      ('Rings', 'Ring', 'Hila Gold',     89000, 41000, 1, 'Box A',   array['Yellow gold','18K','Sapphire','Ring size 52','Statement'],  28, null),
      ('Rings', 'Ring', 'Hila Gold',     64000, 29000, 1, 'Box A',   array['White gold','18K','Diamond','Ring size 50','Classic'],      28, null),
      ('Rings', 'Ring', 'Kfir Atelier',  24000,  8000, 1, 'Stand 2', array['Sterling silver 925','No stone','Ring size 60','Chunky','Handmade'], 21, 9),
      ('Rings', 'Ring', 'Kfir Atelier',  22000,  7500, 1, 'Stand 2', array['Sterling silver 925','Onyx','Ring size 62','Chunky'],       21, null),
      ('Rings', 'Ring', 'Noa B.',         9500,  2500, 3, 'Stand 2', array['Gold plated','Adjustable','Minimal','Layering'],            15, null),
      ('Rings', 'Ring', 'Noa B.',        12000,  3500, 1, 'Stand 1', array['Rose gold','Rose quartz','Ring size 48','Dainty'],          10, null),
      ('Rings', 'Ring', 'Vintage find',  35000, 14000, 1, 'Box A',   array['Gold','9K','Garnet','Ring size 54','Vintage'],               6, null),
      -- Necklaces and pendants
      ('Necklaces', 'Necklace', 'Mira Studio',  36000, 12000, 1, 'Stand 1', array['Gold','14K','Length 45 cm','Dainty','Layering'],          38, 12),
      ('Necklaces', 'Necklace', 'Mira Studio',  48000, 17000, 1, 'Stand 1', array['Gold','14K','Pearl','Length 45 cm','Classic'],            38, null),
      ('Necklaces', 'Necklace', 'Lune',         21000,  6500, 1, 'Stand 2', array['Sterling silver 925','Amethyst','Length 50 cm','Boho'],    30, null),
      ('Necklaces', 'Necklace', 'Lune',         19000,  6000, 1, 'Stand 2', array['Sterling silver 925','Moonstone','Length 45 cm','Boho'],   30, 4),
      ('Necklaces', 'Necklace', 'Hila Gold',   120000, 56000, 1, 'Box A',   array['Yellow gold','18K','Emerald','Length 45 cm','Statement'], 26, null),
      ('Necklaces', 'Necklace', 'Kfir Atelier', 27000,  9000, 1, 'Stand 2', array['Sterling silver 925','No stone','Length 55 cm','Chunky'], 19, null),
      ('Necklaces', 'Necklace', 'Noa B.',       11000,  3000, 4, 'Stand 1', array['Gold filled','Length 40 cm','Minimal','Layering'],        14, null),
      ('Necklaces', 'Necklace', 'Vintage find', 42000, 18000, 1, 'Box A',   array['Gold','9K','Citrine','Length 50 cm','Vintage'],            8, 1),
      ('Pendants',  'Pendant',  'Noa B.',        8500,  2200, 2, 'Stand 1', array['Gold plated','Engraved','Minimal'],                       12, null),
      ('Pendants',  'Pendant',  'Lune',         14000,  4200, 1, 'Stand 2', array['Sterling silver 925','Opal','Dainty'],                    11, null),
      -- Bracelets
      ('Bracelets', 'Bracelet', 'Mira Studio',  29000, 10000, 1, 'Stand 1', array['Gold','14K','Length 18 cm','Dainty'],                     36, 15),
      ('Bracelets', 'Bracelet', 'Mira Studio',  33000, 11500, 1, 'Stand 1', array['Gold','14K','Zirconia','Length 16 cm','Classic'],         36, null),
      ('Bracelets', 'Bracelet', 'Lune',         15000,  4500, 1, 'Stand 2', array['Sterling silver 925','Turquoise','Boho','Handmade'],      29, null),
      ('Bracelets', 'Bracelet', 'Kfir Atelier', 32000, 11000, 1, 'Stand 2', array['Sterling silver 925','Length 18 cm','Chunky'],            20, 3),
      ('Bracelets', 'Bracelet', 'Kfir Atelier', 26000,  9000, 1, 'Stand 2', array['Stainless steel','Tiger''s eye','Chunky'],               20, null),
      ('Bracelets', 'Bracelet', 'Hila Gold',    78000, 35000, 1, 'Box A',   array['Rose gold','18K','Diamond','Length 16 cm','Statement'],   16, null),
      ('Bracelets', 'Bracelet', 'Noa B.',        7500,  2000, 5, 'Stand 1', array['Gold plated','Pearl','Length 16 cm','Layering'],          13, null),
      ('Bracelets', 'Bracelet', 'Vintage find', 24000,  9500, 1, 'Box A',   array['Silver','Lapis lazuli','Vintage'],                         5, null),
      -- Earrings
      ('Earrings', 'Earrings', 'Mira Studio',   24000,  8000, 1, 'Stand 1', array['Gold','14K','Pearl','Dainty'],                            37, null),
      ('Earrings', 'Earrings', 'Mira Studio',   26000,  8800, 1, 'Stand 1', array['Gold','14K','Zirconia','Minimal'],                        37, 18),
      ('Earrings', 'Earrings', 'Lune',          13000,  4000, 1, 'Stand 2', array['Sterling silver 925','Aquamarine','Dainty'],              31, null),
      ('Earrings', 'Earrings', 'Lune',          12500,  3800, 1, 'Stand 2', array['Sterling silver 925','Moonstone','Boho'],                 31, 7),
      ('Earrings', 'Earrings', 'Hila Gold',     58000, 26000, 1, 'Box A',   array['White gold','18K','Diamond','Classic'],                   24, null),
      ('Earrings', 'Earrings', 'Kfir Atelier',  17000,  5500, 1, 'Stand 2', array['Sterling silver 925','Onyx','Statement'],                 18, null),
      ('Earrings', 'Earrings', 'Noa B.',         6900,  1800, 6, 'Stand 1', array['Gold plated','Minimal','Layering'],                       12, null),
      ('Earrings', 'Earrings', 'Vintage find',  31000, 12500, 1, 'Box A',   array['Gold','9K','Ruby','Vintage'],                              4, null),
      -- Anklets and a set
      ('Anklets', 'Anklet', 'Noa B.',            6500,  1700, 3, 'Stand 1', array['Gold plated','Length 18 cm','Dainty'],                    9, null),
      ('Sets',    'Set',    'Mira Studio',      52000, 18500, 1, 'Box A',   array['Gold','14K','Pearl','Classic'],                            7, null)
    ) as t(category, one, brand, price, cost, qty, spot, tags, added_days, sold_days)
  loop
    -- "Ring #1", "Ring #2", … per piece name, like the Add pieces screen.
    v_no := coalesce((v_n->>r.one)::int, 0) + 1;
    v_n := v_n || jsonb_build_object(r.one, v_no);
    v_name := r.one || ' #' || v_no;
    v_at := now() - make_interval(days => r.added_days) - make_interval(hours => (k * 7) % 11);
    k := k + 1;

    insert into public.items (business_id, store_id, name, category, brand, price_cents, cost_cents, quantity,
      low_stock_threshold, tags, location, created_at)
    values (v_biz, v_store, v_name, r.category, r.brand, r.price, r.cost,
      case when r.sold_days is null then r.qty else r.qty - 1 end, 0, r.tags, r.spot, v_at)
    returning id into v_item;

    if r.sold_days is not null then
      v_sold := date_trunc('day', now()) - make_interval(days => r.sold_days) + make_interval(hours => 11 + k % 8, mins => (k * 13) % 60);
      v_pay := (array['credit', 'credit', 'cash', 'other'])[1 + k % 4];
      insert into public.sales (business_id, store_id, item_id, sold_by, item_name, quantity, unit_price_cents, total_cents,
        payment_method, cash_cents, credit_cents, other_cents, payment_other, created_at)
      values (v_biz, v_store, v_item, case when v_staff is not null and k % 2 = 0 then v_staff else v_owner end, v_name, 1,
        r.price, r.price, v_pay,
        case v_pay when 'cash' then r.price else 0 end,
        case v_pay when 'credit' then r.price else 0 end,
        case v_pay when 'other' then r.price else 0 end,
        case v_pay when 'other' then 'Bit' end,
        v_sold);
    end if;
  end loop;

  -- Repeated designs (Noa B.) also sell: a few more sales spread over the last three weeks.
  for r in
    select i.id, i.name, i.price_cents, row_number() over (order by i.name) as n
      from public.items i where i.store_id = v_store and i.brand = 'Noa B.' and i.quantity > 1
  loop
    v_sold := date_trunc('day', now()) - make_interval(days => (r.n * 5)::int % 21) + interval '15 hours';
    insert into public.sales (business_id, store_id, item_id, sold_by, item_name, quantity, unit_price_cents, total_cents,
      payment_method, cash_cents, credit_cents, other_cents, created_at)
    values (v_biz, v_store, r.id, coalesce(v_staff, v_owner), r.name, 1, r.price_cents, r.price_cents,
      'cash', r.price_cents, 0, 0, v_sold);
  end loop;

  raise notice 'Added "%" with % pieces.', v_store_name, k;
end $$;
