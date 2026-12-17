import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import sanitizeHtml from 'sanitize-html';

const root = process.cwd();
const output = join(root, 'dist');
const categoryDefinitionContext = { window: {} };
vm.runInNewContext(await readFile(join(root, 'category-definitions.js'), 'utf8'), categoryDefinitionContext);
const sharedCategoryDefinitions = categoryDefinitionContext.window.IFOREST_CATEGORY_DEFINITIONS || {};
const canonicalOrigin = 'https://iforestah.com';
const normalizePublicUrl = (value = '') => {
  const url = String(value || '').trim().replace(/\/$/, '');
  if (!url) return '';
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
};
// Vercel truncates automatic branch aliases when necessary to comply with the
// DNS label limit. Always use its supplied value rather than constructing one.
const previewBranchUrl = normalizePublicUrl(process.env.VERCEL_BRANCH_URL || process.env.CMS_PREVIEW_BASE_URL);
// CMS_ADMIN_MODE is intentionally set only for the Preview branch. It prevents
// an unset Vercel system variable from ever falling back to the live admin config.
const isPreviewBranch = process.env.VERCEL_GIT_COMMIT_REF === 'cms-v2-foundation';
const isPreviewBuild = isPreviewBranch || process.env.CMS_ADMIN_MODE === 'preview' || process.env.VERCEL_ENV === 'preview';
// Mock data is useful for local checks only. A Vercel build must never use it:
// otherwise an accidental CMS_PREVIEW_MOCK value can publish an empty snapshot.
const isLocalPreviewMock = process.env.CMS_PREVIEW_MOCK === 'true' && !process.env.VERCEL;
// The CMS Preview branch must never inherit a broadly-scoped or production
// Supabase connection. Its credentials are deliberately distinct in Vercel.
const configuredSupabaseUrl = isPreviewBuild ? process.env.CMS_PREVIEW_SUPABASE_URL : process.env.SUPABASE_URL;
const configuredSupabasePublishableKey = isPreviewBuild
  ? process.env.CMS_PREVIEW_SUPABASE_PUBLISHABLE_KEY
  : process.env.SUPABASE_PUBLISHABLE_KEY;
const previewRobotsMeta = isPreviewBuild ? '<meta name="robots" content="noindex, nofollow">' : '';
const ignoredDirectories = new Set([
  '.git', '.vercel', 'admin', 'db', 'dist', 'docs', 'mockups', 'node_modules',
  'playwright-report', 'scripts', 'supabase', 'test-results', 'tests'
]);
const rootPublicFiles = new Set([
  'index.html', 'archive.html', 'case.html', 'admin.html', 'styles.css', 'script.js',
  'case-archive.js', 'cases-data.js', 'contact-data.js', 'price-data.js', 'price-page.js',
  'admin-cases.js', 'admin-config.js', 'admin-config.example.js', 'admin-preview.js', 'category-definitions.js', 'robots.txt', 'sitemap.xml'
]);

