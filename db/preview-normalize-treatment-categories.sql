-- Preview Supabase only. This migration is idempotent and does not delete posts,
-- media, titles, bodies, original dates, or URLs.
begin;

-- Keep one active, canonical category set for treatment cases.
insert into public.categories (content_type, slug, name, sort_order, is_active)
values
  ('treatment_case', 'orthopedics', '정형외과', 10, true),
  ('treatment_case', 'general-surgery-oncology', '일반외과·종양수술', 20, true),
  ('treatment_case', 'dentistry', '치과', 30, true),
  ('treatment_case', 'internal-medicine-senior', '내과·노령질환', 40, true),
  ('treatment_case', 'cardiac-checkup', '심장·건강검진', 50, true),
  ('treatment_case', 'ophthalmology', '안과', 60, true),
  ('treatment_case', 'cat-care', '고양이 특화진료', 70, true)
on conflict (content_type, slug) do update
set name = excluded.name,
    sort_order = excluded.sort_order,
    is_active = true,
    updated_at = now();

-- Reuse existing assignments even where old display names used spaces instead
-- of a middle dot. Category IDs now point at the seven canonical rows above.
with aliases(source_key, target_slug) as (
  values
    ('정형외과', 'orthopedics'), ('orthopedics', 'orthopedics'),
    ('일반외과종양수술', 'general-surgery-oncology'), ('일반외과및종양수술', 'general-surgery-oncology'), ('generalsurgeryoncology', 'general-surgery-oncology'),
    ('치과', 'dentistry'), ('dentistry', 'dentistry'),
    ('내과노령질환', 'internal-medicine-senior'), ('내과및노령질환', 'internal-medicine-senior'), ('internalmedicinesenior', 'internal-medicine-senior'),
    ('심장건강검진', 'cardiac-checkup'), ('cardiaccheckup', 'cardiac-checkup'),
    ('안과', 'ophthalmology'), ('ophthalmology', 'ophthalmology'),
    ('고양이특화진료', 'cat-care'), ('고양이진료', 'cat-care'), ('catcare', 'cat-care')
), canonical as (
  select id, slug from public.categories where content_type = 'treatment_case'
)
update public.posts p
set category_id = target.id,
    updated_at = now()
from public.categories current_category
join aliases a on regexp_replace(lower(coalesce(current_category.name, current_category.slug)), '[[:space:]·ㆍ_-]', '', 'g') = a.source_key
join canonical target on target.slug = a.target_slug
where p.content_type = 'treatment_case'
  and p.category_id = current_category.id
  and p.category_id is distinct from target.id;

-- Only former "other" and unclassified treatment posts are considered here.
-- Disease and treatment terms deliberately take precedence over animal species.
with canonical as (
  select id, slug from public.categories where content_type = 'treatment_case'
), candidates as (
  select p.id,
    lower(concat_ws(' ', p.title, p.excerpt, p.content_text, p.content_html)) as text
  from public.posts p
  left join public.categories c on c.id = p.category_id
  where p.content_type = 'treatment_case'
    and (p.category_id is null or regexp_replace(lower(coalesce(c.name, c.slug)), '[[:space:]·ㆍ_-]', '', 'g') in ('기타치료사례', 'othercases'))
), classified as (
  select id, case
    when text ~ '(치아|치주|구내염|스케일링|발치|치근|치아흡수)' then 'dentistry'
    when text ~ '(각막|안과|안구|포도막|녹내장|결막|안충|눈[[:space:]]*질환)' then 'ophthalmology'
    when text ~ '(슬개|십자인대|골절|고관절|관절|tplo|ctwo|정형)' then 'orthopedics'
    when text ~ '(심장|심부전|폐수종|심장초음파)' then 'cardiac-checkup'
    when text ~ '(자궁축농|유선종양|비장종양|방광결석|이물|내시경|종양|크라이오|냉동치료)' then 'general-surgery-oncology'
    when text ~ '(쿠싱|당뇨|갑상선|외이염|피부염|인슐린|간질환|췌장염|내과|호르몬)' then 'internal-medicine-senior'
    when text ~ '(고양이|묘|신부전|신장병|요로|배뇨|귀진드기|아세트아미노펜|피부사상균)' then 'cat-care'
  end as target_slug
  from candidates
)
update public.posts p
set category_id = target.id,
    updated_at = now()
from classified c
join canonical target on target.slug = c.target_slug
where p.id = c.id
  and c.target_slug is not null;

-- Hide the old category only after all its posts were safely reassigned.
update public.categories legacy
set is_active = false,
    updated_at = now()
where legacy.content_type = 'treatment_case'
  and legacy.slug = 'other-cases'
  and not exists (
    select 1 from public.posts p where p.category_id = legacy.id
  );

commit;

-- Review only: any rows returned below need a human classification. They remain
-- unchanged, and the old category stays active until this result is empty.
select p.id, p.title, c.name as current_category, p.source_url
from public.posts p
left join public.categories c on c.id = p.category_id
where p.content_type = 'treatment_case'
  and (p.category_id is null or regexp_replace(lower(coalesce(c.name, c.slug)), '[[:space:]·ㆍ_-]', '', 'g') in ('기타치료사례', 'othercases'))
order by p.title;

-- Final verification: canonical category order and post counts.
select c.sort_order, c.name, count(p.id) as post_count
from public.categories c
left join public.posts p on p.category_id = c.id and p.content_type = 'treatment_case'
where c.content_type = 'treatment_case' and c.is_active
group by c.sort_order, c.name
order by c.sort_order;
