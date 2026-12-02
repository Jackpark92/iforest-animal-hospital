const CATEGORIES = [
  "정형외과",
  "일반외과·종양수술",
  "내과·노령질환",
  "치과",
  "고양이 특화진료",
  "심장·건강검진",
  "안과"
];

const state = {
  config: null,
  client: null,
  user: null,
  isAdmin: false,
  adminCheckError: "",
  cases: [],
  selectedCase: null,
  editor: null,
  thumbnail: null,
  images: [],
  activeDraftKey: "",
  isRestoringDraft: false,
  filters: {
    search: "",
    category: "",
    status: ""
  }
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const show = (selector, visible) => {
  const element = $(selector);
  if (element) element.hidden = !visible;
};

const showOnly = (view) => {
  show("[data-admin-loading]", view === "loading");
  show("[data-admin-setup]", view === "setup");
  show("[data-admin-login]", view === "login");
  show("[data-admin-dashboard]", view === "dashboard");
};

const message = (selector, text, isError = false) => {
  const element = $(selector);
  if (!element) return;
  element.textContent = text || "";
  element.classList.toggle("error", Boolean(isError));
};

const loadConfig = () => new Promise((resolve) => {
  if (window.IFOREST_ADMIN_CONFIG) {
    resolve(window.IFOREST_ADMIN_CONFIG);
    return;
  }
  const script = document.createElement("script");
  script.src = "admin-config.js";
  script.onload = () => resolve(window.IFOREST_ADMIN_CONFIG || null);
  script.onerror = () => resolve(null);
  document.head.append(script);
});

const slugify = (value) => String(value || "")
  .trim()
  .toLowerCase()
  .normalize("NFKC")
  .replace(/[^\p{L}\p{N}]+/gu, "-")
  .replace(/^-+|-+$/g, "")
  .slice(0, 90);

const escapeText = (value = "") => {
  const span = document.createElement("span");
  span.textContent = String(value);
  return span.innerHTML;
};

const sanitizeHtml = (html = "") => {
  const template = document.createElement("template");
  template.innerHTML = html;
  const allowedTags = new Set(["P", "H2", "H3", "H4", "STRONG", "B", "EM", "I", "UL", "OL", "LI", "BLOCKQUOTE", "HR", "A", "IMG", "FIGURE", "FIGCAPTION", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "BR", "DIV", "SPAN"]);
  const allowedAttrs = new Set(["href", "target", "rel", "src", "alt", "loading", "width", "height", "class"]);
  template.content.querySelectorAll("*").forEach((node) => {
    if (!allowedTags.has(node.tagName)) {
      node.replaceWith(...node.childNodes);
      return;
    }
    [...node.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase();
      if (!allowedAttrs.has(name) || /^on/i.test(name)) {
        node.removeAttribute(attr.name);
        return;
      }
      if ((name === "href" || name === "src") && /^(javascript|data):/i.test(attr.value)) {
        node.removeAttribute(attr.name);
      }
    });
    if (node.tagName === "A") {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener noreferrer");
    }
    if (node.tagName === "IMG") {
      node.setAttribute("loading", "lazy");
    }
  });
  return template.innerHTML;
};

const getEditorHtml = () => state.editor?.getHTML() || $("[data-rich-editor]")?.innerHTML || DEFAULT_EDITOR_HTML;
const setEditorHtml = (html) => {
  if (state.editor) state.editor.setHTML(html || DEFAULT_EDITOR_HTML);
  else if ($("[data-rich-editor]")) $("[data-rich-editor]").innerHTML = html || DEFAULT_EDITOR_HTML;
};
const focusEditor = () => state.editor?.focus() || $("[data-rich-editor]")?.focus();

const initializeRichEditor = () => {
  const element = $("[data-rich-editor]");
  if (!element || !window.IFOREST_TIPTAP?.createEditor) return;
  state.editor?.destroy();
  state.editor = window.IFOREST_TIPTAP.createEditor(element, saveDraft);
};

const formatDate = (value) => {
  if (!value) return "-";
  return String(value).slice(0, 10);
};

const getStatusLabel = (status = "draft") => ({
  published: "공개",
  private: "비공개",
  draft: "임시저장"
}[status] || status);

const getCaseUrl = (item) => `case.html?id=${encodeURIComponent(item.slug || item.id)}&preview=1`;

