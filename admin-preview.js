const previewConfig = window.IFOREST_PREVIEW_CMS_CONFIG || { mode: 'missing' };
const previewState = { client: null, user: null, posts: [], categories: [], deployment: { state: null, job: null, status: null, configurationError: null }, deploymentTimer: null, editingId: null, editingPost: null, featuredMedia: null, bodyMedia: [], editor: null, filters: { type: '', category: '', status: '', query: '' } };
const previewStoreKey = 'iforest-cms-preview-posts';
const previewSessionKey = 'iforest-cms-preview-session';
const previewDraftKey = 'iforest-cms-preview-draft';
const categoryDefinitions = window.IFOREST_CATEGORY_DEFINITIONS || { treatment_case: [], health_info: [], hospital_news: [] };
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const previewBaseUrl = () => String(previewConfig.previewBaseUrl || window.location.origin).replace(/\/$/, '');
const previewUrl = (path = '/') => new URL(path, `${previewBaseUrl()}/`).href;
const escapeText = (value = '') => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');
const isSafeRouteSlug = (value) => Boolean(value) && encodeURIComponent(value).length <= 96;
const routeSlugForPost = (post) => isSafeRouteSlug(post?.slug)
  ? post.slug
  : `post-${String(post?.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 16).toLowerCase()}`;
