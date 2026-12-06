import {
  clamp,
  contrastColor,
  hexToRgb,
  isDarkColor,
  isValidHex,
  mixColor,
  withAlpha,
} from "./utils.js";

export const THEME_KEY = "dianwo.theme.v1";
export const THEME_CSS_KEY = "dianwo.theme.css";

export const THEME_PRESETS = [
  {
    id: "white",
    name: "纯白",
    tag: "默认",
    colors: {
      bg: "#ffffff",
      surface: "#ffffff",
      subtle: "#f7f8fa",
      text: "#1a1f26",
      muted: "#8a93a1",
      accent: "#1f2328",
      border: "#e6e9ee",
    },
  },
  {
    id: "paper",
    name: "纸感",
    colors: {
      bg: "#fbfaf7",
      surface: "#fffefb",
      subtle: "#f5f2ea",
      text: "#2d2a24",
      muted: "#928a7b",
      accent: "#a45b24",
      border: "#e8e2d6",
    },
  },
  {
    id: "sepia",
    name: "护眼",
    colors: {
      bg: "#f4ecd8",
      surface: "#faf3e3",
      subtle: "#ede3cc",
      text: "#433a2c",
      muted: "#968a74",
      accent: "#8a5a1f",
      border: "#ddd0b6",
    },
  },
  {
    id: "forest",
    name: "森林",
    colors: {
      bg: "#f7fbf7",
      surface: "#ffffff",
      subtle: "#eef5ee",
      text: "#1d2a20",
      muted: "#7e9183",
      accent: "#2f7d4f",
      border: "#dce8de",
    },
  },
  {
    id: "sakura",
    name: "樱花",
    colors: {
      bg: "#fffafb",
      surface: "#ffffff",
      subtle: "#fcf1f5",
      text: "#33222a",
      muted: "#9c8390",
      accent: "#c2446e",
      border: "#f1dde5",
    },
  },
  {
    id: "dark",
    name: "深色",
    tag: "夜间",
    colors: {
      bg: "#0e1116",
      surface: "#151a21",
      subtle: "#11161c",
      text: "#e6e9ee",
      muted: "#6f7a87",
      accent: "#c7d0da",
      border: "#252d37",
    },
  },
  {
    id: "midnight",
    name: "午夜蓝",
    colors: {
      bg: "#0a0f1f",
      surface: "#111a33",
      subtle: "#0d1327",
      text: "#e4e9f8",
      muted: "#7482a6",
      accent: "#c3cee6",
      border: "#223054",
    },
  },
  {
    id: "graphite",
    name: "石墨",
    tag: "暗色",
    colors: {
      bg: "#14171c",
      surface: "#1b1f26",
      subtle: "#181b21",
      text: "#e3e6eb",
      muted: "#7b8592",
      accent: "#a8b2bf",
      border: "#2a2f38",
    },
  },
];

export const ACCENT_PRESETS = [
  "#4f6ef7",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#f97316",
  "#ef4444",
  "#ec4899",
  "#8b5cf6",
  "#14b8a6",
  "#64748b",
];

export const DEFAULT_THEME = {
  mode: "fixed",
  theme: "white",
  light: "white",
  dark: "dark",
  accent: null,
  fontSize: 16,
  lineHeight: 1.78,
  contentWidth: 760,
  radius: 10,
  fontFamily: "sans",
  density: "comfortable",
  customThemes: [],
};

const FONT_STACKS = {
  sans: '"Inter", "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  serif:
    '"Source Han Serif SC", "Noto Serif SC", "Songti SC", "SimSun", Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "SFMono-Regular", "Cascadia Code", Consolas, "Liberation Mono", monospace',
};

let state = loadState();
let mediaQuery = null;
let themeTransitionTimer = 0;

function loadState() {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      ...DEFAULT_THEME,
      ...parsed,
      customThemes: Array.isArray(parsed.customThemes) ? parsed.customThemes : [],
    };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

export function getThemeState() {
  return { ...state, customThemes: [...state.customThemes] };
}

export function getCustomTheme(id) {
  const clean = String(id || "").replace(/^custom:/, "");
  return state.customThemes.find((theme) => theme.id === clean) || null;
}

