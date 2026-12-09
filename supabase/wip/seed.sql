-- =============================================================================
-- Test-site data (wip.binventory.arsystems.dev) — run AFTER the migrations.
-- Creates ready-to-use logins, a business on the Test (setup) plan, two
-- stores, products, sales history, staff and Simulator card terminals.
--
-- Passwords are generated here and shown ONLY in the result of this script
-- (last table) — they never appear in chat or in the repo.
-- Safe to re-run: it does nothing if the owner email already exists.
-- =============================================================================
do $$
declare
  -- ▼ Change these two if you like (before running).
  v_owner_email text := 'internaldev@arsystems.dev';
  v_staff_email text := 'cashier@binventory.test';
  -- ▲
  v_pw      text := 'Bt-' || encode(extensions.gen_random_bytes(6), 'hex');
  v_owner   uuid := gen_random_uuid();
  v_staff   uuid := gen_random_uuid();
  v_biz     uuid;
  v_port    uuid;
  v_shop    uuid;
  v_conn    uuid;
  v_term1   uuid;
  v_term2   uuid;
  r         record;
  v_item    uuid;
  v_price   integer;
  d         integer;
begin
  if exists (select 1 from auth.users where lower(email) = lower(v_owner_email)) then
    raise notice 'Owner % already exists — nothing to do.', v_owner_email;
    return;
  end if;

  -- Logins (the signup trigger creates the business and profiles).
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_owner, 'authenticated', 'authenticated', v_owner_email,
    extensions.crypt(v_pw, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{"full_name":"Internal Dev","business_name":"AR Systems Test Boutique"}',
    now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_owner, v_owner::text,
    jsonb_build_object('sub', v_owner::text, 'email', v_owner_email, 'email_verified', true), 'email', now(), now(), now());

  select business_id into v_biz from public.profiles where id = v_owner;
  update public.businesses set timezone = 'Asia/Jerusalem', plan = 'test', plan_ends_at = now() + interval '60 days' where id = v_biz;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000', v_staff, 'authenticated', 'authenticated', v_staff_email,
    extensions.crypt(v_pw, extensions.gen_salt('bf')), now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'business_id', v_biz, 'role', 'employee'),
    '{"full_name":"Noa Cashier"}', now(), now(), '', '', '', '', '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_staff, v_staff::text,
    jsonb_build_object('sub', v_staff::text, 'email', v_staff_email, 'email_verified', true), 'email', now(), now(), now());
  insert into public.employee_pay (profile_id, business_id, hourly_rate_cents) values (v_staff, v_biz, 4500);

  -- Stores: a live pop-up and a shop still in setup.
  insert into public.stores (business_id, name, type, address, starts_at, ends_at, status)
  values (v_biz, 'Port Market Pop-up', 'popup', 'Tel Aviv Port, Hangar 11', now() - interval '10 days', now() + interval '20 days', 'active')
  returning id into v_port;
  insert into public.stores (business_id, name, type, address, status)
  values (v_biz, 'Dizengoff Shop', 'permanent', 'Dizengoff 120, Tel Aviv', 'active')
  returning id into v_shop;
  insert into public.store_members (store_id, profile_id, business_id) values (v_port, v_staff, v_biz), (v_shop, v_staff, v_biz);
  update public.profiles set default_store_id = v_port where id in (v_owner, v_staff);

  -- Products: one row per size × color. Prices in agorot (12000 = ₪120).
  for r in
    select * from (values
      ('Polly',    'Tops',        12000, 4500, 'לבן',            array['S','M','L'], array[2,3,1]),
      ('Polly',    'Tops',        12000, 4500, 'פסים צהוב שחור', array['S','M','L'], array[1,0,2]),
      ('Polly',    'Tops',        12000, 4500, 'סגול',           array['S','M','L'], array[3,2,2]),
      ('Jozef',    'Knitwear',     8000, 2800, 'שחור רשת',       array['S','M','L','XL'], array[1,1,1,1]),
      ('Jozef',    'Knitwear',     8000, 2800, 'White',          array['S','M','L','XL'], array[0,2,1,1]),
      ('London',   'Shirts',      22000, 9000, 'כחול רויאל',     array['S','M','L'], array[2,2,1]),
      ('London',   'Shirts',      22000, 9000, 'שחור',           array['M','L'], array[1,3]),
      ('Rita',     'Dresses',     12000, 4000, 'Floral',         array['XS','S','M'], array[2,2,0]),
      ('Beanie',   'Accessories',  4500, 1200, 'Grey',           array['One size'], array[12]),
      ('Beanie',   'Accessories',  4500, 1200, 'Rust',           array['One size'], array[2]),
      ('Tote bag', 'Accessories',  6000, 1800, 'Natural',        array['One size'], array[9])
    ) as t(name, category, price, cost, color, sizes, qtys)
  loop
    for d in 1 .. array_length(r.sizes, 1) loop
      insert into public.items (business_id, store_id, name, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold)
      values (v_biz, v_port, r.name, r.category, r.sizes[d], r.color, r.price, r.cost, r.qtys[d], 1);
      -- The shop gets a smaller copy of the basics.
      if r.name in ('Polly', 'Beanie', 'Tote bag') then
        insert into public.items (business_id, store_id, name, category, size, color, price_cents, cost_cents, quantity, low_stock_threshold)
        values (v_biz, v_shop, r.name, r.category, r.sizes[d], r.color, r.price, r.cost, r.qtys[d] + 2, 1);
      end if;
    end loop;
  end loop;
  -- The pop-up is live (staff edits need approval); the shop stays in setup.
  update public.stores set inventory_locked_at = now() - interval '9 days', inventory_locked_by = v_owner where id = v_port;

  -- Sales history: two weeks of sales at the pop-up (history only; stock above is today's).
  for d in 0 .. 13 loop
    for r in select i.id, i.name, i.size, i.color, i.price_cents
             from public.items i where i.store_id = v_port order by md5(i.id::text || d::text) limit (2 + d % 4)
    loop
      insert into public.sales (business_id, store_id, item_id, sold_by, item_name, size, color, quantity,
        unit_price_cents, total_cents, payment_method, cash_cents, credit_cents, other_cents, payment_other, created_at)
      select v_biz, v_port, r.id, case when d % 3 = 0 then v_owner else v_staff end, r.name, r.size, r.color, 1,
        r.price_cents, r.price_cents, m.method,
        case m.method when 'cash' then r.price_cents else 0 end,
        case m.method when 'credit' then r.price_cents else 0 end,
        case m.method when 'other' then r.price_cents else 0 end,
        case m.method when 'other' then 'Bit' end,
        date_trunc('day', now()) - make_interval(days => d) + make_interval(hours => 10 + (abs(hashtext(r.id::text)) % 9))
      from (select (array['credit','credit','cash','other'])[1 + abs(hashtext(r.id::text || d::text)) % 4] as method) m;
    end loop;
  end loop;

  -- Shifts: last week, and the cashier is on shift now.
  insert into public.time_entries (business_id, store_id, profile_id, clock_in, clock_out, hourly_rate_cents_snapshot)
  select v_biz, v_port, v_staff, date_trunc('day', now()) - make_interval(days => g) + interval '10 hours',
         date_trunc('day', now()) - make_interval(days => g) + interval '17 hours', 4500
  from generate_series(1, 6) g;
  insert into public.time_entries (business_id, store_id, profile_id, clock_in, hourly_rate_cents_snapshot)
  values (v_biz, v_port, v_staff, now() - interval '2 hours', 4500);

  -- Card terminals: the Simulator, one terminal per store.
  insert into public.payment_connections (business_id, provider) values (v_biz, 'simulator') returning id into v_conn;
  insert into public.payment_terminals (business_id, connection_id, store_id, name, external_id)
  values (v_biz, v_conn, v_port, 'Port terminal', 'SIM-PORT01') returning id into v_term1;
  insert into public.payment_terminals (business_id, connection_id, store_id, name, external_id)
  values (v_biz, v_conn, v_shop, 'Dizengoff terminal', 'SIM-DIZ001') returning id into v_term2;

  -- Two payments charged straight on the terminal, waiting to be matched.
  insert into public.payment_events (business_id, connection_id, terminal_id, store_id, provider, kind, external_id,
    amount_cents, card_brand, card_last4, occurred_at)
  values
    (v_biz, v_conn, v_term1, v_port, 'simulator', 'payment', 'SEED-TX-0001', 12000, 'Visa', '4242', now() - interval '35 minutes'),
    (v_biz, v_conn, v_term1, v_port, 'simulator', 'payment', 'SEED-TX-0002', 26500, 'Mastercard', '5100', now() - interval '12 minutes');

  -- Show the logins (only here).
  perform set_config('wip.owner', v_owner_email, false);
  perform set_config('wip.staff', v_staff_email, false);
  perform set_config('wip.password', v_pw, false);
  raise notice 'Owner: %  Employee: %  Password: %', v_owner_email, v_staff_email, v_pw;
end $$;

-- Your logins (the password is shown only here — save it).
select 'Owner' as role, current_setting('wip.owner', true) as email, current_setting('wip.password', true) as password
union all
select 'Employee', current_setting('wip.staff', true), current_setting('wip.password', true);