const createPostSlug = (type, title) => {
  const asciiTitle = String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const prefix = type === 'health_info' ? 'health' : 'case';
  return `${prefix}-${asciiTitle || 'post'}-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
};
const statusLabel = (status) => ({ draft: '임시저장', private: '비공개', published: '발행' }[status] || status);
const typeLabel = (type) => ({ health_info: '건강정보', treatment_case: '치료사례', hospital_news: '병원 소식' }[type] || '게시글');
const localDateTimeValue = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};
const isoDateOrNull = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const setVisible = (selector, visible) => { const element = $(selector); if (element) element.hidden = !visible; };
const setMessage = (text = '', error = false) => { const target = $('[data-preview-message]'); if (target) { target.textContent = text; target.classList.toggle('error', error); } };
const setView = (view) => { setVisible('[data-preview-list]', view === 'list'); setVisible('[data-preview-editor]', view === 'editor'); };
const functionErrorMessage = async (error) => {
  try {
    const payload = await error?.context?.clone?.().json();
    return payload?.error || error?.message || '알 수 없는 오류';
  } catch { return error?.message || '알 수 없는 오류'; }
};

const seedPosts = () => ([
  { id: 'mock-health-1', content_type: 'health_info', title: '강아지 정기 건강검진 안내', excerpt: '건강 상태에 따른 정기 검진의 중요성', content_text: '모의 건강정보 본문', status: 'draft', updated_at: new Date().toISOString() },
  { id: 'mock-case-1', content_type: 'treatment_case', title: '고양이 만성신장병 진단과 관리', excerpt: '혈액검사와 초음파를 통한 평가', content_text: '모의 치료사례 본문', status: 'private', updated_at: new Date().toISOString() }
]);
const categoryRank = (entry) => (categoryDefinitions[entry.content_type] || []).findIndex((category) => category.slug === entry.slug || category.name === entry.name);
const sortCategories = (left, right) => {
  const leftRank = categoryRank(left);
  const rightRank = categoryRank(right);
  return (leftRank === -1 ? Number.MAX_SAFE_INTEGER : leftRank) - (rightRank === -1 ? Number.MAX_SAFE_INTEGER : rightRank)
    || Number(left.sort_order || 0) - Number(right.sort_order || 0)
    || String(left.name).localeCompare(String(right.name), 'ko');
};
const seedCategories = () => Object.entries(categoryDefinitions).flatMap(([content_type, entries]) => entries.map((entry, index) => ({
  id: `mock-category-${content_type}-${entry.slug}`,
  content_type,
  slug: entry.slug,
  name: entry.name,
  sort_order: entry.sortOrder || index + 1,
  is_active: true
})));
const isMock = () => previewConfig.mode === 'mock';
const readMockPosts = () => { try { return JSON.parse(localStorage.getItem(previewStoreKey)) || seedPosts(); } catch { return seedPosts(); } };
const saveMockPosts = () => localStorage.setItem(previewStoreKey, JSON.stringify(previewState.posts));
const plainTextToHtml = (text = '') => `<p>${escapeText(text).replaceAll('\n', '<br>')}</p>`;
const makeContentJson = (text = '') => ({ type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] });
const getEditorHtml = () => previewState.editor?.getHTML() || '<p></p>';
const getEditorJson = () => previewState.editor?.getJSON() || makeContentJson('');
const getEditorText = () => previewState.editor?.getText() || '';
const setEditorHtml = (html) => previewState.editor?.setHTML(html || '<p></p>');
const mediaPublicUrl = (media) => {
  if (!media?.storage_bucket || !media?.storage_path || !previewState.client) return media?.url || '';
  return previewState.client.storage.from(media.storage_bucket).getPublicUrl(media.storage_path).data.publicUrl;
};
const initializeEditor = () => {
  const element = $('[data-preview-rich-editor]');
  if (!element || !window.IFOREST_TIPTAP?.createEditor) throw new Error('본문 편집기를 불러오지 못했습니다.');
  previewState.editor?.destroy();
  previewState.editor = window.IFOREST_TIPTAP.createEditor(element, writeDraft);
};

const renderCategories = () => {
  const select = $('[data-preview-category]');
  if (!select) return;
  const type = $('[data-preview-content-type]')?.value;
  const current = select.value;
  const categories = previewState.categories
    .filter((entry) => entry.content_type === type && entry.is_active !== false)
    .sort(sortCategories);
  select.innerHTML = '<option value="" disabled>카테고리를 선택해 주세요</option>' + categories.map((entry) => `<option value="${entry.id}">${escapeText(entry.name)}</option>`).join('');
  select.value = categories.some((entry) => entry.id === current) ? current : '';
};

const renderAnimalSpeciesField = () => {
  const form = $('[data-preview-editor]');
  const field = $('[data-preview-animal-species-field]');
  if (!form || !field) return;
  const category = previewState.categories.find((entry) => entry.id === form.elements.categoryId.value);
  const isDentistry = form.elements.contentType.value === 'treatment_case' && category?.slug === 'dentistry';
  field.hidden = !isDentistry;
  if (!isDentistry) form.elements.animalSpecies.value = '';
};

const renderListCategoryFilter = () => {
  const select = $('[data-preview-list-category-filter]');
  if (!select) return;
  const current = previewState.filters.category;
  const categories = previewState.categories
    .filter((entry) => (!previewState.filters.type || entry.content_type === previewState.filters.type) && entry.is_active !== false)
    .sort(sortCategories);
  select.innerHTML = '<option value="">전체</option>' + categories.map((entry) => `<option value="${entry.id}">${escapeText(entry.name)}</option>`).join('');
  previewState.filters.category = categories.some((entry) => entry.id === current) ? current : '';
  select.value = previewState.filters.category;
};

const renderList = () => {
  const container = $('[data-preview-list-items]');
  if (!container) return;
  const query = previewState.filters.query.trim().toLocaleLowerCase('ko-KR');
  const posts = previewState.posts.filter((post) => (!previewState.filters.type || post.content_type === previewState.filters.type)
    && (!previewState.filters.category || post.category_id === previewState.filters.category)
    && (!previewState.filters.status || post.status === previewState.filters.status)
    && (!query || String(post.title || '').toLocaleLowerCase('ko-KR').includes(query)));
  const count = $('[data-preview-list-count]');
  if (count) count.textContent = `총 ${posts.length}개`;
  container.innerHTML = posts.map((post) => `<article class="admin-case-item"><div><strong>${escapeText(post.title)}</strong><small>${escapeText(post.category?.name || typeLabel(post.content_type))} · ${statusLabel(post.status)}</small></div><small>${new Date(post.updated_at || post.created_at).toLocaleString('ko-KR')}</small><button type="button" data-preview-edit="${post.id}">수정</button></article>`).join('') || '<p class="admin-empty">표시할 콘텐츠가 없습니다.</p>';
  $$('[data-preview-edit]', container).forEach((button) => button.addEventListener('click', async () => {
    try { await openEditor(button.dataset.previewEdit); }
    catch (error) { setMessage(`게시글을 불러오지 못했습니다: ${error.message}`, true); }
  }));
};

const renderDeploymentStatus = () => {
  const section = $('[data-preview-deployment-status]');
  const copy = $('[data-preview-deployment-copy]');
  const link = $('[data-preview-deployment-link]');
  const retry = $('[data-preview-retry-deploy]');
  const { state, job, status, configurationError } = previewState.deployment;
  if (!section || !copy || !link || !retry) return;
  if (isMock() || (!job && (!state || state.requested_revision === state.deployed_revision))) { section.hidden = true; return; }

  const statusCopy = {
    queued: '배포 대기 중입니다. 발행 내용을 정리하고 있습니다.',
    triggered: '배포 요청을 보냈습니다. Vercel 시작을 확인하고 있습니다.',
    building: '배포 진행 중입니다. Vercel에서 정적 HTML을 생성하고 있습니다.',
    vercel_api_error: 'Vercel 상태 확인이 일시적으로 지연되고 있습니다. 자동으로 다시 확인합니다.',
    succeeded: 'Preview 홈페이지에 최신 발행 내용이 반영되었습니다.',
    failed: 'Preview 배포에 실패했습니다. 재시도할 수 있습니다.',
    canceled: 'Preview 배포가 취소되었습니다. 재시도할 수 있습니다.',
  };
  const revision = ['succeeded', 'failed', 'canceled'].includes(job?.status)
    ? (job?.deployed_revision || state?.deployed_revision || job?.requested_revision)
    : (job?.requested_revision || state?.requested_revision);
  const attemptCopy = job?.attempts ? ` 시도 ${job.attempts}/3.` : '';
  const errorCopy = job?.last_error ? ` ${job.last_error}` : '';
  copy.textContent = `${statusCopy[status || job?.status] || statusCopy[job?.status] || '배포 상태를 확인하고 있습니다.'}${revision ? ` (rev. ${revision})` : ''}${attemptCopy}${configurationError ? ` ${configurationError}` : ''}${errorCopy}`;
  section.hidden = false;
  link.hidden = !job;
  if (job) link.href = previewUrl('/');
  retry.hidden = !['queued', 'failed', 'canceled'].includes(job?.status);
};

const getPreviewSession = async () => {
  const { data: { session } } = await previewState.client.auth.getSession();
  if (!session?.access_token) throw new Error('Preview 관리자 세션이 만료되었습니다. 다시 로그인해 주세요.');
  return session;
};

const requestPreviewDeployment = async (postId) => {
  const session = await getPreviewSession();
  return previewState.client.functions.invoke('publish-content', { body: { postId }, headers: { Authorization: `Bearer ${session.access_token}` } });
};

const syncDeploymentStatus = async () => {
  if (isMock()) return null;
  const session = await getPreviewSession();
  const { data, error } = await previewState.client.functions.invoke('sync-preview-deployment', { body: {}, headers: { Authorization: `Bearer ${session.access_token}` } });
  if (error) return null;
  if (data?.state || data?.job || data?.configurationError) {
    previewState.deployment = { state: data.state || previewState.deployment.state, job: data.job || previewState.deployment.job, status: data.status || null, configurationError: data.configurationError || null };
  }
  return data;
};

const refreshDeploymentData = async () => {
  const [{ data: state, error: stateError }, { data: jobs, error: jobsError }] = await Promise.all([
    previewState.client.from('publication_state').select('requested_revision, deployed_revision, active_job_id').eq('singleton', true).maybeSingle(),
    previewState.client.from('deployment_jobs').select('id, requested_revision, deployed_revision, status, deployment_url, last_error, requested_at, started_at, completed_at').order('requested_at', { ascending: false }).limit(10),
  ]);
  if (stateError || jobsError) throw new Error(stateError?.message || jobsError?.message || '배포 상태를 불러오지 못했습니다.');
  const activeJob = (jobs || []).find((job) => job.id === state?.active_job_id)
    || (jobs || []).find((job) => Number(job.requested_revision) === Number(state?.requested_revision))
    || jobs?.[0]
    || null;
  previewState.deployment = { state: state || null, job: activeJob, status: null, configurationError: previewState.deployment.configurationError || null };
};

const loadRemoteData = async () => {
  const [{ data: posts, error: postsError }, { data: categories, error: categoriesError }] = await Promise.all([
    previewState.client.from('posts').select('id,content_type,slug,category_id,title,excerpt,source_url,original_published_at,featured_media_id,status,published_at,created_at,updated_at,category:categories(id,name,content_type),featured_media:media_assets!posts_featured_media_id_fkey(id,storage_bucket,storage_path,alt_text)').order('updated_at', { ascending: false }),
    previewState.client.from('categories').select('*').order('sort_order', { ascending: true }),
  ]);
  if (postsError || categoriesError) throw new Error(postsError?.message || categoriesError?.message || 'CMS 데이터를 불러오지 못했습니다.');
  previewState.posts = posts || [];
  previewState.categories = categories || [];
  await refreshDeploymentData();
};

const loadPostForEditor = async (id) => {
  const { data, error } = await previewState.client
    .from('posts')
    .select('*, category:categories(id,name,content_type), featured_media:media_assets!posts_featured_media_id_fkey(id,storage_bucket,storage_path,alt_text)')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
};

const writeDraft = () => {
  const form = $('[data-preview-editor]');
  if (!form || form.hidden) return;
  const draft = Object.fromEntries(new FormData(form));
  draft.contentHtml = getEditorHtml();
  draft.bodyMedia = previewState.bodyMedia;
  draft.featuredMedia = previewState.featuredMedia;
  localStorage.setItem(previewDraftKey, JSON.stringify(draft));
  $('[data-preview-draft-status]').textContent = '이 브라우저에 임시 저장됨';
};
const clearDraft = () => localStorage.removeItem(previewDraftKey);

const openEditor = async (id = '') => {
  previewState.editingId = id || null;
  previewState.editingPost = null;
  previewState.featuredMedia = null;
  previewState.bodyMedia = [];
  const form = $('[data-preview-editor]');
  form.reset();
  const listPost = previewState.posts.find((entry) => entry.id === id);
  const post = id && !isMock() ? await loadPostForEditor(id) : listPost;
  previewState.editingPost = post || null;
  const draft = !post && localStorage.getItem(previewDraftKey);
  const data = post || (draft ? JSON.parse(draft) : null);
  if (data) {
    form.elements.contentType.value = data.content_type || data.contentType || 'health_info';
    renderCategories();
    form.elements.categoryId.value = data.category_id || data.categoryId || '';
    form.elements.animalSpecies.value = data.animal_species || data.animalSpecies || '';
    renderAnimalSpeciesField();
    form.elements.title.value = data.title || '';
    form.elements.excerpt.value = data.excerpt || '';
    form.elements.sourceUrl.value = data.source_url || data.sourceUrl || '';
    form.elements.originalPublishedAt.value = localDateTimeValue(data.original_published_at || data.originalPublishedAt);
    setEditorHtml(data.content_html || data.contentHtml || plainTextToHtml(data.content_text || data.content || ''));
    form.elements.status.value = data.status || 'draft';
    form.elements.imageAlt.value = data.featured_media?.alt_text || data.imageAlt || '';
    const featured = data.featuredMedia || data.featured_media || null;
    previewState.featuredMedia = featured ? { ...featured, url: mediaPublicUrl(featured) } : null;
    previewState.bodyMedia = data.bodyMedia || [];
  } else { renderCategories(); renderAnimalSpeciesField(); setEditorHtml('<p></p>'); }
  $('[data-preview-editor-title]').textContent = post ? '콘텐츠 수정' : '새 콘텐츠 작성';
  $('[data-preview-delete]').hidden = !post;
  const publicLink = $('[data-preview-public]');
  const isPublished = post?.status === 'published';
  publicLink.hidden = !isPublished;
  if (isPublished) {
    const directory = ({ health_info: 'health-info', treatment_case: 'treatment-cases', hospital_news: 'news' }[post.content_type] || 'health-info');
    publicLink.href = previewUrl(`/${directory}/${encodeURIComponent(routeSlugForPost(post))}/`);
  }
  $('[data-preview-draft-status]').textContent = draft && !post ? '복구한 임시저장본' : '';
  setView('editor');
};

const fileDimensions = (file) => new Promise((resolve, reject) => {
  const image = new Image();
  const url = URL.createObjectURL(file);
  image.onload = () => { URL.revokeObjectURL(url); resolve({ width: image.naturalWidth, height: image.naturalHeight }); };
  image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지 크기를 읽지 못했습니다.')); };
  image.src = url;
});
const fileHash = async (file) => {
  const buffer = await file.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};
const isValidImage = (file) => file && ['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type) && file.size <= 10 * 1024 * 1024;
const isValidVideo = (file) => file?.type === 'video/mp4' && file.size <= 50 * 1024 * 1024;
const videoDuration = (file) => new Promise((resolve, reject) => {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.preload = 'metadata';
  video.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(video.duration); };
  video.onerror = () => { URL.revokeObjectURL(url); reject(new Error('동영상 길이를 확인하지 못했습니다.')); };
  video.src = url;
});

const uploadFeaturedImage = async (file) => {
  if (!isValidImage(file)) throw new Error('대표 이미지는 JPG, PNG, WebP, AVIF 형식의 10MB 이하 파일만 가능합니다.');
  if (isMock()) { previewState.featuredMedia = { id: `mock-media-${Date.now()}`, alt_text: file.name.replace(/\.[^.]+$/, '') }; $('[data-preview-image-status]').textContent = '모의 이미지가 선택되었습니다.'; return; }
  const [dimensions, sha256] = await Promise.all([fileDimensions(file), fileHash(file)]);
  const { data: existingMedia, error: existingMediaError } = await previewState.client.from('media_assets').select('*').eq('sha256', sha256).maybeSingle();
  if (existingMediaError) throw existingMediaError;
  if (existingMedia) { previewState.featuredMedia = { ...existingMedia, url: mediaPublicUrl(existingMedia) }; $('[data-preview-image-status]').textContent = '기존 이미지를 다시 사용합니다.'; return; }
  const ext = file.name.split('.').pop().toLowerCase();
  const path = `preview/${previewState.user.id}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
  const { error: uploadError } = await previewState.client.storage.from('cms-media').upload(path, file, { upsert: false, contentType: file.type, cacheControl: '31536000' });
  if (uploadError) throw uploadError;
  const { data: media, error: mediaError } = await previewState.client.from('media_assets').insert({ storage_bucket: 'cms-media', storage_path: path, original_filename: file.name, mime_type: file.type, byte_size: file.size, width: dimensions.width, height: dimensions.height, alt_text: $('[data-preview-editor]').elements.imageAlt.value.trim(), sha256, created_by: previewState.user.id }).select().single();
  if (mediaError) throw mediaError;
  previewState.featuredMedia = { ...media, url: mediaPublicUrl(media) };
  $('[data-preview-image-status]').textContent = '대표 이미지 업로드 완료';
};

