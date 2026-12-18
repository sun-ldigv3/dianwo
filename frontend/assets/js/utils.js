export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const ROLE_LABELS = {
  owner: "站长",
  admin: "管理员",
  premium: "高级账号",
  user: "普通账号",
  local: "本地账号",
};

export function roleLabel(role) {
  return ROLE_LABELS[role] || "普通账号";
}

export function escapeRegExp(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function uid(prefix = "id") {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${Date.now().toString(36)}${random}`;
}

export function debounce(fn, delay = 300) {
  let timer = 0;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
  wrapped.cancel = () => clearTimeout(timer);
  wrapped.flush = (...args) => {
    clearTimeout(timer);
    fn(...args);
  };
  return wrapped;
}

export function throttle(fn, delay = 120) {
  let last = 0;
  let timer = 0;
  return (...args) => {
    const now = Date.now();
    const remaining = delay - (now - last);
    if (remaining <= 0) {
      clearTimeout(timer);
      last = now;
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        last = Date.now();
        timer = 0;
        fn(...args);
      }, remaining);
    }
  };
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Very small HTML sanitizer: keeps formatting produced by our editor,
 * drops scripts, event handlers, styles and unknown tags.
 */
const ALLOWED_TAGS = new Set([
  "P", "BR", "DIV", "SPAN", "STRONG", "B", "EM", "I", "U", "S", "DEL", "STRIKE",
  "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "BLOCKQUOTE", "PRE",
  "CODE", "A", "IMG", "HR", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD",
  "INPUT", "FIGCAPTION", "FIGURE", "MARK", "SUB", "SUP",
]);

const ALLOWED_ATTRS = {
  A: ["href", "title", "target", "rel"],
  IMG: ["src", "alt", "title", "width", "height"],
  INPUT: ["type", "checked", "disabled"],
  TD: ["colspan", "rowspan"],
  TH: ["colspan", "rowspan"],
  LI: ["data-task", "class"],
  UL: ["class"],
  OL: ["start"],
  CODE: ["class"],
  PRE: ["class"],
  SPAN: ["class"],
};

export function sanitizeHtml(html = "") {
  const template = document.createElement("template");
  template.innerHTML = String(html);
  const walk = (node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.COMMENT_NODE) {
        child.remove();
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName;
      if (!ALLOWED_TAGS.has(tag)) {
        const fragment = document.createDocumentFragment();
        while (child.firstChild) fragment.appendChild(child.firstChild);
        child.replaceWith(fragment);
        continue;
      }
      const allowed = ALLOWED_ATTRS[tag] || [];
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        if (!allowed.includes(name)) {
          child.removeAttribute(attr.name);
          continue;
        }
        if ((name === "href" || name === "src") && /^\s*javascript:/i.test(attr.value)) {
          child.removeAttribute(attr.name);
        }
      }
      if (tag === "A") {
        child.setAttribute("rel", "noopener noreferrer");
        if (!child.getAttribute("target")) child.setAttribute("target", "_blank");
      }
      if (tag === "IMG" && !/^(https?:|data:image\/)/i.test(child.getAttribute("src") || "")) {
        child.remove();
        continue;
      }
      walk(child);
    }
  };
  walk(template.content);
  return template.innerHTML;
}

/* Detect whether stored content is legacy HTML (vs. raw markdown/plain source). */

export function looksLikeHtml(value = "") {
  return /<(p|div|h[1-6]|ul|ol|li|blockquote|pre|table|thead|tbody|tr|td|th|strong|em|b|i|u|s|img|br|hr|a|span|figure|figcaption|code|input)\b/i.test(
    String(value)
  );
}

export function stripHtml(html = "") {
  const template = document.createElement("template");
  template.innerHTML = String(html)
    .replace(/<(br|\/p|\/li|\/h[1-6]|\/blockquote|\/pre)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return (template.content.textContent || "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* Plain text <-> HTML helpers: keep the literal text, no markdown parsing. */

export function plainTextToHtml(text = "") {
  const source = String(text).replace(/\r\n?/g, "\n");
  if (!source.trim()) return "";
  return source
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

export function htmlToPlainText(html = "") {
  const template = document.createElement("template");
  template.innerHTML = String(html)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<(p|div|li|h[1-6]|blockquote|pre|tr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/gi, "\n")
    .replace(/<hr[^>]*>/gi, "\n\n");
  return (template.content.textContent || "")
    .replace(/\u00a0/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "")
    .trimEnd();
}

export function plainTextOf(html = "") {
  return htmlToPlainText(html).trim();
}

export function wordCount(text = "") {
  const source = String(text).trim();
  if (!source) return 0;
  const cjk = (source.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
  const words = (source.replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g, " ").match(/[A-Za-z0-9_'-]+/g) || []).length;
  return cjk + words;
}

export function readingMinutes(text = "") {
  return Math.max(1, Math.round(wordCount(text) / 300));
}

export function formatNumber(value) {
  return new Intl.NumberFormat("zh-CN").format(value || 0);
}

export function formatDate(date, options = {}) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const hasStyle = Boolean(options.dateStyle || options.timeStyle);
  const config = hasStyle
    ? { ...options }
    : { year: "numeric", month: "2-digit", day: "2-digit", ...options };
  return new Intl.DateTimeFormat("zh-CN", config).format(d);
}

export function formatDateTime(date) {
  return formatDate(date, { hour: "2-digit", minute: "2-digit" });
}

let dateFormatMode = "relative";

export function setDateFormatMode(mode) {
  dateFormatMode = mode === "absolute" ? "absolute" : "relative";
}

export function displayDate(date) {
  if (dateFormatMode === "absolute") {
    return formatDate(date, { year: "numeric", month: "numeric", day: "numeric" });
  }
  return relativeTime(date);
}

export function relativeTime(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const diff = Date.now() - d.getTime();
  const future = diff < 0;
  const abs = Math.abs(diff);
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;

  if (abs < 45 * 1000) return future ? "即将" : "刚刚";
  if (abs < hour) {
    const n = Math.max(1, Math.round(abs / min));
    return future ? `${n} 分钟后` : `${n} 分钟前`;
  }
  if (abs < day) {
    const n = Math.round(abs / hour);
    return future ? `${n} 小时后` : `${n} 小时前`;
  }
  if (abs < day * 7) {
    const n = Math.round(abs / day);
    return future ? `${n} 天后` : `${n} 天前`;
  }
  return formatDate(d, { year: "numeric", month: "short", day: "numeric" });
}

export function dayBucket(date) {
  const d = new Date(date);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = d.getTime();
  if (time >= startToday) return "今天";
  if (time >= startToday - 86400000) return "昨天";
  if (time >= startToday - 86400000 * 7) return "本周";
  if (time >= startToday - 86400000 * 30) return "本月";
  return "更早";
}

export function initials(name = "") {
  const source = String(name).trim();
  if (!source) return "N";
  if (/[\u4e00-\u9fa5]/.test(source)) return source.slice(0, 1);
  return source
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export function hashString(value = "") {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function avatarStyle(name = "") {
  const hue = hashString(name) % 360;
  return `background:hsl(${hue}, 62%, 92%);color:hsl(${hue}, 55%, 32%)`;
}

export function isValidEmail(value = "") {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());
}

export function passwordScore(value = "") {
  const source = String(value);
  if (!source) return 0;
  if (source.length < 8) return source.length >= 6 ? 1 : 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(source)).length;
  let score = 1;
  if (source.length >= 10 || classes >= 2) score = 2;
  if (source.length >= 12 && classes >= 2) score = 3;
  if (source.length >= 16 && classes >= 2) score = 4;
  if (source.length >= 20) score = 4;
  return clamp(score, 0, 4);
}

/* ------------------------------ Color helpers ------------------------------ */

export function hexToRgb(hex = "#000000") {
  let value = String(hex).trim().replace("#", "");
  if (value.length === 3) value = value.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(value)) return { r: 0, g: 0, b: 0 };
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const to = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function mixColor(a, b, weight = 0.5) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const w = clamp(weight, 0, 1);
  return rgbToHex({
    r: ca.r * (1 - w) + cb.r * w,
    g: ca.g * (1 - w) + cb.g * w,
    b: ca.b * (1 - w) + cb.b * w,
  });
}

export function withAlpha(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`;
}

export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function contrastColor(hex) {
  return luminance(hex) > 0.52 ? "#111827" : "#ffffff";
}

export function isDarkColor(hex) {
  return luminance(hex) < 0.4;
}

export function isValidHex(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value).trim());
}

