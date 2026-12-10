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
