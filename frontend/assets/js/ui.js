import { icon } from "./icons.js";
import { $, escapeHtml } from "./utils.js";

let toastStack = null;
let openModalCount = 0;

function ensureToastStack() {
  if (toastStack && document.body.contains(toastStack)) return toastStack;
  toastStack = document.createElement("div");
  toastStack.className = "toast-stack";
  toastStack.setAttribute("role", "status");
  toastStack.setAttribute("aria-live", "polite");
  document.body.appendChild(toastStack);
  return toastStack;
}

export function toast(message, type = "success", duration = 2600) {
  const stack = ensureToastStack();
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  const iconName =
    type === "error" ? "alert-circle" : type === "info" ? "info" : "check-circle";
  node.innerHTML = `${icon(iconName, 16)}<span>${escapeHtml(message)}</span>`;
  stack.appendChild(node);
  const remove = () => {
    node.classList.add("is-leaving");
    node.addEventListener("animationend", () => node.remove(), { once: true });
    setTimeout(() => node.remove(), 260);
  };
  const timer = setTimeout(remove, duration);
  node.addEventListener("click", () => {
    clearTimeout(timer);
    remove();
  });
  return remove;
}

/* ------------------------------ Modal ------------------------------ */

export function createModal({
  title = "",
  subtitle = "",
  body = "",
  footer = "",
  size = "",
  className = "",
  closable = true,
  autoFocus = true,
  backdropClass = "",
  onClose = null,
} = {}) {
  const backdrop = document.createElement("div");
  backdrop.className = `modal-backdrop ${backdropClass}`.trim();
  backdrop.innerHTML = `
    <div class="modal ${size} ${className}" role="dialog" aria-modal="true" aria-label="${escapeHtml(
      title || "对话框"
    )}">
      <div class="modal-header">
        <div>
          <div class="modal-title">${escapeHtml(title)}</div>
          ${subtitle ? `<div class="modal-subtitle">${escapeHtml(subtitle)}</div>` : ""}
        </div>
        <button class="modal-close" type="button" aria-label="关闭">${icon("x", 17)}</button>
      </div>
      <div class="modal-body"></div>
      <div class="modal-footer"></div>
    </div>
  `;
  const bodyEl = $(".modal-body", backdrop);
  const footerEl = $(".modal-footer", backdrop);
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body instanceof Node) bodyEl.appendChild(body);
  if (typeof footer === "string") footerEl.innerHTML = footer;
  else if (footer instanceof Node) footerEl.appendChild(footer);
  if (!footer || (typeof footer === "string" && !footer.trim())) footerEl.remove();

  const previousFocus = document.activeElement;
  document.body.appendChild(backdrop);
  requestAnimationFrame(() => backdrop.classList.add("is-open"));
  openModalCount += 1;

  const close = () => {
    if (!backdrop.classList.contains("is-open")) return;
    backdrop.classList.remove("is-open");
    openModalCount = Math.max(0, openModalCount - 1);
    restoreBodyLock();
    setTimeout(() => {
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
    }, 240);
    if (typeof onClose === "function") onClose();
  };

  const closeBtn = $(".modal-close", backdrop);
  if (closable) {
    closeBtn.addEventListener("click", close);
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) close();
    });
  } else {
    closeBtn.remove();
  }

  const onKeydown = (event) => {
    if (event.key === "Escape" && closable) {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      backdrop.querySelectorAll(
        'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
      )
    ).filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  backdrop.addEventListener("keydown", onKeydown);

  setTimeout(() => {
    if (!autoFocus) {
      const panel = $(".modal", backdrop);
      if (panel) {
        panel.tabIndex = -1;
        panel.focus({ preventScroll: true });
      }
      return;
    }
    const visible = (el) => el && el.offsetParent !== null;
    const textInput = Array.from(
      backdrop.querySelectorAll(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea'
      )
    ).find(visible);
    const picker = Array.from(backdrop.querySelectorAll("select, .custom-select")).find(visible);
    const target = textInput || picker || closeBtn || backdrop;
    target.focus?.({ preventScroll: true });
  }, 60);

  lockBody();
  return { backdrop, close, body: bodyEl, footer: footerEl };
}