const DRAFT_NEW_KEY = "caseDraftNew";
const DRAFT_EDIT_PREFIX = "caseDraftEdit_";
const DEFAULT_EDITOR_HTML = "<p>진료 사례 내용을 입력해 주세요.</p>";

const getDraftKey = (id = "") => id ? `${DRAFT_EDIT_PREFIX}${id}` : DRAFT_NEW_KEY;

const getDraftTimestamp = () => {
  const now = new Date();
  return now.toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
};

const getDraftPayload = () => {
  const form = $("[data-case-form]");
  if (!form) return null;
  return {
    id: form.elements.id.value || "",
    title: form.elements.title.value || "",
    category: form.elements.category.value || CATEGORIES[0],
    cardDescription: form.elements.cardDescription.value || "",
    status: form.elements.status.value || "published",
    sourceUrl: form.elements.sourceUrl.value || "",
    contentHtml: getEditorHtml(),
    thumbnail: state.thumbnail,
    images: state.images,
    savedAt: new Date().toISOString()
  };
};

const draftHasContent = (draft) => Boolean(
  draft
  && (
    draft.title
    || draft.cardDescription
    || draft.sourceUrl
    || draft.thumbnail
    || (Array.isArray(draft.images) && draft.images.length)
    || (draft.contentHtml && draft.contentHtml !== DEFAULT_EDITOR_HTML && draft.contentHtml !== "<p></p>")
  )
);

const readDraft = (key) => {
  try {
    const raw = window.sessionStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.info("Case draft could not be read.", error);
    return null;
  }
};

const updateDraftStatus = (draft = null) => {
  const target = $("[data-draft-status]");
  if (!target) return;
  if (!draft?.savedAt) {
    target.hidden = true;
    target.textContent = "";
    return;
  }
  target.hidden = false;
  target.textContent = `임시 저장됨 · 마지막 임시 저장: ${getDraftTimestampFromIso(draft.savedAt)}`;
};

const getDraftTimestampFromIso = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return getDraftTimestamp();
  return date.toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
};

const saveDraft = () => {
  if (!state.activeDraftKey || state.isRestoringDraft) return;
  const draft = getDraftPayload();
  if (!draft) return;
  draft.savedAt = new Date().toISOString();
  try {
    window.sessionStorage?.setItem(state.activeDraftKey, JSON.stringify(draft));
    updateDraftStatus(draft);
  } catch (error) {
    console.info("Case draft could not be saved.", error);
  }
};

const clearDraft = (key = state.activeDraftKey) => {
  if (!key) return;
  try {
    window.sessionStorage?.removeItem(key);
  } catch (error) {
    console.info("Case draft could not be cleared.", error);
  }
  if (key === state.activeDraftKey) updateDraftStatus(null);
};

const confirmDiscardDraft = (key) => {
  const draft = readDraft(key);
  if (!draftHasContent(draft)) return true;
  return window.confirm("현재 작성 중인 내용이 있습니다. 내용을 삭제하고 새로 작성하시겠습니까?");
};

const confirmRestoreDraft = (key) => {
  const draft = readDraft(key);
  if (!draftHasContent(draft)) return false;
  return window.confirm("이전에 작성 중인 내용을 복원하시겠습니까?\n\n확인: 복원\n취소: 폐기");
};

const applyDraft = (draft) => {
  const form = $("[data-case-form]");
  if (!form || !draft) return;
  state.isRestoringDraft = true;
  form.elements.id.value = draft.id || "";
  form.elements.title.value = draft.title || "";
  form.elements.category.value = draft.category || CATEGORIES[0];
  form.elements.cardDescription.value = draft.cardDescription || "";
  form.elements.status.value = draft.status || "published";
  form.elements.sourceUrl.value = draft.sourceUrl || "";
  state.thumbnail = draft.thumbnail || null;
  state.images = Array.isArray(draft.images) ? draft.images : [];
  setEditorHtml(draft.contentHtml || DEFAULT_EDITOR_HTML);
  renderThumbnail();
  renderImages();
  updateDraftStatus(draft);
  state.isRestoringDraft = false;
};

const restoreDraft = (key) => {
  const draft = readDraft(key);
  if (draftHasContent(draft)) {
    applyDraft(draft);
  } else {
    updateDraftStatus(null);
  }
};