export function getPreset(id) {
  return THEME_PRESETS.find((preset) => preset.id === id) || null;
}

export function resolveTheme(current = state) {
  let id = current.theme || "white";
  if (current.mode === "system") {
    const dark = window.matchMedia?.("(prefers-color-scheme: dark)").matches;
    id = dark ? current.dark || "dark" : current.light || "white";
  }
  if (id.startsWith("custom:")) {
    const custom = getCustomTheme(id);
    if (custom) {
      return { id, custom, dark: isDarkColor(custom.colors.bg) };
    }
    id = "white";
  }
  const preset = getPreset(id) || THEME_PRESETS[0];
  return { id: preset.id, preset, dark: isDarkColor(preset.colors.bg) };
}

function resolveAccent(current, resolved) {
  if (isValidHex(current.accent || "")) return current.accent;
  if (resolved.custom) return resolved.custom.colors.accent;
  return resolved.preset.colors.accent;
}

export function buildThemeCss(current = state, resolved = resolveTheme(current)) {
  const vars = [];
  const push = (name, value) => {
    if (value !== undefined && value !== null && value !== "") vars.push(`${name}:${value};`);
  };

  const base = resolved.custom
    ? resolved.custom.colors
    : {
        bg: resolved.preset.colors.bg,
        surface: resolved.preset.colors.surface,
        subtle: resolved.preset.colors.subtle,
        text: resolved.preset.colors.text,
        muted: resolved.preset.colors.muted,
        accent: resolved.preset.colors.accent,
        border: resolved.preset.colors.border,
      };

  const dark = resolved.dark;
  const accent = resolveAccent(current, resolved);
  const accentHover = mixColor(accent, dark ? "#ffffff" : "#000000", dark ? 0.15 : 0.12);

  if (resolved.custom) {
    const bg = base.bg;
    const surface = base.surface;
    const text = base.text;
    push("--bg", bg);
    push("--bg-subtle", base.subtle || mixColor(bg, text, dark ? 0.055 : 0.035));
    push("--bg-elevated", surface);
    push("--surface", surface);
    push("--surface-2", mixColor(surface, text, dark ? 0.075 : 0.05));
    push("--surface-3", mixColor(surface, text, dark ? 0.13 : 0.09));
    push("--text", text);
    push("--text-secondary", mixColor(text, bg, dark ? 0.3 : 0.32));
    push("--text-muted", mixColor(text, bg, dark ? 0.5 : 0.52));
    push("--border", base.border || mixColor(text, bg, dark ? 0.18 : 0.11));
    push("--border-strong", mixColor(text, bg, dark ? 0.3 : 0.2));
    push("--accent", accent);
    push("--accent-hover", accentHover);
    push("--accent-soft", withAlpha(accent, dark ? 0.18 : 0.1));
    push("--accent-contrast", contrastColor(accent));
    push("--selection", withAlpha(accent, 0.2));
    push("--code-bg", mixColor(surface, text, dark ? 0.08 : 0.045));
    push("--code-text", text);
    push("--danger", dark ? "#ff6b5e" : "#d92d20");
    push("--danger-soft", dark ? "rgba(255,107,94,.14)" : "rgba(217,45,32,.1)");
    push("--success", dark ? "#3ddc97" : "#12915a");
    push("--success-soft", dark ? "rgba(61,220,151,.13)" : "rgba(18,145,90,.1)");
    push("--warning", dark ? "#f5b544" : "#b76e00");
    push("--warning-soft", dark ? "rgba(245,181,68,.14)" : "rgba(183,110,0,.12)");
    push("--overlay", withAlpha(mixColor(bg, "#000000", 0.6), dark ? 0.66 : 0.44));
    push("--shadow-sm", dark ? "0 1px 2px rgba(0,0,0,.3)" : "0 1px 2px rgba(16,24,40,.05)");
    push("--shadow-md", dark ? "0 6px 20px rgba(0,0,0,.38)" : "0 6px 20px rgba(16,24,40,.09)");
    push("--shadow-lg", dark ? "0 20px 56px rgba(0,0,0,.5)" : "0 20px 56px rgba(16,24,40,.16)");
  } else if (isValidHex(current.accent || "")) {
    push("--accent", accent);
    push("--accent-hover", accentHover);
    push("--accent-soft", withAlpha(accent, dark ? 0.18 : 0.1));
    push("--accent-contrast", contrastColor(accent));
    push("--selection", withAlpha(accent, 0.2));
  }

  push("--brand-gradient", `linear-gradient(135deg, ${accent} 0%, ${mixColor(accent, "#ffffff", 0.22)} 48%, ${mixColor(accent, "#22b8a6", 0.55)} 100%)`);
  push("--font-size", `${clamp(Number(current.fontSize) || 16, 13, 22)}px`);
  push("--line-height", String(clamp(Number(current.lineHeight) || 1.78, 1.4, 2.2)));
  push("--content-width", `${clamp(Number(current.contentWidth) || 760, 520, 1100)}px`);
  const radiusRaw = Number(current.radius);
  const radius = Number.isFinite(radiusRaw) ? clamp(radiusRaw, 0, 20) : 10;
  push("--radius", `${radius}px`);
  push("--radius-sm", `${radius === 0 ? 0 : Math.max(0, radius - 3)}px`);
  push("--radius-lg", `${radius === 0 ? 0 : radius + 4}px`);
  push("--radius-xl", `${radius === 0 ? 0 : radius + 10}px`);
  push("--radius-pill", radius === 0 ? "0px" : "999px");
  push("--font-content", FONT_STACKS[current.fontFamily] || FONT_STACKS.sans);

  return `:root{${vars.join("")}}`;
}