const escapeHtml = (value = '') => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const routeSlug = (slug, id = '') => {
  const candidate = String(slug || '').trim();
  // Keep all existing normal routes. Windows requires each directory segment
  // to remain short, while Korean URL encoding expands each character.
  if (candidate && encodeURIComponent(candidate).length <= 96) return candidate;
  const compactId = String(id || '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
  if (compactId) return `post-${compactId.toLowerCase()}`;
  return `post-${createHash('sha256').update(candidate).digest('hex').slice(0, 16)}`;
};
const contentTypes = {
  health_info: { directory: 'health-info', label: '건강정보' },
  treatment_case: { directory: 'treatment-cases', label: '치료사례' },
  hospital_news: { directory: 'news', label: '병원 소식' }
};
const contentTypeInfo = (type) => contentTypes[type] || contentTypes.health_info;
const contentRootPath = (type) => `/${contentTypeInfo(type).directory}/`;
const slugPath = (type, slug, id = '') => `${contentRootPath(type)}${encodeURIComponent(routeSlug(slug, id))}/`;

const categorySlug = (name = '') => String(name).trim().toLowerCase().normalize('NFKC')
  .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

const treatmentCategoryNames = new Map([
  ['정형외과', '정형외과'],
  ['일반외과·종양수술', '일반외과·종양수술'], ['일반외과및종양수술', '일반외과·종양수술'],
  ['내과·노령질환', '내과·노령질환'], ['내과및노령질환', '내과·노령질환'],
  ['치과', '치과'], ['고양이특화진료', '고양이 특화진료'], ['고양이진료', '고양이 특화진료'],
  ['심장·건강검진', '심장·건강검진'], ['심장건강검진', '심장·건강검진'], ['안과', '안과']
].map(([key, value]) => [key.replace(/[\s·ㆍ]/g, ''), value]));
const treatmentCategoryOrder = (sharedCategoryDefinitions.treatment_case || []).map((category) => category.name);
const treatmentCategorySlugs = new Map((sharedCategoryDefinitions.treatment_case || []).map((category) => [
  String(category.name).normalize('NFKC').replace(/[\s·ㆍ]/g, ''), category.slug
]));
const treatmentCategorySlug = (name = '') => treatmentCategorySlugs.get(
  String(name).normalize('NFKC').replace(/[\s·ㆍ]/g, '')
) || categorySlug(name);
const treatmentText = (post = {}) => [post.title, post.excerpt, post.content_text, post.content_html].filter(Boolean).join(' ').toLowerCase();
const treatmentCategoryFromContent = (post = {}) => {
  const text = treatmentText(post);
  if (/(치아|치주|구내염|스케일링|발치|치근|치아흡수)/.test(text)) return '치과';
  if (/(각막|안과|안구|포도막|녹내장|결막|안충|눈\s*질환)/.test(text)) return '안과';
  if (/(슬개|십자인대|골절|고관절|관절|tplo|ctwo|정형)/i.test(text)) return '정형외과';
  if (/(심장|심부전|폐수종|심장초음파)/.test(text)) return '심장·건강검진';
  if (/(자궁축농|유선종양|비장종양|방광결석|이물|내시경|종양|크라이오|냉동치료)/.test(text)) return '일반외과·종양수술';
  if (/(쿠싱|당뇨|갑상선|외이염|피부염|인슐린|간질환|췌장염|내과|호르몬)/.test(text)) return '내과·노령질환';
  if (/(고양이|묘|신부전|신장병|요로|배뇨|귀진드기|아세트아미노펜|피부사상균)/.test(text)) return '고양이 특화진료';
  return '';
};
const normalizedTreatmentCategory = (name = '') => {
  const key = String(name).replace(/[\s·ㆍ]/g, '');
  return treatmentCategoryNames.get(key) || String(name).trim();
};
const categoryNameKey = (name = '') => String(name).normalize('NFKC').replace(/[\s·ㆍ]/g, '');
const hospitalNewsCategoryKeys = new Set(['병원소식', '병원뉴스', '공지사항']);
const isHospitalNewsPost = (post) => post.content_type === 'hospital_news'
  || hospitalNewsCategoryKeys.has(categoryNameKey(post.category?.name));
const publicContentType = (post) => isHospitalNewsPost(post) ? 'hospital_news' : post.content_type;
const categoryOrder = Object.fromEntries(Object.entries(sharedCategoryDefinitions)
  .map(([type, categories]) => [type, categories.map((category) => categoryNameKey(category.name))]));
const orderedCategories = (categories, type) => {
  const order = categoryOrder[type] || [];
  return [...categories].sort((left, right) => {
    const leftRank = order.indexOf(categoryNameKey(left.name));
    const rightRank = order.indexOf(categoryNameKey(right.name));
    const normalizedLeftRank = leftRank === -1 ? Number.MAX_SAFE_INTEGER : leftRank;
    const normalizedRightRank = rightRank === -1 ? Number.MAX_SAFE_INTEGER : rightRank;
    return normalizedLeftRank - normalizedRightRank || String(left.name).localeCompare(String(right.name), 'ko');
  });
};
const siteAssetUrl = (path = '') => {
  if (!path || /^https?:\/\//i.test(path)) return path;
  return `/${String(path).replace(/^\/+/, '')}`;
};

// Naver's desktop, mobile, and PostView URLs all identify the same article in
// different ways. Compare the stable post number so migrated articles do not
// remain beside their old external-link cards.
const normalizeSourceUrl = (value = '') => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^m\./, '');
    if (host === 'blog.naver.com') {
      const pathParts = url.pathname.split('/').filter(Boolean);
      const postNumber = url.searchParams.get('logNo')
        || url.searchParams.get('postNo')
        || pathParts.findLast((part) => /^\d+$/.test(part));
      if (postNumber) return `naver:${postNumber}`;
      const blogId = (url.searchParams.get('blogId') || pathParts[0] || '').toLowerCase();
      return `naver:${blogId}${url.pathname.toLowerCase()}`;
    }
    return `${host}${url.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return raw.replace(/^https?:\/\/(?:m\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
  }
};

const sanitizePublicHtml = (html = '') => sanitizeHtml(html, {
  allowedTags: ['p', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'hr', 'br', 'a', 'img', 'video', 'figure', 'figcaption', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'span', 'iframe'],
  allowedAttributes: {
    a: ['href', 'target', 'rel', 'title'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    video: ['src', 'controls', 'preload', 'playsinline', 'width', 'height'],
    iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'frameborder'],
    '*': ['class', 'data-align'],
    span: ['class', 'style'],
    mark: ['class']
  },
  allowedStyles: {
    span: {
      color: [/^#[0-9a-f]{3,8}$/i, /^rgb\([\d\s,.%]+\)$/i],
      'font-size': [/^(1[2-9]|[2-3]\d)px$/]
    }
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'], video: ['http', 'https'], iframe: ['https'] },
  allowedIframeHostnames: ['www.youtube.com', 'youtube.com', 'player.vimeo.com'],
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer' }
    }),
    img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, loading: 'lazy' } }),
    video: (tagName, attribs) => ({ tagName, attribs: { ...attribs, controls: 'controls', preload: 'none', playsinline: 'playsinline' } })
  }
});

async function copyExistingPublicFiles() {
  const entries = await readdir(root, { withFileTypes: true });
  await Promise.all(entries.map(async (entry) => {
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        await cp(join(root, entry.name), join(output, entry.name), { recursive: true });
      }
      return;
    }
    if (rootPublicFiles.has(entry.name)) {
      await cp(join(root, entry.name), join(output, entry.name));
    }
  }));
}

async function configurePreviewAdmin() {
  if (!isPreviewBuild) return;
  const hasPreviewSupabase = Boolean(configuredSupabaseUrl && configuredSupabasePublishableKey);
  if (hasPreviewSupabase) {
    const sourceConfig = await readFile(join(root, 'admin-config.js'), 'utf8');
    const productionUrl = sourceConfig.match(/supabaseUrl:\s*["']([^"']+)["']/)?.[1];
    if (productionUrl && configuredSupabaseUrl.replace(/\/$/, '') === productionUrl.replace(/\/$/, '')) {
      throw new Error('Preview build refused: CMS_PREVIEW_SUPABASE_URL must not point to the production administrator project.');
    }
  }
  const mode = isLocalPreviewMock ? 'mock' : (hasPreviewSupabase ? 'supabase' : 'missing');
  const config = {
    mode,
    previewBaseUrl: previewBranchUrl,
    supabaseUrl: hasPreviewSupabase ? configuredSupabaseUrl : '',
    supabasePublishableKey: hasPreviewSupabase ? configuredSupabasePublishableKey : '',
    tableName: 'posts',
    storageBucket: 'cms-media'
  };

  // Never ship the source admin config to Preview: it may target the live CMS.
  await rm(join(output, 'admin-config.js'), { force: true });
  await cp(join(root, 'admin-preview.html'), join(output, 'admin.html'));
  await writeFile(join(output, 'admin-preview-config.js'), `window.IFOREST_PREVIEW_CMS_CONFIG = ${JSON.stringify(config)};\n`);
}

async function fetchPublishedPosts() {
  const url = configuredSupabaseUrl;
  const key = configuredSupabasePublishableKey;
  if (!url || !key) {
    if (isPreviewBuild && !isLocalPreviewMock) {
      throw new Error('Preview build requires CMS_PREVIEW_SUPABASE_URL and CMS_PREVIEW_SUPABASE_PUBLISHABLE_KEY. Refusing to publish an empty CMS snapshot.');
    }
    return [];
  }

  // Keep the build query independent from PostgREST embedded-relation behavior.
  // The RPC exposes only fields safe for a public page and returns every
  // published record as one consistent snapshot.
  const endpoint = new URL('/rest/v1/rpc/cms_public_posts', url);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: '{}'
  });
  if (!response.ok) throw new Error(`Published CMS posts could not be read (${response.status}).`);
  const posts = await response.json();
  // Preview has an established CMS dataset. An empty response means its
  // environment variables or public access policy are wrong, not that all
  // published pages should be removed from the generated site.
  if (isPreviewBuild && !isLocalPreviewMock && posts.length === 0) {
    throw new Error('Preview build received an empty CMS snapshot. Refusing to publish missing CMS pages.');
  }
  return sortByPublicationDate(posts);
}

// Imported posts retain their original Naver publication date. CMS-only posts
// use their first publication date, which the editor keeps unchanged on edits.
// updated_at and migration timestamps must never reorder public listings.
const publicationDate = (post) => post.original_published_at || post.published_at || '';
const sortByPublicationDate = (posts) => [...posts].sort((left, right) => {
  const leftTime = Date.parse(publicationDate(left));
  const rightTime = Date.parse(publicationDate(right));
  const leftHasDate = Number.isFinite(leftTime);
  const rightHasDate = Number.isFinite(rightTime);
  if (leftHasDate && rightHasDate && leftTime !== rightTime) return rightTime - leftTime;
  if (leftHasDate !== rightHasDate) return leftHasDate ? -1 : 1;
  return String(right.id || '').localeCompare(String(left.id || ''));
});

async function fetchLegacyTreatmentCases() {
  const context = { window: {} };
  const source = await readFile(join(root, 'cases-data.js'), 'utf8');
  vm.runInNewContext(source, context, { filename: 'cases-data.js' });
  const bundled = Array.isArray(context.window.IFOREST_CASES) ? context.window.IFOREST_CASES : [];
  const imported = await readFile(join(root, 'content', 'cases', 'index.json'), 'utf8')
    .then((value) => JSON.parse(value)).catch(() => []);
  const byId = new Map();
  for (const item of [...bundled, ...(Array.isArray(imported) ? imported : [])]) {
    const id = item.id || item.slug;
    if (id) byId.set(id, item);
  }
  return [...byId.values()].map((item) => {
    const rawCategory = (item.categories || [item.category]).filter(Boolean)[0] || '';
    const name = normalizedTreatmentCategory(rawCategory);
    const category = treatmentCategoryOrder.includes(name) ? name : treatmentCategoryFromContent(item);
    return {
      id: `legacy:${item.id || item.slug}`,
      slug: item.id || item.slug,
      title: item.title,
      excerpt: item.description || item.summary || item.subtitle || '',
      source_url: item.blogUrl || item.sourceUrl || item.detailUrl || '',
      original_published_at: item.originalPublishedAt || item.publishedAt || item.published_at || item.date || '',
      thumbnail: siteAssetUrl(item.thumbnail || item.images?.[0]?.src || ''),
      thumbnail_alt: item.thumbnailAlt || `${item.title} 대표 이미지`,
      category: category ? { name: category, slug: treatmentCategorySlug(category) } : null,
      isLegacy: true,
    };
  });
}

const mediaUrl = (media) => {
  if (!media?.storage_bucket || !media?.storage_path) return '';
  return `${configuredSupabaseUrl}/storage/v1/object/public/${encodeURIComponent(media.storage_bucket)}/${media.storage_path.split('/').map(encodeURIComponent).join('/')}`;
};

// Deployment completion is verified against this small, public build marker.
// It contains no body/media data: only the fields that decide whether a post
// is present, routed, or placed in a category listing.
const publicContentSnapshot = (posts) => posts
  .filter((post) => post.status === 'published' && post.published_at)
  .map((post) => ({
    id: String(post.id),
    contentType: publicContentType(post),
    slug: routeSlug(post.slug, post.id),
    categoryId: post.category_id || '',
    publishedAt: post.published_at || '',
    updatedAt: post.updated_at || '',
  }))
  .sort((left, right) => left.id.localeCompare(right.id));

async function writeBuildManifest(posts) {
  const snapshot = publicContentSnapshot(posts);
  const fingerprint = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  const contentTypeCounts = snapshot.reduce((counts, post) => {
    counts[post.contentType] = (counts[post.contentType] || 0) + 1;
    return counts;
  }, {});
  const categoryCounts = posts
    .filter((post) => post.status === 'published' && post.published_at)
    .reduce((counts, post) => {
      const type = publicContentType(post);
      const category = post.category?.name || '미분류';
      counts[type] ??= {};
      counts[type][category] = (counts[type][category] || 0) + 1;
      return counts;
    }, {});
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    contentCount: snapshot.length,
    contentTypeCounts,
    categoryCounts,
    fingerprint,
  };
  await writeFile(join(output, 'cms-build-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

const siteChrome = () => `<header class="site-header cms-site-header" data-header>
  <a class="brand" href="/#top" aria-label="아이숲동물병원 홈"><img src="/assets/logo-transparent.png" alt="아이숲동물병원 로고"></a>
  <nav class="desktop-nav" aria-label="주요 메뉴">
    <div class="nav-dropdown" data-desktop-dropdown><button class="nav-dropdown-toggle" type="button" aria-expanded="false" aria-controls="about-submenu" data-desktop-dropdown-toggle>병원안내</button><div class="nav-submenu" id="about-submenu" data-desktop-submenu><a href="/#about-intro">인사말</a><a href="/#about-philosophy">진료 철학</a><a href="/#why-iforest">아이숲의 특별함</a><a href="/#equipment-care">의료장비 및 진료환경</a><a href="/news/">병원소식</a></div></div>
    <a href="/#doctor">의료진</a><a href="/#services">진료과목</a>
    <div class="nav-dropdown" data-desktop-dropdown><button class="nav-dropdown-toggle" type="button" aria-expanded="false" aria-controls="cases-submenu" data-desktop-dropdown-toggle>치료사례</button><div class="nav-submenu" id="cases-submenu" data-desktop-submenu><a href="/treatment-cases/">치료사례 전체 보기</a><a href="/treatment-cases/category/orthopedics/">정형외과</a><a href="/treatment-cases/category/general-surgery-oncology/">일반외과·종양수술</a><a href="/treatment-cases/category/dentistry/">치과</a><a href="/treatment-cases/category/internal-medicine-senior/">내과·노령질환</a><a href="/treatment-cases/category/cardiac-checkup/">심장·건강검진</a><a href="/treatment-cases/category/ophthalmology/">안과</a><a href="/treatment-cases/category/cat-care/">고양이 특화진료</a></div></div>
    <a href="/health-info/">건강정보</a><a href="/#visit">진료안내</a><a href="/#location">오시는 길</a>
  </nav>
  <a class="header-cta" href="/#visit"><span class="header-cta-icon" aria-hidden="true"></span><span>진료 예약</span></a><button class="menu-toggle" type="button" data-menu-toggle aria-label="메뉴 열기" aria-expanded="false"><span></span><span></span></button>
</header>
<nav class="mobile-nav" data-mobile-nav aria-label="모바일 메뉴">
  <div class="mobile-accordion"><button type="button" aria-expanded="false" aria-controls="mobile-about-submenu" data-mobile-accordion>병원안내</button><div class="mobile-submenu" id="mobile-about-submenu"><a href="/#about-intro">인사말</a><a href="/#about-philosophy">진료 철학</a><a href="/#why-iforest">아이숲의 특별함</a><a href="/#equipment-care">의료장비 및 진료환경</a><a href="/news/">병원소식</a></div></div>
  <a href="/#doctor">의료진</a><a href="/#services">진료과목</a>
  <div class="mobile-accordion"><button type="button" aria-expanded="false" aria-controls="mobile-cases-submenu" data-mobile-accordion>치료사례</button><div class="mobile-submenu" id="mobile-cases-submenu"><a href="/treatment-cases/">치료사례 전체 보기</a><a href="/treatment-cases/category/orthopedics/">정형외과</a><a href="/treatment-cases/category/general-surgery-oncology/">일반외과·종양수술</a><a href="/treatment-cases/category/dentistry/">치과</a><a href="/treatment-cases/category/internal-medicine-senior/">내과·노령질환</a><a href="/treatment-cases/category/cardiac-checkup/">심장·건강검진</a><a href="/treatment-cases/category/ophthalmology/">안과</a><a href="/treatment-cases/category/cat-care/">고양이 특화진료</a></div></div>
  <a href="/health-info/">건강정보</a><a href="/#visit">진료안내</a><a href="/#location">오시는 길</a><a class="mobile-cta" href="/#visit">진료 예약</a>
</nav>`;

const siteFooter = () => `<footer class="site-footer cms-site-footer"><div><img src="/assets/logo-transparent.png" alt="아이숲동물병원"><p>우리 아이 평생주치의</p></div><div class="footer-info"><p>아이숲동물병원 · 광명시 철산동</p><nav class="footer-links" aria-label="푸터 메뉴"><a href="/health-info/">건강정보</a><a href="/treatment-cases/">치료사례</a><a href="/news/">병원 소식</a><a href="/price/">진료비 안내</a></nav></div></footer>`;

function postDocument(post) {
  const type = publicContentType(post);
  const pagePath = slugPath(type, post.slug, post.id);
  const canonical = `${canonicalOrigin}${pagePath}`;
  const title = post.seo_title || `${post.title} | 아이숲동물병원`;
  const description = post.seo_description || post.excerpt || post.content_text || '';
  const image = mediaUrl(post.featured_media);
  const typeLabel = contentTypeInfo(type).label;
  const contentHtml = sanitizePublicHtml(post.content_html);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': type === 'health_info' ? 'BlogPosting' : 'Article',
    headline: post.title,
    description,
    datePublished: publicationDate(post),
    dateModified: post.updated_at || post.published_at,
    mainEntityOfPage: canonical,
    image: image || undefined,
    publisher: { '@type': 'Organization', name: '아이숲동물병원', url: canonicalOrigin }
  };
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  ${previewRobotsMeta}
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${canonical}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  ${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ''}
  <link rel="stylesheet" href="/styles.css">
  <script type="application/ld+json">${JSON.stringify(jsonLd).replaceAll('<', '\\u003c')}</script>
</head>
<body>
  ${siteChrome()}
  <main class="cms-post-page">
    <nav class="cms-breadcrumb" aria-label="Breadcrumb"><a href="/">홈</a><span>/</span><a href="${contentRootPath(type)}">${typeLabel}</a><span>/</span><span>${escapeHtml(post.title)}</span></nav>
    <article>
      <p class="cms-post-category">${escapeHtml(post.category?.name || typeLabel)}</p>
      <h1>${escapeHtml(post.title)}</h1>
      ${post.excerpt ? `<p class="cms-post-excerpt">${escapeHtml(post.excerpt)}</p>` : ''}
      <p class="cms-post-author">박종민 원장 DVM, M.S.</p>
      <div class="cms-post-content">${contentHtml}</div>
      <p class="cms-post-return"><a href="${contentRootPath(type)}">${typeLabel} 목록으로 돌아가기</a></p>
    </article>
  </main>
  ${siteFooter()}
  <script src="/script.js" defer></script>
</body>
</html>`;
}

