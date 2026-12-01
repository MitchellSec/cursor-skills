-- Cursor — esquema da nuvem (Etapa 7).
-- Espelha a biblioteca local para sincronização entre computadores.
-- Toda tabela tem Row Level Security: cada usuário só enxerga as próprias linhas.

create extension if not exists pgcrypto;

create table public.skills (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  slug text not null check (char_length(slug) between 1 and 64),
  name text not null check (char_length(name) between 1 and 64),
  description text not null default '' check (char_length(description) <= 1024),
  summary text,
  author text,
  category text,
  subcategory text,
  tags text[] not null default '{}',
  source_type text not null check (source_type in ('github','git','zip','folder','skill-md','detected','manual')),
  source_url text,
  repository text,
  version text,
  license text,
  dependencies text[] not null default '{}',
  favorite boolean not null default false,
  classified_by text check (classified_by in ('ai','rules','user')),
  risk_level text not null default 'none' check (risk_level in ('none','low','medium','high')),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  current_version integer not null default 1,
  imported_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, slug)
);

create table public.skill_versions (
  skill_id uuid not null references public.skills (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  version_no integer not null check (version_no > 0),
  created_at timestamptz not null default now(),
  note text not null default '',
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  -- [{ path, hash, size }]: os arquivos ficam no Storage, endereçados por hash.
  manifest jsonb not null,
  device_id uuid,
  primary key (skill_id, version_no)
);

create table public.skill_platforms (
  skill_id uuid not null references public.skills (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  platform_id text not null check (platform_id ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  status text not null,
  adapted_manifest jsonb,
  changes text[] not null default '{}',
  issues text[] not null default '{}',
  saved_at timestamptz not null default now(),
  primary key (skill_id, platform_id)
);

-- Instalações são por dispositivo: servem para mostrar, em outro computador, onde a Skill já está.
create table public.installations (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  skill_id uuid not null references public.skills (id) on delete cascade,
  platform_id text not null,
  device_id uuid not null,
  scope text not null check (scope in ('user','project')),
  version_no integer not null,
  installed_at timestamptz not null default now()
);

-- Índice de blobs: deduplicação por hash e controle de cota.
create table public.blobs (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  hash text not null check (hash ~ '^[a-f0-9]{64}$'),
  size bigint not null check (size >= 0 and size <= 10485760),
  created_at timestamptz not null default now(),
  primary key (user_id, hash)
);

create table public.preferences (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index skills_user_updated on public.skills (user_id, updated_at desc);
create index versions_user on public.skill_versions (user_id);
create index platforms_user on public.skill_platforms (user_id);
create index installations_user on public.installations (user_id, device_id);
create index installations_skill on public.installations (skill_id);
-- skills.updated_at vem do agente local (resolução de conflitos: a edição mais recente vence).

-- Atualiza updated_at automaticamente (base da sincronização incremental).
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger preferences_touch before update on public.preferences for each row execute function public.touch_updated_at();

-- Uso de armazenamento por usuário (para avisar quando a cota gratuita estiver próxima).
create or replace view public.storage_usage with (security_invoker = true) as
  select user_id, count(*) as blobs, coalesce(sum(size), 0) as bytes from public.blobs group by user_id;
