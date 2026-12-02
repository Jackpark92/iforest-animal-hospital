-- Preview-only smoke test. Run after cms-schema.sql and cms-rls.sql.
-- It writes inside a transaction and always rolls back.

begin;

with inserted_category as (
  insert into public.categories (content_type, slug, name)
  values ('health_info', 'preview-test', 'Preview test')
  returning id
)
insert into public.posts (content_type, slug, status, category_id, title, content_json, content_html, content_text, published_at)
select 'health_info', 'preview-public-post', 'published', id, 'Preview public post', '{}'::jsonb, '<p>public</p>', 'public', now()
from inserted_category;

insert into public.posts (content_type, slug, status, title, content_json, content_html, content_text)
values ('health_info', 'preview-draft-post', 'draft', 'Preview draft post', '{}'::jsonb, '<p>draft</p>', 'draft');

set local role anon;
select 'anonymous_published_count_should_be_1' as check_name, count(*) as actual
from public.posts where slug = 'preview-public-post';
select 'anonymous_draft_count_should_be_0' as check_name, count(*) as actual
from public.posts where slug = 'preview-draft-post';
reset role;

select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('content_admins', 'categories', 'tags', 'media_assets', 'posts', 'post_tags', 'post_media', 'post_revisions', 'legacy_case_mappings', 'migration_batches', 'migration_items', 'deployment_jobs', 'webhook_events', 'publication_state')
order by tablename;

rollback;
