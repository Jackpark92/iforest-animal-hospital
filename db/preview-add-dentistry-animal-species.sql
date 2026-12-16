-- Preview Supabase only. Do not run this against production.
-- Adds one reusable animal-species field without moving, copying, or deleting posts.
begin;

set local lock_timeout = '5s';

alter table public.posts add column if not exists animal_species text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'posts_animal_species_check'
      and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint posts_animal_species_check
      check (animal_species in ('dog', 'cat'));
  end if;
end;
$$;

-- These 23 records were classified only where the patient species is explicit
-- in the migrated title or body. Existing post content and category IDs stay intact.
with classified(id, animal_species) as (
  values
    ('735c1b5d-1514-4986-8735-715e2c45305e'::uuid, 'cat'),
    ('99792dce-b7ea-4cb2-a0d1-249b42b61d11'::uuid, 'cat'),
    ('5f3a4057-2ce8-47f7-b1d2-8770f108a607'::uuid, 'dog'),
    ('67fdd830-3fbb-4da9-85c7-fde35b73200f'::uuid, 'cat'),
    ('002a562e-ed69-43db-9367-5607b5fe8180'::uuid, 'dog'),
    ('7505a600-f92c-44f1-ab1b-212032240423'::uuid, 'dog'),
    ('66013683-9506-45a6-ab78-b3b96a7e1953'::uuid, 'dog'),
    ('5c013a99-f7c4-48a2-9342-24331dd65eb1'::uuid, 'dog'),
    ('4e2458de-df9f-4f7e-a9d0-9500b1e23dc4'::uuid, 'dog'),
    ('33f6ac50-b2c7-44b5-a3b8-d0e83f178e3d'::uuid, 'dog'),
    ('10003939-2b3d-4e5b-83e4-b8dbb39aef5a'::uuid, 'dog'),
    ('2a61557a-ed75-4c99-b2cd-9b38b1170f74'::uuid, 'dog'),
    ('a29dce0e-87b8-4a5d-83c7-dfbb63fe052c'::uuid, 'dog'),
    ('d8801412-6237-47c4-bfcc-2e5da3676b48'::uuid, 'cat'),
    ('ee214760-4eac-4c4d-ac15-076a01c567a5'::uuid, 'cat'),
    ('4791a580-19e7-4a51-8282-e6d22dd8e808'::uuid, 'cat'),
    ('43f6552b-c37c-4500-9237-f9443cb50924'::uuid, 'cat'),
    ('34ade5f2-8d1c-403c-8e60-bc11694fed30'::uuid, 'dog'),
    ('8042d75f-af13-4706-bffc-7d2840c69227'::uuid, 'cat'),
    ('6db09c28-1184-4e1c-a898-6ba667f30120'::uuid, 'dog'),
    ('e342c93e-afa2-4fd8-8d15-58e6889dd780'::uuid, 'cat'),
    ('5d78f6d3-882b-4364-b451-d42d79d524df'::uuid, 'cat'),
    ('bbaabcad-4199-4147-a041-b61e4955dc45'::uuid, 'dog')
)
update public.posts p
set animal_species = classified.animal_species,
    updated_at = now()
from classified
cross join public.categories c
where p.id = classified.id
  and p.content_type = 'treatment_case'
  and c.id = p.category_id
  and c.slug = 'dentistry';

-- The public static builder reads this narrowly scoped function. Recreate it
-- so species is available for the dentistry filters and cat-care cross-listing.
drop function if exists public.cms_public_posts();

create function public.cms_public_posts()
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

commit;

-- Verification: expected dentistry_count = 23 and unclassified_count = 0.
select
  count(*) filter (where p.animal_species = 'dog') as dog_count,
  count(*) filter (where p.animal_species = 'cat') as cat_count,
  count(*) filter (where p.animal_species is null) as unclassified_count,
  count(*) as dentistry_count
from public.posts p
join public.categories c on c.id = p.category_id
where p.content_type = 'treatment_case'
  and c.slug = 'dentistry';
