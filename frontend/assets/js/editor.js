import { icon } from "./icons.js";
import { htmlToMarkdown, markdownToHtml } from "./markdown.js";
import { promptDialog, toast } from "./ui.js";
import { looksLikeHtml, sanitizeHtml } from "./utils.js";

export class DianwoEditor {
  constructor({
    mdSource,
    mdPreview,
    mdShell,
    toolbar,
    modeButtons = [],
    onChange = () => {},
    onModeChange = () => {},
    onLockToggle = () => {},
    onMoreTools = () => {},
    placeholder = "开始写下此刻的想法…",
  }) {
    this.mdSource = mdSource;
    this.mdPreview = mdPreview;
    this.mdShell = mdShell;
    this.toolbar = toolbar;
    this.modeButtons = modeButtons;
    this.onChange = onChange;
    this.onModeChange = onModeChange;
    this.onLockToggle = onLockToggle;
    this.onMoreTools = onMoreTools;
    this.mode = "plain";
    this.preview = false;
    this.noteId = null;
    this.source = "";
    this.readOnly = false;
    this.suppress = false;

    this.mdSource.setAttribute("placeholder", placeholder);

    this.bind();
    this.updateModeChrome();
    requestAnimationFrame(() => this.autoGrowSource());
  }

  bind() {
    this.mdSource.addEventListener("input", () => {
      if (this.suppress || this.readOnly) return;
      this.source = this.mdSource.value;
      this.autoGrowSource();
      this.emit();
    });

    this.toolbar?.addEventListener("mousedown", (event) => {
      const button = event.target.closest("button");
      if (button) event.preventDefault();
    });

    this.toolbar?.addEventListener("click", (event) => {
      const button = event.target.closest("button");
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
      if (button.dataset.action === "preview" || button.dataset.action === "toggle-preview") {
        event.preventDefault();
        if (this.mode !== "markdown") return;
        this.togglePreview();
        return;
      }
      if (button.dataset.action === "more-tools") {
        event.preventDefault();
        if (this.readOnly || this.mode !== "markdown" || this.preview) return;
        this.onMoreTools(button);
      }
    });

    this.mdPreview?.addEventListener("change", (event) => {
      const box = event.target.closest('input[type="checkbox"][data-task-index]');
      if (!box) return;
      if (this.readOnly) {
        box.checked = !box.checked;
        return;
      }
      const index = Number(box.dataset.taskIndex);
      if (!Number.isInteger(index)) return;
      this.toggleTask(index, box.checked, box);
    });
  }

  setPlaceholder(text) {
    this.mdSource.setAttribute("placeholder", text || "开始写下此刻的想法…");
  }

  setReadOnly(readOnly, note = null) {
    this.readOnly = Boolean(readOnly);
    this.mdSource.readOnly = this.readOnly;
    this.mdSource.tabIndex = this.readOnly ? -1 : 0;
    if (this.readOnly && document.activeElement === this.mdSource) this.mdSource.blur();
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
    this.preview = false;
    this.mdShell?.classList.remove("show-preview");
    this.renderPreview();
    this.suppress = false;
    if (["plain", "markdown"].includes(mode)) this.mode = mode;
    this.mdSource.scrollTop = 0;
    requestAnimationFrame(() => this.autoGrowSource());
    this.updateModeButtons();
    this.updateModeChrome();
  }

  clear() {
    this.noteId = null;
    this.suppress = true;
    this.source = "";
    this.mdSource.value = "";
    this.mdPreview.innerHTML = "";
    this.preview = false;
    this.mdShell?.classList.remove("show-preview");
    this.suppress = false;
    this.updateModeChrome();
  }

  emit() {
    this.onChange({ source: this.source, mode: this.mode });
  }

  setMode(mode, { silent = false } = {}) {
    if (!["plain", "markdown"].includes(mode)) return;
    const changed = mode !== this.mode;
    this.mode = mode;
    this.preview = false;
    this.mdShell?.classList.remove("show-preview");
    this.updateModeButtons();
    this.updateModeChrome();
    if (!silent) {
      if (changed) this.onModeChange(mode);
      requestAnimationFrame(() => this.mdSource.focus());
    }
  }

