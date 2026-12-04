-- Run only in the Preview Supabase project's SQL Editor after cms-schema.sql.
-- This is idempotent and does not touch the production project.
insert into public.categories (content_type, slug, name, sort_order)
values
  ('health_info', 'dog-health', '강아지 건강정보', 10),
  ('health_info', 'cat-health', '고양이 건강정보', 20),
  ('health_info', 'surgery-column', '외과 및 수술 칼럼', 30),
  ('health_info', 'internal-medicine-senior', '내과 및 노령질환', 40),
  ('health_info', 'prevention-checkup', '예방 및 건강검진', 50),
  ('hospital_news', 'hospital-news', '병원 소식', 10),
  ('treatment_case', 'orthopedics', '정형외과', 10),
  ('treatment_case', 'general-surgery-oncology', '일반외과 및 종양수술', 20),
  ('treatment_case', 'dentistry', '치과', 30),
  ('treatment_case', 'internal-medicine-senior', '내과 및 노령질환', 40),
  ('treatment_case', 'cardiac-checkup', '심장·건강검진', 50),
  ('treatment_case', 'ophthalmology', '안과', 60),
  ('treatment_case', 'cat-care', '고양이 특화진료', 70),
  ('treatment_case', 'other-cases', '기타 치료사례', 80)
on conflict (content_type, slug) do update
set name = excluded.name,
    sort_order = excluded.sort_order,
    is_active = true,
    updated_at = now();
