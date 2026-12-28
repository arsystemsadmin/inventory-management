-- Employee login without email: generated username + one-time code, then PIN.
alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists pin_set boolean not null default true;
create unique index if not exists profiles_username_key
  on public.profiles (username) where username is not null;

-- New users: copy username / pin_set from app_metadata (set by the owner flow).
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
  v_username    text := nullif(trim(new.raw_app_meta_data ->> 'username'), '');
begin
  if v_business_id is null then
    insert into public.businesses (name)
    values (coalesce(v_biz_name, v_full_name || '''s business'))
    returning id into v_business_id;
    v_role := 'owner';
  end if;

  insert into public.profiles (id, business_id, full_name, email, role, username, pin_set)
  values (new.id, v_business_id, v_full_name, coalesce(new.email, ''), v_role,
          v_username, v_username is null);
  return new;
end $$;
