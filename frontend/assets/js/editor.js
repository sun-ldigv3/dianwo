import { icon } from "./icons.js";
import { htmlToMarkdown, markdownToHtml } from "./markdown.js";
import { promptDialog, toast } from "./ui.js";
import { debounce, looksLikeHtml, sanitizeHtml } from "./utils.js";

export class DianwoEditor {
  constructor({
    rich,
    mdSource,
    mdPreview,
    mdShell,
    toolbar,
    modeButtons = [],
    onChange = () => {},
    onModeChange = () => {},
    onLockToggle = () => {},
    onSelection = () => {},
    onRequestImage = null,
    placeholder = "开始写下此刻的想法…",
  }) {
    this.rich = rich;
    this.mdSource = mdSource;
    this.mdPreview = mdPreview;
    this.mdShell = mdShell;
    this.toolbar = toolbar;
    this.modeButtons = modeButtons;
    this.onChange = onChange;
    this.onModeChange = onModeChange;
    this.onLockToggle = onLockToggle;
    this.onSelection = onSelection;
    this.onRequestImage = onRequestImage;
    this.mode = "markdown";
    this.preview = false;
    this.noteId = null;
    this.source = "";
    this.readOnly = false;
    this.savedRange = null;
    this.suppress = false;
    this.updatePreview = debounce(() => this.renderPreview(), 90);

    this.rich.setAttribute("contenteditable", "true");
    this.rich.setAttribute("data-placeholder", placeholder);
    this.rich.setAttribute("spellcheck", "false");
    this.rich.classList.add("prose");
    this.mdSource.setAttribute("placeholder", placeholder);

    this.bind();
    this.updateModeChrome();
    requestAnimationFrame(() => this.autoGrowSource());
  }

  bind() {
    this.rich.addEventListener("input", () => {
      if (this.suppress || this.readOnly) return;
      this.syncSourceFromRich();
      this.emit();
      this.updateActiveState();
    });
    this.rich.addEventListener("keyup", () => this.captureSelection());
    this.rich.addEventListener("mouseup", () => this.captureSelection());
    this.rich.addEventListener("focus", () => this.captureSelection());
    this.rich.addEventListener("blur", () => this.captureSelection());

    this.rich.addEventListener("paste", (event) => this.handlePaste(event));
    this.rich.addEventListener("drop", (event) => this.handleDrop(event));
    this.rich.addEventListener("click", (event) => {
      const checkbox = event.target.closest('input[type="checkbox"]');
      if (!checkbox || this.readOnly) return;
      const li = checkbox.closest("li");
      if (li) li.classList.toggle("done", checkbox.checked);
      this.emit();
    });

    this.mdSource.addEventListener("input", () => {
      if (this.suppress || this.readOnly) return;
      this.source = this.mdSource.value;
      this.autoGrowSource();
      this.updatePreview();
      this.emit();
    });
    this.mdSource.addEventListener("scroll", () => this.syncPreviewScroll(), { passive: true });

    document.addEventListener("selectionchange", () => {
      if (document.activeElement === this.rich) {
        this.captureSelection();
        this.updateActiveState();
      }
    });

    this.toolbar?.addEventListener("mousedown", (event) => {
      const button = event.target.closest("button");
      if (button) event.preventDefault();
    });

    this.toolbar?.addEventListener("click", (event) => {
      const button = event.target.closest("button, custom-select");
      if (!button) return;
      if (button.dataset.action === "lock") {
        event.preventDefault();
        this.onLockToggle();
        return;
      }
      if (button.dataset.mode) {
        this.setMode(button.dataset.mode);
        return;
      }
      if (button.dataset.md) {
        event.preventDefault();
        if (this.readOnly) return;
        this.applyMarkdown(button.dataset.md);
        return;
      }
      if (button.dataset.action) {
        event.preventDefault();
        if (button.dataset.action === "preview" || button.dataset.action === "toggle-preview") {
          // From the plain-text view, switch into Markdown source and open the preview.
          if (this.mode !== "markdown") {
            this.setMode("markdown");
            this.togglePreview(true);
          } else {
            this.togglePreview();
          }
          return;
        }
        if (this.readOnly) return;
        this.runAction(button.dataset.action);
        return;
      }
      if (button.dataset.cmd) {
        event.preventDefault();
        if (this.readOnly) return;
        this.restoreSelection();
        document.execCommand(button.dataset.cmd, false, null);
        this.rich.focus();
        this.emit();
        this.updateActiveState();
      }
    });

    this.toolbar?.addEventListener("change", (event) => {
      const select = event.target.closest('[data-block-select]');
      if (!select || this.readOnly) return;
      this.restoreSelection();
      this.rich.focus();
      const value = select.value;
      if (value === "pre") {
        document.execCommand("formatBlock", false, "pre");
      } else {
        document.execCommand("formatBlock", false, value);
      }
      this.emit();
      this.updateActiveState();
    });

    this.mdShell?.addEventListener("click", (event) => {
      if (event.target.closest('[data-action="toggle-preview"], [data-action="preview"]')) {
        this.togglePreview();
      }
    });
  }

