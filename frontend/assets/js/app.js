import { api, bootstrap, isDemoMode, isLocalMode, setLocalMode } from "./api.js";
import { CONFIG } from "./config.js";
import { DianwoEditor } from "./editor.js";
import { icon, iconFilled } from "./icons.js";
import { htmlToMarkdown, markdownToPlain } from "./markdown.js";
import { openSettings } from "./settings.js";
import { storageUsage } from "./store.js";
import {
  applyTheme,
  getThemeState,
  initTheme,
  resolveTheme,
  toggleLightDark,
} from "./theme.js";
import {
  closePopover,
  confirmDialog,
  createModal,
  openMenu,
  openPopover,
  promptDialog,
  selectHtml,
  toast,
} from "./ui.js";
import {
  $,
  $$,
  avatarStyle,
  byteSize,
  copyText,
  debounce,
  displayDate,
  downloadFile,
  escapeHtml,
  formatDate,
  formatNumber,
  groupByBucket,
  initials,
  looksLikeHtml,
  matchesQuery,
  parseTags,
  setDateFormatMode,
  sortNotes,
  stripHtml,
  wordCount,
} from "./utils.js";

/* ------------------------------ State ------------------------------ */

const state = {
  user: null,
  notes: [],
  notebooks: [],
  settings: {},
  announcement: null,
  view: "all",
  notebookId: null,
  tag: null,
  query: "",
  filter: "all",
  sort: "updated",
  listDensity: "comfortable",
  activeNoteId: null,
  lastMode: "plain",
  locked: false,
  dirty: false,
  discarded: false,
  saving: false,
  lastSaved: null,
};

function autosaveDelayMs() {
  const seconds = Math.min(60, Math.max(5, Math.round(Number(state.settings.autosaveDelay) || 5)));
  return seconds * 1000;
}

let editor = null;
let saveTimer = 0;
let savingPromise = null;
let tagDeleting = false;
const LIST_DENSITY_KEY = "dianwo.listDensity.v1";

const VIEWS = {
  all: "全部笔记",
  starred: "收藏",
  archived: "归档",
  trash: "回收站",
  notebook: "笔记本",
  tag: "标签",
};

const FORMAT_HINTS = {
  text: "纯文字只显示文字本身",
  markdown: "Markdown 显示渲染结果",
};

const el = {};

/* Boot is kicked off at the very end of the module, once every const and
   helper (including the boot timing constants) is initialised. */

async function boot() {
  setupViewportHeight();
  hydrateIcons();
  bindShellEvents();
  updateThemeIcon();

  const user = await bootstrap();
  if (!user) {
    window.location.replace("login.html");
    return;
  }
  state.user = user;
  updateAvatar();

  try {
    const [notesResult, notebooksResult, settingsResult, announcementResult] = await Promise.all([
      api.listNotes(),
      api.listNotebooks(),
      api.getSettings(),
      api.getAnnouncement(),
    ]);
    state.notes = notesResult.notes || [];
    state.notebooks = notebooksResult.notebooks || [];
    state.settings = settingsResult.settings || {};
    state.announcement = announcementResult.announcement || null;
    state.sort = state.settings.sort || "updated";
    state.lastMode = state.settings.defaultEditorMode === "markdown" ? "markdown" : "plain";
    setDateFormatMode(state.settings.dateFormat);
    applyStorageVisibility();
  } catch (error) {
    if (error?.status === 401) {
      window.location.replace("login.html");
      return;
    }
    if (error?.code === "service_closed") {
      try {
        await api.logout();
      } catch {
        /* ignore */
      }
      window.location.replace("login.html");
      return;
    }
    hideBootLoading();
    toast(error.message || "加载数据失败", "error");
  }

  mountEditor();
  renderAll();
  bindAppEvents();
  updateStorage();
  hideBootLoading();
}

function setupViewportHeight() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    document.documentElement.style.setProperty("--app-height", `${Math.round(viewport.height)}px`);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
}

const BOOT_MIN_MS = 360;
const BOOT_FADE_MS = 200;
const BOOT_GUARD_MS = 9000;

/**
 * A stalled request must never trap the reader behind the splash screen:
 * if boot has not finished in time, reveal the app and explain what happened.
 */
function startBootWatchdog() {
  window.setTimeout(() => {
    const overlay = $("#bootLoading");
    if (!overlay || overlay.dataset.bootDone === "1") return;
    hideBootLoading();
    toast("加载有点慢，请检查网络后刷新", "info", 4000);
  }, BOOT_GUARD_MS);
}

function applySpellcheck() {
  if (!editor) return;
  const on = Boolean(state.settings.spellcheck);
  editor.mdSource.spellcheck = on;
}

function hideBootLoading() {
  const overlay = $("#bootLoading");
  if (!overlay || overlay.dataset.bootDone === "1") return;
  overlay.dataset.bootDone = "1";
  const wait = Math.max(0, BOOT_MIN_MS - performance.now());
  window.setTimeout(() => {
    overlay.classList.add("is-hiding");
    window.setTimeout(() => {
      overlay.hidden = true;
    }, BOOT_FADE_MS);
  }, wait);
}

function applyStorageVisibility() {
  const holder = $(".side-storage");
  if (holder) holder.hidden = state.settings.showStorage !== true;
}

/* ------------------------------ Boot helpers ------------------------------ */

function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((node) => {
    if (node.dataset.iconReady === "1") return;
    node.innerHTML = icon(node.dataset.icon, Number(node.dataset.iconSize) || 18);
    node.dataset.iconReady = "1";
  });
}

function cacheElements() {
  const ids = [
    "workspace", "sidebar", "sidebarOverlay", "navGroup", "notebookList", "tagList",
    "storageLabel", "storageValue", "storageBar", "listPane", "listTitle",
    "listCount", "noteLimitHint", "announcementBanner", "announcementText",
    "sortBtn", "densityBtn", "newNoteBtn", "emptyTrashBtn", "deleteTagBtn", "filterChips", "noteList",
    "editorPane", "editorEmpty", "editorEmptyTitle", "editorShell", "editorBackBtn", "editorBreadcrumb",
    "starBtn", "shareBtn", "noteMoreBtn", "editorScroll", "noteTitle", "editorMeta",
    "editorToolbar", "mdShell", "mdSource", "mdPreview", "saveStatus",
    "saveNowBtn", "wordCount", "modeLabel", "globalSearch", "mobileSearchBtn",
    "mobileMenuBtn", "themeQuickBtn", "accountBtn", "avatarMini",
    "newNotebookBtn", "emptyNewBtn", "sidebarToggleBtn",
  ];
  ids.forEach((id) => {
    el[id] = document.getElementById(id);
  });
}

function bindShellEvents() {
  cacheElements();

  el.mobileMenuBtn?.addEventListener("click", openSidebar);
  el.sidebarOverlay?.addEventListener("click", closeSidebar);

  // Collapsible sidebar (desktop) — persists the choice.
  const sidebarCollapsed = (() => {
    try {
      return localStorage.getItem("dianwo.sidebar.collapsed") === "1";
    } catch {
      return false;
    }
  })();
  applySidebarCollapsed(sidebarCollapsed);
  state.listDensity = loadListDensity();
  applyListDensity();
  el.densityBtn?.addEventListener("click", toggleListDensity);
  el.sidebarToggleBtn?.addEventListener("click", () => {
    const next = !document.body.classList.contains("sidebar-collapsed");
    applySidebarCollapsed(next);
    try {
      localStorage.setItem("dianwo.sidebar.collapsed", next ? "1" : "0");
    } catch {
      /* ignore */
    }
  });

  el.themeQuickBtn?.addEventListener("click", () => {
    toggleLightDark();
    updateThemeIcon();
    toast(resolveTheme().dark ? "已切换到深色主题" : "已切换到浅色主题", "info", 1600);
  });

  el.accountBtn?.addEventListener("click", openAccountPopover);

  el.emptyNewBtn?.addEventListener("click", createNote);

  window.addEventListener("dianwo:themechange", () => {
    updateThemeIcon();
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && bg) meta.setAttribute("content", bg);
  });
}

