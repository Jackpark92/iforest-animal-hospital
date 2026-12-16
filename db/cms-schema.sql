-- CMS v2 foundation. This migration is additive: it does not alter or remove
-- the existing case_admins, cases, or case-images resources.

create extension if not exists pgcrypto;

create table if not exists public.content_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'editor' check (role in ('editor', 'publisher', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  content_type text not null check (content_type in ('health_info', 'treatment_case', 'hospital_news')),
  slug text not null,
  name text not null,
  description text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (content_type, slug)
);

create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  storage_bucket text not null default 'cms-media',
  storage_path text not null unique,
  original_filename text not null,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif', 'video/mp4')),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 10485760),
  width integer check (width > 0),
  height integer check (height > 0),
  alt_text text not null default '',
  sha256 text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (sha256)
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  content_type text not null check (content_type in ('health_info', 'treatment_case', 'hospital_news')),
  slug text not null,
  status text not null default 'draft' check (status in ('draft', 'private', 'published', 'archived')),
  category_id uuid references public.categories(id) on delete set null,
  animal_species text check (animal_species in ('dog', 'cat')),
  title text not null,
  excerpt text not null default '',
  content_json jsonb not null default '{}'::jsonb,
  content_html text not null default '',
  content_text text not null default '',
  featured_media_id uuid references public.media_assets(id) on delete set null,
  seo_title text,
  seo_description text,
  source_platform text,
  source_url text,
  source_post_id text,
  original_published_at timestamptz,
  published_at timestamptz,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  migrated_at timestamptz,
  unique (content_type, slug),
  unique (source_platform, source_post_id)
);

create table if not exists public.post_tags (
  post_id uuid not null references public.posts(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, tag_id)
);

create table if not exists public.post_media (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  media_id uuid not null references public.media_assets(id) on delete restrict,
  role text not null default 'body' check (role in ('featured', 'body', 'inline')),
  node_id text,
  sort_order integer not null default 0,
  alt_text text not null default '',
  caption text,
  alignment text check (alignment in ('left', 'center', 'right', 'full')),
  display_width integer check (display_width between 1 and 2400),
  created_at timestamptz not null default now(),
  unique (post_id, media_id, role)
);

create table if not exists public.post_revisions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  revision_number integer not null,
  snapshot jsonb not null,
  change_summary text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (post_id, revision_number)
);

create table if not exists public.legacy_case_mappings (
  legacy_case_id text primary key,
  post_id uuid references public.posts(id) on delete set null,
  legacy_slug text,
  legacy_url text,
  redirect_status integer not null default 301 check (redirect_status in (301, 302)),
  migration_status text not null default 'pending' check (migration_status in ('pending', 'mapped', 'skipped', 'manual_review')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.migration_batches (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (source_type in ('naver_backup', 'legacy_cases', 'legacy_static')),
  source_filename text,
  source_sha256 text,
  status text not null default 'dry_run' check (status in ('dry_run', 'running', 'completed', 'failed', 'cancelled')),
  report jsonb not null default '{}'::jsonb,
  started_by uuid references auth.users(id),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.migration_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.migration_batches(id) on delete cascade,
  source_identifier text not null,
  source_url text,
  source_hash text,
  target_post_id uuid references public.posts(id) on delete set null,
  status text not null check (status in ('pending', 'imported', 'skipped', 'failed', 'manual_review')),
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, source_identifier)
);

create table if not exists public.deployment_jobs (
  id uuid primary key default gen_random_uuid(),
  requested_revision bigint not null,
  deployed_revision bigint,
  status text not null default 'queued' check (status in ('queued', 'triggered', 'building', 'succeeded', 'failed', 'canceled')),
  deployment_id text unique,
  deployment_url text,
  attempts integer not null default 0 check (attempts >= 0),
  requested_by uuid references auth.users(id),
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  last_error text,
  metadata jsonb not null default '{}'::jsonb
);

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'vercel',
  event_id text not null,
  event_type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  unique (provider, event_id)
);

