-- Rack photos: a photo of a physical rail / tray, with each item on it marked
-- by a box that links to that piece. Boxes are fractions of the photo
-- (0..1), so they fit the photo at any screen size.

create table if not exists public.rack_photos (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null default public.current_business_id(),
  store_id     uuid not null,
  name         text not null default '' check (length(name) <= 60),
  image_path   text not null check (length(image_path) between 1 and 300),
  -- Optional photo from behind the rack, used to fill in item sides hidden in front.
  back_image_path text check (back_image_path is null or length(back_image_path) between 1 and 300),
  -- [{ "item_id": uuid, "x": 0.1, "y": 0.2, "w": 0.15, "h": 0.6 }, …]
  spots        jsonb not null default '[]'::jsonb
               check (jsonb_typeof(spots) = 'array' and jsonb_array_length(spots) <= 80),
  created_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  foreign key (store_id, business_id) references public.stores (id, business_id) on delete cascade
);
create index if not exists rack_photos_store_idx on public.rack_photos (store_id, created_at desc);

alter table public.rack_photos enable row level security;
revoke all on public.rack_photos from anon;
grant select, insert, update, delete on public.rack_photos to authenticated;

-- Same people who see and add the store's items.
drop policy if exists rack_photos_select on public.rack_photos;
create policy rack_photos_select on public.rack_photos for select to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id)));
drop policy if exists rack_photos_insert on public.rack_photos;
create policy rack_photos_insert on public.rack_photos for insert to authenticated
  with check (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id))
              and created_by = auth.uid());
drop policy if exists rack_photos_update on public.rack_photos;
create policy rack_photos_update on public.rack_photos for update to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id)))
  with check (business_id = public.current_business_id() and (public.is_owner() or public.is_store_member(store_id)));
-- Removing a whole rack photo: the owner, or whoever took it.
drop policy if exists rack_photos_delete on public.rack_photos;
create policy rack_photos_delete on public.rack_photos for delete to authenticated
  using (business_id = public.current_business_id() and (public.is_owner() or created_by = auth.uid()));