const initialize = async () => {
  showOnly("loading");
  state.config = await loadConfig();
  const publishableKey = state.config?.supabasePublishableKey || state.config?.supabaseAnonKey;
  if (!state.config?.supabaseUrl || !publishableKey || !window.supabase?.createClient) {
    showOnly("setup");
    return;
  }

  state.client = window.supabase.createClient(state.config.supabaseUrl, publishableKey);
  const { data } = await state.client.auth.getSession();
  state.user = data.session?.user || null;
  state.client.auth.onAuthStateChange((_, session) => {
    state.user = session?.user || null;
    renderAuthState();
  });
  initializeRichEditor();
  bindEvents();
  renderAuthState();
};

const bindEvents = () => {
  $("[data-login-form]")?.addEventListener("submit", handleLogin);
  document.addEventListener("click", (event) => {
    const cancel = event.target.closest("[data-cancel-editor]");
    if (cancel) {
      event.preventDefault();
      if (!state.isAdmin) return;
      if (!confirmDiscardDraft(state.activeDraftKey)) return;
      clearDraft(state.activeDraftKey);
      resetForm();
      showListView();
      return;
    }

    const action = event.target.closest("[data-show-list], [data-back-to-list]");
    if (!action) return;
    event.preventDefault();
    if (!state.isAdmin) return;
    showListView();
  });
  $$("[data-new-case]").forEach((button) => button.addEventListener("click", handleNewCase));
  $("[data-logout]")?.addEventListener("click", logoutAdmin);
  $("[data-force-logout]")?.addEventListener("click", logoutAdmin);
  $("[data-case-search]")?.addEventListener("input", (event) => {
    state.filters.search = event.target.value.trim().toLowerCase();
    renderCaseList();
  });
  $("[data-category-filter]")?.addEventListener("change", (event) => {
    state.filters.category = event.target.value;
    renderCaseList();
  });
  $("[data-status-filter]")?.addEventListener("change", (event) => {
    state.filters.status = event.target.value;
    renderCaseList();
  });
  $("[data-case-form]")?.addEventListener("submit", handleSave);
  $("[data-case-form]")?.addEventListener("input", saveDraft);
  $("[data-case-form]")?.addEventListener("change", saveDraft);
  $("[data-thumbnail-input]")?.addEventListener("change", (event) => uploadThumbnail(event.target.files?.[0]));
  $("[data-image-input]")?.addEventListener("change", (event) => uploadContentImages([...event.target.files]));
  $$(".admin-file-drop").forEach((drop) => {
    drop.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.currentTarget.classList.add("dragging");
    });
    drop.addEventListener("dragleave", (event) => event.currentTarget.classList.remove("dragging"));
    drop.addEventListener("drop", (event) => {
      event.preventDefault();
      event.currentTarget.classList.remove("dragging");
      const files = [...event.dataTransfer.files];
      if (event.currentTarget.querySelector("[data-thumbnail-input]")) {
        uploadThumbnail(files[0]);
        return;
      }
      uploadContentImages(files);
    });
  });
  $$("[data-editor-action]").forEach((button) => {
    button.addEventListener("click", () => {
      state.editor?.run(button.dataset.editorAction);
      focusEditor();
      saveDraft();
    });
  });
  $("[data-insert-hr]")?.addEventListener("click", () => {
    state.editor?.run("horizontalRule");
    saveDraft();
  });
  $("[data-insert-link]")?.addEventListener("click", () => {
    const url = window.prompt("연결할 URL을 입력해 주세요.");
    if (url && /^https:\/\//.test(url)) {
      state.editor?.addLink(url);
      saveDraft();
    }
  });
  $("[data-detail-edit]")?.addEventListener("click", () => {
    if (state.selectedCase) showEditView(state.selectedCase.id);
  });
  $("[data-detail-delete]")?.addEventListener("click", () => {
    if (state.selectedCase) deleteCase(state.selectedCase.id);
  });
  $("[data-editor-delete]")?.addEventListener("click", () => {
    if (state.selectedCase) deleteCase(state.selectedCase.id);
  });
};