const uploadBodyImage = async (file) => {
  const alt = $('[data-preview-editor]').elements.bodyImageAlt.value.trim();
  if (!isValidImage(file)) throw new Error('본문 이미지는 JPG, PNG, WebP, AVIF 형식의 10MB 이하 파일만 가능합니다.');
  if (isMock()) {
    const image = { id: `mock-body-${Date.now()}`, alt_text: alt || file.name, url: `https://example.invalid/${encodeURIComponent(file.name)}` };
    previewState.bodyMedia.push(image); previewState.editor.addImage({ src: image.url, alt: image.alt_text });
    $('[data-preview-body-image-status]').textContent = '모의 본문 이미지가 삽입되었습니다.'; return;
  }
  const [dimensions, sha256] = await Promise.all([fileDimensions(file), fileHash(file)]);
  let media;
  const { data: existingMedia, error: existingError } = await previewState.client.from('media_assets').select('*').eq('sha256', sha256).maybeSingle();
  if (existingError) throw existingError;
  if (existingMedia) media = existingMedia;
  else {
    const ext = file.name.split('.').pop().toLowerCase();
    const path = `preview/${previewState.user.id}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await previewState.client.storage.from('cms-media').upload(path, file, { upsert: false, contentType: file.type, cacheControl: '31536000' });
    if (uploadError) throw uploadError;
    const { data, error } = await previewState.client.from('media_assets').insert({ storage_bucket: 'cms-media', storage_path: path, original_filename: file.name, mime_type: file.type, byte_size: file.size, width: dimensions.width, height: dimensions.height, alt_text: alt, sha256, created_by: previewState.user.id }).select().single();
    if (error) throw error;
    media = data;
  }
  const { data: publicUrl } = previewState.client.storage.from(media.storage_bucket).getPublicUrl(media.storage_path);
  previewState.bodyMedia.push({ ...media, alt_text: alt || media.alt_text, url: publicUrl.publicUrl });
  previewState.editor.addImage({ src: publicUrl.publicUrl, alt: alt || media.alt_text });
  $('[data-preview-body-image-status]').textContent = '본문 이미지 업로드 및 삽입 완료';
};

const uploadBodyVideo = async (file) => {
  const status = $('[data-preview-body-video-status]');
  if (!isValidVideo(file)) throw new Error('본문 동영상은 MP4 형식의 50MB 이하 파일만 가능합니다. 2분 미만 영상으로 준비해 주세요.');
  status.textContent = '동영상을 확인하고 있습니다.';
  const duration = await videoDuration(file);
  if (!Number.isFinite(duration) || duration >= 120) throw new Error('본문 동영상은 2분 미만만 업로드할 수 있습니다.');
  if (isMock()) {
    const video = { id: `mock-video-${Date.now()}`, alt_text: file.name, url: `https://example.invalid/${encodeURIComponent(file.name)}` };
    previewState.bodyMedia.push(video); previewState.editor.addVideo({ src: video.url });
    status.textContent = '모의 동영상이 본문에 삽입되었습니다.';
    return;
  }
  const sha256 = await fileHash(file);
  const { data: existingMedia, error: existingError } = await previewState.client.from('media_assets').select('*').eq('sha256', sha256).maybeSingle();
  if (existingError) throw existingError;
  let media = existingMedia;
  if (!media) {
    const path = `preview/${previewState.user.id}/${Date.now()}-${crypto.randomUUID()}.mp4`;
    status.textContent = '동영상을 업로드하고 있습니다.';
    const { error: uploadError } = await previewState.client.storage.from('cms-media').upload(path, file, { upsert: false, contentType: 'video/mp4', cacheControl: '31536000' });
    if (uploadError) throw uploadError;
    const { data, error } = await previewState.client.from('media_assets').insert({ storage_bucket: 'cms-media', storage_path: path, original_filename: file.name, mime_type: 'video/mp4', byte_size: file.size, alt_text: '', sha256, created_by: previewState.user.id }).select().single();
    if (error) throw error;
    media = data;
  }
  const url = mediaPublicUrl(media);
  previewState.bodyMedia.push({ ...media, url });
  if (!previewState.editor.addVideo({ src: url })) throw new Error('동영상을 본문에 삽입하지 못했습니다.');
  status.textContent = existingMedia ? '기존 동영상을 본문에 다시 삽입했습니다.' : '동영상 업로드 및 본문 삽입 완료';
};

