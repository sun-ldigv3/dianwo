const meta = document.querySelector('meta[name="dianwo-api"]');
const rawBase =
  (typeof window !== "undefined" && window.DIANWO_CONFIG && window.DIANWO_CONFIG.apiBaseUrl) ||
  (meta && meta.getAttribute("content")) ||
  "";

export const CONFIG = {
  apiBaseUrl: String(rawBase).replace(/\/+$/, ""),
  appName: "点我",
  version: "1.2.0",
  demoMode: !String(rawBase).trim(),
};