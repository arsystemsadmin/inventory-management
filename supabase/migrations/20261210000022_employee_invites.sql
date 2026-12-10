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