function bindAppEvents() {
  el.navGroup?.addEventListener("click", (event) => {
    const item = event.target.closest("[data-view]");
    if (!item) return;
    saveActive();
    setView(item.dataset.view);
  });

  el.notebookList?.addEventListener("click", (event) => {
    const more = event.target.closest("[data-notebook-more]");
    if (more) {
      event.stopPropagation();
      openNotebookMenu(more, more.dataset.notebookMore);
      return;
    }
    const item = event.target.closest("[data-notebook-id]");
    if (!item) return;
    saveActive();
    setView("notebook", { notebookId: item.dataset.notebookId });
  });
  el.notebookList?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const item = event.target.closest("[data-notebook-id]");
    if (!item) return;
    event.preventDefault();
    setView("notebook", { notebookId: item.dataset.notebookId });
  });

  el.tagList?.addEventListener("click", (event) => {
    const more = event.target.closest("[data-tag-more]");
    if (more) {
      event.stopPropagation();
      openTagMenu(more, more.dataset.tagMore);
      return;
    }
    const tag = event.target.closest("[data-tag]");
    if (!tag) return;
    saveActive();
    setView("tag", { tag: tag.dataset.tag });
  });
  el.tagList?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (event.target.closest("[data-tag-more]")) return;
    const tag = event.target.closest("[data-tag]");
    if (!tag) return;
    event.preventDefault();
    saveActive();
    setView("tag", { tag: tag.dataset.tag });
  });

  el.newNotebookBtn?.addEventListener("click", createNotebook);

  el.newNoteBtn?.addEventListener("click", createNote);
  el.emptyTrashBtn?.addEventListener("click", emptyTrash);
  el.deleteTagBtn?.addEventListener("click", () => deleteTag(state.tag));

  el.sortBtn?.addEventListener("click", () => {
    openMenu(el.sortBtn, [
      {
        id: "updated",
        label: "最近更新",
        icon: "clock",
        onSelect: () => {
          state.sort = "updated";
          renderList();
        },
      },
      {
        id: "created",
        label: "创建时间",
        icon: "calendar",
        onSelect: () => {
          state.sort = "created";
          renderList();
        },
      },
      {
        id: "title",
        label: "标题排序",
        icon: "type",
        onSelect: () => {
          state.sort = "title";
          renderList();
        },
      },
    ]);
  });

  el.noteList?.addEventListener("click", (event) => {
    const card = event.target.closest("[data-note-id]");
    if (card) selectNote(card.dataset.noteId);
    const emptyAction = event.target.closest("[data-empty-action]");
    if (emptyAction?.dataset.emptyAction === "new") createNote();
  });
  el.noteList?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const card = event.target.closest("[data-note-id]");
    if (!card) return;
    event.preventDefault();
    selectNote(card.dataset.noteId);
  });

  el.editorBackBtn?.addEventListener("click", () => {
    saveActive();
    el.workspace.classList.remove("is-editor-open");
  });

  el.starBtn?.addEventListener("click", toggleStar);
  el.shareBtn?.addEventListener("click", openShareDialog);
  el.noteMoreBtn?.addEventListener("click", openNoteMenu);
  el.saveNowBtn?.addEventListener("click", saveNow);

  el.noteTitle?.addEventListener("input", () => {
    const note = getActiveNote();
    if (!note || state.locked) return;
    note.title = el.noteTitle.value;
    autoGrowTitle();
    updateBreadcrumb();
    markDirty();
    scheduleListRefresh();
  });
  el.noteTitle?.addEventListener("keydown", (event) => {
    if (state.locked) return;
    if (event.key === "Enter") {
      event.preventDefault();
      editor?.focus();
    }
  });

  el.editorMeta?.addEventListener("click", (event) => {
    const tag = event.target.closest("[data-meta-tag]");
    if (!tag) return;
    saveActive();
    setView("tag", { tag: tag.dataset.metaTag });
  });

  el.globalSearch?.addEventListener(
    "input",
    debounce(() => {
      state.query = el.globalSearch.value.trim();
      renderList();
    }, 120)
  );
  el.globalSearch?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      el.globalSearch.value = "";
      state.query = "";
      renderList();
      el.globalSearch.blur();
    }
  });

  el.mobileSearchBtn?.addEventListener("click", openSearchDialog);

  document.addEventListener("keydown", handleKeyboard);
  window.addEventListener("dianwo:settingschange", (event) => {
    state.settings = { ...state.settings, ...event.detail };
    if (event.detail.defaultEditorMode) {
      state.lastMode = event.detail.defaultEditorMode === "markdown" ? "markdown" : "plain";
    }
    if (editor) applySpellcheck();
    setDateFormatMode(state.settings.dateFormat);
    applyStorageVisibility();
    clearTimeout(saveTimer);
    if (state.settings.autosave === true && state.dirty) {
      saveTimer = setTimeout(() => saveActive(), autosaveDelayMs());
    } else if (state.dirty) {
      setSaveStatus("dirty");
    }
    updateWordCountVisibility();
    updateStorage();
    renderList();
    if (state.activeNoteId) updateEditorMeta();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saveActive({ keepalive: true });
  });
  window.addEventListener("beforeunload", () => {
    if (state.dirty) saveActive({ keepalive: true });
  });
}

/* ------------------------------ Editor ------------------------------ */

function mountEditor() {
  el.editorToolbar.innerHTML = toolbarHtml();
  const modeButtons = $$("#editorToolbar [data-mode]");
  $$("#editorToolbar .md-tools").forEach(enableStripDrag);
  editor = new DianwoEditor({
    mdSource: el.mdSource,
    mdPreview: el.mdPreview,
    mdShell: el.mdShell,
    toolbar: el.editorToolbar,
    modeButtons,
    onChange: handleEditorChange,
    onModeChange: handleModeChange,
    onLockToggle: toggleLock,
    onMoreTools: openMarkdownToolsMenu,
    placeholder: "开始写下此刻的想法…",
  });
  applySpellcheck();
  editor.setMode(state.lastMode, { silent: true });
  updateWordCountVisibility();
}

function enableStripDrag(strip) {
  if (!strip) return;
  let startX = 0;
  let startScroll = 0;
  let dragging = false;
  let moved = false;
  let pointerId = null;

  const syncFade = () => {
    const max = strip.scrollWidth - strip.clientWidth;
    strip.classList.toggle("fade-left", strip.scrollLeft > 2);
    strip.classList.toggle("fade-right", max > 2 && strip.scrollLeft < max - 2);
  };

  const onMove = (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    if (!moved) {
      if (Math.abs(dx) < 5) return;
      // Only take the pointer once the gesture is clearly a drag, otherwise the
      // browser retargets the following click to the strip and every control
      // inside the toolbar (buttons, selects) stops receiving clicks.
      moved = true;
      strip.setPointerCapture?.(event.pointerId);
      strip.classList.add("is-dragging");
      document.body.classList.add("is-strip-dragging");
    }
    strip.scrollLeft = startScroll - dx;
    event.preventDefault();
    syncFade();
  };

  const stop = () => {
    if (pointerId !== null && strip.hasPointerCapture?.(pointerId)) {
      strip.releasePointerCapture(pointerId);
    }
    dragging = false;
    pointerId = null;
    strip.classList.remove("is-dragging");
    document.body.classList.remove("is-strip-dragging");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    requestAnimationFrame(syncFade);
  };

  strip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (strip.scrollWidth - strip.clientWidth < 2) return;
    dragging = true;
    moved = false;
    pointerId = event.pointerId;
    startX = event.clientX;
    startScroll = strip.scrollLeft;
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  });

  strip.addEventListener("pointerenter", syncFade);

  strip.addEventListener(
    "click",
    (event) => {
      if (!moved) return;
      moved = false;
      event.preventDefault();
      event.stopPropagation();
    },
    true
  );

  strip.addEventListener("scroll", syncFade, { passive: true });
  window.addEventListener("resize", syncFade);
  requestAnimationFrame(syncFade);
}

function toolbarHtml() {
  return `
    <div class="mode-toggle" role="group" aria-label="编辑模式">
      <button type="button" data-mode="plain" class="is-active" aria-label="纯文字" aria-pressed="true">${icon("file-text", 12)}纯文字</button>
      <button type="button" data-mode="markdown" aria-label="Markdown" aria-pressed="false">${icon("sparkles", 12)}Markdown</button>
    </div>
    <span class="tool-sep"></span>
    <div class="md-tools">
      <button class="tool-btn" type="button" data-md="bold" data-tooltip="加粗" aria-label="加粗">${icon("bold", 16)}</button>
      <button class="tool-btn" type="button" data-md="italic" data-tooltip="斜体" aria-label="斜体">${icon("italic", 16)}</button>
      <button class="tool-btn" type="button" data-md="strike" data-tooltip="删除线" aria-label="删除线">${icon("strikethrough", 16)}</button>
      <button class="tool-btn" type="button" data-md="code" data-tooltip="行内代码" aria-label="行内代码">${icon("code-2", 16)}</button>
      <span class="tool-sep"></span>
      <button class="tool-btn md-h" type="button" data-md="h1" data-tooltip="一级标题" aria-label="一级标题">H1</button>
      <button class="tool-btn md-h" type="button" data-md="h2" data-tooltip="二级标题" aria-label="二级标题">H2</button>
      <button class="tool-btn md-h" type="button" data-md="h3" data-tooltip="三级标题" aria-label="三级标题">H3</button>
      <button class="tool-btn" type="button" data-md="quote" data-tooltip="引用" aria-label="引用">${icon("quote", 16)}</button>
      <span class="tool-sep"></span>
      <button class="tool-btn" type="button" data-md="ul" data-tooltip="无序列表" aria-label="无序列表">${icon("list", 16)}</button>
      <button class="tool-btn" type="button" data-md="ol" data-tooltip="有序列表" aria-label="有序列表">${icon("list-ordered", 16)}</button>
      <button class="tool-btn" type="button" data-md="task" data-tooltip="待办清单" aria-label="待办清单">${icon("check-square", 16)}</button>
      <button class="tool-btn" type="button" data-md="codeblock" data-tooltip="代码块" aria-label="代码块">${icon("code", 16)}</button>
      <button class="tool-btn" type="button" data-md="hr" data-tooltip="分割线" aria-label="分割线">${icon("minus", 16)}</button>
      <span class="tool-sep"></span>
      <button class="tool-btn" type="button" data-md="link" data-tooltip="插入链接" aria-label="插入链接">${icon("link", 16)}</button>
      <button class="tool-btn" type="button" data-md="image" data-tooltip="插入图片" aria-label="插入图片">${icon("image", 16)}</button>
    </div>
    <button class="tool-btn md-more-btn" type="button" data-action="more-tools" data-tooltip="更多格式" aria-label="更多格式" aria-haspopup="menu">
      ${icon("more-horizontal", 16)}
    </button>
    <span class="toolbar-spacer"></span>
    <button class="tool-btn md-preview-btn" type="button" data-action="toggle-preview" data-tooltip="预览" aria-label="预览" aria-pressed="false">
      <span data-icon="eye">${icon("eye", 15)}</span>
    </button>
    <button class="tool-btn lock-btn" type="button" data-action="lock" data-tooltip="锁定笔记" aria-label="锁定笔记" aria-pressed="false">
      <span data-icon="unlock">${icon("unlock", 15)}</span>
    </button>
  `;
}