const showDraftPreview = () => {
  const form = $('[data-preview-editor]');
  const modal = $('[data-preview-draft-modal]');
  const target = $('[data-preview-draft-modal-content]');
  if (!modal || !target) return;
  const title = form.elements.title.value.trim() || '제목 없는 글';
  const excerpt = form.elements.excerpt.value.trim();
  const type = form.elements.contentType.value;
  const category = form.elements.categoryId.selectedOptions[0]?.textContent || typeLabel(type);
  const image = mediaPublicUrl(previewState.featuredMedia);
  const imageAlt = form.elements.imageAlt.value.trim() || `${title} 대표 이미지`;
  const content = getEditorHtml().replaceAll('</script', '<\\/script');
  target.innerHTML = `<header class="site-header cms-site-header"><a class="brand" href="#" aria-label="아이숲동물병원"><img src="${previewUrl('/assets/logo-transparent.png')}" alt="아이숲동물병원 로고"></a><nav class="desktop-nav" aria-label="주요 메뉴"><span>병원안내</span><span>진료과목</span><span>치료사례</span><span>건강정보</span><span>병원 소식</span><span>진료안내</span></nav></header><main class="cms-post-page"><article><p class="cms-post-category">${escapeText(category)}</p><h1>${escapeText(title)}</h1>${excerpt ? `<p class="cms-post-excerpt">${escapeText(excerpt)}</p>` : ''}<p class="cms-post-author">박종민 원장 DVM, M.S.</p>${image ? `<figure class="cms-featured-image"><img src="${escapeText(image)}" alt="${escapeText(imageAlt)}"></figure>` : ''}<div class="cms-post-content">${content}</div></article></main>`;
  if (typeof modal.showModal === 'function') modal.showModal();
  else modal.setAttribute('open', '');
};