  setPlaceholder(text) {
    this.rich.setAttribute("data-placeholder", text || "开始写下此刻的想法…");
  }

  setReadOnly(readOnly, note = null) {
    this.readOnly = Boolean(readOnly);
    this.rich.setAttribute("contenteditable", this.readOnly ? "false" : "true");
    this.mdSource.readOnly = this.readOnly;
    this.mdSource.tabIndex = this.readOnly ? -1 : 0;
    this.rich.tabIndex = this.readOnly ? -1 : 0;
    if (this.readOnly) {
      const active = document.activeElement;
      if (active === this.mdSource || active === this.rich) active.blur();
    }
    if (note) this.setNote(note);
    this.updateModeChrome();
  }

  setNote(note, mode = null) {
    this.noteId = note?.id || null;
    this.suppress = true;
    const raw = String(note?.content || "");
    const source = looksLikeHtml(raw) ? htmlToMarkdown(sanitizeHtml(raw)) : raw;
    this.source = source;
    this.mdSource.value = source;
    this.rich.innerHTML = looksLikeHtml(raw) ? sanitizeHtml(raw) : markdownToHtml(source);
    this.preview = false;
    this.mdShell?.classList.remove("show-preview");
    this.renderPreview();
    this.suppress = false;
    if (mode) this.setMode(mode, { silent: true });
    if (this.mode === "markdown" && this.preview) {
      this.mdSource.scrollTop = 0;
      requestAnimationFrame(() => this.autoGrowSource());
    } else if (this.mode === "markdown") {
      this.rich.scrollTop = 0;
    } else {
      this.mdSource.scrollTop = 0;
      requestAnimationFrame(() => this.autoGrowSource());
    }
    this.updateModeChrome();
    this.updateActiveState();
  }

  clear() {
    this.noteId = null;
    this.suppress = true;
    this.source = "";
    this.rich.innerHTML = "";
    this.mdSource.value = "";
    this.mdPreview.innerHTML = "";
    this.suppress = false;
  }

  syncSourceFromRich() {
    this.source = htmlToMarkdown(sanitizeHtml(this.rich.innerHTML));
    this.mdSource.value = this.source;
  }

  emit() {
    this.onChange({ source: this.source, mode: this.mode });
  }

  setMode(mode, { silent = false } = {}) {
    if (!["plain", "markdown"].includes(mode)) return;
    if (mode === this.mode) {
      this.updateModeButtons();
      this.updateModeChrome();
      return;
    }
    if (mode === "plain") {
      this.preview = false;
      this.mdShell?.classList.remove("show-preview");
      requestAnimationFrame(() => this.autoGrowSource());
      if (!this.readOnly) this.mdSource.focus();
    } else {
      this.rich.innerHTML = markdownToHtml(this.source);
      this.renderPreview();
      this.rich.scrollTop = 0;
      if (!this.readOnly) this.rich.focus();
    }
    this.mode = mode;
    this.updateModeButtons();
    this.updateModeChrome();
    if (!silent) this.onModeChange(mode);
  }