function openMarkdownToolsMenu(anchor) {
  const run = (type) => () => editor?.applyMarkdown(type);
  openMenu(anchor, [
    { id: "bold", label: "加粗", icon: "bold", onSelect: run("bold") },
    { id: "italic", label: "斜体", icon: "italic", onSelect: run("italic") },
    { id: "strike", label: "删除线", icon: "strikethrough", onSelect: run("strike") },
    { id: "code", label: "行内代码", icon: "code-2", onSelect: run("code") },
    { separator: true },
    { id: "h1", label: "一级标题", icon: "heading", onSelect: run("h1") },
    { id: "h2", label: "二级标题", icon: "heading", onSelect: run("h2") },
    { id: "h3", label: "三级标题", icon: "heading", onSelect: run("h3") },
    { id: "quote", label: "引用", icon: "quote", onSelect: run("quote") },
    { separator: true },
    { id: "ul", label: "无序列表", icon: "list", onSelect: run("ul") },
    { id: "ol", label: "有序列表", icon: "list-ordered", onSelect: run("ol") },
    { id: "task", label: "待办清单", icon: "check-square", onSelect: run("task") },
    { id: "codeblock", label: "代码块", icon: "code", onSelect: run("codeblock") },
    { id: "hr", label: "分割线", icon: "minus", onSelect: run("hr") },
    { separator: true },
    { id: "link", label: "插入链接", icon: "link", onSelect: run("link") },
    { id: "image", label: "插入图片", icon: "image", onSelect: run("image") },
  ]);
}

function handleEditorChange({ source }) {
  const note = getActiveNote();
  if (!note) return;
  note.content = source;
  markDirty();
  updateWordCount(source);
  scheduleListRefresh();
}

function handleModeChange(mode) {
  el.modeLabel.textContent = mode === "markdown" ? "Markdown" : "纯文字";
}

function updateWordCount(html) {
  const text = stripHtml(html || "");
  const count = wordCount(text);
  const minutes = Math.max(1, Math.round(count / 300));
  el.wordCount.textContent = `${formatNumber(count)} 字 约 ${minutes} 分钟`;
}

function updateWordCountVisibility() {
  if (!el.wordCount) return;
  el.wordCount.hidden = state.settings.showWordCount === false;
}

/* ------------------------------ Rendering: sidebar ------------------------------ */

function renderAnnouncement() {
  if (!el.announcementBanner) return;
  const text = String(state.announcement?.text || "").trim();
  el.announcementBanner.hidden = !text;
  if (text) el.announcementText.textContent = text;
}

function renderAll() {
  renderSidebar();
  renderAnnouncement();
  renderListHeader();
  renderList({ animate: true });
  updateAvatar();
  updateWordCountVisibility();
}

function renderSidebar() {
  const counts = countNotes();
  const navItems = [
    { id: "all", label: "全部笔记", icon: "file-text", count: counts.all },
    { id: "starred", label: "收藏", icon: "star", count: counts.starred },
    { id: "archived", label: "归档", icon: "archive", count: counts.archived },
    { id: "trash", label: "回收站", icon: "trash", count: counts.trash },
  ];

  el.navGroup.innerHTML = navItems
    .map(
      (item) => `
      <button class="side-item ${state.view === item.id ? "is-active" : ""}" type="button" data-view="${item.id}" ${
        state.view === item.id ? 'aria-current="page"' : ""
      }>
        ${icon(item.icon, 16)}
        <span>${item.label}</span>
        ${item.count ? `<span class="side-count">${item.count}</span>` : ""}
      </button>`
    )
    .join("");

  el.notebookList.innerHTML = state.notebooks.length
    ? state.notebooks
        .map((notebook) => {
          const count = state.notes.filter(
            (note) => note.notebookId === notebook.id && !note.deleted && !note.archived
          ).length;
          return `
            <div class="side-item ${state.view === "notebook" && state.notebookId === notebook.id ? "is-active" : ""}"
                 role="button" tabindex="0" data-notebook-id="${notebook.id}" ${
                   state.view === "notebook" && state.notebookId === notebook.id ? 'aria-current="page"' : ""
                 }>
              <span class="side-color" style="background:${escapeHtml(notebook.color || "#346ddb")}"></span>
              <span class="truncate" style="flex:1">${escapeHtml(notebook.name)}</span>
              ${count ? `<span class="side-count">${count}</span>` : ""}
              <button class="side-more" type="button" data-notebook-more="${notebook.id}" aria-label="笔记本操作">${icon("more-horizontal", 13)}</button>
            </div>`;
        })
        .join("")
    : `<div class="side-tag" style="border-style:dashed;color:var(--text-muted);cursor:default">还没有笔记本</div>`;

  const tagCounts = new Map();
  for (const note of state.notes) {
    if (note.deleted || note.archived) continue;
    for (const tag of note.tags || []) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  const tags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]);
  el.tagList.innerHTML = tags.length
    ? tags
        .map(
          ([tag, count]) => `
          <div class="side-tag ${state.view === "tag" && state.tag === tag ? "is-active" : ""}" role="button" tabindex="0" data-tag="${escapeHtml(tag)}" ${
            state.view === "tag" && state.tag === tag ? 'aria-current="page"' : ""
          }>
            <span>${escapeHtml(tag)}</span>
            <span class="side-tag-count">${count}</span>
            <button class="side-tag-more" type="button" data-tag-more="${escapeHtml(tag)}" aria-label="标签操作">${icon(
              "more-horizontal",
              11
            )}</button>
          </div>`
        )
        .join("")
    : "";
}

function countNotes() {
  const active = state.notes.filter((note) => !note.deleted && !note.archived);
  return {
    all: active.length,
    starred: active.filter((note) => note.starred).length,
    archived: state.notes.filter((note) => !note.deleted && note.archived).length,
    trash: state.notes.filter((note) => note.deleted).length,
  };
}