  updateModeChrome() {
    const isPlain = this.mode === "plain";
    const isMarkdown = this.mode === "markdown";
    const isPreview = isMarkdown && this.preview;
    if (this.mdShell) {
      this.mdShell.hidden = false;
      this.mdShell.classList.toggle("is-plain", isPlain);
      this.mdShell.classList.toggle("is-markdown", isMarkdown);
      this.mdShell.classList.toggle("show-preview", isPreview);
    }
    const toolbar = this.toolbar;
    if (toolbar) {
      toolbar.classList.toggle("is-plain", isPlain);
      toolbar.classList.toggle("is-markdown", isMarkdown);
      toolbar.classList.toggle("is-preview", isPreview);
      toolbar.querySelectorAll("[data-md]").forEach((el) => {
        el.disabled = this.readOnly || isPlain || isPreview;
      });
      const previewBtn = toolbar.querySelector(".md-preview-btn");
      if (previewBtn) previewBtn.hidden = isPlain;
      const moreBtn = toolbar.querySelector(".md-more-btn");
      if (moreBtn) moreBtn.disabled = this.readOnly || isPlain || isPreview;
    }
    this.updatePreviewButton();
    this.updateLockButton();
  }

  togglePreview(force) {
    if (!this.mdShell || this.mode !== "markdown") return;
    const next = typeof force === "boolean" ? force : !this.preview;
    this.preview = next;
    if (next) {
      this.source = this.mdSource.value;
      this.renderPreview();
    }
    this.updateModeChrome();
    if (!next && !this.readOnly) this.mdSource.focus();
  }

  updatePreviewButton() {
    const active = Boolean(this.preview);
    const buttons = this.toolbar?.querySelectorAll('[data-action="preview"], [data-action="toggle-preview"]') || [];
    buttons.forEach((button) => {
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
      const label = active ? "退出预览" : "预览";
      button.setAttribute("data-tooltip", label);
      button.setAttribute("aria-label", label);
      const slot = button.querySelector("[data-icon]");
      if (slot) slot.innerHTML = icon(active ? "eye-off" : "eye", 15);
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
    this.mdPreview.querySelectorAll('input[type="checkbox"][data-task-index]').forEach((box) => {
      box.disabled = false;
    });
  }

  toggleTask(index, checked, box) {
    const lines = this.mdSource.value.split("\n");
    const pattern = /^(\s*(?:>\s*)*(?:[-*+]|\d+\.)\s+)\[([ xX])\]/;
    let current = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const match = lines[i].match(pattern);
      if (!match) continue;
      if (current === index) {
        lines[i] = lines[i].replace(pattern, `$1[${checked ? "x" : " "}]`);
        this.mdSource.value = lines.join("\n");
        this.source = this.mdSource.value;
        this.autoGrowSource();
        const item = box?.closest("li");
        if (item) item.classList.toggle("done", checked);
        this.emit();
        return;
      }
      current += 1;
    }
  }

  async applyMarkdown(type) {
    if (this.readOnly || this.mode !== "markdown" || this.preview) return;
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
      area.value = `${before}${needNl}${markup}\n${after}`;
      const cursor = before.length + needNl.length + markup.length + 1;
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
        wrap("[", `](${safe})`);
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

  focus() {
    if (!this.preview && !this.readOnly) this.mdSource.focus();
  }

  insertText(text) {
    if (this.readOnly || this.preview) return;
    const start = this.mdSource.selectionStart;
    const end = this.mdSource.selectionEnd;
    const value = this.mdSource.value;
    this.mdSource.value = `${value.slice(0, start)}${text}${value.slice(end)}`;
    this.mdSource.selectionStart = this.mdSource.selectionEnd = start + text.length;
    this.mdSource.dispatchEvent(new Event("input"));
  }
}