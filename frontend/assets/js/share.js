import { api } from "./api.js";
import { icon } from "./icons.js";
import { initTheme, resolveTheme, toggleLightDark } from "./theme.js";
import { markdownToHtml } from "./markdown.js";
import { $, escapeHtml, formatDate, formatNumber, htmlToPlainText, looksLikeHtml, sanitizeHtml } from "./utils.js";

const main = $("#shareMain");
const token = new URLSearchParams(window.location.search).get("token") || "";

hydrateIcons();
initTheme();
updateThemeButton();

$("#shareThemeBtn")?.addEventListener("click", () => {
  toggleLightDark();
  updateThemeButton();
});
window.addEventListener("dianwo:themechange", updateThemeButton);

boot();

async function boot() {
  if (!token) {
    renderError("链接不完整", "这个分享链接缺少访问令牌，请向分享者重新获取。");
    return;
  }

  try {
    const result = await api.getShare(token);
    if (result.locked) renderLock(result);
    else renderNote(result);
  } catch (error) {
    renderError(
      error?.status === 410 ? "分享链接已过期" : "无法打开这篇笔记",
      error?.message || "分享不存在或已被撤销。"
    );
  }
}

/* ------------------------------ Rendering ------------------------------ */

function renderNote(result) {
  const note = result.note || {};
  const title = note.title?.trim() || "无标题笔记";
  const author = result.author || "点我用户";
  const rawContent = note.content || "";
  const format = result.format || "markdown";
  const tags = Array.isArray(note.tags) ? note.tags.filter(Boolean) : [];
  const updated = note.updatedAt ? formatDate(note.updatedAt, { dateStyle: "medium" }) : "";
  const views = Number(result.views);
  document.title = title;

  let content;
  const text = htmlToPlainText(rawContent);
  if (format === "text") {
    // Raw text: render the plain text only, with no page chrome around it.
    main.innerHTML = `<pre class="share-raw-text">${text ? escapeHtml(text) : ""}</pre>`;
    return;
  } else if (format === "text-page" || format === "plain") {
    content = `<div class="share-content share-plain">${
      text
        ? escapeHtml(text).replace(/\n/g, "<br />")
        : '<p style="color:var(--text-muted)">这篇笔记还没有内容。</p>'
    }</div>`;
  } else if (format === "html") {
    content = `<div class="share-content prose">${
      rawContent
        ? looksLikeHtml(rawContent)
          ? sanitizeHtml(rawContent)
          : markdownToHtml(rawContent)
        : '<p style="color:var(--text-muted)">这篇笔记还没有内容。</p>'
    }</div>`;
  } else {
    const isHtml = looksLikeHtml(rawContent);
    content = `<div class="share-content prose">${
      rawContent
        ? isHtml
          ? sanitizeHtml(rawContent)
          : markdownToHtml(rawContent)
        : '<p style="color:var(--text-muted)">这篇笔记还没有内容。</p>'
    }</div>`;
  }

  main.innerHTML = `
    <article class="share-doc">
      <h1 class="share-title">${escapeHtml(title)}</h1>
      <div class="share-meta">
        <span>${icon("user", 13)}${escapeHtml(author)}</span>
        ${updated ? `<span>${icon("calendar", 13)}更新于 ${escapeHtml(updated)}</span>` : ""}
        ${views > 0 ? `<span>${icon("eye", 13)}${formatNumber(views)} 次浏览</span>` : ""}
      </div>
      ${
        tags.length
          ? `<div class="share-tags">${tags
              .map((tag) => `<span class="share-tag">#${escapeHtml(tag)}</span>`)
              .join("")}</div>`
          : ""
      }
      <div class="share-divider"></div>
      ${content}
    </article>
  `;
}

function renderLock(result) {
  const title = result.title?.trim() || "无标题笔记";
  const author = result.author || "点我用户";
  const updated = result.updatedAt
    ? formatDate(result.updatedAt, { dateStyle: "medium" })
    : "";
  document.title = "受保护的笔记";

  main.innerHTML = `
    <div class="share-lock">
      <span class="share-lock-icon">${icon("lock", 20)}</span>
      <h2>这篇笔记受密码保护</h2>
      <p>「${escapeHtml(title)}」由 ${escapeHtml(author)} 分享${
        updated ? `，更新于 ${escapeHtml(updated)}` : ""
      }。输入访问密码后即可查看。</p>

      <div class="auth-alert error" id="unlockError" role="alert" hidden></div>

      <form id="unlockForm" novalidate>
        <div class="input-group">
          <input class="input" id="unlockPassword" type="password" autocomplete="off" placeholder="输入访问密码" aria-label="访问密码" />
        </div>
        <button class="btn btn-primary" id="unlockBtn" type="submit">查看笔记</button>
      </form>
      <p class="hint">没有密码？请联系分享者获取。</p>
    </div>
  `;

  const form = $("#unlockForm", main);
  const input = $("#unlockPassword", main);
  const button = $("#unlockBtn", main);
  const errorBox = $("#unlockError", main);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    const password = input.value;
    if (!password) {
      errorBox.innerHTML = `${icon("alert-circle", 15)}<span>请输入访问密码</span>`;
      errorBox.hidden = false;
      input.focus();
      return;
    }

    button.disabled = true;
    button.innerHTML = `<span class="spinner" style="border-color:currentColor;border-top-color:transparent;width:15px;height:15px"></span><span>正在验证…</span>`;
    try {
      const result = await api.unlockShare(token, password);
      renderNote({ ...result, views: undefined });
    } catch (error) {
      button.disabled = false;
      button.textContent = "查看笔记";
      errorBox.innerHTML = `${icon("alert-circle", 15)}<span>${escapeHtml(error?.message || "访问密码不正确")}</span>`;
      errorBox.hidden = false;
      errorBox.classList.remove("fade-in");
      void errorBox.offsetWidth;
      errorBox.classList.add("fade-in");
      input.select();
    }
  });

  setTimeout(() => input.focus(), 80);
}

function renderError(title, message) {
  document.title = title;
  main.innerHTML = `
    <div class="share-error">
      <span class="share-error-icon">${icon("alert-circle", 22)}</span>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(message)}</p>
      <a class="btn btn-secondary" href="index.html">${icon("arrow-left", 15)}前往 点我</a>
    </div>
  `;
}

/* ------------------------------ Helpers ------------------------------ */

function hydrateIcons() {
  document.querySelectorAll("[data-icon]").forEach((node) => {
    node.innerHTML = icon(node.dataset.icon, Number(node.dataset.iconSize) || 18);
  });
}

function updateThemeButton() {
  const button = $("#shareThemeBtn");
  if (!button) return;
  const dark = resolveTheme().dark;
  button.innerHTML = icon(dark ? "sun" : "moon", 17);
  button.dataset.tooltip = dark ? "切换到浅色" : "切换到深色";
  button.setAttribute("aria-label", dark ? "切换到浅色主题" : "切换到深色主题");
}