create table if not exists public.publication_state (
  singleton boolean primary key default true check (singleton),
  requested_revision bigint not null default 0,
  deployed_revision bigint not null default 0,
  active_job_id uuid references public.deployment_jobs(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.publication_state (singleton) values (true)
on conflict (singleton) do nothing;

create or replace function public.queue_preview_deployment(p_requested_by uuid)
returns table(job_id uuid, should_trigger boolean, requested_revision bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  next_revision bigint;
  active_job uuid;
begin
  if auth.role() <> 'service_role' and (
    auth.uid() is null
    or auth.uid() <> p_requested_by
    or not public.is_content_admin()
  ) then
    raise exception 'Administrator access is required.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtext('iforest-preview-deployment'));
  -- Qualify the target table so this keeps working when the return column and
  -- PL/pgSQL variable share the same name.
  update public.publication_state as state
  set requested_revision = state.requested_revision + 1, updated_at = now()
  where state.singleton = true
  returning state.requested_revision into next_revision;

  select active_job_id into active_job from public.publication_state where singleton = true;
  if active_job is not null and exists (select 1 from public.deployment_jobs where id = active_job and status in ('queued', 'triggered', 'building')) then
    return query select active_job, false, next_revision;
    return;
  end if;

  insert into public.deployment_jobs (requested_revision, requested_by)
  values (next_revision, p_requested_by)
  returning id into active_job;
  update public.publication_state set active_job_id = active_job, updated_at = now() where singleton = true;
  return query select active_job, true, next_revision;
end;
$$;

revoke all on function public.queue_preview_deployment(uuid) from public, anon;
grant execute on function public.queue_preview_deployment(uuid) to authenticated, service_role;

create or replace function public.start_pending_preview_deployment()
returns table(job_id uuid, should_trigger boolean, requested_revision bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  next_revision bigint;
  active_job uuid;
begin
  perform pg_advisory_xact_lock(hashtext('iforest-preview-deployment'));
  select state.requested_revision, state.active_job_id
  into next_revision, active_job
  from public.publication_state as state
  where state.singleton = true;

  if active_job is not null and exists (
    select 1 from public.deployment_jobs
    where id = active_job and status in ('queued', 'triggered', 'building')
  ) then
    return query select active_job, false, next_revision;
    return;
  end if;

  if next_revision <= (
    select state.deployed_revision
    from public.publication_state as state
    where state.singleton = true
  ) then
    return;
  end if;

  insert into public.deployment_jobs (requested_revision)
  values (next_revision)
  returning id into active_job;
  update public.publication_state
  set active_job_id = active_job, updated_at = now()
  where singleton = true;
  return query select active_job, true, next_revision;
end;
$$;

revoke all on function public.start_pending_preview_deployment() from public, anon, authenticated;
grant execute on function public.start_pending_preview_deployment() to service_role;

create index if not exists posts_public_idx on public.posts(status, content_type, published_at desc);
create index if not exists posts_category_idx on public.posts(category_id, status, published_at desc);
create index if not exists post_media_post_idx on public.post_media(post_id, sort_order);
create index if not exists migration_items_source_idx on public.migration_items(source_identifier, source_hash);
create unique index if not exists deployment_jobs_single_active_idx
  on public.deployment_jobs ((true))
  where status in ('queued', 'triggered', 'building');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cms-media',
  'cms-media',
  true,
  52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'video/mp4']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

comment on table public.legacy_case_mappings is
  'Compatibility map for legacy case.html?id= URLs. This is populated before any public redirect is generated.';

comment on table public.publication_state is
  'Singleton used by the publish worker to coalesce changes while a Vercel deployment is active.';

-- Bootstrap is intentionally manual. Run this only after creating an auth user:
-- insert into public.content_admins (user_id, email, role)
-- values ('AUTH_USER_UUID', 'admin@example.com', 'admin');