const closeDraftPreview = () => {
  const modal = $('[data-preview-draft-modal]');
  if (!modal) return;
  if (typeof modal.close === 'function') modal.close();
  else modal.removeAttribute('open');
};

const savePost = async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const value = Object.fromEntries(new FormData(form));
  const title = value.title.trim();
  if (!title) return;
  if (!value.categoryId) {
    setMessage('카테고리를 선택해 주세요.', true);
    form.elements.categoryId.focus();
    return;
  }
  const selectedCategory = previewState.categories.find((entry) => entry.id === value.categoryId);
  const isDentistry = value.contentType === 'treatment_case' && selectedCategory?.slug === 'dentistry';
  if (isDentistry && !value.animalSpecies) {
    setMessage('치과 치료사례는 동물 종을 선택해 주세요.', true);
    form.elements.animalSpecies.focus();
    return;
  }
  const contentHtml = getEditorHtml();
  const content = getEditorText().trim();
  const now = new Date().toISOString();
  const previous = previewState.editingPost || previewState.posts.find((entry) => entry.id === previewState.editingId);
  const payload = { content_type: value.contentType, slug: previous?.slug || createPostSlug(value.contentType, title), category_id: value.categoryId || null, title, excerpt: value.excerpt.trim(), source_url: value.sourceUrl.trim() || null, original_published_at: isoDateOrNull(value.originalPublishedAt), content_json: getEditorJson(), content_html: contentHtml, content_text: content, featured_media_id: previewState.featuredMedia?.id || previous?.featured_media_id || null, status: value.status, published_at: value.status === 'published' ? (previous?.published_at || now) : null, updated_by: previewState.user?.id || null, updated_at: now };
  if (isDentistry) payload.animal_species = value.animalSpecies;
  else if (previous?.animal_species) payload.animal_species = null;
  try {
    let saved;
    if (isMock()) {
      saved = { ...previous, ...payload, id: previous?.id || `mock-${Date.now()}`, created_at: previous?.created_at || now };
      const index = previewState.posts.findIndex((entry) => entry.id === saved.id);
      if (index >= 0) previewState.posts[index] = saved; else previewState.posts.unshift(saved);
      saveMockPosts();
    } else {
      const query = previous ? previewState.client.from('posts').update(payload).eq('id', previous.id) : previewState.client.from('posts').insert({ ...payload, created_by: previewState.user.id });
      const { data, error } = await query.select().single();
      if (error) throw error;
      saved = data;
      if (previewState.featuredMedia?.id) {
        const { error: altError } = await previewState.client.from('media_assets').update({ alt_text: value.imageAlt.trim() }).eq('id', previewState.featuredMedia.id);
        if (altError) throw altError;
        const { error: linkError } = await previewState.client.from('post_media').upsert({ post_id: saved.id, media_id: previewState.featuredMedia.id, role: 'featured', alt_text: value.imageAlt.trim(), sort_order: 0 }, { onConflict: 'post_id,media_id,role' });
        if (linkError) throw linkError;
      }
      for (const image of previewState.bodyMedia) {
        if (!image.id) continue;
        const { error: imageLinkError } = await previewState.client.from('post_media').upsert({ post_id: saved.id, media_id: image.id, role: 'body', alt_text: image.alt_text || '', sort_order: previewState.bodyMedia.indexOf(image) + 1 }, { onConflict: 'post_id,media_id,role' });
        if (imageLinkError) throw imageLinkError;
      }
      const { data: latestRevision } = await previewState.client.from('post_revisions').select('revision_number').eq('post_id', saved.id).order('revision_number', { ascending: false }).limit(1).maybeSingle();
      await previewState.client.from('post_revisions').insert({ post_id: saved.id, revision_number: (latestRevision?.revision_number || 0) + 1, snapshot: { ...payload, id: saved.id }, change_summary: previous ? 'Preview CMS 수정' : 'Preview CMS 작성', created_by: previewState.user.id });
      await loadRemoteData();
    }
    clearDraft(); previewState.editingId = null; previewState.editingPost = null; renderList(); setView('list');
    if (value.status === 'published' && !isMock()) {
      const { data: publishData, error: publishError } = await requestPreviewDeployment(saved.id);
      await loadRemoteData(); await syncDeploymentStatus(); renderDeploymentStatus();
      setMessage(publishError ? `발행은 저장됐지만 Preview 배포 요청에 실패했습니다: ${await functionErrorMessage(publishError)}` : `발행 및 Preview 배포를 요청했습니다.${publishData?.status === 'queued' ? ' 현재 배포와 병합됩니다.' : ''} 실제 배포 완료 전까지 공개 완료로 표시하지 않습니다.`, Boolean(publishError));
    } else setMessage(value.status === 'published' ? '모의 발행 상태로 저장되었습니다.' : '저장되었습니다.');
  } catch (error) {
    const message = /animal_species/i.test(error?.message || '')
      ? '치과 동물 종 기능을 사용하려면 Preview Supabase SQL 적용이 먼저 필요합니다.'
      : `저장 실패: ${error.message}`;
    setMessage(message, true);
  }
};