function lockBody() {
  document.body.style.overflow = "hidden";
}

function restoreBodyLock() {
  if (openModalCount === 0) document.body.style.overflow = "";
}

export function confirmDialog({
  title = "确认操作",
  message = "",
  confirmText = "确认",
  cancelText = "取消",
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const modal = createModal({
      title,
      body: `<p class="message" style="margin:0;color:var(--text-secondary);font-size:13.5px;line-height:1.7">${escapeHtml(
        message
      )}</p>`,
      footer: `
        <button class="btn btn-secondary" data-action="cancel" type="button">${escapeHtml(
          cancelText
        )}</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-action="ok" type="button">${escapeHtml(
          confirmText
        )}</button>
      `,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
    $('[data-action="cancel"]', modal.footer).addEventListener("click", () => {
      settled = true;
      modal.close();
      resolve(false);
    });
    const confirmBtn = $('[data-action="ok"]', modal.footer);
    confirmBtn.addEventListener("click", () => {
      if (confirmBtn.disabled) return;
      confirmBtn.disabled = true;
      settled = true;
      modal.close();
      resolve(true);
    });
    if (danger) {
      $(".modal", modal.backdrop)?.setAttribute("role", "alertdialog");
    }
  });
}

export function promptDialog({
  title = "输入",
  label = "",
  value = "",
  placeholder = "",
  confirmText = "确定",
  maxlength = 120,
  inputType = "text",
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const modal = createModal({
      title,
      body: `
        <label class="field">
          ${label ? `<span class="label">${escapeHtml(label)}</span>` : ""}
          <input class="input" type="${inputType}" maxlength="${maxlength}" value="${escapeHtml(
            value
          )}" placeholder="${escapeHtml(placeholder)}" />
        </label>
      `,
      footer: `
        <button class="btn btn-secondary" data-action="cancel" type="button">取消</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-action="ok" type="button">${escapeHtml(
          confirmText
        )}</button>
      `,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      },
    });
    const input = $("input", modal.body);
    const submit = () => {
      settled = true;
      const result = input.value.trim();
      modal.close();
      resolve(result || null);
    };
    $('[data-action="cancel"]', modal.footer).addEventListener("click", () => {
      settled = true;
      modal.close();
      resolve(null);
    });
    $('[data-action="ok"]', modal.footer).addEventListener("click", submit);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        submit();
      }
    });
    setTimeout(() => input.select(), 80);
  });
}

/* ------------------------------ Popover ------------------------------ */

let activePopover = null;

export function closePopover() {
  if (!activePopover) return;
  const { node, onClose } = activePopover;
  activePopover = null;
  node.remove();
  document.removeEventListener("mousedown", activePopoverDocumentHandler, true);
  document.removeEventListener("keydown", activePopoverKeyHandler, true);
  if (onClose) onClose();
}

function activePopoverDocumentHandler(event) {
  if (!activePopover) return;
  if (activePopover.node.contains(event.target) || activePopover.anchor?.contains(event.target)) {
    return;
  }
  closePopover();
}

function activePopoverKeyHandler(event) {
  if (event.key === "Escape") closePopover();
}

