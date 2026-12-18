import { api, isDemoMode, isLocalMode } from "./api.js";
import { icon } from "./icons.js";
import { htmlToMarkdown } from "./markdown.js";
import {
  ACCENT_PRESETS,
  THEME_PRESETS,
  addCustomTheme,
  allThemeCards,
  applyTheme,
  buildThemeCss,
  getThemeState,
  removeCustomTheme,
  resetTheme,
  resolveTheme,
  setAccent,
  setMode,
  setTheme,
} from "./theme.js";
import { confirmDialog, createModal, promptDialog, selectHtml, toast } from "./ui.js";
import { createZip, readZip } from "./zip.js";
import {
  $,
  $$,
  avatarStyle,
  byteSize,
  copyText,
  downloadFile,
  escapeHtml,
  formatDate,
  formatNumber,
  initials,
  isValidEmail,
  isValidHex,
  mixColor,
  pickFile,
  readFileText,
  roleLabel,
  wordCount,
} from "./utils.js";

const SECTIONS = [
  { id: "account", label: "账户", icon: "user" },
  { id: "appearance", label: "外观", icon: "palette" },
  { id: "editor", label: "编辑器", icon: "pen-line" },
  { id: "data", label: "数据与存储", icon: "database" },
  { id: "about", label: "关于 点我", icon: "info" },
];

function sectionsFor(role) {
  const list = [...SECTIONS];
  if (["owner", "admin"].includes(role)) {
    list.splice(1, 0, { id: "manage", label: "管理", icon: "shield" });
  }
  return list;
}