const getPostMedia = async (postId) => {
  const { data: links, error: linksError } = await previewState.client
    .from('post_media')
    .select('media:media_assets(id, storage_bucket, storage_path)')
    .eq('post_id', postId);
  if (linksError) throw linksError;

  const assetsById = new Map((links || []).map((link) => link.media).filter(Boolean).map((asset) => [asset.id, asset]));
  const media = Array.from(assetsById.values());
  return media;
};

const cleanupUnusedMedia = async (media) => {
  for (const asset of media) {
    const [{ count: linkedCount, error: linkedError }, { count: featuredCount, error: featuredError }] = await Promise.all([
      previewState.client.from('post_media').select('id', { count: 'exact', head: true }).eq('media_id', asset.id),
      previewState.client.from('posts').select('id', { count: 'exact', head: true }).eq('featured_media_id', asset.id),
    ]);
    if (linkedError) throw linkedError;
    if (featuredError) throw featuredError;
    if (linkedCount || featuredCount) continue;

    const { error: storageError } = await previewState.client.storage.from(asset.storage_bucket).remove([asset.storage_path]);
    if (storageError) throw storageError;
    const { error: mediaError } = await previewState.client.from('media_assets').delete().eq('id', asset.id);
    if (mediaError) throw mediaError;
  }
};