  updateModeChrome() {
    const isPlain = this.mode === "plain";
    const isPreview = this.mode === "markdown" && this.preview;
    this.rich.hidden = isPlain || isPreview;
    this.mdShell.hidden = !isPlain && !isPreview;
    this.mdShell?.classList.toggle("show-preview", isPreview);
    this.mdShell?.classList.toggle("is-plain", isPlain);
    const toolbar = this.toolbar;
    if (toolbar) {
      toolbar.classList.toggle("is-plain", isPlain);
      toolbar.classList.toggle("is-preview", isPreview);
      toolbar.querySelectorAll("[data-cmd], [data-block-select], [data-md]").forEach((el) => {
        el.disabled = this.readOnly || isPlain;
      });
    }
    this.updatePreviewButton();
    this.updateLockButton();
  }

  togglePreview(force) {
    if (!this.mdShell || this.mode === "plain") return;
    const next =
      typeof force === "boolean"
        ? force
        : !this.mdShell.classList.contains("show-preview");
    this.preview = next;
    if (next) {
      this.mdSource.value = this.source;
      requestAnimationFrame(() => this.autoGrowSource());
      this.renderPreview();
      this.mdSource.focus();
    } else {
      this.rich.innerHTML = markdownToHtml(this.source);
      this.rich.focus();
    }
    this.updateModeChrome();
    this.emit();
  }

  updatePreviewButton() {
    const active = Boolean(this.mdShell?.classList.contains("show-preview"));
    const buttons = [
      ...(this.toolbar?.querySelectorAll('[data-action="preview"], [data-action="toggle-preview"]') || []),
      ...(this.mdShell?.querySelectorAll('[data-action="toggle-preview"]') || []),
    ];
    buttons.forEach((button) => {
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
      const label = button.querySelector("[data-preview-label]");
      if (label) label.textContent = active ? "收起预览" : "预览";
      if (button.dataset.action === "toggle-preview") {
        button.setAttribute("data-tooltip", active ? "收起预览" : "展开预览");
      }
    });
  }

  updateLockButton() {
    const button = this.toolbar?.querySelector('[data-action="lock"]');
    if (!button) return;
    button.classList.toggle("is-active", this.readOnly);
    button.setAttribute("aria-pressed", String(this.readOnly));
    const label = this.readOnly ? "解锁编辑" : "锁定笔记";
    button.dataset.tooltip = label;
    button.setAttribute("aria-label", label);
    const slot = button.querySelector("[data-icon]");
    if (slot) slot.innerHTML = icon(this.readOnly ? "lock" : "unlock", 15);
  }

  updateModeButtons() {
    this.modeButtons.forEach((button) => {
      button.classList.toggle("is-active", button.dataset.mode === this.mode);
      button.setAttribute("aria-pressed", String(button.dataset.mode === this.mode));
    });
  }

  autoGrowSource() {
    if (!this.mdSource) return;
    this.mdSource.style.height = "";
  }

  renderPreview() {
    if (!this.mdPreview) return;
    const html = markdownToHtml(this.mdSource.value);
    this.mdPreview.innerHTML = html ? `<div class="prose">${html}</div>` : "";
  }

  syncPreviewScroll() {
    if (!this.mdPreview || this.mdShell?.classList.contains("show-preview")) return;
    const max = this.mdSource.scrollHeight - this.mdSource.clientHeight;
    if (max <= 0) return;
    const ratio = this.mdSource.scrollTop / max;
    this.mdPreview.scrollTop = ratio * (this.mdPreview.scrollHeight - this.mdPreview.clientHeight);
  }

  captureSelection() {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (this.rich.contains(range.commonAncestorContainer)) {
      this.savedRange = range.cloneRange();
    }
  }

  restoreSelection() {
    if (!this.savedRange) return;
    try {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(this.savedRange);
    } catch {
      /* range may be stale */
    }
  }

  async runAction(action) {
    if (this.readOnly || this.mode === "plain") return;
    if (this.preview) {
      if (action === "link" || action === "image") {
        toast("源码模式下请使用 Markdown 工具栏插入", "info");
      }
      return;
    }
    this.restoreSelection();
    this.rich.focus();

    if (action === "undo") document.execCommand("undo");
    else if (action === "redo") document.execCommand("redo");
    else if (action === "link") await this.insertLink();
    else if (action === "image") await this.insertImage();
    else if (action === "task") {
      document.execCommand(
        "insertHTML",
        false,
        '<ul class="task-list"><li><input type="checkbox" /> 待办事项</li></ul><p><br /></p>'
      );
    } else if (action === "codeblock") {
      const selection = window.getSelection();
      const text = selection?.toString() || "";
      document.execCommand(
        "insertHTML",
        false,
        `<pre><code>${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</code></pre><p><br /></p>`
      );
    } else if (action === "hr") {
      document.execCommand("insertHorizontalRule");
    } else if (action === "clear") {
      document.execCommand("removeFormat");
      document.execCommand("formatBlock", false, "p");
    } else if (action === "heading") {
      document.execCommand("formatBlock", false, "h2");
    }
    this.captureSelection();
    this.emit();
    this.updateActiveState();
  }

