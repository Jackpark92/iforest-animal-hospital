-- Run only in the Preview Supabase SQL Editor. This never invents source URLs
-- or dates: it updates posts only when their HTML contains exactly one distinct
-- direct Naver post URL. Run the preview query first and keep its result.

-- 1) Review rows that can be updated safely.
with candidates as (
  select p.id, p.title, trim(m.url_match[1]) as source_url
  from public.posts p
  cross join lateral regexp_matches(
    coalesce(p.content_html, ''),
    '(https?://(m[.])?blog[.]naver[.]com/[A-Za-z0-9_-]+/[0-9]+)',
    'g'
  ) as m(url_match)
  where nullif(trim(p.source_url), '') is null
), unique_candidates as (
  select id, min(title) as title, min(source_url) as source_url
  from candidates
  group by id
  having count(distinct source_url) = 1
)
select id, title, source_url, regexp_replace(source_url, '^.*/', '') as source_post_id
from unique_candidates
order by title;

-- 2) Apply only the exact matches reviewed above. Re-running is safe because
-- rows with source_url already present are ignored.
with candidates as (
  select p.id, trim(m.url_match[1]) as source_url
  from public.posts p
  cross join lateral regexp_matches(
    coalesce(p.content_html, ''),
    '(https?://(m[.])?blog[.]naver[.]com/[A-Za-z0-9_-]+/[0-9]+)',
    'g'
  ) as m(url_match)
  where nullif(trim(p.source_url), '') is null
), unique_candidates as (
  select id, min(source_url) as source_url
  from candidates
  group by id
  having count(distinct source_url) = 1
), globally_unique_candidates as (
  select source_url
  from candidates
  group by source_url
  having count(distinct id) = 1
), resolved_candidates as (
  select u.id, u.source_url
  from unique_candidates u
  join globally_unique_candidates g using (source_url)
)
update public.posts p
set source_platform = 'naver_blog',
    source_url = u.source_url,
    source_post_id = regexp_replace(u.source_url, '^.*/', '')
from resolved_candidates u
where p.id = u.id
  and nullif(trim(p.source_url), '') is null
  and not exists (
    select 1 from public.posts existing
    where existing.source_platform = 'naver_blog'
      and existing.source_post_id = regexp_replace(u.source_url, '^.*/', '')
  );

-- 3) Review all posts still requiring manual confirmation. Do not fill
-- original_published_at without an authoritative original publication date.
select id, title, content_type, source_url, original_published_at
from public.posts
where source_url is null or original_published_at is null
order by title;

-- 4) Optional classification repair for legacy health_info posts categorized
-- as hospital news. It preserves every post and moves it to one dedicated
-- hospital-news category without deleting the old category record.
begin;
insert into public.categories (content_type, slug, name, sort_order)
values ('hospital_news', 'hospital-news', '병원 소식', 10)
on conflict (content_type, slug) do update
set name = excluded.name, sort_order = excluded.sort_order, is_active = true, updated_at = now();

with hospital_category as (
  select id from public.categories
  where content_type = 'hospital_news' and slug = 'hospital-news'
)
update public.posts p
set content_type = 'hospital_news', category_id = h.id
from public.categories legacy
cross join hospital_category h
where p.category_id = legacy.id
  and p.content_type = 'health_info'
  and replace(replace(legacy.name, ' ', ''), '·', '') in ('병원소식', '병원뉴스', '공지사항');

update public.categories legacy
set is_active = false, updated_at = now()
where legacy.content_type = 'health_info'
  and replace(replace(legacy.name, ' ', ''), '·', '') in ('병원소식', '병원뉴스', '공지사항')
  and not exists (select 1 from public.posts p where p.category_id = legacy.id);
commit;