const deletePost = async () => {
  const post = previewState.posts.find((entry) => entry.id === previewState.editingId);
  if (!post || !confirm('이 글을 삭제하시겠습니까?')) return;
  try {
    if (isMock()) { previewState.posts = previewState.posts.filter((entry) => entry.id !== post.id); saveMockPosts(); }
    else {
      const postMedia = await getPostMedia(post.id);
      const { error } = await previewState.client.from('posts').delete().eq('id', post.id);
      if (error) throw error;
      await cleanupUnusedMedia(postMedia);
      const { error: publishError } = await requestPreviewDeployment(post.id);
      if (publishError) throw new Error(`삭제는 완료됐지만 Preview 배포 요청에 실패했습니다: ${await functionErrorMessage(publishError)}`);
      await loadRemoteData(); await syncDeploymentStatus();
    }
    clearDraft(); previewState.editingId = null; previewState.editingPost = null; renderList(); setView('list'); setMessage('삭제 후 Preview 배포를 요청했습니다.');
  } catch (error) { setMessage(`삭제 실패: ${error.message}`, true); }
};

const retryDeployment = async () => {
  if (isMock()) return;
  const retry = $('[data-preview-retry-deploy]');
  if (retry) retry.disabled = true;
  try {
    const { data: { session } } = await previewState.client.auth.getSession();
    if (!session?.access_token) throw new Error('Preview 관리자 세션이 만료되었습니다. 다시 로그인해 주세요.');
    const { data, error } = await previewState.client.functions.invoke('retry-preview-deployment', { body: {}, headers: { Authorization: `Bearer ${session.access_token}` } });
    if (error) throw error;
    await loadRemoteData(); await syncDeploymentStatus(); renderDeploymentStatus();
    setMessage(data?.status === 'queued' ? '기존 Preview 배포와 병합했습니다.' : 'Preview 배포를 다시 요청했습니다.');
  } catch (error) { setMessage(`Preview 배포 재시도에 실패했습니다: ${await functionErrorMessage(error)}`, true); }
  finally { if (retry) retry.disabled = false; }
};

const showDashboard = async () => {
  try {
    if (isMock()) { previewState.posts = readMockPosts(); previewState.categories = seedCategories(); } else { await loadRemoteData(); await syncDeploymentStatus(); }
    setVisible('[data-preview-dashboard]', true); setView('list'); renderListCategoryFilter(); renderList(); renderDeploymentStatus();
    if (!isMock() && !previewState.deploymentTimer) {
      previewState.deploymentTimer = window.setInterval(async () => {
        try {
          await refreshDeploymentData();
          const { state, job } = previewState.deployment;
          if (job && Number(state?.requested_revision) > Number(state?.deployed_revision)) await syncDeploymentStatus();
          renderDeploymentStatus();
        } catch { /* Preserve the last known deployment status. */ }
      }, 30000);
    }
  }
  catch (error) { setVisible('[data-preview-missing]', true); $('[data-preview-missing-text]').textContent = `Preview CMS 데이터를 불러오지 못했습니다: ${error.message}`; }
};
const logout = async () => { if (isMock()) sessionStorage.removeItem(previewSessionKey); else await previewState.client.auth.signOut(); location.reload(); };