function listingDocument(type, posts, category = null, allCategories = null, animalSpecies = '') {
  const label = contentTypeInfo(type).label;
  const heading = category ? `${category.name} | ${label}` : label;
  const cards = posts.map((post) => {
    const href = post.isLegacy ? post.source_url : slugPath(type, post.slug, post.id);
    const external = post.isLegacy ? ' target="_blank" rel="noopener noreferrer"' : '';
    const image = post.isLegacy ? post.thumbnail : mediaUrl(post.featured_media);
    const imageAlt = post.isLegacy ? post.thumbnail_alt : (post.featured_media?.alt_text || `${post.title} 대표 이미지`);
    return `<li class="cms-list-card"><a href="${escapeHtml(href)}"${external}><span class="cms-list-thumb"><span class="cms-list-fallback-icon" aria-hidden="true">+</span>${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(imageAlt)}" loading="lazy" onerror="this.remove()">` : ''}</span><span class="cms-list-copy"><em>${escapeHtml(post.category?.name || label)}</em><strong>${escapeHtml(post.title)}</strong>${post.excerpt ? `<span class="cms-list-excerpt">${escapeHtml(post.excerpt)}</span>` : ''}<small>${post.isLegacy ? '자세히 보기 ↗' : '자세히 보기 →'}</small></span></a></li>`;
  }).join('');
  const rootPath = contentRootPath(type);
  const canonicalPath = category
    ? `${rootPath}category/${encodeURIComponent(category.slug)}/${animalSpecies ? `${encodeURIComponent(animalSpecies)}/` : ''}`
    : rootPath;
  const categories = allCategories || new Map(posts.filter((post) => post.category?.slug).map((post) => [post.category.slug, post.category]));
  const categoryLinks = orderedCategories(categories.values(), type).map((entry) => `<a href="${rootPath}category/${encodeURIComponent(entry.slug)}/">${escapeHtml(entry.name)}</a>`).join('');
  const speciesLink = (species, label) => `<a href="${rootPath}category/dentistry/${species ? `${species}/` : ''}"${animalSpecies === species ? ' class="is-active" aria-current="page"' : ''}>${label}</a>`;
  const speciesLinks = type === 'treatment_case' && category?.slug === 'dentistry'
    ? `<nav class="cms-category-links cms-species-links" aria-label="치과 동물 종 필터">${speciesLink('', '전체')}${speciesLink('dog', '강아지')}${speciesLink('cat', '고양이')}</nav>`
    : '';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${previewRobotsMeta}<title>${escapeHtml(heading)} | 아이숲동물병원</title><link rel="canonical" href="${canonicalOrigin}${canonicalPath}"><link rel="stylesheet" href="/styles.css"></head><body>${siteChrome()}<main class="cms-list-page"><p class="cms-post-category">${label}</p><h1>${escapeHtml(heading)}</h1>${categoryLinks ? `<nav class="cms-category-links" aria-label="${label} 카테고리"><a href="${rootPath}">전체</a>${categoryLinks}</nav>` : ''}${speciesLinks}<ul>${cards || '<li><span>아직 공개된 글이 없습니다.</span></li>'}</ul></main>${siteFooter()}<script src="/script.js" defer></script></body></html>`;
}

async function generateCmsPages(posts) {
  const legacyCases = await fetchLegacyTreatmentCases();
  const health = sortByPublicationDate(posts.filter((post) => publicContentType(post) === 'health_info'));
  const cmsCases = sortByPublicationDate(posts.filter((post) => publicContentType(post) === 'treatment_case'));
  const news = sortByPublicationDate(posts.filter((post) => publicContentType(post) === 'hospital_news'));
  for (const post of cmsCases) {
    const name = normalizedTreatmentCategory(post.category?.name || '');
    const category = treatmentCategoryOrder.includes(name) ? name : treatmentCategoryFromContent(post);
    post.category = category ? { ...post.category, name: category, slug: treatmentCategorySlug(category) } : null;
  }
  const migratedSources = new Set(cmsCases.map((post) => normalizeSourceUrl(post.source_url)).filter(Boolean));
  const cases = sortByPublicationDate([...cmsCases, ...legacyCases.filter((post) => !migratedSources.has(normalizeSourceUrl(post.source_url)))]);
  for (const post of [...health, ...cmsCases, ...news]) {
    const type = publicContentType(post);
    const directory = join(output, slugPath(type, post.slug, post.id));
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'index.html'), postDocument(post));
  }
  for (const [type, entries] of [['health_info', health], ['treatment_case', cases], ['hospital_news', news]]) {
    const directory = join(output, contentTypeInfo(type).directory);
    await mkdir(directory, { recursive: true });
    const categoryMap = new Map(entries.filter((post) => post.category?.slug).map((post) => [post.category.slug, post.category]));
    await writeFile(join(directory, 'index.html'), listingDocument(type, entries, null, categoryMap));
    for (const category of orderedCategories(categoryMap.values(), type)) {
      const categoryDirectory = join(directory, 'category', category.slug);
      await mkdir(categoryDirectory, { recursive: true });
      const categoryEntries = type === 'treatment_case' && category.slug === 'cat-care'
        ? entries.filter((post) => post.category?.slug === 'cat-care' || (post.category?.slug === 'dentistry' && post.animal_species === 'cat'))
        : entries.filter((post) => post.category?.slug === category.slug);
      await writeFile(join(categoryDirectory, 'index.html'), listingDocument(type, categoryEntries, category, categoryMap));
      if (type === 'treatment_case' && category.slug === 'dentistry') {
        for (const species of ['dog', 'cat']) {
          const speciesDirectory = join(categoryDirectory, species);
          await mkdir(speciesDirectory, { recursive: true });
          await writeFile(join(speciesDirectory, 'index.html'), listingDocument(type, categoryEntries.filter((post) => post.animal_species === species), category, categoryMap, species));
        }
      }
    }
  }
}

