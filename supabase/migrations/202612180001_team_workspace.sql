-- Boxline shared team workspace
-- Apply with: supabase db push
-- All business data is private to authenticated workspace members.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  role text not null default 'operator' check (role in ('admin', 'manager', 'operator')),
  created_at timestamptz not null default now()
);

create table if not exists public.order_records (
  id text primary key,
  customer text not null default '',
  status text not null default 'Needs review',
  data jsonb not null default '{}'::jsonb,
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists order_records_updated_at_idx
  on public.order_records (updated_at desc);
create index if not exists order_records_customer_idx
  on public.order_records (customer);
create index if not exists order_records_status_idx
  on public.order_records (status);

create table if not exists public.order_events (
  id bigint generated always as identity primary key,
  order_id text not null references public.order_records(id) on delete cascade,
  actor_id uuid not null references auth.users(id),
  event_type text not null,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);
create index if not exists order_events_order_created_idx
  on public.order_events (order_id, created_at desc);

create or replace function public.boxline_is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'manager')
  );
$$;

create or replace function public.boxline_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.boxline_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists boxline_auth_user_created on auth.users;
create trigger boxline_auth_user_created
  after insert on auth.users
  for each row execute function public.boxline_handle_new_user();

create or replace function public.boxline_touch_order()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  new.updated_by = (select auth.uid());
  if tg_op = 'UPDATE' and not public.boxline_is_manager()
     and new.status is distinct from old.status then
    raise exception 'Only managers and admins can change order status';
  end if;
  return new;
end;
$$;

drop trigger if exists boxline_order_touch on public.order_records;
create trigger boxline_order_touch
  before update on public.order_records
  for each row execute function public.boxline_touch_order();

create or replace function public.boxline_log_order_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.order_events (order_id, actor_id, event_type, after_data)
    values (new.id, (select auth.uid()), 'created',
      jsonb_build_object('customer', new.customer, 'status', new.status, 'data', new.data));
    return new;
  end if;
  insert into public.order_events (order_id, actor_id, event_type, before_data, after_data)
  values (new.id, (select auth.uid()), 'updated',
    jsonb_build_object('customer', old.customer, 'status', old.status, 'data', old.data),
    jsonb_build_object('customer', new.customer, 'status', new.status, 'data', new.data));
  return new;
end;
$$;

drop trigger if exists boxline_order_audit on public.order_records;
create trigger boxline_order_audit
  after insert or update on public.order_records
  for each row execute function public.boxline_log_order_event();

alter table public.profiles enable row level security;
alter table public.order_records enable row level security;
alter table public.order_events enable row level security;

-- Explicit table privileges complement row-level security policies.
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.order_records to authenticated;
grant select on public.order_events to authenticated;

drop policy if exists "Members read own profile" on public.profiles;
create policy "Members read own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.boxline_is_admin());

drop policy if exists "Admins update profiles" on public.profiles;
create policy "Admins update profiles"
  on public.profiles for update to authenticated
  using (public.boxline_is_admin())
  with check (public.boxline_is_admin());

drop policy if exists "Members read shared orders" on public.order_records;
create policy "Members read shared orders"
  on public.order_records for select to authenticated
  using (true);

drop policy if exists "Members create orders" on public.order_records;
create policy "Members create orders"
  on public.order_records for insert to authenticated
  with check (created_by = (select auth.uid()) and updated_by = (select auth.uid()));

drop policy if exists "Members update shared orders" on public.order_records;
create policy "Members update shared orders"
  on public.order_records for update to authenticated
  using (true)
  with check (updated_by = (select auth.uid()));

drop policy if exists "Admins delete orders" on public.order_records;
create policy "Admins delete orders"
  on public.order_records for delete to authenticated
  using (public.boxline_is_admin());

drop policy if exists "Managers read order history" on public.order_events;
create policy "Managers read order history"
  on public.order_events for select to authenticated
  using (public.boxline_is_manager());

-- Private file bucket. Store objects as: <order-id>/<filename>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'boxline-order-files',
  'boxline-order-files',
  false,
  20971520,
  array[
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv'
  ]
)
on conflict (id) do update
set public = false, file_size_limit = 20971520,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Members read order files" on storage.objects;
create policy "Members read order files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'boxline-order-files'
    and exists (select 1 from public.order_records o
      where o.id = (storage.foldername(name))[1])
  );

drop policy if exists "Members upload order files" on storage.objects;
create policy "Members upload order files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'boxline-order-files'
    and exists (select 1 from public.order_records o
      where o.id = (storage.foldername(name))[1])
  );

drop policy if exists "Members replace order files" on storage.objects;
create policy "Members replace order files"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'boxline-order-files'
    and exists (select 1 from public.order_records o
      where o.id = (storage.foldername(name))[1])
  )
  with check (
    bucket_id = 'boxline-order-files'
    and exists (select 1 from public.order_records o
      where o.id = (storage.foldername(name))[1])
  );

drop policy if exists "Admins delete order files" on storage.objects;
create policy "Admins delete order files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'boxline-order-files' and public.boxline_is_admin());

-- Enable realtime for live order updates across employee devices.
do $$
begin
  alter publication supabase_realtime add table public.order_records;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;