/* ------------------------------ Files / clipboard ------------------------------ */

export function downloadFile(filename, content, type = "text/plain;charset=utf-8") {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function pickFile({ accept = ".json,.md,.markdown,.txt", multiple = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("change", () => {
      const files = Array.from(input.files || []);
      input.remove();
      resolve(multiple ? files : files[0] || null);
    });
    input.click();
  });
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    return ok;
  }
}

/* ------------------------------ Misc ------------------------------ */

export function parseTags(value = "") {
  const list = Array.isArray(value) ? value : String(value).split(/[,，\s]+/);
  return [...new Set(list.map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))].slice(0, 12);
}

export function groupByBucket(notes, dateKey = "updatedAt") {
  const groups = new Map();
  for (const note of notes) {
    const bucket = dayBucket(note[dateKey]);
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(note);
  }
  return groups;
}

export function highlightText(text, query) {
  const safe = escapeHtml(text);
  if (!query) return safe;
  const terms = String(query)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => escapeRegExp(escapeHtml(term)));
  if (!terms.length) return safe;
  return safe.replace(new RegExp(`(${terms.join("|")})`, "gi"), "<mark>$1</mark>");
}

export function matchesQuery(note, query) {
  if (!query) return true;
  const haystack = [note.title, stripHtml(note.content), ...(note.tags || [])]
    .join(" ")
    .toLowerCase();
  return String(query)
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
}

export function sortNotes(notes, sort = "updated") {
  const list = [...notes];
  if (sort === "created") return list.sort((a, b) => b.createdAt - a.createdAt);
  if (sort === "title") return list.sort((a, b) => (a.title || "").localeCompare(b.title || "", "zh-CN"));
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function titleFromContent(html = "") {
  const text = stripHtml(html);
  return text.slice(0, 60) || "无标题笔记";
}

export function byteSize(value) {
  const bytes = typeof value === "number" ? Math.max(0, Math.round(value)) : new Blob([String(value)]).size;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function todayLabel() {
  return formatDate(new Date(), { year: "numeric", month: "long", day: "numeric" });
}