function loadListDensity() {
  try {
    return localStorage.getItem(LIST_DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

function applyListDensity() {
  const compact = state.listDensity === "compact";
  document.documentElement.dataset.listDensity = compact ? "compact" : "comfortable";
  if (!el.densityBtn) return;
  el.densityBtn.innerHTML = icon(compact ? "list" : "layout-grid", 17);
  const label = compact ? "切换为宽松显示" : "切换为紧凑显示";
  el.densityBtn.dataset.tooltip = label;
  el.densityBtn.setAttribute("aria-label", label);
  el.densityBtn.setAttribute("aria-pressed", String(compact));
}

function toggleListDensity() {
  state.listDensity = state.listDensity === "compact" ? "comfortable" : "compact";
  try {
    localStorage.setItem(LIST_DENSITY_KEY, state.listDensity);
  } catch {
    /* ignore */
  }
  applyListDensity();
}

/* ------------------------------ Rendering: list ------------------------------ */

function renderListHeader() {
  let title = VIEWS[state.view] || "笔记";
  if (state.view === "notebook") {
    title = state.notebooks.find((notebook) => notebook.id === state.notebookId)?.name || "笔记本";
  } else if (state.view === "tag") {
    title = `#${state.tag}`;
  }
  el.listTitle.textContent = title;

  const limit = Number(state.user?.noteLimit) || 0;
  if (el.noteLimitHint) {
    if (state.user?.role === "user" && limit > 0) {
      const used = state.notes.filter((note) => !note.deleted).length;
      el.noteLimitHint.hidden = false;
      el.noteLimitHint.textContent = `${used}/${limit}`;
      el.noteLimitHint.classList.toggle("is-full", used >= limit);
    } else {
      el.noteLimitHint.hidden = true;
    }
  }

  const isTrash = state.view === "trash";
  el.listPane?.classList.toggle("is-trash", isTrash);
  el.newNoteBtn.hidden = isTrash;
  el.emptyTrashBtn.hidden = !isTrash;
  if (el.deleteTagBtn) el.deleteTagBtn.hidden = state.view !== "tag";
  if (el.starBtn) el.starBtn.hidden = isTrash;
  if (el.shareBtn) el.shareBtn.hidden = isTrash;

  if (isTrash) {
    el.filterChips.hidden = true;
    el.filterChips.innerHTML = "";
    el.filterChips.onclick = null;
    return;
  }
  el.filterChips.hidden = false;

  const filters = [
    { id: "all", label: "全部" },
    { id: "pinned", label: "置顶", icon: "pin" },
    { id: "week", label: "最近 7 天", icon: "clock" },
  ];
  el.filterChips.innerHTML = filters
    .map(
      (filter) => `
      <button class="filter-chip ${state.filter === filter.id ? "is-active" : ""}" type="button" data-filter="${filter.id}">
        ${filter.icon ? icon(filter.icon, 12) : ""}<span>${filter.label}</span>
      </button>`
    )
    .join("");
  el.filterChips.onclick = (event) => {
    const chip = event.target.closest("[data-filter]");
    if (!chip) return;
    state.filter = chip.dataset.filter;
    renderListHeader();
    renderList({ animate: true });
  };
}

function visibleNotes() {
  let list = state.notes.filter((note) => {
    if (state.view === "trash") return note.deleted;
    if (note.deleted) return false;
    if (state.view === "archived") return Boolean(note.archived);
    if (note.archived) return false;
    if (state.view === "starred" && !note.starred) return false;
    if (state.view === "notebook" && note.notebookId !== state.notebookId) return false;
    if (state.view === "tag" && !(note.tags || []).includes(state.tag)) return false;
    return true;
  });

  if (state.query) list = list.filter((note) => matchesQuery(note, state.query));
  if (state.filter === "pinned") list = list.filter((note) => note.pinned);
  else if (state.filter === "week") {
    const since = Date.now() - 7 * 86400000;
    list = list.filter((note) => note.updatedAt >= since);
  }

  list = sortNotes(list, state.sort);
  if (state.view !== "trash") {
    list = [
      ...list.filter((note) => note.pinned),
      ...list.filter((note) => !note.pinned),
    ];
  }
  return list;
}

function renderList({ keepScroll = true, animate = false } = {}) {
  const notes = visibleNotes();
  el.listCount.textContent = String(notes.length);
  if (el.editorEmptyTitle) {
    el.editorEmptyTitle.textContent = notes.length ? "选择一篇笔记" : "开始记录";
  }
  const scrollTop = keepScroll ? el.noteList.scrollTop : 0;
  el.noteList.classList.toggle("is-entering", animate);
  el.noteList.innerHTML = "";

  if (!notes.length) {
    const empty = emptyListState();
    el.noteList.innerHTML = `
      <div class="empty list-empty fade-in">
        <div class="empty-icon">${icon(empty.icon, 24)}</div>
        <div class="empty-title">${escapeHtml(empty.title)}</div>
        <div class="empty-desc">${escapeHtml(empty.desc)}</div>
        ${
          empty.action
            ? `<button class="btn btn-primary" type="button" data-empty-action="${empty.action}">${icon(
                "plus",
                16
              )}${empty.actionLabel}</button>`
            : ""
        }
      </div>`;
    return;
  }

  const pinned = notes.filter((note) => note.pinned);
  const regular = notes.filter((note) => !note.pinned);
  let html = "";

  if (pinned.length) {
    html += `<div class="list-group-label">置顶</div>`;
    html += pinned
      .map(
        (note) =>
          `<div class="note-card ${note.id === state.activeNoteId ? "is-active" : ""}" role="button" tabindex="0" data-note-id="${note.id}">${noteCardInner(
            note
          )}</div>`
      )
      .join("");
  }

  const groups = groupByBucket(regular, "updatedAt");
  for (const [label, group] of groups) {
    html += `<div class="list-group-label">${label}</div>`;
    html += group
      .map(
        (note) =>
          `<div class="note-card ${note.id === state.activeNoteId ? "is-active" : ""}" role="button" tabindex="0" data-note-id="${note.id}">${noteCardInner(
            note
          )}</div>`
      )
      .join("");
  }

  el.noteList.innerHTML = html;
  if (keepScroll) el.noteList.scrollTop = scrollTop;
}

function noteCardInner(note) {
  const title = note.title?.trim() || "无标题笔记";
  const snippet = stripHtml(note.content || "").slice(0, 160) || "空白笔记";
  const tags = (note.tags || []).slice(0, 2);
  const count = wordCount(stripHtml(note.content || ""));
  const highlightedTitle = highlightSafe(title, state.query);
  const highlightedSnippet = highlightSafe(snippet, state.query);
  return `
    <div class="note-card-top">
      <div class="note-card-title">${highlightedTitle}</div>
      <div class="note-card-flags">
        ${note.pinned ? icon("pin", 12) : ""}
        ${note.starred ? `<span class="starred">${iconFilled("star", 12)}</span>` : ""}
        ${note.archived ? icon("archive", 12) : ""}
      </div>
    </div>
    <div class="note-card-snippet">${highlightedSnippet}</div>
    <div class="note-card-meta">
      <span>${escapeHtml(displayDate(note.deleted ? note.deletedAt || note.updatedAt : note.updatedAt))}</span>
      <span class="dot"></span>
      <span>${formatNumber(count)} 字</span>
      ${tags.length ? `<span class="dot"></span><span class="meta-tag">${escapeHtml(tags[0])}</span>` : ""}
      ${tags.length > 1 ? `<span class="meta-tag">+${tags.length - 1}</span>` : ""}
    </div>
  `;
}

function highlightSafe(text, query) {
  const safe = escapeHtml(text);
  if (!query) return safe;
  const terms = String(query)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return safe;
  return safe.replace(new RegExp(`(${terms.join("|")})`, "gi"), "<mark>$1</mark>");
}

function emptyListState() {
  if (state.query) {
    const raw = String(state.query);
    const shown = raw.length > 50 ? raw.slice(0, 50) + "..." : raw;
    return {
      icon: "search",
      title: "没有找到匹配的笔记",
      desc: `换个关键词试试，或清空搜索“${shown}”。`,
      action: null,
    };
  }
  if (state.view === "trash") {
    return { icon: "trash", title: "回收站是空的", desc: "删除的笔记会来到这里。", action: null };
  }
  if (state.view === "archived") {
    return { icon: "archive", title: "还没有归档的笔记", desc: "归档的笔记会来到这里。", action: null };
  }
  if (state.view === "starred") {
    return { icon: "star", title: "还没有收藏", desc: "收藏的笔记会来到这里。", action: null };
  }
  if (state.view === "tag") {
    return { icon: "tag", title: "这个标签下还没有笔记", desc: "在笔记菜单里编辑标签，即可归类。", action: null };
  }
  if (state.filter !== "all") {
    return { icon: "filter", title: "没有符合筛选条件的笔记", desc: "试试切换到「全部」看看。", action: null };
  }
  return {
    icon: "file-plus",
    title: "从第一篇笔记开始",
    desc: "点击下方按钮，开始记录。",
    action: "new",
    actionLabel: "新建笔记",
  };
}

const scheduleListRefresh = debounce(() => {
  renderList();
  renderSidebar();
}, 420);

/* ------------------------------ Rendering: editor ------------------------------ */

function getActiveNote() {
  return state.notes.find((note) => note.id === state.activeNoteId) || null;
}

async function selectNote(id, { focus = false } = {}) {
  if (state.activeNoteId === id) {
    if (window.innerWidth <= 767) el.workspace.classList.add("is-editor-open");
    return;
  }
  await saveActive();
  const note = state.notes.find((item) => item.id === id);
  if (!note) return;
  state.activeNoteId = id;
  state.dirty = false;
  state.discarded = false;
  state.locked = Boolean(note.locked);
  clearTimeout(saveTimer);
  el.noteTitle.readOnly = state.locked;

  el.editorEmpty.hidden = true;
  el.editorShell.hidden = false;
  el.noteTitle.value = note.title || "";
  requestAnimationFrame(autoGrowTitle);

  editor.setNote(note, state.lastMode);
  editor.setReadOnly(state.locked);
  state.lastSaved = { id, title: el.noteTitle.value, content: editor.source };
  el.modeLabel.textContent = editor.mode === "markdown" ? "Markdown" : "纯文字";
  updateStarButton();
  updateEditorMeta();
  updateBreadcrumb();
  setSaveStatus("saved");
  updateWordCount(note.content);
  updateActiveCard();
  revealEditor();
  if (window.innerWidth <= 767) el.workspace.classList.add("is-editor-open");
  if (focus) setTimeout(() => el.noteTitle.focus(), 50);
}

function revealEditor() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const doc = el.editorShell?.querySelector(".editor-doc");
  if (!doc?.animate) return;
  doc.animate(
    [
      { opacity: 0, transform: "translateY(4px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 260, easing: "cubic-bezier(0.22, 0.61, 0.36, 1)" }
  );
}

function updateActiveCard() {
  el.noteList?.querySelectorAll("[data-note-id]").forEach((card) => {
    card.classList.toggle("is-active", card.dataset.noteId === state.activeNoteId);
  });
}

function showEmptyEditor() {
  state.activeNoteId = null;
  state.dirty = false;
  state.discarded = false;
  state.locked = false;
  clearTimeout(saveTimer);
  if (el.noteTitle) el.noteTitle.readOnly = false;
  editor?.setReadOnly(false);
  editor?.clear();
  el.editorShell.hidden = true;
  el.editorEmpty.hidden = false;
  el.workspace.classList.remove("is-editor-open");
  renderList();
}

function updateBreadcrumb() {
  const note = getActiveNote();
  if (!note) return;
  const notebook = state.notebooks.find((item) => item.id === note.notebookId);
  el.editorBreadcrumb.innerHTML = `
    ${icon("folder", 13)}
    <span>${escapeHtml(notebook?.name || "主页")}</span>
    ${icon("chevron-right", 13)}
    <span class="crumb-current">${escapeHtml(note.title?.trim() || "无标题笔记")}</span>
  `;
}

function updateEditorMeta() {
  const note = getActiveNote();
  if (!note) return;
  const tags = (note.tags || [])
    .map((tag) => `<span class="meta-tag" data-meta-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</span>`)
    .join("");
  el.editorMeta.innerHTML = `
    <span>${icon("clock", 12)}更新于 ${escapeHtml(displayDate(note.updatedAt))}</span>
    ${tags ? `<span class="meta-tags">${tags}</span>` : ""}
  `;
}

function updateStarButton() {
  const note = getActiveNote();
  if (!note) return;
  el.starBtn.innerHTML = note.starred ? iconFilled("star", 18) : icon("star", 18);
  el.starBtn.classList.toggle("is-active", Boolean(note.starred));
  el.starBtn.setAttribute("aria-label", note.starred ? "取消收藏" : "收藏");
  el.starBtn.dataset.tooltip = note.starred ? "取消收藏" : "收藏";
}

function autoGrowTitle() {
  if (!el.noteTitle) return;
  el.noteTitle.style.height = "auto";
  el.noteTitle.style.height = `${Math.min(el.noteTitle.scrollHeight, 220)}px`;
}

function updateAvatar() {
  if (!el.avatarMini || !state.user) return;
  const name = state.user.name || state.user.username || "N";
  el.avatarMini.textContent = initials(name);
  el.avatarMini.setAttribute("style", avatarStyle(name));
}

/* ------------------------------ Saving ------------------------------ */

function markDirty() {
  if (!state.activeNoteId || state.locked) return;
  // Editing again after a discard starts a fresh, saveable draft.
  if (state.discarded) state.discarded = false;
  clearTimeout(saveTimer);
  const snapshot = state.lastSaved;
  const payload = payloadOf();
  const unchanged =
    snapshot &&
    snapshot.id === state.activeNoteId &&
    snapshot.title === payload.title &&
    snapshot.content === payload.content;
  if (unchanged) {
    if (state.dirty) {
      state.dirty = false;
      setSaveStatus("saved");
    }
    return;
  }
  state.dirty = true;
  setSaveStatus("dirty");
  if (state.settings.autosave === true) {
    saveTimer = setTimeout(() => saveActive(), autosaveDelayMs());
  }
}

function payloadOf() {
  return {
    title: el.noteTitle.value,
    content: editor.source,
  };
}

async function saveActive({ silent = true, keepalive = false } = {}) {
  if (!state.activeNoteId || !state.dirty || state.discarded) return savingPromise;
  if (savingPromise) {
    await savingPromise;
    if (state.dirty) return saveActive({ silent, keepalive });
    return;
  }
  clearTimeout(saveTimer);
  const noteId = state.activeNoteId;
  const note = getActiveNote();
  if (!note) return;
  const payload = payloadOf();

  if (
    state.lastSaved?.id === noteId &&
    state.lastSaved.title === payload.title &&
    state.lastSaved.content === payload.content
  ) {
    state.dirty = false;
    setSaveStatus("saved");
    return;
  }

  state.dirty = false;
  setSaveStatus("saving");

  savingPromise = (async () => {
    try {
      const result = await api.updateNote(noteId, payload, { keepalive });
      state.lastSaved = { id: noteId, title: payload.title, content: payload.content };
      const index = state.notes.findIndex((item) => item.id === noteId);
      if (index >= 0) {
        state.notes[index] = { ...state.notes[index], ...result.note };
      }
      if (state.activeNoteId === noteId) {
        updateEditorMeta();
        updateBreadcrumb();
        setSaveStatus("saved");
        updateWordCount(state.notes[index]?.content || payload.content);
        updateStorage();
      }
      renderList();
      renderSidebar();
    } catch (error) {
      state.dirty = true;
      setSaveStatus("error");
      if (!silent) toast(error.message || "保存失败", "error");
    } finally {
      savingPromise = null;
      if (state.dirty && state.activeNoteId && !keepalive) {
        saveTimer = setTimeout(() => saveActive({ silent }), 1200);
      }
    }
  })();
  return savingPromise;
}

function saveNow() {
  if (!state.activeNoteId) return;
  if (state.discarded) {
    toast("已放弃", "info", 1600);
    return;
  }
  if (!state.dirty) {
    setSaveStatus("saved");
    toast("已保存", "info", 1200);
    return;
  }
  saveActive({ silent: false }).then(() => {
    if (!state.dirty) toast("已保存", "info", 1200);
  });
}

async function toggleLock() {
  if (!state.activeNoteId) return;
  const note = getActiveNote();
  if (!note) return;
  const next = !state.locked;
  if (next) {
    if (savingPromise) {
      toast("正在保存，请稍候", "info", 1400);
      return;
    }
    await saveActive();
  }
  try {
    const result = await api.updateNote(note.id, { locked: next });
    Object.assign(note, result.note);
    state.locked = next;
    clearTimeout(saveTimer);
    el.noteTitle.readOnly = next;
    editor.setReadOnly(next);
    updateEditorMeta();
    renderList();
    toast(next ? "已锁定" : "已解锁", "info", 1400);
  } catch (error) {
    toast(error.message || "操作失败", "error");
  }
}

async function discardChanges() {
  if (!state.activeNoteId || !state.dirty) return;
  if (savingPromise) {
    toast("正在保存，请稍候", "info", 1400);
    return;
  }
  clearTimeout(saveTimer);
  state.dirty = false;
  state.discarded = true;
  setSaveStatus("discarded");
  toast("已放弃", "info", 1600);
}

function setSaveStatus(status) {
  if (!el.saveStatus) return;
  const map = {
    saved: ["check-circle", "已保存"],
    saving: ["refresh", "保存中…"],
    dirty: ["circle", "未保存"],
    discarded: ["alert-circle", "已放弃"],
    error: ["alert-circle", "保存失败"],
  };
  const [name, label] = map[status] || map.saved;
  el.saveStatus.className = `status-saved ${status === "saving" ? "is-saving" : ""} ${
    status === "dirty" || status === "discarded" ? "is-dirty" : ""
  }`;
  el.saveStatus.innerHTML = `${icon(name, 12)}<span>${label}</span>`;
  el.saveNowBtn?.classList.toggle("has-changes", status === "dirty" || status === "error");
}

/* ------------------------------ Note actions ------------------------------ */

async function createNote() {
  await saveActive();
  const notebookId = state.view === "notebook" ? state.notebookId : null;
  try {
    const result = await api.createNote({ notebookId, title: "", content: "" });
    state.notes.unshift(result.note);
    state.query = "";
    if (el.globalSearch) el.globalSearch.value = "";
    if (["trash", "archived", "starred", "tag"].includes(state.view)) {
      state.view = "all";
      state.filter = "all";
      state.notebookId = null;
      state.tag = null;
    }
    state.activeNoteId = null;
    renderAll();
    await selectNote(result.note.id, { focus: true });
    setSaveStatus("saved");
    setTimeout(() => {
      el.noteTitle.focus();
      autoGrowTitle();
    }, 80);
  } catch (error) {
    if (error?.code === "note_limit") {
      toast("普通账号最多保存 8 篇笔记，清理回收站或升级账号后可继续新建。", "error");
    } else {
      toast(error.message || "新建笔记失败", "error");
    }
  }
}

async function toggleStar() {
  const note = getActiveNote();
  if (!note) return;
  try {
    const result = await api.updateNote(note.id, { starred: !note.starred });
    Object.assign(note, result.note);
    updateStarButton();
    renderList();
    renderSidebar();
    toast(note.starred ? "已加入收藏" : "已取消收藏", "info", 1400);
  } catch (error) {
    toast(error.message || "操作失败", "error");
  }
}

async function togglePin() {
  const note = getActiveNote();
  if (!note) return;
  const result = await api.updateNote(note.id, { pinned: !note.pinned });
  Object.assign(note, result.note);
  renderList();
  toast(note.pinned ? "已置顶" : "已取消置顶", "info", 1400);
}

async function toggleArchive() {
  const note = getActiveNote();
  if (!note) return;
  await saveActive();
  const result = await api.updateNote(note.id, { archived: !note.archived, pinned: false });
  Object.assign(note, result.note);
  toast(note.archived ? "已归档" : "已移出归档", "info", 1600);
  const next = visibleNotes().find((item) => item.id !== note.id);
  state.activeNoteId = null;
  if (next) await selectNote(next.id);
  else showEmptyEditor();
  renderAll();
}

async function moveNoteDialog() {
  const note = getActiveNote();
  if (!note) return;
  const rows = [
    `<button class="menu-item" type="button" data-move-to=""><span>${icon(
      "minus",
      15
    )}</span><span>主页</span>${!note.notebookId ? '<span class="menu-shortcut">当前</span>' : ""}</button>`,
    ...state.notebooks.map(
      (notebook) => `
        <button class="menu-item" type="button" data-move-to="${notebook.id}">
          <span class="side-color" style="background:${escapeHtml(notebook.color || "#346ddb")};width:9px;height:9px;border-radius:50%"></span>
          <span>${escapeHtml(notebook.name)}</span>
          ${note.notebookId === notebook.id ? '<span class="menu-shortcut">当前</span>' : ""}
        </button>`
    ),
  ].join("");
  const modal = createModal({
    title: "移动到笔记本",
    subtitle: note.title || "无标题笔记",
    body: `<div class="stack" style="gap:2px">${rows}</div>`,
  });
  modal.body.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-move-to]");
    if (!button) return;
    const notebookId = button.dataset.moveTo || null;
    try {
      const result = await api.updateNote(note.id, { notebookId });
      Object.assign(note, result.note);
      modal.close();
      updateBreadcrumb();
      updateEditorMeta();
      renderAll();
      toast("已移动笔记", "info", 1400);
    } catch (error) {
      toast(error.message || "移动失败", "error");
    }
  });
}

async function editTagsDialog() {
  const note = getActiveNote();
  if (!note) return;
  const value = await promptDialog({
    title: "编辑标签",
    label: "用逗号或空格分隔多个标签",
    value: (note.tags || []).join(", "),
    placeholder: "名称",
    confirmText: "保存标签",
  });
  if (value === null) return;
  const tags = parseTags(value);
  try {
    const result = await api.updateNote(note.id, { tags });
    Object.assign(note, result.note);
    updateEditorMeta();
    renderAll();
    toast(tags.length ? "标签已更新" : "已清除标签", "info", 1400);
  } catch (error) {
    toast(error.message || "保存标签失败", "error");
  }
}

async function trashActive() {
  const note = getActiveNote();
  if (!note) return;
  await saveActive();
  if (state.settings.confirmDelete !== false) {
    const ok = await confirmDialog({
      title: "移到回收站",
      message: `确定要删除「${note.title?.trim() || "无标题笔记"}」吗？你可以在回收站中恢复它。`,
      confirmText: "移到回收站",
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const result = await api.trashNote(note.id);
    Object.assign(note, result.note, { deletedAt: Date.now() });
    state.dirty = false;
    state.discarded = false;
    state.activeNoteId = null;
    const next = visibleNotes()[0];
    if (next) await selectNote(next.id);
    else showEmptyEditor();
    renderAll();
    toast("已移到回收站", "info", 1600);
  } catch (error) {
    toast(error.message || "删除失败", "error");
  }
}

async function restoreActive() {
  const note = getActiveNote();
  if (!note) return;
  try {
    const result = await api.restoreNote(note.id);
    Object.assign(note, result.note);
    state.activeNoteId = null;
    const next = visibleNotes()[0];
    if (next) await selectNote(next.id);
    else showEmptyEditor();
    renderAll();
    toast("笔记已恢复");
  } catch (error) {
    toast(error.message || "恢复失败", "error");
  }
}

async function purgeActive() {
  const note = getActiveNote();
  if (!note) return;
  const ok = await confirmDialog({
    title: "彻底删除",
    message: "这条笔记将被永久删除，无法恢复。确定继续吗？",
    confirmText: "彻底删除",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.deleteNote(note.id);
    state.notes = state.notes.filter((item) => item.id !== note.id);
    state.activeNoteId = null;
    const next = visibleNotes()[0];
    if (next) await selectNote(next.id);
    else showEmptyEditor();
    renderAll();
    toast("笔记已彻底删除", "info", 1600);
  } catch (error) {
    toast(error.message || "删除失败", "error");
  }
}

async function emptyTrash() {
  if (el.emptyTrashBtn?.disabled) return;
  const ok = await confirmDialog({
    title: "清空回收站",
    message: "回收站中的所有笔记将被永久删除，无法恢复。",
    confirmText: "清空回收站",
    danger: true,
  });
  if (!ok) return;
  if (el.emptyTrashBtn) el.emptyTrashBtn.disabled = true;
  try {
    await api.emptyTrash();
    state.notes = state.notes.filter((note) => !note.deleted);
    state.activeNoteId = null;
    showEmptyEditor();
    renderAll();
    toast("回收站已清空");
  } catch (error) {
    toast(error.message || "清空失败", "error");
  } finally {
    if (el.emptyTrashBtn) el.emptyTrashBtn.disabled = false;
  }
}

function openNoteMenu() {
  const note = getActiveNote();
  if (!note) return;
  const items = [];
  if (state.view === "trash") {
    items.push({ id: "restore", label: "恢复笔记", icon: "rotate-ccw", onSelect: restoreActive });
    items.push({ separator: true });
    items.push({ id: "purge", label: "彻底删除", icon: "trash-2", danger: true, onSelect: purgeActive });
  } else {
    items.push({
      id: "save",
      label: "保存",
      icon: "save",
      onSelect: saveNow,
    });
    if (state.dirty) {
      items.push({
        id: "discard",
        label: "放弃修改",
        icon: "rotate-ccw",
        onSelect: discardChanges,
      });
    }
    items.push({
      id: "pin",
      label: note.pinned ? "取消置顶" : "置顶笔记",
      icon: "pin",
      onSelect: togglePin,
    });
    items.push({
      id: "star",
      label: note.starred ? "取消收藏" : "收藏笔记",
      icon: "star",
      onSelect: toggleStar,
    });
    items.push({
      id: "share",
      label: "分享笔记",
      icon: "share",
      onSelect: openShareDialog,
    });
    items.push({ id: "move", label: "移动到笔记本", icon: "folder-open", onSelect: moveNoteDialog });
    items.push({ id: "tags", label: "编辑标签", icon: "tag", onSelect: editTagsDialog });
    items.push({ id: "download", label: "导出为 Markdown", icon: "download", onSelect: downloadActiveMarkdown });
    items.push({ id: "download-text", label: "导出为纯文本", icon: "file-text", onSelect: downloadActivePlainText });
    items.push({
      id: "archive",
      label: note.archived ? "移出归档" : "归档笔记",
      icon: "archive",
      onSelect: toggleArchive,
    });
    items.push({ separator: true });
    items.push({ id: "delete", label: "移到回收站", icon: "trash", danger: true, onSelect: trashActive });
  }
  openMenu(el.noteMoreBtn, items);
}

function exportBaseName(note) {
  return (note.title || "note").replace(/[\\/:*?"<>|]/g, "_");
}

function downloadActiveMarkdown() {
  const note = getActiveNote();
  if (!note) return;
  const raw = note.content || "";
  const body = looksLikeHtml(raw) ? htmlToMarkdown(raw) : raw;
  const markdown = `# ${note.title || "无标题笔记"}\n\n${body}\n`;
  downloadFile(`${exportBaseName(note)}.md`, markdown, "text/markdown");
  toast("Markdown 已导出");
}

function downloadActivePlainText() {
  const note = getActiveNote();
  if (!note) return;
  const raw = note.content || "";
  const body = looksLikeHtml(raw) ? stripHtml(raw) : markdownToPlain(raw);
  const text = `${note.title?.trim() || "无标题笔记"}\n\n${body}\n`;
  downloadFile(`${exportBaseName(note)}.txt`, text, "text/plain;charset=utf-8");
  toast("纯文本已导出");
}

/* ------------------------------ Notebooks ------------------------------ */

async function createNotebook() {
  const name = await promptDialog({
    title: "新建笔记本",
    label: "笔记本名称",
    placeholder: "名称",
    confirmText: "创建",
    maxlength: 40,
  });
  if (!name) return;
  try {
    const colors = ["#346ddb", "#c2446e", "#2f7d4f", "#a45b24", "#7c3aed", "#0e7490"];
    const result = await api.createNotebook({
      name,
      color: colors[state.notebooks.length % colors.length],
    });
    state.notebooks.push(result.notebook);
    renderAll();
    toast("笔记本已创建");
  } catch (error) {
    toast(error.message || "创建失败", "error");
  }
}

function openNotebookMenu(anchor, id) {
  const notebook = state.notebooks.find((item) => item.id === id);
  if (!notebook) return;
  openMenu(anchor, [
    {
      id: "rename",
      label: "重命名",
      icon: "pen-line",
      onSelect: async () => {
        const name = await promptDialog({
          title: "重命名笔记本",
          label: "笔记本名称",
          value: notebook.name,
          confirmText: "保存",
        });
        if (!name) return;
        const result = await api.updateNotebook(id, { name });
        Object.assign(notebook, result.notebook);
        renderAll();
        toast("名称已更新");
      },
    },
    {
      id: "delete",
      label: "删除笔记本",
      icon: "trash",
      danger: true,
      onSelect: async () => {
        const count = state.notes.filter((note) => note.notebookId === id && !note.deleted).length;
        const ok = await confirmDialog({
          title: "删除笔记本",
          message: count
            ? `「${notebook.name}」中有 ${count} 条笔记。删除笔记本后，这些笔记会移到“主页”，不会被删除。`
            : `确定删除「${notebook.name}」吗？`,
          confirmText: "删除",
          danger: true,
        });
        if (!ok) return;
        await api.deleteNotebook(id);
        state.notebooks = state.notebooks.filter((item) => item.id !== id);
        state.notes.forEach((note) => {
          if (note.notebookId === id) note.notebookId = null;
        });
        if (state.view === "notebook" && state.notebookId === id) setView("all");
        else renderAll();
        toast("笔记本已删除");
      },
    },
  ]);
}

function openTagMenu(anchor, tag) {
  openMenu(anchor, [
    {
      id: "delete",
      label: "删除标签",
      icon: "trash",
      danger: true,
      onSelect: () => deleteTag(tag),
    },
  ]);
}

async function deleteTag(tag) {
  if (!tag || tagDeleting) return;
  tagDeleting = true;
  if (el.deleteTagBtn) el.deleteTagBtn.disabled = true;
  try {
    await saveActive();
    const affected = state.notes.filter((note) => (note.tags || []).includes(tag));
    const ok = await confirmDialog({
      title: "删除标签",
      message: affected.length
        ? `确定删除标签「${tag}」吗？这会从 ${affected.length} 条笔记中移除该标签。`
        : `确定删除标签「${tag}」吗？`,
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      const results = await Promise.allSettled(
        affected.map(async (note) => {
          const tags = (note.tags || []).filter((item) => item !== tag);
          const result = await api.updateNote(note.id, { tags });
          return { note, result };
        })
      );
      let failed = 0;
      for (const item of results) {
        if (item.status === "fulfilled") Object.assign(item.value.note, item.value.result.note);
        else failed += 1;
      }
      if (state.view === "tag" && state.tag === tag) {
        setView("all");
      } else {
        renderAll();
        updateEditorMeta();
        updateStorage();
      }
      if (failed) toast("部分笔记的标签删除失败", "error");
      else toast("标签已删除");
    } catch (error) {
      toast(error.message || "删除标签失败", "error");
    }
  } finally {
    tagDeleting = false;
    if (el.deleteTagBtn) el.deleteTagBtn.disabled = false;
  }
}

/* ------------------------------ Views ------------------------------ */

function setView(view, { notebookId = null, tag = null } = {}) {
  state.view = view;
  state.notebookId = notebookId;
  state.tag = tag;
  state.filter = "all";
  state.query = "";
  if (el.globalSearch) el.globalSearch.value = "";
  closeSidebar();
  el.workspace.classList.remove("is-editor-open");
  renderAll();
  showEmptyEditor();
}

/* ------------------------------ Sidebar mobile ------------------------------ */

function openSidebar() {
  el.sidebar.classList.add("is-open");
  el.sidebarOverlay.classList.add("is-open");
}

function closeSidebar() {
  el.sidebar.classList.remove("is-open");
  el.sidebarOverlay.classList.remove("is-open");
}

function applySidebarCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", Boolean(collapsed));
  el.sidebarToggleBtn?.setAttribute("aria-label", collapsed ? "展开侧栏" : "收起侧栏");
  el.sidebarToggleBtn?.setAttribute("data-tooltip", collapsed ? "展开侧栏" : "收起侧栏");
}

/* ------------------------------ Account / settings ------------------------------ */

function openAccountPopover() {
  const name = state.user?.name || state.user?.username || "点我用户";
  const html = `
    <div class="account-pop-head">
      <span class="avatar" style="${avatarStyle(name)}">${escapeHtml(initials(name))}</span>
      <div>
        <strong>${escapeHtml(name)}</strong>
      </div>
    </div>
    <button class="menu-item" type="button" data-account-action="settings">${icon("settings", 15)}<span>设置</span></button>
    <div class="menu-sep"></div>
    <button class="menu-item danger" type="button" data-account-action="signout">${icon("logout", 15)}<span>退出登录</span></button>
  `;
  const node = openPopover({ anchor: el.accountBtn, html, className: "account-pop" });
  node.addEventListener("click", async (event) => {
    const item = event.target.closest("[data-account-action]");
    if (!item) return;
    const action = item.dataset.accountAction;
    closePopover();
    if (action === "signout") {
      await signOut();
      return;
    }
    openSettingsDialog("account");
  });
}

function openSettingsDialog(section = "account") {
  saveActive();
  openSettings({
    user: state.user,
    initialSection: section,
    onUserChange: (user) => {
      state.user = user;
      updateAvatar();
    },
    onSettingsChange: (settings) => {
      state.settings = { ...state.settings, ...settings };
      if (editor) applySpellcheck();
      updateWordCountVisibility();
    },
    onDataChange: async () => {
      await reloadData();
    },
    onAnnouncementChange: (announcement) => {
      state.announcement = announcement;
      renderAnnouncement();
    },
    onSignOut: signOut,
  });
}

async function signOut() {
  await saveActive();
  try {
    await api.logout();
  } catch {
    /* ignore */
  }
  setLocalMode(false);
  window.location.replace("login.html");
}

async function exportBackup() {
  try {
    const data = await api.exportData();
    downloadFile(`dianwo-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2), "application/json");
    toast("备份已导出");
  } catch (error) {
    toast(error.message || "导出失败", "error");
  }
}

async function reloadData() {
  try {
    const [notesResult, notebooksResult] = await Promise.all([api.listNotes(), api.listNotebooks()]);
    state.notes = notesResult.notes || [];
    state.notebooks = notebooksResult.notebooks || [];
    if (state.activeNoteId) {
      const active = state.notes.find((note) => note.id === state.activeNoteId);
      if (!active) showEmptyEditor();
      else {
        el.noteTitle.value = active.title || "";
        editor.setNote(active, state.lastMode || "plain");
        updateEditorMeta();
        updateBreadcrumb();
        updateStarButton();
        requestAnimationFrame(autoGrowTitle);
      }
    }
    renderAll();
    updateStorage();
  } catch (error) {
    toast(error.message || "刷新数据失败", "error");
  }
}

/* ------------------------------ Share ------------------------------ */

function openShareDialog() {
  const note = getActiveNote();
  if (!note) return;
  const title = note.title?.trim() || "无标题笔记";
  const body = document.createElement("div");
  let passwordEnabled = Boolean(note.share?.hasPassword);
  let expiry = note.share?.expiresAt
    ? Math.max(0, Math.round((note.share.expiresAt - Date.now()) / 86400000))
    : 0;
  let format = ["text", "markdown"].includes(note.share?.format) ? note.share.format : "text";
  const canCustomToken = ["owner", "admin", "premium"].includes(state.user?.role);
  let show = {
    title: note.share?.showTitle !== false,
    author: note.share?.showAuthor !== false,
    date: note.share?.showDate !== false,
    views: note.share?.showViews !== false,
  };

  const modal = createModal({
    title: "分享笔记",
    subtitle: `「${title}」的分享链接`,
    autoFocus: false,
    body,
    footer: `
      <button class="btn btn-danger-ghost" type="button" data-share-action="revoke" data-share-revoke hidden>${icon(
        "trash",
        15
      )}撤销分享</button>
      <span class="footer-spacer"></span>
      <button class="btn btn-secondary" type="button" data-share-action="close">关闭</button>
      <button class="btn btn-primary" type="button" data-share-action="generate">${icon(
        "share",
        15
      )}<span data-share-submit>生成分享链接</span></button>
    `,
    size: "modal-lg",
  });
  const submitLabel = $("[data-share-submit]", modal.footer);

  function render() {
    const share = note.share;
    const shareUrl = share?.url
      ? new URL(
          share.url,
          share.url.startsWith("/s/") && CONFIG.apiBaseUrl ? CONFIG.apiBaseUrl : window.location.href
        ).toString()
      : "";
    body.innerHTML = `
      ${
        share
          ? `
          <div class="share-link-box">
            <input id="shareLink" readonly value="${escapeHtml(shareUrl)}" />
            <button class="btn btn-primary btn-sm" type="button" data-share-action="copy">${icon("copy", 14)}复制</button>
          </div>
          <div class="share-option">
            <div><strong>访问次数</strong></div>
            <span class="badge">${formatNumber(share.views || 0)} 次</span>
          </div>
          <div class="share-option">
            <div><strong>有效期</strong><span>${
              share.expiresAt ? `将于 ${formatDate(share.expiresAt, { dateStyle: "medium" })} 过期` : "永久有效"
            }</span></div>
            <button class="btn btn-ghost btn-sm" type="button" data-share-action="open">${icon(
              "external-link",
              14
            )}打开</button>
          </div>
          <div class="share-option">
            <div><strong>访问密码</strong><span>${share.hasPassword ? "已设置密码，需要输入后查看" : "未设置密码"}</span></div>
            <span class="badge ${share.hasPassword ? "badge-success" : ""}">${share.hasPassword ? "已开启" : "关闭"}</span>
          </div>
          <div class="divider" style="margin:18px 0"></div>`
          : ``
      }
      <div class="share-option" style="padding-top:0">
        <div><strong>渲染方式</strong><span id="shareFormatHint">${FORMAT_HINTS[format] || ""}</span></div>
        ${selectHtml({
          id: "shareFormat",
          className: "select",
          style: "width:150px",
          value: format,
          options: [
            ["text", "纯文字"],
            ["markdown", "Markdown"],
          ],
        })}
      </div>
      ${[
        ["title", "显示标题"],
        ["author", "显示作者"],
        ["date", "显示日期"],
        ["views", "显示浏览人数"],
      ]
        .map(
          ([key, label]) => `
        <div class="share-option">
          <div><strong>${label}</strong></div>
          <label class="switch"><input type="checkbox" data-share-show="${key}" ${
            show[key] ? "checked" : ""
          } /><span class="switch-track"></span></label>
        </div>`
        )
        .join("")}
      <div class="share-option">
        <div><strong>链接有效期</strong></div>
        ${selectHtml({
          id: "shareExpiry",
          className: "select",
          style: "width:128px",
          value: String(expiry),
          options: [
            ["0", "永久有效"],
            ["7", "7 天"],
            ["30", "30 天"],
            ["90", "90 天"],
          ],
        })}
      </div>
      ${
        canCustomToken
          ? `<div class="share-option">
        <div><strong>链接后缀</strong><span>4-32 位字母、数字、下划线或短横线</span></div>
        <input class="input share-token-input" id="shareToken" type="text" maxlength="32" placeholder="自动生成" value="${escapeHtml(
          share?.token || ""
        )}" autocomplete="off" spellcheck="false" />
      </div>`
          : ""
      }
      <div class="share-option">
        <div><strong>访问密码</strong></div>
        <label class="switch"><input type="checkbox" id="sharePasswordToggle" ${
          passwordEnabled ? "checked" : ""
        } /><span class="switch-track"></span></label>
      </div>
      <div id="sharePasswordField" ${passwordEnabled ? "" : "hidden"}>
        <input class="input" id="sharePassword" type="text" maxlength="40" placeholder="${
          share?.hasPassword ? "留空则保持原密码" : "设置访问密码"
        }" autocomplete="off" />
      </div>
    `;
    if (submitLabel) submitLabel.textContent = share ? "更新分享设置" : "生成分享链接";
    const revokeBtn = $("[data-share-revoke]", modal.footer);
    if (revokeBtn) revokeBtn.hidden = !share;
  }

  render();

  const handleShareClick = async (event) => {
    const action = event.target.closest("[data-share-action]")?.dataset.shareAction;
    if (!action) return;
    if (action === "close") {
      modal.close();
      return;
    }
    if (action === "copy") {
      const link = $("#shareLink", body)?.value || "";
      if (link && (await copyText(link))) toast("链接已复制");
      else toast("复制失败，请手动选择链接", "error");
      return;
    }
    if (action === "open") {
      const link = $("#shareLink", body)?.value;
      if (link) window.open(link, "_blank", "noopener");
      return;
    }
    if (action === "revoke") {
      const ok = await confirmDialog({
        title: "撤销分享",
        message: "撤销后，这个链接会立即失效。确定继续吗？",
        confirmText: "撤销",
        danger: true,
      });
      if (!ok) return;
      await api.revokeShare(note.id);
      note.share = null;
      toast("分享已撤销");
      modal.close();
      return;
    }
    if (action === "generate") {
      if (state.dirty) await saveActive({ silent: false });
      const days = Number($("#shareExpiry", body)?.value || 0);
      format = $("#shareFormat", body)?.value || "text";
      show = Object.fromEntries(
        ["title", "author", "date", "views"].map((key) => [
          key,
          body.querySelector(`[data-share-show="${key}"]`)?.checked !== false,
        ])
      );
      const withPassword = passwordEnabled;
      const field = $("#sharePasswordField", body);
      const password = withPassword ? $("#sharePassword", body)?.value.trim() || "" : "";
      if (withPassword && password && password.length < 4) {
        toast("访问密码至少需要 4 个字符", "error");
        return;
      }
      const button = event.target.closest("button");
      button.disabled = true;
      try {
        const result = await api.shareNote(note.id, {
          token: canCustomToken ? $("#shareToken", body)?.value.trim() || undefined : undefined,
          expiresInDays: days,
          format,
          showTitle: show.title,
          showAuthor: show.author,
          showDate: show.date,
          showViews: show.views,
          password: password || undefined,
          keepPassword: withPassword && !password && Boolean(note.share?.hasPassword),
        });
        note.share = result.share;
        toast(note.share?.hasPassword ? "分享已更新（带密码）" : "分享链接已生成");
        render();
      } catch (error) {
        toast(error.message || "生成分享链接失败", "error");
      } finally {
        button.disabled = false;
      }
    }
  };

  body.addEventListener("click", handleShareClick);
  modal.footer.addEventListener("click", handleShareClick);

  body.addEventListener("change", (event) => {
    if (event.target.id === "sharePasswordToggle") {
      passwordEnabled = event.target.checked;
      const field = $("#sharePasswordField", body);
      if (field) field.hidden = !passwordEnabled;
      if (passwordEnabled) $("#sharePassword", body)?.focus();
    }
    if (event.target.id === "shareFormat") {
      format = event.target.value;
      const hint = $("#shareFormatHint", body);
      if (hint) hint.textContent = FORMAT_HINTS[format] || "";
    }
    const key = event.target.dataset?.shareShow;
    if (key) show[key] = event.target.checked;
  });
}

/* ------------------------------ Search dialog ------------------------------ */

function openSearchDialog() {
  if (window.innerWidth > 767) {
    el.globalSearch?.focus();
    el.globalSearch?.select();
    return;
  }
  const modal = createModal({
    title: "搜索笔记",
    subtitle: "输入标题、正文或标签中的关键词",
    body: `
      <div class="input-group">
        ${icon("search", 16)}
        <input class="input" id="quickSearchInput" type="search" placeholder="搜索笔记…" autocomplete="off" />
      </div>
      <div id="quickSearchResults" style="margin-top:12px"></div>
    `,
  });
  const input = $("#quickSearchInput", modal.body);
  const results = $("#quickSearchResults", modal.body);

  const update = () => {
    const query = input.value.trim();
    const list = query
      ? state.notes
          .filter((note) => !note.deleted && matchesQuery(note, query))
          .slice(0, 8)
      : state.notes.filter((note) => !note.deleted).slice(0, 6);
    results.innerHTML = list.length
      ? list
          .map(
            (note) => `
            <button class="note-card" type="button" data-quick-id="${note.id}" style="width:100%">
              <span class="note-card-top"><span class="note-card-title">${escapeHtml(
                note.title?.trim() || "无标题笔记"
              )}</span></span>
              <span class="note-card-snippet">${escapeHtml(
                stripHtml(note.content || "").slice(0, 100) || "空白笔记"
              )}</span>
            </button>`
          )
          .join("")
      : `<div class="empty" style="padding:28px 10px"><div class="empty-icon">${icon(
          "search",
          22
        )}</div><div class="empty-title">没有找到结果</div></div>`;
  };
  update();
  input.addEventListener("input", update);
  results.addEventListener("click", (event) => {
    const button = event.target.closest("[data-quick-id]");
    if (!button) return;
    modal.close();
    selectNote(button.dataset.quickId);
    el.workspace.classList.add("is-editor-open");
  });
  setTimeout(() => input.focus(), 80);
}

/* ------------------------------ Keyboard ------------------------------ */

function handleKeyboard(event) {
  const mod = event.metaKey || event.ctrlKey;
  if (!mod) {
    if (event.key === "Escape" && el.workspace.classList.contains("is-editor-open") && window.innerWidth <= 767) {
      saveActive();
      el.workspace.classList.remove("is-editor-open");
    }
    return;
  }
  const key = event.key.toLowerCase();
  if (key === "s") {
    event.preventDefault();
    saveNow();
  } else if (key === "k") {
    event.preventDefault();
    openSearchDialog();
  } else if (key === "n") {
    event.preventDefault();
    createNote();
  } else if (key === ",") {
    event.preventDefault();
    openSettingsDialog("account");
  } else if (key === "e" && state.activeNoteId) {
    event.preventDefault();
    editor.setMode(editor.mode === "plain" ? "markdown" : "plain");
  } else if (key === "l" && event.shiftKey) {
    event.preventDefault();
    toggleLightDark();
    updateThemeIcon();
  }
}

/* ------------------------------ Theme icon / storage ------------------------------ */

function updateThemeIcon() {
  if (!el.themeQuickBtn) return;
  const dark = resolveTheme().dark;
  el.themeQuickBtn.innerHTML = icon(dark ? "sun" : "moon", 17);
  el.themeQuickBtn.dataset.tooltip = dark ? "切换到浅色" : "切换到深色";
  el.themeQuickBtn.setAttribute("aria-label", dark ? "切换到浅色主题" : "切换到深色主题");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
    if (bg) meta.setAttribute("content", bg);
  }
}

async function updateStorage() {
  if (!el.storageLabel || !el.storageValue || !el.storageBar) return;
  let used = 0;
  try {
    const result = await api.stats();
    used = Number(result?.stats?.storage) || 0;
  } catch {
    used = isLocalMode() ? storageUsage() : 0;
  }
  const max = 5 * 1024 * 1024;
  const percent = Math.min(100, (used / max) * 100);
  el.storageLabel.textContent = isLocalMode() ? "本地存储" : "云端存储";
  el.storageValue.textContent = byteSize(used);
  el.storageBar.style.width = used > 0 ? `${Math.max(percent, 1.5)}%` : "0%";
}

initTheme();
boot();
startBootWatchdog();