const renderAuthState = async () => {
  showOnly("loading");
  state.isAdmin = false;
  state.cases = [];
  state.selectedCase = null;
  renderCaseList();
  setAuthNotice("");

  if (!state.user) {
    showOnly("login");
    return;
  }

  const isAdmin = await verifyAdmin();
  if (!isAdmin) {
    const account = state.user.email || "이메일 확인 불가";
    const userId = state.user.id || "ID 확인 불가";
    const detail = state.adminCheckError ? ` 확인 오류: ${state.adminCheckError}` : "";
    setAuthNotice(`관리자 권한을 확인하지 못했습니다. 현재 로그인: ${account} / ${userId}.${detail} case_admins.user_id와 SELECT 권한 정책을 확인해 주세요.`);
    showOnly("login");
    return;
  }

  state.isAdmin = true;
  showOnly("dashboard");
  await loadCases();
  showListView();
};

const setAuthNotice = (text = "") => {
  const notice = $("[data-auth-notice]");
  const noticeText = $("[data-auth-notice-text]");
  const loginForm = $("[data-login-form]");
  if (noticeText) noticeText.textContent = text;
  if (notice) notice.hidden = !text;
  if (loginForm) loginForm.hidden = Boolean(text && state.user);
};

const verifyAdmin = async () => {
  if (!state.user) return false;
  state.adminCheckError = "";
  const { data: userData, error: userError } = await state.client.auth.getUser();
  if (userError || !userData?.user) {
    state.adminCheckError = userError?.message || "현재 로그인 사용자를 확인하지 못했습니다.";
    return false;
  }

  state.user = userData.user;
  const { data, error } = await state.client
    .from("case_admins")
    .select("user_id")
    .eq("user_id", state.user.id)
    .maybeSingle();

  if (error) {
    console.info("Admin permission check failed.", error);
    state.adminCheckError = error.message || "case_admins 관리자 행 조회 실패";
    return false;
  }
  return Boolean(data);
};

const logoutAdmin = async () => {
  state.isAdmin = false;
  state.adminCheckError = "";
  state.user = null;
  state.cases = [];
  state.selectedCase = null;
  resetForm();
  await state.client?.auth.signOut();
  setAuthNotice("");
  showOnly("login");
};

const handleLogin = async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  setAuthNotice("");
  message("[data-login-message]", "로그인 중입니다.");
  const { error } = await state.client.auth.signInWithPassword({
    email: form.get("email"),
    password: form.get("password")
  });
  message("[data-login-message]", error ? `로그인 실패: ${error.message}` : "", Boolean(error));
};

const loadCases = async () => {
  const { data, error } = await state.client
    .from(state.config.tableName || "cases")
    .select("*")
    .order("updated_at", { ascending: false });
  if (error) {
    message("[data-admin-message]", `목록을 불러오지 못했습니다: ${error.message}`, true);
    return;
  }
  state.cases = data || [];
  renderCategoryFilter();
  renderCaseList();
};

const renderCategoryFilter = () => {
  const select = $("[data-category-filter]");
  if (!select) return;
  const current = select.value;
  const categories = [...new Set([...CATEGORIES, ...state.cases.map((item) => item.category).filter(Boolean)])];
  select.innerHTML = '<option value="">전체</option>' + categories.map((category) => (
    `<option value="${escapeText(category)}">${escapeText(category)}</option>`
  )).join("");
  select.value = categories.includes(current) ? current : "";
};

const getFilteredCases = () => {
  const search = state.filters.search;
  return state.cases.filter((item) => {
    const searchable = [
      item.title,
      item.card_description,
      item.summary,
      item.content_html,
      item.category
    ].filter(Boolean).join(" ").toLowerCase();
    return (!search || searchable.includes(search))
      && (!state.filters.category || item.category === state.filters.category)
      && (!state.filters.status || item.status === state.filters.status);
  });
};

