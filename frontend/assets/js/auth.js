import { api, bootstrap, enterLocalMode, setLocalMode } from "./api.js";
import { icon } from "./icons.js";
import { initTheme, resolveTheme, toggleLightDark } from "./theme.js";
import { $, escapeHtml, isValidEmail, passwordScore } from "./utils.js";
import { toast } from "./ui.js";

// Auth pages always target the cloud account; drop a leftover local-mode flag
// from an earlier tab session or bootstrap would bounce straight back home.
setLocalMode(false);

hydrateIcons();
initTheme();
updateThemeButton();
redirectIfAuthenticated();

window.addEventListener("dianwo:themechange", updateThemeButton);

function hydrateIcons() {
  document.querySelectorAll("[data-icon]").forEach((node) => {
    node.innerHTML = icon(node.dataset.icon, Number(node.dataset.iconSize) || 18);
  });
}

function updateThemeButton() {
  const button = $("#themeBtn");
  if (!button) return;
  const dark = resolveTheme().dark;
  button.innerHTML = icon(dark ? "sun" : "moon", 17);
  button.dataset.tooltip = dark ? "切换到浅色" : "切换到深色";
  button.setAttribute("aria-label", dark ? "切换到浅色主题" : "切换到深色主题");
}

async function redirectIfAuthenticated() {
  const user = await bootstrap();
  if (user) {
    window.location.replace("index.html");
  }
}

/* ------------------------------ Shared helpers ------------------------------ */

function showError(message) {
  const box = $("#authError");
  if (!box) {
    toast(message, "error");
    return;
  }
  box.innerHTML = `${icon("alert-circle", 15)}<span>${escapeHtml(message)}</span>`;
  box.hidden = false;
  box.classList.remove("fade-in");
  void box.offsetWidth;
  box.classList.add("fade-in");
}

function clearError() {
  const box = $("#authError");
  if (box) box.hidden = true;
}

function goHome() {
  window.location.replace("index.html");
}

function setLoading(button, loading, label) {
  if (!button) return;
  button.disabled = loading;
  if (loading) {
    button.dataset.label = button.innerHTML;
    button.innerHTML = `<span class="spinner" style="border-color:currentColor;border-top-color:transparent;width:15px;height:15px"></span><span>${label || "请稍候…"}</span>`;
  } else if (button.dataset.label) {
    button.innerHTML = button.dataset.label;
    delete button.dataset.label;
  }
}

function bindPasswordToggle(buttonSelector, inputSelector) {
  const button = $(buttonSelector);
  const input = $(inputSelector);
  if (!button || !input) return;
  button.addEventListener("click", () => {
    const reveal = input.type === "password";
    input.type = reveal ? "text" : "password";
    button.innerHTML = reveal
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
    button.setAttribute("aria-label", reveal ? "隐藏密码" : "显示密码");
    input.focus();
  });
}

// Theme button on auth pages directly toggles light/dark — no picker.
$("#themeBtn")?.addEventListener("click", () => {
  toggleLightDark();
  updateThemeButton();
});

/* ------------------------------ Login ------------------------------ */

const loginForm = $("#loginForm");
if (loginForm) {
  bindPasswordToggle("#togglePassword", "#password");

  // One-click local mode: no account or password required.
  $("#localModeBtn")?.addEventListener("click", async () => {
    const button = $("#localModeBtn");
    setLoading(button, true, "正在进入…");
    try {
      enterLocalMode();
      goHome();
    } catch (error) {
      showError(error.message || "进入本地模式失败");
      setLoading(button, false);
    }
  });

  ["#login", "#password"].forEach((selector) => {
    $(selector)?.addEventListener("input", clearError);
  });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const login = $("#login").value.trim();
    const password = $("#password").value;
    const submit = $("#submitBtn");

    if (!login) {
      showError("请输入用户名或邮箱");
      $("#login").focus();
      return;
    }
    if (!password) {
      showError("请输入密码");
      $("#password").focus();
      return;
    }

    setLoading(submit, true, "正在登录…");
    try {
      const remember = $("#rememberMe")?.checked || false;
      await api.login({ login, password, remember });
      goHome();
    } catch (error) {
      showError(error.message || "登录失败，请稍后再试");
      setLoading(submit, false);
      $("#password").select();
    }
  });
}

/* ------------------------------ Register ------------------------------ */

const registerForm = $("#registerForm");
if (registerForm) {
  bindPasswordToggle("#togglePassword", "#password");
  bindPasswordToggle("#toggleConfirm", "#confirmPassword");

  const invite = new URLSearchParams(location.search).get("invite")?.trim() || "";
  const note = $("#registerNote");
  const setNote = (text, tone = "invite") => {
    if (!note) return;
    note.textContent = text || "";
    note.hidden = !text;
    if (text) note.dataset.tone = tone;
  };

  if (invite) {
    setNote("你正在通过注册链接注册。");
  } else {
    api
      .getPublicSite()
      .then(({ site }) => {
        if (site?.serviceClosed) setNote("服务已关闭，暂时无法注册。", "closed");
        else if (site?.registrationClosed) {
          setNote("本站已关闭注册", "closed");
        }
      })
      .catch(() => {});
  }

  const password = $("#password");
  const confirm = $("#confirmPassword");
  const strength = $("#strength");
  const strengthLabel = $("#strengthLabel");
  const confirmHint = $("#confirmHint");
  const labels = ["太短了", "较弱", "一般", "不错", "很强"];

  const updateStrength = () => {
    if (!strength) return;
    const score = passwordScore(password.value);
    strength.dataset.level = String(score);
    if (strengthLabel) {
      strengthLabel.textContent = password.value
        ? `密码强度：${labels[score]}`
        : "至少 8 个字符";
    }
    if (confirmHint) {
      if (!confirm.value) confirmHint.textContent = "";
      else if (confirm.value !== password.value) {
        confirmHint.textContent = "两次输入的密码不一致";
        confirmHint.style.color = "var(--danger)";
      } else {
        confirmHint.textContent = "密码一致";
        confirmHint.style.color = "var(--success)";
      }
    }
  };

  [password, confirm].forEach((input) => input?.addEventListener("input", () => {
    updateStrength();
    clearError();
  }));
  updateStrength();

  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearError();
    const username = $("#username").value.trim();
    const email = $("#email").value.trim();
    const passwordValue = password.value;
    const confirmValue = confirm.value;
    const submit = $("#submitBtn");

    if (username.length < 3 || username.length > 20) {
      showError("用户名长度需要在 3–20 个字符之间");
      $("#username").focus();
      return;
    }
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5-]+$/.test(username)) {
      showError("用户名只能包含字母、数字、下划线、短横线或中文");
      $("#username").focus();
      return;
    }
    if (email && !isValidEmail(email)) {
      showError("请输入有效的邮箱地址");
      $("#email").focus();
      return;
    }
    if (passwordValue.length < 8) {
      showError("密码至少需要 8 个字符");
      password.focus();
      return;
    }
    if (passwordValue !== confirmValue) {
      showError("两次输入的密码不一致");
      confirm.focus();
      return;
    }
    setLoading(submit, true, "正在创建账号…");
    try {
      await api.register({ username, email, password: passwordValue, invite });
      goHome();
    } catch (error) {
      showError(error.message || "注册失败，请稍后再试");
      setLoading(submit, false);
    }
  });
}