export function openSettings({
  user,
  initialSection = "account",
  onUserChange = () => {},
  onDataChange = () => {},
  onSettingsChange = () => {},
  onAnnouncementChange = () => {},
  onSignOut = null,
} = {}) {
  let active = initialSection;
  let stats = null;
  let customDraft = null;
  const state = { user };

  const modal = createModal({
    title: "设置",
    className: "settings-modal",
    backdropClass: "settings-backdrop",
    autoFocus: false,
    body: `<div class="settings-body">
      <nav class="settings-nav" id="settingsNav" aria-label="设置分类">
        <div class="settings-user">
          <span class="avatar" style="${avatarStyle(state.user?.name || state.user?.username || "")}">${escapeHtml(
            initials(state.user?.name || state.user?.username)
          )}</span>
          <div class="settings-user-info">
            <strong>${escapeHtml(state.user?.name || "未登录")}</strong>
            <span>@${escapeHtml(state.user?.username || "guest")}</span>
          </div>
        </div>
        ${sectionsFor(state.user?.role).map(
          (section) => `
            <button class="settings-nav-item ${section.id === active ? "is-active" : ""}" type="button" data-section="${
            section.id
          }">
              ${icon(section.icon, 16)}
              <span>${section.label}</span>
            </button>`
        ).join("")}
      </nav>
      <div class="settings-content" id="settingsContent"></div>
    </div>`,
  });

  const nav = $("#settingsNav", modal.backdrop);
  const content = $("#settingsContent", modal.backdrop);

  nav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-section]");
    if (!button) return;
    const next = button.dataset.section;
    if (next === active) return;
    active = next;
    $$(".settings-nav-item", nav).forEach((item) =>
      item.classList.toggle("is-active", item.dataset.section === active)
    );
    render(active);
  });

  function render(section) {
    content.scrollTop = 0;
    if (section === "account") renderAccount();
    else if (section === "manage") renderManage();
    else if (section === "appearance") renderAppearance();
    else if (section === "editor") renderEditor();
    else if (section === "data") renderData();
    else renderAbout();
  }

  /* ------------------------------ Account ------------------------------ */

  function renderAccount() {
    const created = state.user?.createdAt ? formatDate(state.user.createdAt, { dateStyle: "long" }) : "—";
    const isLocal = isLocalMode();
    content.innerHTML = `
      <div class="settings-pane">
        <div class="settings-pane-head">
          <h2>账户</h2>
          <p>管理你的个人资料、登录密码和账号安全。</p>
        </div>

        <div class="settings-account">
          <span class="avatar avatar-lg" style="${avatarStyle(
            state.user?.name || state.user?.username || ""
          )}">${escapeHtml(initials(state.user?.name || state.user?.username))}</span>
          <div class="settings-account-copy">
            <h3>${escapeHtml(state.user?.name || state.user?.username || "点我用户")}</h3>
            <p>@${escapeHtml(state.user?.username || "")} 加入于 ${escapeHtml(created)}</p>
            <span class="plan-pill">${icon("shield", 11)}${escapeHtml(
              roleLabel(state.user?.role)
            )}</span>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" data-action="signout">${icon(
            "logout",
            14
          )}退出登录</button>
        </div>

        <div class="settings-group" style="margin-top:13px">
          <div class="settings-group-title">笔记额度</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>可创建笔记</strong><span>${
              state.user?.role === "user"
                ? "普通账号最多保存 8 篇，回收站不计入。"
                : "当前账号不限笔记数量。"
            }</span></div>
            <span class="badge">${state.user?.role === "user" ? "8 篇" : "不限"}</span>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">个人资料</div>
          <form id="profileForm" class="stack" style="gap:13px">
            <div class="field">
              <label class="label" for="profileName">显示名称</label>
              <input class="input" id="profileName" name="name" maxlength="40" value="${escapeHtml(
                state.user?.name || ""
              )}" placeholder="你的昵称" />
            </div>
            <div class="field">
              <label class="label" for="profileEmail">邮箱</label>
              <input class="input" id="profileEmail" name="email" type="email" maxlength="120" value="${escapeHtml(
                state.user?.email || ""
              )}" placeholder="you@example.com" />
            </div>
            <div class="row" style="justify-content:flex-end">
              <button class="btn btn-primary" type="submit">${icon("check", 15)}保存资料</button>
            </div>
          </form>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">修改密码</div>
          <form id="passwordForm" class="stack" style="gap:13px">
            <div class="field">
              <label class="label" for="oldPassword">当前密码</label>
              <input class="input" id="oldPassword" type="password" autocomplete="current-password" placeholder="输入当前密码" />
            </div>
            <div class="row" style="align-items:flex-start;gap:12px">
              <div class="field" style="flex:1">
                <label class="label" for="newPassword">新密码</label>
                <input class="input" id="newPassword" type="password" autocomplete="new-password" placeholder="至少 8 个字符" />
              </div>
              <div class="field" style="flex:1">
                <label class="label" for="confirmPassword">确认新密码</label>
                <input class="input" id="confirmPassword" type="password" autocomplete="new-password" placeholder="再次输入" />
              </div>
            </div>
            <div class="row" style="justify-content:flex-end">
              <button class="btn btn-secondary" type="submit">${icon("lock", 15)}更新密码</button>
            </div>
          </form>
          <p class="hint" style="margin-top:10px">${
            isDemoMode
              ? "演示模式：密码只保存在当前浏览器，不会上传到服务器。"
              : "修改后其他设备上的登录状态会保留，建议在公共设备上主动退出。"
          }</p>
        </div>

        <div class="settings-group">
          <div class="settings-group-title" style="color:var(--danger)">危险操作</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>删除账号</strong><span>永久删除你的账号与全部笔记，此操作不可恢复。</span></div>
            <div class="setting-control">
              <button class="btn btn-danger-ghost btn-sm" type="button" data-action="delete-account" ${
                isLocal ? "disabled" : ""
              }>${icon("trash", 14)}删除账号</button>
            </div>
          </div>
        </div>
      </div>
    `;

    $("#profileForm", content).addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = $("#profileName", content).value.trim();
      const email = $("#profileEmail", content).value.trim();
      if (!name) {
        toast("昵称不能为空", "error");
        return;
      }
      if (email && !isValidEmail(email)) {
        toast("邮箱格式不正确", "error");
        return;
      }
      const submit = event.submitter;
      submit.disabled = true;
      try {
        const result = await api.updateProfile({ name, email });
        state.user = { ...state.user, ...result.user };
        onUserChange(state.user);
        updateAccountMini();
        toast("个人资料已保存");
      } catch (error) {
        toast(error.message || "保存失败", "error");
      } finally {
        submit.disabled = false;
      }
    });

    $("#passwordForm", content).addEventListener("submit", async (event) => {
      event.preventDefault();
      const oldPassword = $("#oldPassword", content).value;
      const newPassword = $("#newPassword", content).value;
      const confirmPassword = $("#confirmPassword", content).value;
      if (!oldPassword || !newPassword) {
        toast("请填写当前密码和新密码", "error");
        return;
      }
      if (newPassword.length < 8) {
        toast("新密码至少需要 8 个字符", "error");
        return;
      }
      if (newPassword !== confirmPassword) {
        toast("两次输入的新密码不一致", "error");
        return;
      }
      const submit = event.submitter;
      submit.disabled = true;
      try {
        await api.changePassword({ oldPassword, newPassword });
        event.target.reset();
        toast("密码已更新");
      } catch (error) {
        toast(error.message || "修改失败", "error");
      } finally {
        submit.disabled = false;
      }
    });

    $('[data-action="signout"]', content).addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "退出登录",
        message: "确定要退出当前账号吗？本地未同步的草稿已自动保存。",
        confirmText: "退出",
        danger: true,
      });
      if (!ok) return;
      if (onSignOut) {
        onSignOut();
      } else {
        await api.logout();
        window.location.replace("login.html");
      }
    });

    $('[data-action="delete-account"]', content).addEventListener("click", async (event) => {
      if (event.currentTarget.disabled || isLocalMode()) return;
      const trigger = event.currentTarget;
      const password = await promptDialog({
        title: "删除账号",
        label: "请输入登录密码以确认删除",
        placeholder: "输入当前密码",
        confirmText: "确认删除",
        inputType: "password",
        danger: true,
      });
      if (!password) return;
      if (trigger) trigger.disabled = true;
      try {
        await api.deleteAccount({ password });
        toast("账号已删除");
        if (onSignOut) {
          onSignOut();
        } else {
          window.location.replace("login.html");
        }
      } catch (error) {
        toast(error.message || "删除失败", "error");
        if (trigger) trigger.disabled = false;
      }
    });
  }

  function updateAccountMini() {
    const avatar = $(".settings-user .avatar", nav);
    const strong = $(".settings-user strong", nav);
    const span = $(".settings-user span", nav);
    if (avatar) {
      avatar.textContent = initials(state.user?.name || state.user?.username);
      avatar.setAttribute("style", avatarStyle(state.user?.name || state.user?.username || ""));
    }
    if (strong) strong.textContent = state.user?.name || "未登录";
    if (span) span.textContent = `@${state.user?.username || "guest"}`;
  }

  /* ------------------------------ Manage ------------------------------ */

  async function renderManage() {
    const isOwner = state.user?.role === "owner";
    state.site = null;
    const canManageUserData = () =>
      isOwner || Boolean(state.user?.role === "admin" && state.site?.adminManageEnabled);

    async function loadSiteFlags() {
      try {
        const result = await api.getSite();
        state.site = result.site || {};
      } catch {
        state.site = {};
      }
      return state.site;
    }

    content.innerHTML = `
      <div class="settings-pane">
        <div class="settings-pane-head">
          <h2>管理</h2>
          <p>${
            isOwner
              ? "管理站点公告、账号权限与管理功能开关。"
              : "管理高级账号；站长开启管理功能后还可重置密码、清除数据和删除账号。"
          }</p>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">站点公告</div>
          <div id="announcementBox"><div class="setting-row"><span class="hint">加载中…</span></div></div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">账号管理</div>
          <div id="managedUsers"></div>
        </div>

        ${
          isOwner
            ? `
        <div class="settings-group">
          <div class="settings-group-title">站点</div>
          <div id="siteBox"><div class="setting-row"><span class="hint">加载中…</span></div></div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">危险操作</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>重置站点</strong><span>清空所有账号与笔记数据，仅保留当前站长账号。</span></div>
            <button class="btn btn-danger-ghost btn-sm" type="button" data-action="reset-site">${icon(
              "trash",
              14
            )}重置</button>
          </div>
        </div>`
            : ""
        }
      </div>`;

    const isOwnerFlag = isOwner;

    if (isOwnerFlag) {
      bindSiteBox();
      $('[data-action="reset-site"]', content)?.addEventListener("click", async (event) => {
        const trigger = event.currentTarget;
        if (trigger?.disabled) return;
        const ok = await confirmDialog({
          title: "重置站点",
          message: "将删除所有账号、笔记、公告与开关设置，仅保留你当前的站长账号。此操作不可恢复，确定继续吗？",
          confirmText: "确认重置",
          danger: true,
        });
        if (!ok) return;
        if (trigger) trigger.disabled = true;
        try {
          await api.resetSite();
          onAnnouncementChange({ text: "", author: state.user?.name || "站长", updatedAt: 0 });
          toast("站点已重置");
          await Promise.all([loadAnnouncement(), renderUserManagerEntry(), bindSiteBox()]);
        } catch (error) {
          toast(error.message || "重置失败", "error");
        } finally {
          if (trigger) trigger.disabled = false;
        }
      });
    }

    const announcementBox = $("#announcementBox", content);

    async function loadAnnouncement() {
      try {
        const result = await api.getAnnouncement();
        const item = result.announcement || { text: "", author: "", updatedAt: 0 };
        if (!isOwner) {
          announcementBox.innerHTML = `
            <div class="setting-row" style="align-items:flex-start">
              <div class="setting-copy">
                <strong>${item.text ? escapeHtml(item.text) : "暂无公告"}</strong>
                <span>${item.text ? `${escapeHtml(item.author || "站长")} ${formatDate(item.updatedAt)}` : "站点还没有发布公告。"}</span>
              </div>
              <span class="badge">只读</span>
            </div>`;
          return;
        }
        announcementBox.innerHTML = `
          <textarea class="textarea" id="announcementInput" rows="3" maxlength="500" placeholder="输入公告内容" style="margin-bottom:12px">${escapeHtml(
            item.text
          )}</textarea>
          <div class="setting-row" style="padding-top:0">
            <div class="setting-copy">
              <strong>保存公告</strong>
              <span>公告显示在笔记列表顶部，对所有账号只读。</span>
            </div>
            <div class="setting-control">
              <button class="btn btn-primary btn-sm" type="button" data-action="save-announcement">${icon(
                "check",
                14
              )}保存公告</button>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy">
              <strong>关闭公告</strong>
              <span>开启后公告将不在任何地方显示，仅站长可见编辑。</span>
            </div>
            <label class="switch">
              <input type="checkbox" id="announcementClosedToggle" ${item.closed ? "checked" : ""}><span class="switch-track"></span>
            </label>
          </div>`;
        $("#announcementClosedToggle", announcementBox).addEventListener("change", async (event) => {
          const closed = event.target.checked;
          event.target.disabled = true;
          try {
            await api.setSite({ announcementClosed: closed });
            onAnnouncementChange({
              text: closed ? "" : $("#announcementInput", announcementBox).value,
              author: state.user?.name || "站长",
              updatedAt: Date.now(),
            });
            toast(closed ? "公告已关闭" : "公告已开启");
            await loadAnnouncement();
          } catch (error) {
            toast(error.message || "操作失败", "error");
          } finally {
            event.target.disabled = false;
          }
        });
        $('[data-action="save-announcement"]', announcementBox).addEventListener("click", async (event) => {
          const text = $("#announcementInput", announcementBox).value;
          event.currentTarget.disabled = true;
          try {
            const result = await api.setAnnouncement({ text });
            onAnnouncementChange(result.announcement);
            toast("公告已保存");
            await loadAnnouncement();
          } catch (error) {
            toast(error.message || "保存失败", "error");
          } finally {
            event.currentTarget.disabled = false;
          }
        });
      } catch (error) {
        announcementBox.innerHTML = `<p class="hint">${escapeHtml(error.message || "读取公告失败")}</p>`;
      }
    }

    function renderUserManagerEntry() {
      const holder = $("#managedUsers", content);
      if (!holder) return;
      holder.innerHTML = `
        <button class="user-manager-entry" type="button" data-open-user-manager>
          <span class="user-manager-icon">${icon("user", 18)}</span>
          <span class="user-manager-copy">
            <strong>管理所有账号</strong>
            <span>查看、搜索并调整各账号的角色与权限。</span>
          </span>
          ${icon("chevron-right", 16)}
        </button>`;
      holder.querySelector("[data-open-user-manager]").addEventListener("click", openUserManager);
    }

    async function openUserManager() {
      const holder = $("#managedUsers", content);
      if (!holder) return;
      holder.innerHTML = `<div class="setting-row"><span class="hint">加载中…</span></div>`;
      try {
        const result = await api.listManagedUsers();
        const users = result.users || [];
        renderUserList(users, { showBack: true });
      } catch (error) {
        holder.innerHTML = `
          <button class="user-back" type="button" data-user-back>${icon("arrow-left", 14)}返回账号管理</button>
          <p class="hint">${escapeHtml(error.message || "读取账号失败")}</p>`;
        holder.querySelector("[data-user-back]").addEventListener("click", renderUserManagerEntry);
      }
    }

    function renderUserList(users, { showBack = false } = {}) {
      const holder = $("#managedUsers", content);
      if (!holder) return;
      if (!users.length) {
        holder.innerHTML = `
          ${showBack ? `<button class="user-back" type="button" data-user-back>${icon("arrow-left", 14)}返回账号管理</button>` : ""}
          <div class="setting-row"><span class="hint">暂无可管理的账号。</span></div>`;
        holder.querySelector("[data-user-back]")?.addEventListener("click", renderUserManagerEntry);
        return;
      }
      holder.innerHTML = `
        ${showBack ? `<button class="user-back" type="button" data-user-back>${icon("arrow-left", 14)}返回账号管理</button>` : ""}
        <div class="user-search">
          <span data-icon="search"></span>
          <input class="input" id="userSearchInput" type="search" placeholder="按名称或用户名搜索账号…" autocomplete="off" />
        </div>
        <div class="user-list" id="userList"></div>`;
      holder.querySelector("[data-user-back]")?.addEventListener("click", renderUserManagerEntry);
      const list = $("#userList", holder);
      const input = $("#userSearchInput", holder);

      const renderRows = () => {
        const q = (input?.value || "").trim().toLowerCase();
        const filtered = users.filter((item) => {
          if (!q) return true;
          const hay = `${item.name || ""} ${item.username || ""} ${item.email || ""}`.toLowerCase();
          return q.split(/\s+/).every((term) => hay.includes(term));
        });
        if (!filtered.length) {
          list.innerHTML = `<div class="hint" style="padding:10px 2px">没有匹配的账号。</div>`;
          return;
        }
        list.innerHTML = filtered
          .map(
            (item) => `
            <button class="user-row" type="button" data-user-id="${escapeHtml(item.id)}">
              <span class="avatar avatar-sm" style="${avatarStyle(item.name || item.username)}">${escapeHtml(
              initials(item.name || item.username)
            )}</span>
              <span class="user-row-copy">
                <span class="user-row-name">${escapeHtml(item.name || item.username)}</span>
                <span class="user-row-sub">@${escapeHtml(item.username)}${
                  state.user?.role === "owner" && item.email ? ` ${escapeHtml(item.email)}` : ""
                } ${item.noteCount} 篇笔记<span class="badge user-row-badge">${escapeHtml(
                  roleLabel(item.role)
                )}</span></span>
              </span>
              ${icon("chevron-right", 15)}
            </button>`
          )
          .join("");
      };
      renderRows();
      input?.addEventListener("input", renderRows);
      list.addEventListener("click", (event) => {
        const row = event.target.closest("[data-user-id]");
        if (row) renderUserDetail(row.dataset.userId, users);
      });
    }

    function renderUserDetail(userId, users) {
      const holder = $("#managedUsers", content);
      const item = users.find((entry) => entry.id === userId);
      if (!item) return renderUserList(users, { showBack: true });
      const options =
        state.user?.role === "owner"
          ? [
              ["admin", "管理员"],
              ["premium", "高级账号"],
              ["user", "普通账号"],
            ]
          : [
              ["premium", "高级账号"],
              ["user", "普通账号"],
            ];
      const canManage = canManageUserData();
      holder.innerHTML = `
        <button class="user-back" type="button" data-user-back>${icon("arrow-left", 14)}返回账号列表</button>
        <div class="user-detail">
          <span class="avatar avatar-lg" style="${avatarStyle(item.name || item.username)}">${escapeHtml(
        initials(item.name || item.username)
      )}</span>
          <div class="user-detail-info">
            <strong>${escapeHtml(item.name || item.username)}</strong>
            <span>@${escapeHtml(item.username)}${item.email ? ` ${escapeHtml(item.email)}` : ""}</span>
            <span class="user-detail-meta">
              <span>${item.noteCount} 篇笔记</span>
              <span class="badge">${escapeHtml(roleLabel(item.role))}</span>
            </span>
          </div>
        </div>
        <div class="setting-row">
          <div class="setting-copy">
            <strong>账号角色</strong>
          </div>
          ${selectHtml({
            className: "select",
            attrs: `data-role-select="${escapeHtml(item.id)}"`,
            ariaLabel: `设置 ${item.username} 的角色`,
            value: item.role,
            options,
          })}
        </div>
        ${
          canManage
            ? `<div class="setting-row">
                <div class="setting-copy"><strong>设置新密码</strong><span>设置后该账号原密码立即失效。</span></div>
                <button class="btn btn-ghost btn-sm" type="button" data-user-password="${escapeHtml(
                  item.id
                )}">${icon("lock", 14)}设置密码</button>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><strong>清除数据</strong><span>清空该账号的全部笔记与笔记本，账号保留。</span></div>
                <button class="btn btn-ghost btn-sm" type="button" data-user-clear="${escapeHtml(item.id)}">${icon(
                "eraser",
                14
              )}清除</button>
              </div>
              <div class="setting-row">
                <div class="setting-copy"><strong>删除账号</strong><span>删除该账号及其全部数据，不可恢复。</span></div>
                <button class="btn btn-danger-ghost btn-sm" type="button" data-user-delete="${escapeHtml(item.id)}">${icon(
                "trash",
                14
              )}删除</button>
              </div>`
            : ""
        }`;

      holder.querySelector('[data-user-back]').addEventListener("click", () => renderUserList(users, { showBack: true }));
      const select = holder.querySelector("[data-role-select]");
      select?.addEventListener("change", async (event) => {
        const el = event.target;
        el.disabled = true;
        try {
          await api.setUserRole(el.dataset.roleSelect, { role: el.value });
          toast("角色已更新");
          const fresh = (await api.listManagedUsers()).users || [];
          renderUserDetail(userId, fresh);
        } catch (error) {
          toast(error.message || "更新失败", "error");
          el.disabled = false;
        }
      });
      holder.querySelector("[data-user-password]")?.addEventListener("click", () => {
        runUserPassword(item);
      });
      holder.querySelector("[data-user-clear]")?.addEventListener("click", () => {
        runUserAction("clear", item);
      });
      holder.querySelector("[data-user-delete]")?.addEventListener("click", () => {
        runUserAction("delete", item);
      });
    }

    async function runUserPassword(item) {
      const password = await promptDialog({
        title: "设置新密码",
        label: `为「${item.name || item.username}」设置新密码`,
        placeholder: "输入新密码",
        confirmText: "设置密码",
        maxlength: 200,
        inputType: "password",
      });
      if (password === null) return;
      if (password.length < 8) {
        toast("新密码至少需要 8 位", "error");
        return;
      }
      try {
        await api.setUserPassword(item.id, { password });
        toast("密码已更新");
        const fresh = (await api.listManagedUsers()).users || [];
        renderUserDetail(item.id, fresh);
      } catch (error) {
        toast(error.message || "设置失败", "error");
      }
    }

    async function runUserAction(kind, item) {
      const isClear = kind === "clear";
      const ok = await confirmDialog({
        title: isClear ? "清除账号数据" : "删除账号",
        message: isClear
          ? `将清空「${item.name || item.username}」的全部笔记与笔记本，账号本身保留。此操作不可恢复。`
          : `将删除「${item.name || item.username}」及其全部笔记数据。此操作不可恢复，确定继续吗？`,
        confirmText: isClear ? "清除数据" : "删除账号",
        danger: true,
      });
      if (!ok) return;
      try {
        if (isClear) await api.clearManagedUser(item.id);
        else await api.deleteManagedUser(item.id);
        toast(isClear ? "数据已清除" : "账号已删除");
        const fresh = (await api.listManagedUsers()).users || [];
        renderUserList(fresh, { showBack: true });
      } catch (error) {
        toast(error.message || "操作失败", "error");
      }
    }

    async function bindSiteBox() {
      const holder = $("#siteBox", content);
      if (!holder) return;
      try {
        const result = await api.getSite();
        const site = result.site || { registrationClosed: false, serviceClosed: false };
        holder.innerHTML = `
          <div class="setting-row">
            <div class="setting-copy"><strong>管理员管理功能</strong><span>开启后管理员可为普通/高级账号设置新密码、清空数据和删除账号。</span></div>
            <label class="switch"><input type="checkbox" id="siteAdminManage" ${
              site.adminManageEnabled ? "checked" : ""
            } /><span class="switch-track"></span></label>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>关闭注册</strong><span>开启后新用户只能通过注册链接注册。</span></div>
            <label class="switch"><input type="checkbox" id="siteRegistration" ${
              site.registrationClosed ? "checked" : ""
            } /><span class="switch-track"></span></label>
          </div>
          <div class="invite-box" id="inviteBox" ${site.registrationClosed ? "" : "hidden"}></div>
          <div class="setting-row">
            <div class="setting-copy"><strong>关闭服务</strong><span>除站长外所有人无法登录使用，分享链接同时失效。</span></div>
            <label class="switch"><input type="checkbox" id="siteService" ${
              site.serviceClosed ? "checked" : ""
            } /><span class="switch-track"></span></label>
          </div>`;

        const inviteBox = $("#inviteBox", holder);

        const renderInvite = (data = {}) => {
          if (!inviteBox) return;
          const token = String(data.inviteToken || "");
          const expiresAt = Number(data.inviteExpiresAt) || 0;
          const active = Boolean(token) && (!expiresAt || Date.now() <= expiresAt);
          if (!active) {
            inviteBox.innerHTML = `
              <div class="invite-box-head">
                <div class="setting-copy"><strong>注册链接</strong></div>
              </div>
              <div class="invite-box-row">
                <button class="btn btn-primary btn-sm" type="button" data-invite-action="generate">生成注册链接</button>
              </div>`;
            return;
          }
          const link = new URL("register.html", location.href);
          link.searchParams.set("invite", token);
          inviteBox.innerHTML = `
            <div class="invite-box-head">
              <div class="setting-copy"><strong>注册链接</strong></div>
            </div>
            <div class="invite-box-row">
              <input class="input" id="inviteLink" readonly value="${escapeHtml(link.toString())}" aria-label="注册链接" />
              <button class="btn btn-secondary btn-sm" type="button" data-invite-action="copy">复制</button>
            </div>
            <div class="invite-box-foot">
              <button class="btn btn-ghost btn-sm" type="button" data-invite-action="regenerate">重新生成</button>
              <button class="btn btn-danger-ghost btn-sm" type="button" data-invite-action="revoke">撤销</button>
            </div>`;
        };

        renderInvite(site);

        if (inviteBox) {
          inviteBox.addEventListener("click", async (event) => {
            const button = event.target.closest("[data-invite-action]");
            if (!button) return;
            const action = button.dataset.inviteAction;
            if (action === "copy") {
              const value = $("#inviteLink", inviteBox)?.value || "";
              const ok = await copyText(value);
              toast(ok ? "注册链接已复制" : "复制失败，请手动选中复制", ok ? "success" : "error");
              return;
            }
            button.disabled = true;
            try {
              const saved = await api.setSite({
                inviteAction: action === "revoke" ? "revoke" : "generate",
              });
              const fresh = saved.site || {};
              state.site = { ...(state.site || {}), ...fresh };
              renderInvite(fresh);
              toast(action === "revoke" ? "注册链接已撤销" : "已生成注册链接");
            } catch (error) {
              toast(error.message || "操作失败", "error");
              button.disabled = false;
            }
          });
        }

        const saveSite = async (patch) => {
          try {
            const result = await api.setSite(patch);
            state.site = result.site || state.site;
            if (result.site.serviceClosed) {
              toast("服务已关闭，除站长外将无法使用", "info", 2400);
            } else {
              toast("站点设置已保存");
            }
          } catch (error) {
            toast(error.message || "保存失败", "error");
            await bindSiteBox();
          }
        };
        $("#siteRegistration", holder).addEventListener("change", async (event) => {
          await saveSite({ registrationClosed: event.target.checked });
          if (inviteBox) inviteBox.hidden = !event.target.checked;
        });
        $("#siteService", holder).addEventListener("change", (event) =>
          saveSite({ serviceClosed: event.target.checked })
        );
        $("#siteAdminManage", holder).addEventListener("change", (event) =>
          saveSite({ adminManageEnabled: event.target.checked })
        );
      } catch (error) {
        holder.innerHTML = `<p class="hint">${escapeHtml(error.message || "读取站点设置失败")}</p>`;
      }
    }

    await Promise.all([loadAnnouncement(), loadSiteFlags(), renderUserManagerEntry()]);
  }

  /* ------------------------------ Appearance ------------------------------ */

  function renderAppearance() {
    const themeState = getThemeState();
    const resolved = resolveTheme(themeState);
    const cards = allThemeCards();
    const activeTheme = themeState.mode === "system" ? "" : themeState.theme;
    const accent = themeState.accent || resolved.custom?.colors.accent || resolved.preset?.colors.accent || "#1f2328";

    content.innerHTML = `
      <div class="settings-pane">
        <div class="settings-pane-head">
          <h2>外观</h2>
          <p>选择主题或自定义配色，即时生效。</p>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">
            <span>预设与自定义主题</span>
            <span class="badge">${cards.length} 套</span>
          </div>
          <div class="theme-grid" id="themeGrid">
            ${cards.map((card) => themeCardHtml(card, activeTheme)).join("")}
          </div>
          <div class="setting-row" style="margin-top:10px;padding-bottom:0">
            <div class="setting-copy">
              <strong>创建自定义主题</strong>
              <span>选择背景、表面、文字与强调色，自动生成完整色板。</span>
            </div>
            <button class="btn btn-secondary btn-sm" type="button" data-action="new-theme">${icon(
              "plus",
              14
            )}新建主题</button>
          </div>
          <div id="customBuilder"></div>
          ${
            themeState.customThemes.length
              ? `<div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">
                  <div class="settings-group-title" style="margin-bottom:8px"><span>已保存的自定义主题</span></div>
                  <div class="stack" style="gap:6px">
                    ${themeState.customThemes
                      .map(
                        (theme) => `
                          <div class="row" style="justify-content:space-between;padding:7px 9px;border:1px solid var(--border);border-radius:8px;background:var(--bg-subtle)">
                            <span class="row" style="gap:8px">
                              <i class="theme-swatch" style="background:${theme.colors.accent}"></i>
                              <span style="font-size:12px;font-weight:600">${escapeHtml(theme.name)}</span>
                            </span>
                            <span class="row" style="gap:2px">
                              <button class="icon-btn" type="button" data-apply-custom="${theme.id}" data-tooltip="应用">${icon("check", 14)}</button>
                              <button class="icon-btn" type="button" data-delete-custom="${theme.id}" data-tooltip="删除">${icon("trash", 14)}</button>
                            </span>
                          </div>`
                      )
                      .join("")}
                  </div>
                </div>`
              : ""
          }
        </div>

        <div class="settings-group">
          <div class="settings-group-title">强调色</div>
          <div class="accent-row" id="accentRow">
            ${ACCENT_PRESETS.map(
              (color) =>
                `<button class="accent-swatch ${
                  accent.toLowerCase() === color.toLowerCase() ? "is-active" : ""
                }" type="button" data-accent="${color}" style="--swatch:${color}" aria-label="强调色 ${color}" title="${color}">${
                  accent.toLowerCase() === color.toLowerCase() ? icon("check", 12) : ""
                }</button>`
            ).join("")}
            <label class="accent-custom" title="自定义颜色">
              ${icon("palette", 13)}
              <custom-color id="accentPicker" value="${accent}" aria-label="自定义强调色"></custom-color>
            </label>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">排版与布局</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>正文字体</strong><span>仅影响笔记正文与预览，不改动界面字体。</span></div>
            <div class="setting-control">
              ${selectHtml({
                id: "fontFamily",
                className: "select",
                value: themeState.fontFamily || "sans",
                options: [
                  ["sans", "无衬线"],
                  ["serif", "衬线"],
                  ["mono", "等宽"],
                ],
              })}
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>正文字号</strong><span>让长文阅读更舒适。</span></div>
            <div class="setting-control">
              <div class="range-wrap">
                <input type="range" id="fontSize" min="13" max="22" step="1" value="${themeState.fontSize}" />
                <span class="range-value" id="fontSizeValue">${themeState.fontSize}px</span>
              </div>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>行高</strong><span>中文长文建议 1.7–1.9。</span></div>
            <div class="setting-control">
              <div class="range-wrap">
                <input type="range" id="lineHeight" min="1.4" max="2.2" step="0.02" value="${themeState.lineHeight}" />
                <span class="range-value" id="lineHeightValue">${themeState.lineHeight.toFixed(2)}</span>
              </div>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>内容宽度</strong><span>编辑区域的最大宽度。</span></div>
            <div class="setting-control">
              <div class="range-wrap">
                <input type="range" id="contentWidth" min="520" max="1100" step="20" value="${themeState.contentWidth}" />
                <span class="range-value" id="contentWidthValue">${themeState.contentWidth}px</span>
              </div>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>圆角</strong><span>界面元素的圆润程度。</span></div>
            <div class="setting-control">
              <div class="range-wrap">
                <input type="range" id="radius" min="0" max="20" step="1" value="${themeState.radius}" />
                <span class="range-value" id="radiusValue">${themeState.radius}px</span>
              </div>
            </div>
          </div>
        </div>

        <div class="theme-live-preview">
          <div class="theme-live-preview-label"><span>实时预览</span><span>${escapeHtml(
            resolved.custom ? resolved.custom.name : resolved.preset?.name || "纯白"
          )}</span></div>
          <div class="preview-window">
            <div class="preview-window-top"><i></i><i></i><i></i><span>今日笔记</span></div>
            <h4>把想法，安静地写下来</h4>
            <p>正文排版预览。</p>
            <div class="preview-actions">
              <span class="preview-btn">新建笔记</span>
              <span class="preview-btn ghost">分享</span>
            </div>
          </div>
        </div>

        <div class="row" style="justify-content:flex-end;margin-top:16px">
          <button class="btn btn-ghost btn-sm" type="button" data-action="reset-theme">${icon(
            "rotate-ccw",
            14
          )}恢复默认外观</button>
        </div>
      </div>
    `;

    bindAppearance();
  }

  function themeCardHtml(card, activeTheme) {
    const c = card.colors;
    const isActive = activeTheme === card.id;
    return `
      <button class="theme-card ${isActive ? "is-active" : ""}" type="button" data-theme-pick="${card.id}">
        <span class="theme-card-check">${icon("check", 10)}</span>
        <span class="theme-card-preview" style="background:${c.bg};border-color:${c.border}">
          <span class="theme-mini-bar"><i style="background:${c.text}"></i><i style="background:${c.text}"></i><i style="background:${c.text}"></i></span>
          <span class="theme-mini-line w85" style="background:${c.text}"></span>
          <span class="theme-mini-line w60" style="background:${c.text}"></span>
          <span class="theme-mini-accent" style="background:${c.accent}"></span>
        </span>
        <span class="theme-card-name">
          <span>${escapeHtml(card.name)}</span>
          ${card.tag ? `<span class="badge">${escapeHtml(card.tag)}</span>` : ""}
        </span>
      </button>
    `;
  }

  function bindAppearance() {
    $("#themeGrid", content).addEventListener("click", (event) => {
      const card = event.target.closest("[data-theme-pick]");
      if (!card) return;
      const id = card.dataset.themePick;
      if (id.startsWith("custom:")) setTheme(id);
      else {
        setTheme(id);
        applyTheme({ accent: null });
      }
      syncAppearanceSelection();
    });

    $('[data-action="new-theme"]', content).addEventListener("click", () => {
      const current = resolveTheme();
      const colors = current.custom?.colors || current.preset.colors;
      customDraft = {
        name: "我的主题",
        bg: colors.bg,
        surface: colors.surface,
        text: colors.text,
        accent: colors.accent,
      };
      renderCustomBuilder();
    });

    content.addEventListener("click", handleCustomActions);

    $("#accentRow", content).addEventListener("click", (event) => {
      const swatch = event.target.closest("[data-accent]");
      if (swatch) {
        setAccent(swatch.dataset.accent);
        syncAppearanceSelection();
      }
    });

    $("#accentPicker", content)?.addEventListener("input", (event) => {
      applyTheme({ accent: event.target.value });
    });
    $("#accentPicker", content)?.addEventListener("change", () => syncAppearanceSelection());

    $("#fontFamily", content).addEventListener("change", (event) => {
      applyTheme({ fontFamily: event.target.value });
    });

    const bindRange = (id, key, format, rerender = false) => {
      const input = $(`#${id}`, content);
      const value = $(`#${id}Value`, content);
      if (!input) return;
      input.addEventListener("input", () => {
        const next = Number(input.value);
        if (value) value.textContent = format(next);
        applyTheme({ [key]: next });
      });
      if (rerender) input.addEventListener("change", () => renderAppearance());
    };
    bindRange("fontSize", "fontSize", (v) => `${v}px`);
    bindRange("lineHeight", "lineHeight", (v) => v.toFixed(2));
    bindRange("contentWidth", "contentWidth", (v) => `${v}px`);
    bindRange("radius", "radius", (v) => `${v}px`);

    $('[data-action="reset-theme"]', content).addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "恢复默认外观",
        message: "将恢复纯白主题、默认字号与布局。已保存的自定义主题不会被删除。",
        confirmText: "恢复默认",
      });
      if (!ok) return;
      resetTheme();
      toast("已恢复默认外观");
      renderAppearance();
    });
  }

  function syncAppearanceSelection() {
    const themeState = getThemeState();
    const resolved = resolveTheme(themeState);
    const activeTheme = themeState.mode === "system" ? "" : themeState.theme;
    const accent = String(
      themeState.accent || resolved.custom?.colors.accent || resolved.preset?.colors.accent || "#1f2328"
    ).toLowerCase();

    $$("[data-theme-pick]", content).forEach((card) => {
      card.classList.toggle("is-active", card.dataset.themePick === activeTheme);
    });

    $$("[data-accent]", content).forEach((swatch) => {
      const isActive = swatch.dataset.accent.toLowerCase() === accent;
      swatch.classList.toggle("is-active", isActive);
      const hasCheck = Boolean(swatch.querySelector("svg"));
      if (isActive && !hasCheck) swatch.innerHTML = icon("check", 12);
      else if (!isActive && hasCheck) swatch.innerHTML = "";
    });

    const picker = $("#accentPicker", content);
    if (picker && typeof picker.setValue === "function" && picker.dataset.value?.toLowerCase() !== accent) {
      picker.setValue(accent, false);
    }

    const label = $(".theme-live-preview-label span:last-child", content);
    if (label) label.textContent = resolved.custom ? resolved.custom.name : resolved.preset?.name || "纯白";
  }

  function handleCustomActions(event) {
    const applyButton = event.target.closest("[data-apply-custom]");
    if (applyButton) {
      setTheme(`custom:${applyButton.dataset.applyCustom}`);
      syncAppearanceSelection();
      return;
    }
    const deleteButton = event.target.closest("[data-delete-custom]");
    if (deleteButton) {
      removeCustomTheme(deleteButton.dataset.deleteCustom);
      toast("自定义主题已删除");
      renderAppearance();
      return;
    }
    if (event.target.closest('[data-action="save-theme"]')) {
      saveCustomTheme();
      return;
    }
    if (event.target.closest('[data-action="cancel-theme"]')) {
      customDraft = null;
      $("#customBuilder", content).innerHTML = "";
      return;
    }
  }

  function renderCustomBuilder() {
    if (!customDraft) return;
    const holder = $("#customBuilder", content);
    holder.innerHTML = `
      <div class="custom-theme-box" style="margin-top:13px">
        <div class="custom-theme-colors">
          ${colorField("背景色", "bg", customDraft.bg)}
          ${colorField("表面色", "surface", customDraft.surface)}
          ${colorField("文字色", "text", customDraft.text)}
          ${colorField("强调色", "accent", customDraft.accent)}
        </div>
        <div class="custom-theme-actions">
          <input class="input" id="customThemeName" maxlength="24" value="${escapeHtml(customDraft.name)}" placeholder="主题名称" />
          <button class="btn btn-primary btn-sm" type="button" data-action="save-theme">${icon(
            "save",
            14
          )}保存并应用</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="cancel-theme">取消</button>
        </div>
      </div>
    `;

    holder.querySelectorAll("[data-color]").forEach((input) => {
      input.addEventListener("input", () => {
        customDraft[input.dataset.color] = input.value;
        const code = holder.querySelector(`[data-color-code="${input.dataset.color}"]`);
        if (code) code.textContent = input.value.toUpperCase();
      });
    });
    $("#customThemeName", holder).addEventListener("input", (event) => {
      customDraft.name = event.target.value;
    });
  }

  function colorField(label, key, value) {
    return `
      <label class="color-field">
        <span>${label}</span>
        <span class="color-input-wrap">
          <custom-color data-color="${key}" value="${value}" aria-label="${label}"></custom-color>
          <code data-color-code="${key}">${String(value).toUpperCase()}</code>
        </span>
      </label>
    `;
  }

  function saveCustomTheme() {
    if (!customDraft) return;
    if (!customDraft.name.trim()) {
      toast("请给主题起个名字", "error");
      return;
    }
    const theme = addCustomTheme(customDraft);
    customDraft = null;
    toast(`已应用「${theme.name}」`);
    renderAppearance();
  }

  /* ------------------------------ Editor ------------------------------ */

  async function renderEditor() {
    let settings;
    try {
      settings = (await api.getSettings()).settings;
    } catch (error) {
      toast(error.message || "读取设置失败", "error");
      settings = {};
    }
    content.innerHTML = `
      <div class="settings-pane">
        <div class="settings-pane-head">
          <h2>编辑器</h2>
          <p>编辑模式与输入体验。</p>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">默认编辑模式</div>
          <div class="setting-row" style="padding-top:2px">
            <div class="setting-copy">
              <strong>打开笔记时使用</strong>
              <span>纯文字只显示文字本身，Markdown 显示渲染结果。</span>
            </div>
            <div class="setting-control">
              <div class="segmented" id="defaultModeSegment">
                <button type="button" data-default-mode="plain" class="${
                  settings.defaultEditorMode !== "markdown" ? "is-active" : ""
                }">${icon("file-text", 14)}纯文字</button>
                <button type="button" data-default-mode="markdown" class="${
                  settings.defaultEditorMode === "markdown" ? "is-active" : ""
                }">${icon("sparkles", 14)}Markdown</button>
              </div>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>默认排序</strong><span>笔记列表的默认排序方式。</span></div>
            <div class="setting-control">
              ${selectHtml({
                id: "defaultSort",
                className: "select",
                value: settings.sort || "updated",
                options: [
                  ["updated", "最近更新"],
                  ["created", "创建时间"],
                  ["title", "标题"],
                ],
              })}
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>日期显示</strong><span>笔记列表与详情中的日期显示方式。</span></div>
            <div class="setting-control">
              ${selectHtml({
                id: "dateFormat",
                className: "select",
                value: settings.dateFormat || "relative",
                options: [
                  ["relative", "相对时间"],
                  ["absolute", "绝对日期"],
                ],
              })}
            </div>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">编辑体验</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>自动保存</strong><span>停止输入后自动保存。</span></div>
            <div class="setting-control">
              <label class="switch"><input type="checkbox" id="autosave" ${
                settings.autosave === true ? "checked" : ""
              } /><span class="switch-track"></span></label>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>自动保存间隔</strong><span>5–60 秒，整数。</span></div>
            <div class="setting-control">
              <input class="input" id="autosaveDelay" type="number" min="5" max="60" step="1" style="width:88px" value="${Math.min(
                60,
                Math.max(5, Math.round(Number(settings.autosaveDelay) || 5))
              )}" />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>拼写检查</strong><span>在富文本编辑器中启用浏览器拼写检查。</span></div>
            <div class="setting-control">
              <label class="switch"><input type="checkbox" id="spellcheck" ${
                settings.spellcheck ? "checked" : ""
              } /><span class="switch-track"></span></label>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>显示字数统计</strong><span>在状态栏显示字数与阅读时间。</span></div>
            <div class="setting-control">
              <label class="switch"><input type="checkbox" id="showWordCount" ${
                settings.showWordCount !== false ? "checked" : ""
              } /><span class="switch-track"></span></label>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>删除前确认</strong><span>删除笔记时弹出确认提示，避免误操作。</span></div>
            <div class="setting-control">
              <label class="switch"><input type="checkbox" id="confirmDelete" ${
                settings.confirmDelete !== false ? "checked" : ""
              } /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

      </div>
    `;

    const save = async (patch) => {
      try {
        const result = await api.saveSettings(patch);
        onSettingsChange(result.settings);
        window.dispatchEvent(new CustomEvent("dianwo:settingschange", { detail: result.settings }));
      } catch (error) {
        toast(error.message || "保存设置失败", "error");
      }
    };

    $("#defaultModeSegment", content).addEventListener("click", async (event) => {
      const button = event.target.closest("[data-default-mode]");
      if (!button) return;
      $$("[data-default-mode]", content).forEach((item) =>
        item.classList.toggle("is-active", item === button)
      );
      await save({ defaultEditorMode: button.dataset.defaultMode });
      toast("默认编辑模式已更新");
    });

    $("#defaultSort", content).addEventListener("change", async (event) => {
      await save({ sort: event.target.value });
      toast("默认排序已更新");
    });

    $("#dateFormat", content).addEventListener("change", async (event) => {
      await save({ dateFormat: event.target.value });
      toast("日期显示已更新");
    });

    $("#autosaveDelay", content).addEventListener("change", async (event) => {
      const input = event.target;
      const value = Math.min(60, Math.max(5, Math.round(Number(input.value) || 5)));
      input.value = String(value);
      await save({ autosaveDelay: value });
      toast("自动保存间隔已更新");
    });

    const bindSwitch = (id, key) => {
      const input = $(`#${id}`, content);
      input.addEventListener("change", () => save({ [key]: input.checked }));
    };
    bindSwitch("autosave", "autosave");
    bindSwitch("spellcheck", "spellcheck");
    bindSwitch("showWordCount", "showWordCount");
    bindSwitch("confirmDelete", "confirmDelete");
  }

  /* ------------------------------ Data ------------------------------ */

  async function renderData() {
    let settingsCache = {};
    try {
      settingsCache = (await api.getSettings()).settings || {};
    } catch {
      settingsCache = {};
    }
    content.innerHTML = `
      <div class="settings-pane">
        <div class="settings-pane-head">
          <h2>数据与存储</h2>
          <p>备份与清理数据。</p>
        </div>
        <div id="dataStats">
          <div class="data-stat">
            <div class="data-stat-item"><strong>—</strong><span>笔记</span></div>
            <div class="data-stat-item"><strong>—</strong><span>字数</span></div>
            <div class="data-stat-item"><strong>—</strong><span>占用空间</span></div>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">显示</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>显示存储用量</strong><span>在左下角显示占用空间。</span></div>
            <div class="setting-control">
              <label class="switch"><input type="checkbox" id="showStorage" ${
                settingsCache?.showStorage === true ? "checked" : ""
              } /><span class="switch-track"></span></label>
            </div>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">用户数据</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>导出用户数据</strong><span>导出为单个 JSON 文件，包含用户数据与设置。</span></div>
            <div class="setting-control">
              <button class="btn btn-secondary btn-sm" type="button" data-action="export-user">${icon(
                "download",
                14
              )}导出</button>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>导入用户数据</strong><span>只新增笔记与笔记本，不覆盖现有数据。</span></div>
            <div class="setting-control">
              <button class="btn btn-secondary btn-sm" type="button" data-action="import-user">${icon(
                "upload",
                14
              )}导入</button>
            </div>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title">数据</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>导出数据</strong><span>导出为名称日期文件夹的压缩包，包含全部 Markdown 笔记与元数据。</span></div>
            <div class="setting-control">
              <button class="btn btn-secondary btn-sm" type="button" data-action="export-data">${icon(
                "download",
                14
              )}导出</button>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-copy"><strong>导入数据</strong><span>从压缩包导入，只新增，不覆盖现有数据。</span></div>
            <div class="setting-control">
              <button class="btn btn-secondary btn-sm" type="button" data-action="import-data">${icon(
                "upload",
                14
              )}导入</button>
            </div>
          </div>
        </div>

        <div class="settings-group">
          <div class="settings-group-title" style="color:var(--danger)">危险操作</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>清空当前账号数据</strong><span>删除此账号的所有笔记与笔记本，操作不可撤销。</span></div>
            <div class="setting-control">
              <button class="btn btn-danger-ghost btn-sm" type="button" data-action="clear-data">${icon(
                "trash",
                14
              )}清空数据</button>
            </div>
          </div>
        </div>
      </div>
    `;

    bindData();
    await refreshStats();
  }

  async function refreshStats() {
    try {
      stats = (await api.stats()).stats;
    } catch {
      stats = null;
    }
    const holder = $("#dataStats", content);
    if (!holder) return;
    holder.innerHTML = `
      <div class="data-stat">
        <div class="data-stat-item"><strong>${formatNumber(stats?.notes ?? 0)}</strong><span>笔记</span></div>
        <div class="data-stat-item"><strong>${formatNumber(stats?.words ?? 0)}</strong><span>字</span></div>
        <div class="data-stat-item"><strong>${stats ? byteSize(stats.storage || 0) : "—"}</strong><span>占用空间</span></div>
      </div>
    `;
  }

  function bindData() {
    const finishImport = async (result) => {
      toast(`已导入 ${result.notes} 条笔记、${result.notebooks} 个笔记本`);
      await refreshStats();
      onDataChange();
    };

    $("#showStorage", content)?.addEventListener("change", async (event) => {
      try {
        await api.saveSettings({ showStorage: event.target.checked });
        window.dispatchEvent(
          new CustomEvent("dianwo:settingschange", {
            detail: { showStorage: event.target.checked },
          })
        );
      } catch (error) {
        toast(error.message || "保存设置失败", "error");
      }
    });

    $('[data-action="export-user"]', content).addEventListener("click", async () => {
      try {
        const data = await api.exportData();
        const stamp = new Date().toISOString().slice(0, 10);
        downloadFile(`dianwo-user-${stamp}.json`, JSON.stringify(data, null, 2), "application/json");
        toast("用户数据已导出");
      } catch (error) {
        toast(error.message || "导出失败", "error");
      }
    });

    $('[data-action="import-user"]', content).addEventListener("click", async () => {
      const file = await pickFile({ accept: ".json,application/json" });
      if (!file) return;
      try {
        const payload = JSON.parse(await readFileText(file));
        await finishImport(await api.importData(payload));
      } catch (error) {
        toast(error.message || "导入失败，请检查文件格式", "error");
      }
    });

    $('[data-action="export-data"]', content).addEventListener("click", async () => {
      try {
        const data = await api.exportData();
        const notes = (data.notes || []).filter((note) => !note.deleted);
        const name = String(state.user?.name || state.user?.username || "点我").replace(/[\\/:*?"<>|]/g, "_");
        const stamp = new Date().toISOString().slice(0, 10);
        const folder = `${name}-${stamp}`;
        const used = new Set();
        const files = [];
        const metaNotes = notes.map((note, index) => {
          const title = String(note.title || "").trim() || "无标题笔记";
          const base = title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || `笔记-${index + 1}`;
          let file = `${base}.md`;
          if (used.has(file)) file = `${base}-${index + 1}.md`;
          used.add(file);
          files.push({ name: `${folder}/${file}`, content: `# ${title}\n\n${htmlToMarkdown(note.content || "")}\n` });
          return {
            title,
            file,
            tags: note.tags || [],
            starred: Boolean(note.starred),
            pinned: Boolean(note.pinned),
            archived: Boolean(note.archived),
            locked: Boolean(note.locked),
            notebookId: note.notebookId || null,
            createdAt: note.createdAt,
            updatedAt: note.updatedAt,
          };
        });
        const metadata = {
          app: "点我",
          version: 2,
          exportedAt: new Date().toISOString(),
          name: state.user?.name || "",
          notebooks: data.notebooks || [],
          notes: metaNotes,
        };
        files.push({ name: `${folder}/metadata.json`, content: JSON.stringify(metadata, null, 2) });
        downloadFile(`${folder}.zip`, createZip(files), "application/zip");
        toast("数据已导出");
      } catch (error) {
        toast(error.message || "导出失败", "error");
      }
    });

    $('[data-action="import-data"]', content).addEventListener("click", async () => {
      const file = await pickFile({ accept: ".zip,application/zip" });
      if (!file) return;
      try {
        const files = await readZip(file);
        const metaFile = files.find((item) => item.name.toLowerCase().endsWith("metadata.json"));
        if (!metaFile) throw new Error("压缩包中缺少 metadata.json");
        const metadata = JSON.parse(metaFile.text);
        if (!Array.isArray(metadata.notes)) throw new Error("元数据格式不正确");
        const prefix = metaFile.name.includes("/")
          ? metaFile.name.slice(0, metaFile.name.lastIndexOf("/") + 1)
          : "";
        const contents = new Map(
          files
            .filter((item) => item.name.startsWith(prefix))
            .map((item) => [item.name.slice(prefix.length), item.text])
        );
        const notes = metadata.notes.map((item) => {
          const markdown = contents.get(item.file) || "";
          return {
            ...item,
            title: item.title || "导入的笔记",
            content: markdown.replace(/^#[^\n]*\n?/, "").trimStart(),
          };
        });
        await finishImport(await api.importData({ notes, notebooks: metadata.notebooks || [] }));
      } catch (error) {
        toast(error.message || "导入失败，请检查文件格式", "error");
      }
    });

    $('[data-action="clear-data"]', content).addEventListener("click", async (event) => {
      const trigger = event.currentTarget;
      if (trigger?.disabled) return;
      const ok = await confirmDialog({
        title: "清空所有数据",
        message: "这会删除当前账号的全部笔记和笔记本，且无法撤销。",
        confirmText: "确认清空",
        danger: true,
      });
      if (!ok) return;
      if (trigger) trigger.disabled = true;
      try {
        await api.clearData();
        toast("数据已清空");
        await refreshStats();
        onDataChange();
      } catch (error) {
        toast(error.message || "清空失败", "error");
      } finally {
        if (trigger) trigger.disabled = false;
      }
    });
  }

  /* ------------------------------ About ------------------------------ */

  function renderAbout() {
    content.innerHTML = `
      <div class="settings-pane settings-pane-about">
        <div class="settings-pane-head">
          <h2>关于 点我</h2>
          <p>极简、高效的在线记事本。</p>
        </div>
          <div class="settings-group" style="margin-top:13px">
            <div class="settings-group-title">开源</div>
            <div class="setting-row">
              <div class="setting-copy"><strong>GitHub</strong><span>项目源码与更新记录。</span></div>
              <a class="btn btn-ghost btn-sm" href="https://github.com/sun-ldigv3/dianwo" target="_blank" rel="noopener noreferrer">${icon(
                "external-link",
                14
              )}查看仓库</a>
            </div>
          </div>
          <div class="settings-group" style="margin-top:13px">
          <div class="settings-group-title">当前环境</div>
          <div class="setting-row">
            <div class="setting-copy"><strong>数据模式</strong><span>${
              isLocalMode() ? "本地模式" : "Cloudflare D1"
            }</span></div>
            <span class="badge ${isLocalMode() ? "badge-warning" : "badge-success"}">${
              isLocalMode() ? "Local" : "Live"
            }</span>
          </div>
        </div>
        <p class="settings-foot">© ${new Date().getFullYear()} 点我</p>
      </div>
    `;
  }

  render(active);
  return modal;
}