async function generateSeoFiles(posts) {
  const existing = await readFile(join(root, 'sitemap.xml'), 'utf8').catch(() => '');
  const existingUrls = [...existing.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map((match) => match[1].replace('https://iforest-animal-hospital.vercel.app', canonicalOrigin))
    // CMS pages are rebuilt from the published database; removing their old
    // entries makes delete/unpublish take effect in the next sitemap.
    .filter((url) => !['/health-info/', '/treatment-cases/', '/news/'].some((path) => new URL(url).pathname.startsWith(path)));
  const generatedUrls = posts.map((post) => `${canonicalOrigin}${slugPath(publicContentType(post), post.slug, post.id)}`);
  const urls = [...new Set([...existingUrls, ...generatedUrls])];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n')}\n</urlset>\n`;
  const robots = isPreviewBuild
    ? 'User-agent: *\nDisallow: /\n'
    : `User-agent: *\nAllow: /\nDisallow: /admin.html\nSitemap: ${canonicalOrigin}/sitemap.xml\n`;
  await writeFile(join(output, 'sitemap.xml'), sitemap);
  await writeFile(join(output, 'robots.txt'), robots);
}

async function verifyOutput(expectedManifest) {
  const required = ['index.html', 'styles.css', 'script.js', 'assets', 'price', 'archive.html', 'case.html'];
  const missing = [];
  for (const item of required) {
    try { await stat(join(output, item)); } catch { missing.push(item); }
  }
  if (missing.length) throw new Error(`Build output is missing existing public files: ${missing.join(', ')}`);

  const source = await readdir(root, { withFileTypes: true });
  const expected = source
    .filter((entry) => entry.isFile() && rootPublicFiles.has(entry.name) && !(isPreviewBuild && entry.name === 'admin-config.js'))
    .map((entry) => entry.name);
  const absent = [];
  for (const file of expected) {
    try { await stat(join(output, file)); } catch { absent.push(relative(root, join(root, file))); }
  }
  if (absent.length) throw new Error(`Build output omitted public root files: ${absent.join(', ')}`);
  if (isPreviewBuild) {
    for (const file of ['admin.html', 'admin-preview.js', 'admin-preview-config.js']) {
      try { await stat(join(output, file)); } catch { throw new Error(`Preview administrator output is missing ${file}.`); }
    }
    let sourceAdminConfigExists = true;
    try { await stat(join(output, 'admin-config.js')); } catch { sourceAdminConfigExists = false; }
    if (sourceAdminConfigExists) throw new Error('Preview output must not contain the source admin-config.js.');
  }

  const builtManifest = JSON.parse(await readFile(join(output, 'cms-build-manifest.json'), 'utf8'));
  if (builtManifest.contentCount !== expectedManifest.contentCount || builtManifest.fingerprint !== expectedManifest.fingerprint) {
    throw new Error('Build output CMS manifest does not match the generated CMS snapshot.');
  }
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await copyExistingPublicFiles();
await configurePreviewAdmin();
const posts = await fetchPublishedPosts();
await generateCmsPages(posts);
await generateSeoFiles(posts);
const buildManifest = await writeBuildManifest(posts);
await verifyOutput(buildManifest);
console.log(`Static build complete: copied existing public site and generated ${posts.length} CMS posts.`);
