const previewConfig = window.IFOREST_PREVIEW_CMS_CONFIG || { mode: 'missing' };
const previewState = { posts: [], editingId: null, filters: { type: '', status: '' } };
const previewStoreKey = 'iforest-cms-preview-posts';
const previewSessionKey = 'iforest-cms-preview-session';
const previewDraftKey = 'iforest-cms-preview-draft';
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeText = (value = '') => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#039;');

const seedPosts = () => ([
  { id: 'mock-health-1', contentType: 'health_info', title: '강아지 정기 건강검진 안내', excerpt: '건강 상태에 따른 정기 검진의 중요성', content: '모의 건강정보 본문', status: 'draft', updatedAt: new Date().toISOString() },
  { id: 'mock-case-1', contentType: 'treatment_case', title: '고양이 만성신장병 진단과 관리', excerpt: '혈액검사와 초음파를 통한 평가', content: '모의 치료사례 본문', status: 'private', updatedAt: new Date().toISOString() }
]);

const statusLabel = (status) => ({ draft: '임시저장', private: '비공개', published: '발행' }[status] || status);
const typeLabel = (type) => type === 'health_info' ? '건강정보' : '치료사례';
const readPosts = () => {
  try { return JSON.parse(localStorage.getItem(previewStoreKey)) || seedPosts(); } catch { return seedPosts(); }
};
const savePosts = () => localStorage.setItem(previewStoreKey, JSON.stringify(previewState.posts));
const setVisible = (selector, visible) => { const element = $(selector); if (element) element.hidden = !visible; };
const setView = (view) => {
  setVisible('[data-preview-list]', view === 'list');
  setVisible('[data-preview-editor]', view === 'editor');
};

const renderList = () => {
  const container = $('[data-preview-list-items]');
  if (!container) return;
  const posts = previewState.posts.filter((post) => (!previewState.filters.type || post.contentType === previewState.filters.type) && (!previewState.filters.status || post.status === previewState.filters.status));
  container.innerHTML = posts.map((post) => `<article class="admin-case-item"><div><strong>${escapeText(post.title)}</strong><small>${typeLabel(post.contentType)} · ${statusLabel(post.status)}</small></div><small>${new Date(post.updatedAt).toLocaleString('ko-KR')}</small><button type="button" data-preview-edit="${post.id}">수정</button></article>`).join('') || '<p class="admin-empty">표시할 모의 콘텐츠가 없습니다.</p>';
  $$('[data-preview-edit]', container).forEach((button) => button.addEventListener('click', () => openEditor(button.dataset.previewEdit)));
};

const writeDraft = () => {
  const form = $('[data-preview-editor]');
  if (!form || form.hidden) return;
  const draft = Object.fromEntries(new FormData(form));
  localStorage.setItem(previewDraftKey, JSON.stringify(draft));
  $('[data-preview-draft-status]').textContent = '브라우저에 임시 저장됨';
};

const openEditor = (id = '') => {
  previewState.editingId = id || null;
  const form = $('[data-preview-editor]');
  form.reset();
  const post = previewState.posts.find((entry) => entry.id === id);
  const draft = !post && localStorage.getItem(previewDraftKey);
  const data = post || (draft ? JSON.parse(draft) : null);
  if (data) {
    form.elements.contentType.value = data.contentType || 'health_info';
    form.elements.title.value = data.title || '';
    form.elements.excerpt.value = data.excerpt || '';
    form.elements.content.value = data.content || '';
    form.elements.status.value = data.status || 'draft';
  }
  $('[data-preview-editor-title]').textContent = post ? '콘텐츠 수정' : '새 콘텐츠 작성';
  $('[data-preview-draft-status]').textContent = draft && !post ? '복구한 임시저장본' : '';
  setView('editor');
};

const saveEditor = (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const value = Object.fromEntries(new FormData(form));
  const post = {
    id: previewState.editingId || `mock-${Date.now()}`,
    contentType: value.contentType,
    title: value.title.trim(),
    excerpt: value.excerpt.trim(),
    content: value.content.trim(),
    status: value.status,
    updatedAt: new Date().toISOString()
  };
  if (!post.title) return;
  const index = previewState.posts.findIndex((entry) => entry.id === post.id);
  if (index >= 0) previewState.posts[index] = post;
  else previewState.posts.unshift(post);
  savePosts();
  localStorage.removeItem(previewDraftKey);
  previewState.editingId = null;
  renderList();
  setView('list');
};

const boot = () => {
  setVisible('[data-preview-loading]', false);
  if (previewConfig.mode === 'missing') {
    setVisible('[data-preview-missing]', true);
    return;
  }
  if (previewConfig.mode !== 'mock') {
    setVisible('[data-preview-missing]', true);
    $('[data-preview-missing] p').textContent = 'Preview Supabase 연결은 준비됐지만 실제 CMS 연결 기능은 아직 활성화되지 않았습니다. 운영 Supabase로 대체 연결하지 않습니다.';
    return;
  }
  previewState.posts = readPosts();
  if (!sessionStorage.getItem(previewSessionKey)) setVisible('[data-preview-login]', true);
  else {
    setVisible('[data-preview-dashboard]', true);
    setView('list');
    renderList();
  }
  $('[data-preview-mode]').textContent = '모의 데이터 · 운영 Supabase 미연결';
  $('[data-preview-login-form]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    sessionStorage.setItem(previewSessionKey, 'mock');
    setVisible('[data-preview-login]', false);
    setVisible('[data-preview-dashboard]', true);
    setView('list');
    renderList();
  });
  $$('[data-preview-new]').forEach((button) => button.addEventListener('click', () => openEditor()));
  $('[data-preview-cancel]')?.addEventListener('click', () => { renderList(); setView('list'); });
  $('[data-preview-editor]')?.addEventListener('submit', saveEditor);
  $('[data-preview-editor]')?.addEventListener('input', writeDraft);
  $('[data-preview-type-filter]')?.addEventListener('change', (event) => { previewState.filters.type = event.target.value; renderList(); });
  $('[data-preview-status-filter]')?.addEventListener('change', (event) => { previewState.filters.status = event.target.value; renderList(); });
  $('[data-preview-logout]')?.addEventListener('click', () => { sessionStorage.removeItem(previewSessionKey); location.reload(); });
};

boot();