export function applyTheme(patch = {}, { persist = true } = {}) {
  state = { ...state, ...patch };
  const resolved = resolveTheme(state);
  const css = buildThemeCss(state, resolved);
  const root = document.documentElement;

  // Smooth global color fade when switching themes. Skipped on first paint so
  // the initial render never flashes.
  if (root.dataset.themeReady === "1") {
    root.classList.add("theme-transition");
    window.clearTimeout(themeTransitionTimer);
    themeTransitionTimer = window.setTimeout(() => {
      root.classList.remove("theme-transition");
    }, 460);
  } else {
    root.dataset.themeReady = "1";
  }

  document.documentElement.dataset.theme = resolved.custom
    ? resolved.dark
      ? "dark"
      : "white"
    : resolved.id;
  document.documentElement.dataset.density = state.density || "comfortable";
  document.documentElement.dataset.font = state.fontFamily || "sans";

  let style = document.getElementById("theme-live");
  if (!style) {
    style = document.createElement("style");
    style.id = "theme-live";
    document.head.appendChild(style);
  }
  style.textContent = css;

  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(state));
      localStorage.setItem(THEME_CSS_KEY, css);
    } catch {
      /* storage may be full or unavailable */
    }
  }

  window.dispatchEvent(
    new CustomEvent("dianwo:themechange", {
      detail: { state: getThemeState(), resolved },
    })
  );

  return resolved;
}

export function setMode(mode) {
  if (!["fixed", "system"].includes(mode)) return;
  applyTheme({ mode });
}

export function setTheme(id) {
  if (id.startsWith("custom:")) {
    if (!getCustomTheme(id)) return;
    rememberThemeSlot(id);
    applyTheme({ theme: id, mode: "fixed" });
    return;
  }
  if (!getPreset(id)) return;
  rememberThemeSlot(id);
  applyTheme({ theme: id, mode: "fixed" });
}

/**
 * Keep the light/dark slots in sync with the user's explicit choice so the
 * quick light/dark toggle never overwrites a manually picked theme. The slots
 * are what `toggleLightDark` and system-mode resolution fall back to.
 */
function rememberThemeSlot(id) {
  let dark = false;
  const preset = getPreset(id);
  if (preset) {
    dark = isDarkColor(preset.colors.bg);
  } else if (id.startsWith("custom:")) {
    const custom = getCustomTheme(id);
    if (custom) dark = isDarkColor(custom.colors.bg);
  } else {
    return;
  }
  state = { ...state, ...(dark ? { dark: id } : { light: id }) };
}

export function setAccent(accent) {
  applyTheme({ accent: isValidHex(accent) ? accent : null });
}