export function openPopover({ anchor, html, className = "menu", onMount, onClose } = {}) {
  closePopover();
  const node = document.createElement("div");
  node.className = className;
  node.innerHTML = html;
  document.body.appendChild(node);

  const rect = anchor.getBoundingClientRect();
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewHeight = vv ? vv.height : window.innerHeight;
  const viewBottom = viewTop + viewHeight;
  const scrollX = window.scrollX || 0;
  const scrollY = window.scrollY || 0;
  const margin = 8;
  const gap = 10;
  node.style.visibility = "hidden";
  node.style.left = "0px";
  node.style.top = "0px";
  node.style.maxHeight = "none";
  const width = node.offsetWidth;
  const naturalHeight = node.offsetHeight;
  // Grow from the anchor's left edge so a wide menu still lines up with the
  // control that opened it; only flip to right-aligned when it would overflow.
  let left = rect.left + scrollX;
  if (rect.left + width > window.innerWidth - margin) {
    left = Math.max(scrollX + margin, rect.right + scrollX - width);
  }
  if (left < scrollX + margin) left = scrollX + margin;
  const spaceBelow = viewBottom - rect.bottom - gap - margin;
  const spaceAbove = rect.top - viewTop - gap - margin;
  const placeBelow = spaceBelow >= naturalHeight || spaceBelow >= spaceAbove;
  const maxHeight = Math.max(
    72,
    Math.min(viewHeight - margin * 2, placeBelow ? spaceBelow : spaceAbove)
  );
  const height = Math.min(naturalHeight, maxHeight);
  let top = placeBelow ? rect.bottom + gap : rect.top - gap - height;
  top = Math.max(viewTop + margin, Math.min(top, viewBottom - margin - height));
  node.style.maxHeight = `${Math.floor(maxHeight)}px`;
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(scrollY + top)}px`;
  node.classList.toggle("is-scrollable", naturalHeight > maxHeight + 1);
  node.style.visibility = "";

  activePopover = { node, anchor, onClose };
  document.addEventListener("mousedown", activePopoverDocumentHandler, true);
  document.addEventListener("keydown", activePopoverKeyHandler, true);
  if (onMount) onMount(node);
  return node;
}

/* ------------------------------ Dropdown menu ------------------------------ */

export function openMenu(anchor, items = []) {
  const html = items
    .map((item) => {
      if (item.separator) return '<div class="menu-sep"></div>';
      const mark = item.active
        ? icon("check", 15)
        : item.icon
          ? icon(item.icon, 15)
          : '<span class="menu-icon-gap"></span>';
      return `
        <button class="menu-item ${item.danger ? "danger" : ""}" type="button" data-menu-id="${escapeHtml(
          item.id
        )}">
          ${mark}
          <span>${escapeHtml(item.label)}</span>
          ${item.shortcut ? `<span class="menu-shortcut">${escapeHtml(item.shortcut)}</span>` : ""}
        </button>`;
    })
    .join("");
  const node = openPopover({ anchor, html });
  node.addEventListener("click", (event) => {
    const button = event.target.closest("[data-menu-id]");
    if (!button) return;
    const item = items.find((entry) => entry.id === button.dataset.menuId);
    closePopover();
    item?.onSelect?.();
  });
  return node;
}

/* ------------------------------ Custom form controls ------------------------------ */

export function selectHtml({
  id = "",
  className = "",
  style = "",
  ariaLabel = "",
  attrs = "",
  value = "",
  options = [],
} = {}) {
  const normalized = options.map((option) =>
    Array.isArray(option) ? { value: String(option[0]), label: String(option[1]) } : { value: String(option.value), label: String(option.label) }
  );
  return `<custom-select${id ? ` id="${escapeHtml(id)}"` : ""}${className ? ` class="${escapeHtml(className)}"` : ""}${
    style ? ` style="${escapeHtml(style)}"` : ""
  }${ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : ""} ${attrs} data-value="${escapeHtml(
    String(value)
  )}" data-options="${escapeHtml(JSON.stringify(normalized))}"></custom-select>`;
}