const renderCaseList = () => {
  const list = $("[data-case-list]");
  if (!list) return;
  const cases = getFilteredCases();
  if (!state.cases.length) {
    list.innerHTML = '<p class="admin-empty">아직 등록된 치료 사례가 없습니다.</p>';
    return;
  }
  if (!cases.length) {
    list.innerHTML = '<p class="admin-empty">검색 조건에 맞는 치료 사례가 없습니다.</p>';
    return;
  }
  list.innerHTML = `
    <div class="admin-case-table-head" aria-hidden="true">
      <span>섬네일</span>
      <span>제목</span>
      <span>작성일</span>
      <span>수정</span>
      <span>삭제</span>
      <span>공개 보기</span>
    </div>
    ${cases.map((item) => `
      <article class="admin-case-item">
        <img src="${escapeText(item.thumbnail_url || "assets/hero.jpg")}" alt="" loading="lazy">
        <button class="admin-title-button" type="button" data-edit-id="${item.id}" title="수정 화면 열기">
          <strong>${escapeText(item.title)}</strong>
          <small>${escapeText(item.category || "카테고리 없음")} · ${getStatusLabel(item.status)}</small>
        </button>
        <small>${formatDate(item.created_at || item.updated_at)}</small>
        <button type="button" data-edit-id="${item.id}">수정</button>
        <button type="button" data-delete-id="${item.id}">삭제</button>
        <div class="admin-case-actions">
          <a href="${escapeText(getCaseUrl(item))}" target="_blank" rel="noopener noreferrer">공개 보기</a>
        </div>
      </article>
    `).join("")}`;
  $$("[data-edit-id]", list).forEach((button) => button.addEventListener("click", () => showEditView(button.dataset.editId)));
  $$("[data-delete-id]", list).forEach((button) => button.addEventListener("click", () => deleteCase(button.dataset.deleteId)));
};

const setView = (view) => {
  show("[data-list-view]", view === "list");
  show("[data-detail-view]", view === "detail");
  show("[data-editor-view]", view === "editor");
};

