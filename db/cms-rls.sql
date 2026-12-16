-- CMS v2 RLS policies. Apply after cms-schema.sql.
-- This file is additive and leaves existing case CMS policies intact.

-- Policies do not support CREATE IF NOT EXISTS. Dropping only policies owned by
-- this CMS migration makes the script safe to re-run in the Preview project.
drop policy if exists "Content admins can read admin roles" on public.content_admins;
drop policy if exists "Content admins can manage admin roles" on public.content_admins;
drop policy if exists "Active categories are public" on public.categories;
drop policy if exists "Content admins manage categories" on public.categories;
drop policy if exists "Tags are public" on public.tags;
drop policy if exists "Content admins manage tags" on public.tags;
drop policy if exists "Published posts are public" on public.posts;
drop policy if exists "Content admins manage posts" on public.posts;
drop policy if exists "Published post tags are public" on public.post_tags;
drop policy if exists "Content admins manage post tags" on public.post_tags;
drop policy if exists "Published post media is public" on public.post_media;
drop policy if exists "Content admins manage post media" on public.post_media;
drop policy if exists "Published media metadata is public" on public.media_assets;
drop policy if exists "Content admins manage media metadata" on public.media_assets;
drop policy if exists "Content admins manage revisions" on public.post_revisions;
drop policy if exists "Content admins manage legacy maps" on public.legacy_case_mappings;
drop policy if exists "Content admins manage migration batches" on public.migration_batches;
drop policy if exists "Content admins manage migration items" on public.migration_items;
drop policy if exists "Content admins manage deployment jobs" on public.deployment_jobs;
drop policy if exists "Content admins manage webhook events" on public.webhook_events;
drop policy if exists "Content admins read publication state" on public.publication_state;
drop policy if exists "Content admins manage publication state" on public.publication_state;
drop policy if exists "Public can read CMS media" on storage.objects;
drop policy if exists "Content admins upload CMS media" on storage.objects;
drop policy if exists "Content admins update CMS media" on storage.objects;
drop policy if exists "Content admins delete CMS media" on storage.objects;

create or replace function public.is_content_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.content_admins
    where user_id = auth.uid()
  );
$$;

grant execute on function public.is_content_admin() to anon, authenticated;

alter table public.content_admins enable row level security;
alter table public.categories enable row level security;
alter table public.tags enable row level security;
alter table public.media_assets enable row level security;
alter table public.posts enable row level security;
alter table public.post_tags enable row level security;
alter table public.post_media enable row level security;
alter table public.post_revisions enable row level security;
alter table public.legacy_case_mappings enable row level security;
alter table public.migration_batches enable row level security;
alter table public.migration_items enable row level security;
alter table public.deployment_jobs enable row level security;
alter table public.webhook_events enable row level security;
alter table public.publication_state enable row level security;

grant usage on schema public to anon, authenticated;
-- Edge Functions use the service role, not browser credentials. Keep these
-- grants explicit so the deployment worker can update state under RLS.
grant select, update on public.publication_state to service_role;
grant select, insert, update on public.deployment_jobs to service_role;
grant select on public.categories, public.tags, public.posts, public.post_tags, public.post_media, public.media_assets to anon, authenticated;
grant insert, update, delete on public.categories, public.tags, public.posts, public.post_tags, public.post_media, public.media_assets, public.post_revisions, public.legacy_case_mappings, public.migration_batches, public.migration_items, public.deployment_jobs, public.webhook_events, public.publication_state to authenticated;
grant select on public.content_admins, public.post_revisions, public.legacy_case_mappings, public.migration_batches, public.migration_items, public.deployment_jobs, public.webhook_events, public.publication_state to authenticated;

create policy "Content admins can read admin roles" on public.content_admins for select to authenticated using (public.is_content_admin());
create policy "Content admins can manage admin roles" on public.content_admins for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());

create policy "Active categories are public" on public.categories for select to anon, authenticated using (is_active);
create policy "Content admins manage categories" on public.categories for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Tags are public" on public.tags for select to anon, authenticated using (true);
create policy "Content admins manage tags" on public.tags for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());

create policy "Published posts are public" on public.posts for select to anon, authenticated using (status = 'published' and published_at is not null);
create policy "Content admins manage posts" on public.posts for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Published post tags are public" on public.post_tags for select to anon, authenticated using (exists (select 1 from public.posts where id = post_id and status = 'published' and published_at is not null));
create policy "Content admins manage post tags" on public.post_tags for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Published post media is public" on public.post_media for select to anon, authenticated using (exists (select 1 from public.posts where id = post_id and status = 'published' and published_at is not null));
create policy "Content admins manage post media" on public.post_media for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Published media metadata is public" on public.media_assets for select to anon, authenticated using (exists (select 1 from public.post_media pm join public.posts p on p.id = pm.post_id where pm.media_id = media_assets.id and p.status = 'published' and p.published_at is not null));
create policy "Content admins manage media metadata" on public.media_assets for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());

create policy "Content admins manage revisions" on public.post_revisions for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Content admins manage legacy maps" on public.legacy_case_mappings for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());

-- Static Preview builds read this narrowly-scoped published-content snapshot.
-- It avoids direct embedded-relation queries while exposing no drafts/private data.
create or replace function public.cms_public_posts()
returns table (
  id uuid,
  content_type text,
  slug text,
  category_id uuid,
  animal_species text,
  title text,
  excerpt text,
  content_html text,
  content_text text,
  seo_title text,
  seo_description text,
  original_published_at timestamptz,
  published_at timestamptz,
  updated_at timestamptz,
  source_url text,
  featured_media jsonb,
  category jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id, p.content_type, p.slug, p.category_id, p.animal_species, p.title, p.excerpt,
    p.content_html, p.content_text, p.seo_title, p.seo_description,
    p.original_published_at, p.published_at, p.updated_at, p.source_url,
    case when media.id is null then null else jsonb_build_object(
      'storage_bucket', media.storage_bucket,
      'storage_path', media.storage_path,
      'alt_text', media.alt_text
    ) end,
    case when category.id is null then null else jsonb_build_object(
      'name', category.name,
      'slug', category.slug
    ) end
  from public.posts p
  left join public.media_assets media on media.id = p.featured_media_id
  left join public.categories category on category.id = p.category_id
  where p.status = 'published' and p.published_at is not null;
$$;

revoke all on function public.cms_public_posts() from public;
grant execute on function public.cms_public_posts() to anon, authenticated;
create policy "Content admins manage migration batches" on public.migration_batches for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Content admins manage migration items" on public.migration_items for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Content admins manage deployment jobs" on public.deployment_jobs for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Content admins manage webhook events" on public.webhook_events for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());
create policy "Content admins read publication state" on public.publication_state for select to authenticated using (public.is_content_admin());
create policy "Content admins manage publication state" on public.publication_state for all to authenticated using (public.is_content_admin()) with check (public.is_content_admin());

create policy "Public can read CMS media" on storage.objects for select to anon, authenticated using (bucket_id = 'cms-media');
create policy "Content admins upload CMS media" on storage.objects for insert to authenticated with check (bucket_id = 'cms-media' and public.is_content_admin());
create policy "Content admins update CMS media" on storage.objects for update to authenticated using (bucket_id = 'cms-media' and public.is_content_admin()) with check (bucket_id = 'cms-media' and public.is_content_admin());
create policy "Content admins delete CMS media" on storage.objects for delete to authenticated using (bucket_id = 'cms-media' and public.is_content_admin());