class CustomSelect extends HTMLElement {
  connectedCallback() {
    if (this._ready) return;
    this._ready = true;
    if (this.dataset.value === undefined && this.hasAttribute("value")) {
      this.dataset.value = this.getAttribute("value");
    }
    this.setAttribute("role", "combobox");
    this.setAttribute("aria-haspopup", "listbox");
    this.classList.add("custom-select");
    this.tabIndex = this.disabled ? -1 : 0;
    this.render();
    this.addEventListener("click", (event) => {
      event.stopPropagation();
      this.open();
    });
    this.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      this.open();
    });
  }

  get options() {
    try {
      const parsed = JSON.parse(this.dataset.options || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  set options(list) {
    this.dataset.options = JSON.stringify(list || []);
    this.render();
  }

  get value() {
    return this.dataset.value ?? this.options[0]?.value ?? "";
  }

  set value(next) {
    this.setValue(next, false);
  }

  get disabled() {
    return this.hasAttribute("disabled");
  }

  set disabled(next) {
    if (next) this.setAttribute("disabled", "");
    else this.removeAttribute("disabled");
    this.tabIndex = next ? -1 : 0;
    this.render();
  }

  setValue(next, emit = false) {
    const value = String(next);
    if (value === this.value) return;
    this.dataset.value = value;
    this.render();
    if (emit) this.dispatchEvent(new Event("change", { bubbles: true }));
  }

  render() {
    const current = this.options.find((option) => option.value === this.value);
    this.innerHTML = `<span class="custom-select-label">${escapeHtml(current?.label || "请选择")}</span>${icon(
      "chevron-down",
      14
    )}`;
    this.setAttribute("aria-disabled", String(this.disabled));
  }

  open() {
    if (this.disabled) return;
    openMenu(
      this,
      this.options.map((option) => ({
        id: option.value,
        label: option.label,
        active: option.value === this.value,
        onSelect: () => this.setValue(option.value, true),
      }))
    );
  }
}

function normalizeHex(value, fallback = "#346ddb") {
  const raw = String(value || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw.split("").map((char) => char + char).join("")}`;
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`;
  return fallback;
}

class CustomColor extends HTMLElement {
  connectedCallback() {
    if (this._ready) return;
    this._ready = true;
    if (!this.dataset.value && this.hasAttribute("value")) {
      this.dataset.value = this.getAttribute("value");
    }
    this.classList.add("custom-color");
    this.tabIndex = 0;
    this.setAttribute("role", "button");
    this.render();
    this.addEventListener("click", (event) => {
      event.stopPropagation();
      this.open();
    });
    this.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      this.open();
    });
  }

  get value() {
    return normalizeHex(this.dataset.value);
  }

  set value(next) {
    this.setValue(next, false);
  }

  setValue(next, emit = false) {
    const value = normalizeHex(next, this.value);
    this.dataset.value = value;
    this.render();
    if (emit) {
      this.dispatchEvent(new Event("input", { bubbles: true }));
      this.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  render() {
    const value = this.value;
    this.innerHTML = `<span class="custom-color-swatch" style="background:${value}"></span><code>${value.toUpperCase()}</code>`;
    this.setAttribute("aria-label", this.getAttribute("aria-label") || "选择颜色");
  }

  open() {
    const node = openPopover({
      anchor: this,
      className: "color-popover",
      html: `
        <label class="field">
          <span class="label">十六进制颜色</span>
          <input class="input" type="text" maxlength="7" data-hex value="${this.value}" placeholder="#1F2328" autocomplete="off" spellcheck="false" />
        </label>
      `,
    });
    const input = node.querySelector("[data-hex]");
    input?.select?.();
    node.addEventListener("input", (event) => {
      if (!event.target.matches("[data-hex]")) return;
      const next = normalizeHex(event.target.value, this.value);
      if (next === this.value) return;
      this.dataset.value = next;
      const swatch = this.querySelector(".custom-color-swatch");
      const code = this.querySelector("code");
      if (swatch) swatch.style.background = next;
      if (code) code.textContent = next.toUpperCase();
      this.dispatchEvent(new Event("input", { bubbles: true }));
    });
    node.addEventListener("keydown", (event) => {
      if (!event.target.matches("[data-hex]")) return;
      if (event.key !== "Enter") return;
      this.setValue(event.target.value, true);
      closePopover();
    });
  }
}

if (typeof customElements !== "undefined") {
  if (!customElements.get("custom-select")) customElements.define("custom-select", CustomSelect);
  if (!customElements.get("custom-color")) customElements.define("custom-color", CustomColor);
}

/* ------------------------------ Focus helpers ------------------------------ */

export function focusSoon(selector, root = document) {
  setTimeout(() => {
    const el = typeof selector === "string" ? $(selector, root) : selector;
    el?.focus?.({ preventScroll: true });
  }, 50);
}