const boot = async () => {
  setVisible('[data-preview-loading]', false);
  if (previewConfig.mode === 'missing') { setVisible('[data-preview-missing]', true); return; }
  try { initializeEditor(); } catch (error) { setVisible('[data-preview-missing]', true); $('[data-preview-missing-text]').textContent = error.message; return; }
  if (isMock()) {
    $('[data-preview-mode]').textContent = '모의 데이터 · 운영 Supabase 미연결';
    $('[data-preview-login-copy]').textContent = '모의 로그인입니다. 입력값은 저장하거나 전송하지 않습니다.';
    $('[data-preview-login-button]').textContent = '모의 로그인';
    if (sessionStorage.getItem(previewSessionKey)) await showDashboard(); else setVisible('[data-preview-login]', true);
  } else {
    if (!window.supabase?.createClient) { setVisible('[data-preview-missing]', true); $('[data-preview-missing-text]').textContent = 'Supabase 클라이언트를 불러오지 못했습니다.'; return; }
    previewState.client = window.supabase.createClient(previewConfig.supabaseUrl, previewConfig.supabasePublishableKey);
    $('[data-preview-mode]').textContent = 'Preview Supabase 연결';
    const { data } = await previewState.client.auth.getSession();
    previewState.user = data.session?.user || null;
    if (previewState.user) {
      const { data: admin, error } = await previewState.client.from('content_admins').select('user_id').eq('user_id', previewState.user.id).maybeSingle();
      if (error || !admin) { await previewState.client.auth.signOut(); setVisible('[data-preview-login]', true); $('[data-preview-login-message]').textContent = '이 계정에는 Preview CMS 관리자 권한이 없습니다.'; }
      else await showDashboard();
    } else setVisible('[data-preview-login]', true);
  }
  $('[data-preview-login-form]').addEventListener('submit', async (event) => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    if (isMock()) { sessionStorage.setItem(previewSessionKey, 'mock'); setVisible('[data-preview-login]', false); await showDashboard(); return; }
    const { data, error } = await previewState.client.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
    if (error) { $('[data-preview-login-message]').textContent = `로그인 실패: ${error.message}`; return; }
    previewState.user = data.user;
    const { data: admin } = await previewState.client.from('content_admins').select('user_id').eq('user_id', data.user.id).maybeSingle();
    if (!admin) { await previewState.client.auth.signOut(); $('[data-preview-login-message]').textContent = '이 계정에는 Preview CMS 관리자 권한이 없습니다.'; return; }
    setVisible('[data-preview-login]', false); await showDashboard();
  });
  $$('[data-preview-new]').forEach((button) => button.addEventListener('click', () => openEditor()));
  $('[data-preview-cancel]').addEventListener('click', () => { renderList(); setView('list'); });
  $('[data-preview-editor]').addEventListener('submit', savePost);
  $('[data-preview-editor]').addEventListener('input', writeDraft);
  $$('[data-preview-editor-action]').forEach((button) => button.addEventListener('click', () => { previewState.editor.run(button.dataset.previewEditorAction); writeDraft(); }));
  $('[data-preview-draft-preview]').addEventListener('click', showDraftPreview);
  $('[data-preview-draft-close]').addEventListener('click', closeDraftPreview);
  $('[data-preview-draft-modal]').addEventListener('click', (event) => { if (event.target === event.currentTarget) closeDraftPreview(); });
  $('[data-preview-text-color]').addEventListener('click', () => { const color = prompt('HEX 색상을 입력해 주세요. 예: #1d4f3b'); if (color && !previewState.editor.setTextColor(color.trim())) setMessage('색상은 HEX 형식으로 입력해 주세요.', true); else writeDraft(); });
  $('[data-preview-text-size]').addEventListener('change', (event) => { const value = event.target.value; if (value && !previewState.editor.setTextSize(value)) setMessage('선택한 글자 크기를 적용하지 못했습니다.', true); else writeDraft(); });
  $('[data-preview-text-size-reset]').addEventListener('click', () => { previewState.editor.clearTextSize(); $('[data-preview-text-size]').value = ''; writeDraft(); });
  $('[data-preview-insert-link]').addEventListener('click', () => { const url = prompt('연결할 URL을 입력해 주세요.'); if (url) previewState.editor.addLink(url); });
  $('[data-preview-content-type]').addEventListener('change', () => { renderCategories(); renderAnimalSpeciesField(); writeDraft(); });
  $('[data-preview-category]').addEventListener('change', () => { renderAnimalSpeciesField(); writeDraft(); });
  $('[data-preview-image-input]').addEventListener('change', async (event) => { try { await uploadFeaturedImage(event.target.files?.[0]); } catch (error) { $('[data-preview-image-status]').textContent = error.message; } });
  $('[data-preview-body-image-input]').addEventListener('change', async (event) => { try { await uploadBodyImage(event.target.files?.[0]); } catch (error) { $('[data-preview-body-image-status]').textContent = error.message; } });
  $('[data-preview-body-video-input]').addEventListener('change', async (event) => { try { await uploadBodyVideo(event.target.files?.[0]); } catch (error) { $('[data-preview-body-video-status]').textContent = error.message; } });
  $('[data-preview-delete]').addEventListener('click', deletePost);
  $('[data-preview-type-filter]').addEventListener('change', (event) => { previewState.filters.type = event.target.value; previewState.filters.category = ''; renderListCategoryFilter(); renderList(); });
  $('[data-preview-list-category-filter]').addEventListener('change', (event) => { previewState.filters.category = event.target.value; renderList(); });
  $('[data-preview-status-filter]').addEventListener('change', (event) => { previewState.filters.status = event.target.value; renderList(); });
  $('[data-preview-title-search]').addEventListener('input', (event) => { previewState.filters.query = event.target.value; renderList(); });
  $('[data-preview-retry-deploy]').addEventListener('click', retryDeployment);
  $('[data-preview-logout]').addEventListener('click', logout);
};

boot();