const showListView = (text = "") => {
  state.selectedCase = null;
  renderCaseList();
  setView("list");
  message("[data-admin-message]", text);
  $("[data-list-view]")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const showDetailView = (id, text = "") => {
  const item = state.cases.find((entry) => String(entry.id) === String(id));
  if (!item) return;
  state.selectedCase = item;
  renderDetail(item);
  setView("detail");
  message("[data-admin-message]", text);
  $("[data-detail-view]")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const handleNewCase = () => {
  if (confirmRestoreDraft(DRAFT_NEW_KEY)) {
    showCreateView();
  } else {
    clearDraft(DRAFT_NEW_KEY);
    showCreateView({ skipRestore: true });
  }
};

const showCreateView = ({ skipRestore = false } = {}) => {
  resetForm();
  state.activeDraftKey = DRAFT_NEW_KEY;
  $("[data-editor-title]").textContent = "새 글 작성";
  $("[data-save-label]").textContent = "저장";
  show("[data-editor-delete]", false);
  if (!skipRestore) restoreDraft(state.activeDraftKey);
  setView("editor");
  $("[data-editor-view]")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const showEditView = (id) => {
  const item = state.cases.find((entry) => String(entry.id) === String(id));
  if (!item) {
    message("[data-admin-message]", "수정할 글을 찾지 못했습니다. 목록을 새로 불러와 주세요.", true);
    showListView();
    return;
  }
  fillForm(item);
  state.activeDraftKey = getDraftKey(item.id);
  $("[data-editor-title]").textContent = "치료 사례 수정";
  $("[data-save-label]").textContent = "저장";
  show("[data-editor-delete]", true);
  restoreDraft(state.activeDraftKey);
  setView("editor");
  $("[data-editor-view]")?.scrollIntoView({ behavior: "smooth", block: "start" });
};

const renderDetail = (item) => {
  $("[data-detail-title]").textContent = item.title || "치료 사례 상세";
  const publicLink = $("[data-detail-public]");
  if (publicLink) publicLink.href = getCaseUrl(item);
  const target = $("[data-detail-content]");
  if (!target) return;
  target.innerHTML = `
    ${item.thumbnail_url ? `<img class="admin-detail-thumb" src="${escapeText(item.thumbnail_url)}" alt="">` : ""}
    <dl class="admin-detail-meta">
      <div><dt>제목</dt><dd>${escapeText(item.title || "")}</dd></div>
      <div><dt>카테고리</dt><dd>${escapeText(item.category || "")}</dd></div>
      <div><dt>공개 상태</dt><dd>${getStatusLabel(item.status)}</dd></div>
      <div><dt>작성일</dt><dd>${formatDate(item.created_at)}</dd></div>
      <div><dt>수정일</dt><dd>${formatDate(item.updated_at)}</dd></div>
    </dl>
    <section>
      <h3>카드 설명</h3>
      <p>${escapeText(item.card_description || "카드 설명이 없습니다.")}</p>
    </section>
    <section>
      <h3>본문 내용</h3>
      <div class="admin-detail-body">${sanitizeHtml(item.content_html || "<p>본문 내용이 없습니다.</p>")}</div>
    </section>
  `;
};

const resetForm = () => {
  state.selectedCase = null;
  state.thumbnail = null;
  state.images = [];
  state.activeDraftKey = "";
  const form = $("[data-case-form]");
  form?.reset();
  if (form) {
    form.elements.id.value = "";
    form.elements.status.value = "published";
  }
  setEditorHtml(DEFAULT_EDITOR_HTML);
  renderThumbnail();
  renderImages();
  updateDraftStatus(null);
};

const fillForm = (item) => {
  state.selectedCase = item;
  state.thumbnail = item.thumbnail_url ? { url: item.thumbnail_url, path: item.thumbnail_path || "", alt: `${item.title || "대표"} 이미지` } : null;
  state.images = Array.isArray(item.images) ? item.images.map(({ isThumbnail, ...image }) => image) : [];
  const form = $("[data-case-form]");
  form.elements.id.value = item.id || "";
  form.elements.title.value = item.title || "";
  form.elements.category.value = item.category || CATEGORIES[0];
  form.elements.cardDescription.value = item.card_description || "";
  form.elements.status.value = item.status || "published";
  form.elements.sourceUrl.value = item.source_url || "";
  setEditorHtml(item.content_html || "<p></p>");
  renderThumbnail();
  renderImages();
};

const collectPayload = () => {
  const form = $("[data-case-form]");
  const data = new FormData(form);
  const title = String(data.get("title") || "").trim();
  const now = new Date().toISOString();
  const status = data.get("status") || "published";
  return {
    title,
    slug: slugify(state.selectedCase?.slug || title),
    category: data.get("category"),
    card_description: String(data.get("cardDescription") || "").trim(),
    summary: String(data.get("cardDescription") || "").trim(),
    thumbnail_url: state.thumbnail?.url || "",
    content_html: sanitizeHtml(getEditorHtml()),
    source_url: data.get("sourceUrl"),
    status,
    published_at: status === "published" ? (state.selectedCase?.published_at || now.slice(0, 10)) : null,
    images: state.images.map(({ isThumbnail, ...image }) => image),
    updated_at: now,
    author_id: state.user?.id
  };
};

const handleSave = async (event) => {
  event.preventDefault();
  const form = $("[data-case-form]");
  const id = form.elements.id.value;
  const payload = collectPayload();
  if (!payload.title) {
    message("[data-admin-message]", "제목을 입력해 주세요.", true);
    return;
  }
  const table = state.config.tableName || "cases";
  const query = id
    ? state.client.from(table).update(payload).eq("id", id).select().single()
    : state.client.from(table).insert({ ...payload, created_at: new Date().toISOString() }).select().single();
  const { data, error } = await query;
  if (error) {
    message("[data-admin-message]", `저장 실패: ${error.message}`, true);
    return;
  }
  await loadCases();
  if (id) {
    clearDraft(getDraftKey(id));
    showDetailView(data.id, "치료 사례가 수정되었습니다.");
  } else {
    clearDraft(DRAFT_NEW_KEY);
    showListView("치료 사례가 등록되었습니다.");
  }
};

const deleteCase = async (id) => {
  if (!window.confirm("이 치료 사례를 삭제하시겠습니까? 삭제한 내용은 복구하기 어렵습니다.")) return;
  const { error } = await state.client.from(state.config.tableName || "cases").delete().eq("id", id);
  if (error) {
    message("[data-admin-message]", `삭제 실패: ${error.message}`, true);
    return;
  }
  clearDraft(getDraftKey(id));
  await loadCases();
  showListView("치료 사례가 삭제되었습니다.");
};

const isValidImageFile = (file) => file && /^image\/(jpeg|png|webp)$/.test(file.type) && file.size <= 8 * 1024 * 1024;

const createStoragePath = (folder, file) => {
  const ext = file.name.split(".").pop().toLowerCase();
  return `${folder}/${state.user.id}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
};

const getPathFromPublicUrl = (url) => {
  const bucket = state.config.storageBucket || "case-images";
  const marker = `/storage/v1/object/public/${bucket}/`;
  const index = String(url || "").indexOf(marker);
  return index >= 0 ? decodeURIComponent(url.slice(index + marker.length)) : "";
};

const uploadImageToStorage = async (file, folder) => {
  const bucket = state.config.storageBucket || "case-images";
  const filePath = createStoragePath(folder, file);
  const { error } = await state.client.storage.from(bucket).upload(filePath, file, {
    cacheControl: "31536000",
    upsert: false,
    contentType: file.type
  });
  if (error) throw error;
  const { data } = state.client.storage.from(bucket).getPublicUrl(filePath);
  return {
    url: data.publicUrl,
    path: filePath,
    alt: file.name.replace(/\.[^.]+$/, "")
  };
};

const uploadThumbnail = async (file) => {
  if (!file) return;
  if (!isValidImageFile(file)) {
    message("[data-admin-message]", "대표 이미지는 JPG, PNG, WebP 이미지만 8MB 이하로 업로드할 수 있습니다.", true);
    return;
  }
  try {
    message("[data-thumbnail-progress]", "대표 이미지 업로드 중입니다.");
    state.thumbnail = await uploadImageToStorage(file, "thumbnails");
    message("[data-thumbnail-progress]", "");
    renderThumbnail();
    saveDraft();
  } catch (error) {
    message("[data-thumbnail-progress]", "");
    message("[data-admin-message]", `대표 이미지 업로드 실패: ${error.message}`, true);
  }
};

const removeThumbnail = async () => {
  if (!state.thumbnail) return;
  if (!window.confirm("대표 이미지를 삭제할까요? 본문 이미지는 유지됩니다.")) return;
  const path = state.thumbnail.path || getPathFromPublicUrl(state.thumbnail.url);
  state.thumbnail = null;
  if (path) {
    await state.client.storage.from(state.config.storageBucket || "case-images").remove([path]);
  }
  renderThumbnail();
  saveDraft();
};

const renderThumbnail = () => {
  const target = $("[data-thumbnail-preview]");
  if (!target) return;
  if (!state.thumbnail) {
    target.innerHTML = '<p class="admin-empty">대표 이미지가 없습니다.</p>';
    return;
  }
  target.innerHTML = `
    <article class="admin-image-item admin-thumbnail-item">
      <img src="${escapeText(state.thumbnail.url)}" alt="">
      <div>
        <strong>대표 이미지</strong>
        <small>치료 사례 목록 카드에 표시됩니다.</small>
      </div>
      <button type="button" data-remove-thumbnail>삭제</button>
    </article>
  `;
  target.querySelector("[data-remove-thumbnail]")?.addEventListener("click", removeThumbnail);
};

const uploadContentImages = async (files) => {
  const validFiles = files.filter(isValidImageFile);
  if (!validFiles.length) {
    message("[data-admin-message]", "JPG, PNG, WebP 이미지만 8MB 이하로 업로드할 수 있습니다.", true);
    return;
  }
  for (const [index, file] of validFiles.entries()) {
    message("[data-upload-progress]", `${index + 1}/${validFiles.length} 업로드 중입니다.`);
    try {
      state.images.push(await uploadImageToStorage(file, "contents"));
    } catch (error) {
      message("[data-admin-message]", `본문 이미지 업로드 실패: ${error.message}`, true);
    }
  }
  message("[data-upload-progress]", "");
  renderImages();
  saveDraft();
};

const renderImages = () => {
  const list = $("[data-image-list]");
  if (!list) return;
  if (!state.images.length) {
    list.innerHTML = '<p class="admin-empty">업로드한 본문 이미지가 없습니다.</p>';
    return;
  }
  list.innerHTML = state.images.map((image, index) => `
    <article class="admin-image-item">
      <img src="${escapeText(image.url)}" alt="">
      <input value="${escapeText(image.alt || "")}" data-alt-index="${index}" aria-label="이미지 설명">
      <button type="button" data-insert-image="${index}">본문 삽입</button>
      <button type="button" data-remove-image="${index}">삭제</button>
    </article>
  `).join("");
  $$("[data-alt-index]", list).forEach((input) => {
    input.addEventListener("input", () => {
      state.images[Number(input.dataset.altIndex)].alt = input.value;
    });
  });
  $$("[data-insert-image]", list).forEach((button) => {
    button.addEventListener("click", () => {
      const image = state.images[Number(button.dataset.insertImage)];
      state.editor?.addImage(image);
    });
  });
  $$("[data-remove-image]", list).forEach((button) => {
    button.addEventListener("click", () => {
      state.images.splice(Number(button.dataset.removeImage), 1);
      renderImages();
    });
  });
};

initialize();
