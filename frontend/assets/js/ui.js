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
    const firstInput = backdrop.querySelector(
      "input:not([type=hidden]),textarea,select"
    );
    (firstInput || closeBtn || backdrop).focus?.({ preventScroll: true });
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
    $('[data-action="ok"]', modal.footer).addEventListener("click", () => {
      settled = true;
      modal.close();
      resolve(true);
    });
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
        <button class="btn btn-primary" data-action="ok" type="button">${escapeHtml(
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
  const margin = 8;
  node.style.visibility = "hidden";
  node.style.left = "0px";
  node.style.top = "0px";
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  let left = rect.right - width;
  let top = rect.bottom + 6;
  if (left < margin) left = margin;
  if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width;
  if (top + height > window.innerHeight - margin) top = Math.max(margin, rect.top - height - 6);
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(top)}px`;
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
      return `
        <button class="menu-item ${item.danger ? "danger" : ""}" type="button" data-menu-id="${escapeHtml(
          item.id
        )}">
          ${icon(item.icon || "circle", 15)}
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

/* ------------------------------ Focus helpers ------------------------------ */

export function focusSoon(selector, root = document) {
  setTimeout(() => {
    const el = typeof selector === "string" ? $(selector, root) : selector;
    el?.focus?.({ preventScroll: true });
  }, 50);
}