  // Insert Markdown syntax into the source textarea (Markdown mode only).
  async applyMarkdown(type) {
    if (this.readOnly) return;
    const area = this.mdSource;
    const start = area.selectionStart ?? area.value.length;
    const end = area.selectionEnd ?? area.value.length;
    const selected = area.value.slice(start, end) || "";

    const wrap = (before, after = before) => {
      const text = selected || "文字";
      this.insertAt(area, start, end, `${before}${text}${after}`, before.length, before.length + text.length);
    };

    const prefixLine = (prefix) => {
      const lineStart = area.value.lastIndexOf("\n", start - 1) + 1;
      const lineEnd = area.value.indexOf("\n", end);
      const endAt = lineEnd === -1 ? area.value.length : lineEnd;
      const line = area.value.slice(lineStart, endAt) || "标题";
      this.insertAt(area, lineStart, endAt, `${prefix}${line}`, 0, prefix.length + line.length);
    };

    const block = (markup) => {
      const before = area.value.slice(0, start);
      const after = area.value.slice(end);
      const needNl = before && !before.endsWith("\n") ? "\n" : "";
      const text = markup;
      area.value = `${before}${needNl}${text}\n${after}`;
      const cursor = before.length + needNl.length + text.length + 1;
      this.setSelection(area, cursor, cursor);
      this.afterMarkdownEdit();
    };

    switch (type) {
      case "bold":
        wrap("**");
        break;
      case "italic":
        wrap("*");
        break;
      case "strike":
        wrap("~~");
        break;
      case "code":
        wrap("`");
        break;
      case "h1":
        prefixLine("# ");
        break;
      case "h2":
        prefixLine("## ");
        break;
      case "h3":
        prefixLine("### ");
        break;
      case "quote":
        prefixLine("> ");
        break;
      case "ul":
        prefixLine("- ");
        break;
      case "ol":
        prefixLine("1. ");
        break;
      case "task":
        prefixLine("- [ ] ");
        break;
      case "codeblock":
        block("```\n代码\n```");
        break;
      case "hr":
        block("\n---\n");
        break;
      case "link": {
        const url = await promptDialog({
          title: "插入链接",
          label: "链接地址",
          placeholder: "https://example.com",
          confirmText: "插入",
        });
        if (!url) return;
        const safe = /^(https?:|mailto:|[./#])/i.test(url) ? url : `https://${url}`;
        wrap(`[`, `](${safe})`);
        break;
      }
      case "image": {
        const url = await this.askImageUrl();
        if (!url) return;
        const markdown = `![图片](${url})`;
        this.insertAt(area, start, end, markdown, 0, markdown.length);
        break;
      }
      default:
        return;
    }
  }

  insertAt(area, start, end, text, selStart, selEnd) {
    area.value = area.value.slice(0, start) + text + area.value.slice(end);
    area.focus();
    this.setSelection(area, selStart, selEnd);
    this.afterMarkdownEdit();
  }

  setSelection(area, start, end) {
    area.setSelectionRange(start, end);
  }

  afterMarkdownEdit() {
    this.source = this.mdSource.value;
    this.autoGrowSource();
    this.updatePreview();
    this.emit();
  }

  async insertLink() {
    this.captureSelection();
    const selectionText = window.getSelection()?.toString() || "";
    const url = await promptDialog({
      title: "插入链接",
      label: "链接地址",
      placeholder: "https://example.com",
      confirmText: "插入",
    });
    if (!url) return;
    this.restoreSelection();
    this.rich.focus();
    const safe = /^(https?:|mailto:|[./#])/i.test(url) ? url : `https://${url}`;
    if (selectionText) {
      document.execCommand("createLink", false, safe);
    } else {
      document.execCommand(
        "insertHTML",
        false,
        `<a href="${safe.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer">${safe}</a>`
      );
    }
    this.captureSelection();
    this.emit();
  }

  async insertImage() {
    this.captureSelection();
    const url = await this.askImageUrl();
    if (!url) return;
    this.restoreSelection();
    this.rich.focus();
    document.execCommand(
      "insertHTML",
      false,
      `<img src="${url.replace(/"/g, "&quot;")}" alt="图片" />`
    );
    this.captureSelection();
    this.emit();
  }

  async askImageUrl() {
    const raw = await promptDialog({
      title: "插入图片",
      label: "图片地址",
      placeholder: "https://example.com/image.png",
      confirmText: "插入",
    });
    if (!raw) return "";
    const url = String(raw).trim();
    if (!/^https?:\/\/\S+$/i.test(url) && !/^\.{0,2}\/\S+$/.test(url)) {
      toast("请填写以 http:// 或 https:// 开头的图片地址", "error");
      return "";
    }
    return url;
  }

  async handlePaste(event) {
    const items = Array.from(event.clipboardData?.items || []);
    const imageItem = items.find((item) => item.type.startsWith("image/"));
    if (imageItem) {
      event.preventDefault();
      toast("暂不支持上传图片，请用工具栏「插入图片」填写图片地址", "info");
      return;
    }

    const html = event.clipboardData?.getData("text/html");
    const text = event.clipboardData?.getData("text/plain");
    if (html) {
      event.preventDefault();
      const clean = sanitizeHtml(html);
      document.execCommand("insertHTML", false, clean);
      this.emit();
    } else if (text) {
      event.preventDefault();
      const safe = text
        .split(/\n{2,}/)
        .map((block) => `<p>${block.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])).replace(/\n/g, "<br />")}</p>`)
        .join("");
      document.execCommand("insertHTML", false, safe);
      this.emit();
    }
  }

  handleDrop(event) {
    const file = Array.from(event.dataTransfer?.files || []).find((item) =>
      item.type.startsWith("image/")
    );
    if (!file) return;
    event.preventDefault();
    toast("暂不支持上传图片，请用工具栏「插入图片」填写图片地址", "info");
  }

  updateActiveState() {
    if (!this.rich || this.mode !== "markdown" || this.preview) return;
    const commands = {
      bold: "bold",
      italic: "italic",
      underline: "underline",
      strikethrough: "strikeThrough",
      "insertUnorderedList": "insertUnorderedList",
      "insertOrderedList": "insertOrderedList",
    };
    this.toolbar?.querySelectorAll("[data-cmd]").forEach((button) => {
      const cmd = button.dataset.cmd;
      if (!(cmd in commands)) return;
      try {
        const active = document.queryCommandState(commands[cmd]);
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      } catch {
        /* ignore */
      }
    });

    const select = this.toolbar?.querySelector("[data-block-select]");
    if (select) {
      const selection = window.getSelection();
      let node = selection?.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
      const block = node?.closest?.("h1,h2,h3,h4,h5,h6,blockquote,pre,p,li");
      let value = "p";
      if (block) {
        if (/^H[1-6]$/.test(block.tagName)) value = block.tagName.toLowerCase();
        else if (block.tagName === "BLOCKQUOTE") value = "blockquote";
        else if (block.tagName === "PRE") value = "pre";
        else if (block.tagName === "LI") value = "p";
      }
      if ([...select.options].some((option) => option.value === value)) select.value = value;
    }
  }

  focus() {
    if (this.mode === "plain" || this.preview) this.mdSource.focus();
    else this.rich.focus();
  }

  insertText(text) {
    if (this.readOnly) return;
    if (this.mode === "plain" || this.preview) {
      const start = this.mdSource.selectionStart;
      const end = this.mdSource.selectionEnd;
      const value = this.mdSource.value;
      this.mdSource.value = `${value.slice(0, start)}${text}${value.slice(end)}`;
      this.mdSource.selectionStart = this.mdSource.selectionEnd = start + text.length;
      this.mdSource.dispatchEvent(new Event("input"));
    } else {
      this.rich.focus();
      document.execCommand("insertText", false, text);
      this.emit();
    }
  }
}