export function addCustomTheme({ name, bg, surface, text, accent }) {
  const theme = {
    id: `c${Date.now().toString(36)}`,
    name: String(name || "我的主题").slice(0, 24),
    colors: {
      bg: isValidHex(bg) ? bg : "#ffffff",
      surface: isValidHex(surface) ? surface : "#ffffff",
      subtle: mixColor(isValidHex(bg) ? bg : "#ffffff", isValidHex(text) ? text : "#111111", 0.035),
      text: isValidHex(text) ? text : "#1a1f26",
      muted: mixColor(isValidHex(text) ? text : "#1a1f26", isValidHex(bg) ? bg : "#ffffff", 0.5),
      accent: isValidHex(accent) ? accent : "#1f2328",
      border: mixColor(isValidHex(text) ? text : "#1a1f26", isValidHex(bg) ? bg : "#ffffff", 0.11),
    },
    createdAt: Date.now(),
  };
  const customThemes = [...state.customThemes, theme];
  const dark = isDarkColor(theme.colors.bg);
  state = { ...state, customThemes, ...(dark ? { dark: `custom:${theme.id}` } : { light: `custom:${theme.id}` }) };
  applyTheme({ theme: `custom:${theme.id}`, mode: "fixed", accent: null });
  return theme;
}

export function updateCustomTheme(id, colors) {
  const clean = String(id || "").replace(/^custom:/, "");
  const customThemes = state.customThemes.map((theme) =>
    theme.id === clean ? { ...theme, colors: { ...theme.colors, ...colors } } : theme
  );
  const selected = state.theme === `custom:${clean}`;
  applyTheme({ customThemes, ...(selected ? {} : {}) });
  return customThemes.find((theme) => theme.id === clean) || null;
}

export function removeCustomTheme(id) {
  const clean = String(id || "").replace(/^custom:/, "");
  const customThemes = state.customThemes.filter((theme) => theme.id !== clean);
  const patch = { customThemes };
  if (state.theme === `custom:${clean}`) {
    patch.theme = "white";
    patch.mode = "fixed";
  }
  // Drop any dangling slot reference so the light/dark toggle never falls back
  // to a theme that no longer exists.
  if (state.light === `custom:${clean}`) patch.light = "white";
  if (state.dark === `custom:${clean}`) patch.dark = "dark";
  applyTheme(patch);
}

export function resetTheme() {
  applyTheme({ ...DEFAULT_THEME, customThemes: state.customThemes });
}

export function toggleLightDark() {
  const resolved = resolveTheme(state);
  if (state.mode === "system") {
    applyTheme({ mode: "fixed", theme: resolved.dark ? state.light : state.dark });
    return;
  }
  applyTheme({ theme: resolved.dark ? state.light || "white" : state.dark || "dark" });
}

export function initTheme() {
  applyTheme({}, { persist: true });
  if (mediaQuery) mediaQuery.removeEventListener("change", handleSystemTheme);
  mediaQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
  mediaQuery?.addEventListener?.("change", handleSystemTheme);
}

function handleSystemTheme() {
  if (state.mode === "system") applyTheme({}, { persist: true });
}

export function themePreviewStyle(theme) {
  const colors = theme.colors;
  return `background:${colors.bg}; border-color:${colors.border};`;
}

export function customThemeToCard(theme) {
  return {
    id: `custom:${theme.id}`,
    name: theme.name,
    tag: "自定义",
    colors: theme.colors,
    custom: theme,
  };
}

export function allThemeCards() {
  return [
    ...THEME_PRESETS.map((preset) => ({ ...preset, custom: null })),
    ...state.customThemes.map(customThemeToCard),
  ];
}

export function clampThemeValue(key, value) {
  if (key === "fontSize") return clamp(Number(value) || 16, 13, 22);
  if (key === "lineHeight") return clamp(Number(value) || 1.78, 1.4, 2.2);
  if (key === "contentWidth") return clamp(Number(value) || 760, 520, 1100);
  if (key === "radius") {
    const raw = Number(value);
    return clamp(Number.isFinite(raw) ? raw : 10, 0, 20);
  }
  return value;
}

export function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}