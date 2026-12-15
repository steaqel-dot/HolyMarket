-- Owner-uploaded pictures (category cards, lot covers, section cards).
-- Files live in the public Storage bucket "media"; this table maps a slot
-- (e.g. "cat.steam", "cover.telegram", "hub.gifts") to its current file.
-- Only the api function (service role) writes; buyers read the map via /api/media.

create table if not exists public.media (
  slot        text primary key,
  path        text not null,             -- object path in the "media" bucket
  url         text not null,             -- public URL
  bytes       integer not null,
  width       integer,
  height      integer,
  updated_at  timestamptz not null default now(),
  updated_by  bigint,                    -- admin telegram id
  constraint media_slot check (slot ~ '^[a-z0-9][a-z0-9._-]{1,63}$')
);
alter table public.media enable row level security;

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('media', 'media', true, 2000000, array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do update set public = true, file_size_limit = 2000000,
      allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];
  end if;
end $$;
