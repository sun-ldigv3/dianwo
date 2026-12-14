import { CONFIG } from "./config.js";
import {
  announcement as announcementStore,
  ensureLocalUser,
  ensureSeed,
  notebooks as notebookStore,
  notes as noteStore,
  session,
  settings as settingsStore,
  siteConfig,
  simpleHash,
  storageUsage,
  users as userStore,
  exportUserData,
  importUserData,
  clearUserData,
} from "./store.js";
import { isValidEmail, sleep, uid } from "./utils.js";

const TOKEN_KEY = "dianwo.token.v1";

export class ApiError extends Error {
  constructor(message, status = 400, code = "") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/* ------------------------------ Demo adapter ------------------------------ */

let seeded = false;

function ensureDemo() {
  if (!seeded) {
    ensureSeed();
    seeded = true;
  }
}

function requireUser() {
  ensureDemo();
  const user = session.user();
  if (!user) throw new ApiError("登录已失效，请重新登录", 401, "unauthorized");
  return user;
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email || "",
    name: user.name || user.username,
    role: user.role || "user",
    noteLimit: Number(user.noteLimit) || 0,
    plan: user.plan || user.role || "free",
    createdAt: user.createdAt,
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function shareDisplay(share) {
  return {
    title: share?.showTitle !== false,
    author: share?.showAuthor !== false,
    date: share?.showDate !== false,
    views: share?.showViews !== false,
  };
}

const UNLIMITED_ROLES = ["owner", "admin", "premium", "local"];

function canManageUsers(user) {
  return user.role === "owner" || (user.role === "admin" && Boolean(siteConfig.get().adminManageEnabled));
}

function noteLimit(user) {
  return UNLIMITED_ROLES.includes(user.role) ? Infinity : Number(user.noteLimit) || 8;
}

function enforceNoteLimit(user, extra = 1) {
  if (noteLimit(user) === Infinity) return;
  const used = noteStore.forUser(user.id).filter((note) => !note.deleted).length;
  if (used + extra > noteLimit(user)) {
    throw new ApiError(
      `普通账号最多保存 ${noteLimit(user)} 篇笔记，回收站中的笔记不计数。`,
      403,
      "note_limit"
    );
  }
}

function inviteMatches(site, invite) {
  const given = String(invite || "").trim();
  if (!given || !site.inviteToken) return false;
  if (site.inviteExpiresAt && Date.now() > Number(site.inviteExpiresAt)) return false;
  return given === site.inviteToken;
}

const mock = {
  async register({ username, email = "", password, name = "", remember = false, invite = "" }) {
    ensureDemo();
    await sleep(260);
    const site = siteConfig.get();
    if (site.serviceClosed) throw new ApiError("服务已关闭，暂时无法注册。", 403, "service_closed");
    if (site.registrationClosed && !inviteMatches(site, invite)) {
      throw new ApiError("注册已关闭", 403, "registration_closed");
    }
    const cleanUsername = String(username || "").trim();
    const cleanEmail = String(email || "").trim().toLowerCase();

    if (cleanUsername.length < 3 || cleanUsername.length > 20) {
      throw new ApiError("用户名长度需要在 3–20 个字符之间");
    }
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5-]+$/.test(cleanUsername)) {
      throw new ApiError("用户名只能包含字母、数字、下划线、短横线或中文");
    }
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      throw new ApiError("邮箱格式不正确");
    }
    if (String(password || "").length < 8) {
      throw new ApiError("密码至少需要 8 个字符");
    }
    if (userStore.findByLogin(cleanUsername)) {
      throw new ApiError("用户名已被占用");
    }
    if (cleanEmail && userStore.findByLogin(cleanEmail)) {
      throw new ApiError("邮箱已被注册");
    }

    const user = userStore.create({
      username: cleanUsername,
      email: cleanEmail,
      passwordHash: simpleHash(password),
      name: name.trim() || cleanUsername,
    });
    if (inviteMatches(site, invite)) {
      siteConfig.set({ inviteToken: "", inviteExpiresAt: 0 });
    }
    if (!userStore.all().some((item) => item.role === "owner")) {
      userStore.update(user.id, { role: "owner", noteLimit: 0 });
    }
    session.set(user.id, { persistent: remember });
    return { user: publicUser(user), token: session.get().token };
  },

  async login({ login, password, remember = false }) {
    ensureDemo();
    await sleep(220);
    const user = userStore.findByLogin(login);
    if (!user) throw new ApiError("用户名或密码不正确");
    if (user.passwordHash !== simpleHash(password)) {
      throw new ApiError("用户名或密码不正确");
    }
    if (user.role !== "owner" && siteConfig.get().serviceClosed) {
      throw new ApiError("服务已关闭，仅站长可以登录使用。", 403, "service_closed");
    }
    session.set(user.id, { persistent: remember });
    return { user: publicUser(user), token: session.get().token };
  },

  async logout() {
    session.clear();
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignore */
    }
    return { ok: true };
  },

  async me() {
    ensureDemo();
    const user = session.user();
    return { user: publicUser(user) };
  },

  async updateProfile({ name, email }) {
    const user = requireUser();
    const patch = {};
    if (typeof name === "string") {
      if (name.trim().length < 1 || name.trim().length > 40) {
        throw new ApiError("昵称长度需要在 1–40 个字符之间");
      }
      patch.name = name.trim();
    }
    if (typeof email === "string") {
      const clean = email.trim().toLowerCase();
      if (clean && !isValidEmail(clean)) throw new ApiError("邮箱格式不正确");
      if (clean) {
        const existing = userStore.findByLogin(clean);
        if (existing && existing.id !== user.id) throw new ApiError("邮箱已被其他账号使用");
      }
      patch.email = clean;
    }
    const updated = userStore.update(user.id, patch);
    return { user: publicUser(updated) };
  },

  async changePassword({ oldPassword, newPassword }) {
    const user = requireUser();
    if (user.passwordHash !== simpleHash(oldPassword)) {
      throw new ApiError("当前密码不正确");
    }
    if (String(newPassword || "").length < 8) {
      throw new ApiError("新密码至少需要 8 个字符");
    }
    if (oldPassword === newPassword) {
      throw new ApiError("新密码不能与当前密码相同");
    }
    userStore.update(user.id, { passwordHash: simpleHash(newPassword) });
    return { ok: true };
  },

  async deleteAccount({ password }) {
    const user = requireUser();
    if (user.role === "owner") {
      throw new ApiError("站长账号无法自助删除，请先移交站长身份。", 403, "owner_protected");
    }
    if (user.passwordHash !== simpleHash(password)) {
      throw new ApiError("密码不正确，无法删除账号", 403, "invalid_password");
    }
    noteStore.save(noteStore.all().filter((note) => note.userId !== user.id));
    notebookStore.save(notebookStore.all().filter((item) => item.userId !== user.id));
    userStore.save(userStore.all().filter((item) => item.id !== user.id));
    session.clear();
    return { ok: true };
  },

  async listNotes() {
    const user = requireUser();
    await sleep(60);
    return { notes: clone(noteStore.forUser(user.id)) };
  },

  async createNote(data = {}) {
    const user = requireUser();
    await sleep(80);
    enforceNoteLimit(user);
    const note = noteStore.create(user.id, {
      notebookId: data.notebookId || null,
      title: data.title || "",
      content: data.content || "",
      tags: [],
    });
    return { note: clone(note) };
  },

  async updateNote(id, patch = {}) {
    const user = requireUser();
    const note = noteStore.find(user.id, id);
    if (!note) throw new ApiError("笔记不存在", 404);
    const allowed = {};
    for (const key of [
      "title", "content", "notebookId", "tags", "starred", "pinned", "archived", "locked",
    ]) {
      if (key in patch) allowed[key] = patch[key];
    }
    const updated = noteStore.update(user.id, id, allowed);
    return { note: clone(updated) };
  },

  async trashNote(id) {
    const user = requireUser();
    const note = noteStore.trash(user.id, id);
    if (!note) throw new ApiError("笔记不存在", 404);
    return { note: clone(note) };
  },

  async restoreNote(id) {
    const user = requireUser();
    enforceNoteLimit(user);
    const note = noteStore.restore(user.id, id);
    if (!note) throw new ApiError("笔记不存在", 404);
    return { note: clone(note) };
  },

  async deleteNote(id) {
    const user = requireUser();
    noteStore.remove(user.id, id);
    return { ok: true };
  },

  async emptyTrash() {
    const user = requireUser();
    const list = noteStore.forUser(user.id).filter((note) => note.deleted);
    for (const note of list) noteStore.remove(user.id, note.id);
    return { deleted: list.length };
  },

  async listNotebooks() {
    const user = requireUser();
    return { notebooks: clone(notebookStore.forUser(user.id)) };
  },

  async createNotebook(data = {}) {
    const user = requireUser();
    const notebook = notebookStore.create(user.id, {
      name: data.name || "新笔记本",
      color: data.color || "#346ddb",
    });
    return { notebook: clone(notebook) };
  },

  async updateNotebook(id, patch = {}) {
    const user = requireUser();
    const notebook = notebookStore.update(user.id, id, {
      name: patch.name,
      color: patch.color,
    });
    if (!notebook) throw new ApiError("笔记本不存在", 404);
    return { notebook: clone(notebook) };
  },

  async deleteNotebook(id) {
    const user = requireUser();
    notebookStore.remove(user.id, id);
    return { ok: true };
  },

  async getSettings() {
    const user = requireUser();
    return { settings: settingsStore.forUser(user.id) };
  },

  async saveSettings(patch = {}) {
    const user = requireUser();
    return { settings: settingsStore.save(user.id, patch) };
  },

  async getAnnouncement() {
    const item = announcementStore.get();
    const closed = Boolean(siteConfig.get().announcementClosed);
    return {
      announcement: {
        ...item,
        text: closed ? "" : item.text,
        closed,
      },
    };
  },

  async setAnnouncement({ text }) {
    const user = requireUser();
    if (user.role !== "owner") throw new ApiError("只有站长可以修改公告", 403, "forbidden");
    return { announcement: announcementStore.set(text, user.name || "站长") };
  },

  async listManagedUsers() {
    const user = requireUser();
    if (!["owner", "admin"].includes(user.role)) {
      throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    }
    const list = userStore
      .all()
      .filter((item) =>
        user.role === "owner" ? item.role !== "owner" : ["user", "premium"].includes(item.role)
      )
      .map((item) => ({
        id: item.id,
        username: item.username,
        email: item.email || "",
        name: item.name || item.username,
        role: item.role || "user",
        noteLimit: UNLIMITED_ROLES.includes(item.role) ? 0 : Number(item.noteLimit) || 8,
        noteCount: noteStore.forUser(item.id).filter((note) => !note.deleted).length,
        createdAt: item.createdAt,
      }));
    return { users: list };
  },

  async setUserRole(id, { role }) {
    const user = requireUser();
    if (!["owner", "admin"].includes(user.role)) {
      throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    }
    const target = userStore.findById(id);
    if (!target) throw new ApiError("用户不存在", 404, "not_found");
    if (target.role === "owner" || id === user.id) {
      throw new ApiError("不能修改站长或自己的角色", 403, "forbidden");
    }
    if (user.role === "admin" && target.role === "admin") {
      throw new ApiError("管理员不能管理其他管理员", 403, "forbidden");
    }
    const allowed = user.role === "owner" ? ["admin", "premium", "user"] : ["premium", "user"];
    if (!allowed.includes(role)) throw new ApiError("无法设置该角色", 403, "forbidden");
    const updated = userStore.update(id, { role, noteLimit: role === "user" ? 8 : 0 });
    return { user: publicUser(updated) };
  },

  async setUserPassword(id, { password }) {
    const user = requireUser();
    if (!["owner", "admin"].includes(user.role)) {
      throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    }
    if (!canManageUsers(user)) {
      throw new ApiError("站长尚未开启管理员管理功能", 403, "admin_manage_disabled");
    }
    const target = userStore.findById(id);
    if (!target) throw new ApiError("用户不存在", 404, "not_found");
    if (target.role === "owner" || id === user.id) {
      throw new ApiError("不能管理站长或自己的账号", 403, "forbidden");
    }
    if (user.role === "admin" && target.role === "admin") {
      throw new ApiError("管理员不能管理其他管理员", 403, "forbidden");
    }
    const value = String(password || "");
    if (value.length < 8) throw new ApiError("新密码至少需要 8 个字符");
    if (value.length > 200) throw new ApiError("新密码不能超过 200 个字符");
    userStore.update(id, { passwordHash: simpleHash(value) });
    return { ok: true };
  },

  async getSite() {
    const user = requireUser();
    if (!["owner", "admin"].includes(user.role)) {
      throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    }
    const site = siteConfig.get();
    if (user.role !== "owner") {
      const { inviteToken, inviteExpiresAt, ...shared } = site;
      return { site: shared };
    }
    return { site };
  },

  async getPublicSite() {
    const site = siteConfig.get();
    return { site: { registrationClosed: Boolean(site.registrationClosed), serviceClosed: Boolean(site.serviceClosed) } };
  },

  async setSite(patch = {}) {
    const user = requireUser();
    if (user.role !== "owner") throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    const next = {};
    if (typeof patch.registrationClosed === "boolean") next.registrationClosed = patch.registrationClosed;
    if (typeof patch.serviceClosed === "boolean") next.serviceClosed = patch.serviceClosed;
    if (typeof patch.announcementClosed === "boolean") next.announcementClosed = patch.announcementClosed;
    if (typeof patch.adminManageEnabled === "boolean") next.adminManageEnabled = patch.adminManageEnabled;
    if (patch.inviteAction === "generate") {
      next.inviteToken = uid("invite");
      next.inviteExpiresAt = Date.now() + 86400000;
    } else if (patch.inviteAction === "revoke") {
      next.inviteToken = "";
      next.inviteExpiresAt = 0;
    }
    return { site: siteConfig.set(next) };
  },

  async deleteManagedUser(id) {
    const user = requireUser();
    if (!["owner", "admin"].includes(user.role)) {
      throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    }
    if (!canManageUsers(user)) {
      throw new ApiError("站长尚未开启管理员管理功能", 403, "admin_manage_disabled");
    }
    if (id === user.id) throw new ApiError("不能删除自己的账号", 403, "forbidden");
    const target = userStore.findById(id);
    if (!target) throw new ApiError("用户不存在", 404, "not_found");
    if (target.role === "owner") throw new ApiError("不能删除站长账号", 403, "forbidden");
    if (user.role === "admin" && target.role === "admin") {
      throw new ApiError("管理员不能删除其他管理员", 403, "forbidden");
    }
    userStore.save(userStore.all().filter((item) => item.id !== id));
    noteStore.save(noteStore.all().filter((note) => note.userId !== id));
    notebookStore.save(notebookStore.all().filter((item) => item.userId !== id));
    return { ok: true };
  },

  async clearManagedUser(id) {
    const user = requireUser();
    if (!["owner", "admin"].includes(user.role)) {
      throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    }
    if (!canManageUsers(user)) {
      throw new ApiError("站长尚未开启管理员管理功能", 403, "admin_manage_disabled");
    }
    if (id === user.id) throw new ApiError("清空自己的数据请使用「重置站点」。", 403, "forbidden");
    const target = userStore.findById(id);
    if (!target) throw new ApiError("用户不存在", 404, "not_found");
    if (target.role === "owner") throw new ApiError("不能清除站长的数据", 403, "forbidden");
    if (user.role === "admin" && target.role === "admin") {
      throw new ApiError("管理员不能清除其他管理员的数据", 403, "forbidden");
    }
    noteStore.save(noteStore.all().filter((note) => note.userId !== id));
    notebookStore.save(notebookStore.all().filter((item) => item.userId !== id));
    return { ok: true };
  },

  async resetSite() {
    const user = requireUser();
    if (user.role !== "owner") throw new ApiError("没有执行此操作的权限", 403, "forbidden");
    userStore.save(userStore.all().filter((item) => item.id === user.id));
    noteStore.save([]);
    notebookStore.save([]);
    announcementStore.set("", user.name || "站长");
    siteConfig.set({
      registrationClosed: false,
      serviceClosed: false,
      announcementClosed: false,
      adminManageEnabled: false,
    });
    return { ok: true };
  },

  async shareNote(id, options = {}) {
    const user = requireUser();
    const note = noteStore.find(user.id, id);
    if (!note) throw new ApiError("笔记不存在", 404);
    const custom = String(options.token || "").trim();
    if (custom && !["owner", "admin", "premium", "local"].includes(user.role)) {
      throw new ApiError("自定义链接后缀仅对高级用户开放", 403, "forbidden");
    }
    let token = note.share?.token || uid("sh");
    if (custom) {
      if (!/^[A-Za-z0-9_-]{4,32}$/.test(custom)) {
        throw new ApiError("链接后缀只能使用 4-32 位字母、数字、下划线或短横线", 400);
      }
      const clash = noteStore
        .all()
        .some((item) => item.id !== id && item.share && item.share.token === custom);
      if (clash) throw new ApiError("这个链接后缀已被占用", 409);
      token = custom;
    }
    const days = Number(options.expiresInDays) || 0;
    const format = ["text", "markdown"].includes(options.format) ? options.format : "markdown";
    const nextPassword =
      typeof options.password === "string" && options.password.length ? options.password : "";
    const keepPassword = Boolean(options.keepPassword) && Boolean(note.share?.hasPassword);
    const show = {
      title: options.showTitle !== false,
      author: options.showAuthor !== false,
      date: options.showDate !== false,
      views: options.showViews !== false,
    };
    const share = {
      token,
      createdAt: note.share?.createdAt || Date.now(),
      expiresAt: days > 0 ? Date.now() + days * 86400000 : null,
      password: nextPassword
        ? simpleHash(nextPassword)
        : keepPassword
          ? note.share.password
          : null,
      hasPassword: Boolean(nextPassword) || keepPassword,
      views: note.share?.views || 0,
      format,
      showTitle: show.title,
      showAuthor: show.author,
      showDate: show.date,
      showViews: show.views,
    };
    noteStore.update(user.id, id, { share });
    const url = new URL("share.html", window.location.href);
    url.searchParams.set("token", token);
    return { share: { ...share, url: url.toString() }, note: clone(noteStore.find(user.id, id)) };
  },

  async revokeShare(id) {
    const user = requireUser();
    noteStore.update(user.id, id, { share: null });
    return { ok: true };
  },

  async getShare(token) {
    ensureDemo();
    await sleep(100);
    const all = noteStore.all();
    const note = all.find((item) => item.share && item.share.token === token);
    if (!note) throw new ApiError("分享不存在或已被撤销", 404);
    const share = note.share;
    if (share.expiresAt && share.expiresAt < Date.now()) {
      throw new ApiError("分享链接已过期", 410);
    }
    if (share.password) {
      return {
        locked: true,
        title: note.title,
        author: userStore.findById(note.userId)?.name || "匿名",
        updatedAt: note.updatedAt,
        display: shareDisplay(share),
      };
    }
    share.views = (share.views || 0) + 1;
    noteStore.update(note.userId, note.id, { share });
    return {
      locked: false,
      note: {
        title: note.title,
        content: note.content,
        tags: note.tags,
        updatedAt: note.updatedAt,
        createdAt: note.createdAt,
      },
      author: userStore.findById(note.userId)?.name || "匿名",
      views: share.views,
      format: share.format || "markdown",
      display: shareDisplay(share),
    };
  },

  async unlockShare(token, password) {
    ensureDemo();
    await sleep(180);
    const note = noteStore.all().find((item) => item.share && item.share.token === token);
    if (!note) throw new ApiError("分享不存在或已被撤销", 404);
    if (note.share.expiresAt && note.share.expiresAt < Date.now()) {
      throw new ApiError("分享链接已过期", 410);
    }
    if (note.share.password !== simpleHash(password)) {
      throw new ApiError("访问密码不正确");
    }
    note.share.views = (note.share.views || 0) + 1;
    noteStore.update(note.userId, note.id, { share: note.share });
    return {
      note: {
        title: note.title,
        content: note.content,
        tags: note.tags,
        updatedAt: note.updatedAt,
        createdAt: note.createdAt,
      },
      author: userStore.findById(note.userId)?.name || "匿名",
      views: note.share.views || 0,
      format: note.share.format || "markdown",
      display: shareDisplay(note.share),
    };
  },

  async stats() {
    const user = requireUser();
    const list = noteStore.forUser(user.id);
    return {
      stats: {
        notes: list.filter((note) => !note.deleted && !note.archived).length,
        archived: list.filter((note) => !note.deleted && note.archived).length,
        trash: list.filter((note) => note.deleted).length,
        starred: list.filter((note) => !note.deleted && note.starred).length,
        words: list.reduce((sum, note) => sum + (note.content || "").replace(/<[^>]+>/g, "").length, 0),
        storage: storageUsage(),
      },
    };
  },

  async exportData() {
    const user = requireUser();
    return exportUserData(user.id);
  },

  async importData(payload) {
    const user = requireUser();
    enforceNoteLimit(user, Array.isArray(payload?.notes) ? payload.notes.length : 0);
    return importUserData(user.id, payload);
  },

  async clearData() {
    const user = requireUser();
    clearUserData(user.id);
    return { ok: true };
  },
};

/* ------------------------------ HTTP adapter ------------------------------ */

function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

function setToken(token, persistent) {
  try {
    if (token) {
      const key = persistent ? localStorage : sessionStorage;
      key.setItem(TOKEN_KEY, token);
      // Keep the two storages in sync so getToken has a single source of truth.
      (persistent ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
    } else {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    /* ignore */
  }
}

async function request(path, { method = "GET", body, auth = true, remember = false, keepalive = false } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${CONFIG.apiBaseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      keepalive,
    });
  } catch {
    throw new ApiError("网络连接失败，请稍后重试", 0, "network");
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }

  if (!response.ok) {
    const message = data?.error || data?.message || `请求失败（${response.status}）`;
    if (response.status === 401) setToken("");
    throw new ApiError(message, response.status, data?.code || "");
  }
  if (data && typeof data.token === "string") setToken(data.token, remember);
  return data || {};
}

const http = {
  register: (payload) =>
    request("/api/auth/register", { method: "POST", body: payload, auth: false, remember: Boolean(payload.remember) }),
  login: (payload) =>
    request("/api/auth/login", { method: "POST", body: payload, auth: false, remember: Boolean(payload.remember) }),
  logout: async () => {
    try {
      await request("/api/auth/logout", { method: "POST" });
    } finally {
      setToken("");
    }
    return { ok: true };
  },
  me: () => request("/api/auth/me"),
  updateProfile: (payload) => request("/api/auth/profile", { method: "PATCH", body: payload }),
  changePassword: (payload) => request("/api/auth/password", { method: "POST", body: payload }),
  deleteAccount: (payload) => request("/api/auth/account", { method: "DELETE", body: payload }),
  listNotes: () => request("/api/notes"),
  createNote: (payload) => request("/api/notes", { method: "POST", body: payload }),
  updateNote: (id, payload, options = {}) =>
    request(`/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: payload, keepalive: Boolean(options.keepalive) }),
  trashNote: (id) => request(`/api/notes/${encodeURIComponent(id)}/trash`, { method: "POST" }),
  restoreNote: (id) => request(`/api/notes/${encodeURIComponent(id)}/restore`, { method: "POST" }),
  deleteNote: (id) => request(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  emptyTrash: () => request("/api/notes/trash/empty", { method: "POST" }),
  listNotebooks: () => request("/api/notebooks"),
  createNotebook: (payload) => request("/api/notebooks", { method: "POST", body: payload }),
  updateNotebook: (id, payload) =>
    request(`/api/notebooks/${encodeURIComponent(id)}`, { method: "PATCH", body: payload }),
  deleteNotebook: (id) => request(`/api/notebooks/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getSettings: () => request("/api/settings"),
  saveSettings: (payload) => request("/api/settings", { method: "PATCH", body: payload }),
  getAnnouncement: () => request("/api/announcement"),
  setAnnouncement: (payload) => request("/api/announcement", { method: "PUT", body: payload }),
  listManagedUsers: () => request("/api/admin/users"),
  setUserRole: (id, payload) =>
    request(`/api/admin/users/${encodeURIComponent(id)}/role`, { method: "PATCH", body: payload }),
  deleteManagedUser: (id) =>
    request(`/api/admin/users/${encodeURIComponent(id)}`, { method: "DELETE" }),
  clearManagedUser: (id) =>
    request(`/api/admin/users/${encodeURIComponent(id)}/clear`, { method: "POST" }),
  setUserPassword: (id, payload) =>
    request(`/api/admin/users/${encodeURIComponent(id)}/password`, { method: "POST", body: payload }),
  getSite: () => request("/api/admin/site"),
  getPublicSite: () => request("/api/site", { auth: false }),
  setSite: (payload) => request("/api/admin/site", { method: "POST", body: payload }),
  resetSite: () => request("/api/admin/reset", { method: "POST" }),
  shareNote: (id, payload) =>
    request(`/api/notes/${encodeURIComponent(id)}/share`, { method: "POST", body: payload }),
  revokeShare: (id) => request(`/api/notes/${encodeURIComponent(id)}/share`, { method: "DELETE" }),
  getShare: (token) => request(`/api/share/${encodeURIComponent(token)}`, { auth: false }),
  unlockShare: (token, password) =>
    request(`/api/share/${encodeURIComponent(token)}/unlock`, {
      method: "POST",
      body: { password },
      auth: false,
    }),
  stats: () => request("/api/stats"),
  exportData: () => request("/api/data/export"),
  importData: (payload) => request("/api/data/import", { method: "POST", body: payload }),
  clearData: () => request("/api/data", { method: "DELETE" }),
};

/* ------------------------------ Export ------------------------------ */

/**
 * Local mode can be chosen at login so data never leaves the browser.
 * When the build has no API base URL, local-only is the only option.
 *
 * Entering local mode is session-scoped: it lives in sessionStorage, so
 * returning to the login page (or closing the tab) always falls back to the
 * cloud. The local account and its notes stay in localStorage permanently,
 * so next time the user enters local mode their data is still there.
 */
const LOCAL_MODE_KEY = "dianwo.localMode.v1";

function readLocalMode() {
  try {
    return sessionStorage.getItem(LOCAL_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

let localMode = readLocalMode();

export function isLocalMode() {
  return CONFIG.demoMode || localMode;
}

export function setLocalMode(enabled) {
  localMode = CONFIG.demoMode ? true : Boolean(enabled);
  try {
    if (localMode) {
      sessionStorage.setItem(LOCAL_MODE_KEY, "1");
    } else {
      sessionStorage.removeItem(LOCAL_MODE_KEY);
    }
  } catch {
    /* ignore */
  }
}

/** Enter local-only mode with a dedicated local account (empty by default). */
export function enterLocalMode() {
  setLocalMode(true);
  return publicUser(ensureLocalUser());
}

/**
 * Authentication (login / register) always talks to the cloud HTTP API,
 * regardless of local mode. Local mode must never swallow sign-in.
 */
const CLOUD_ONLY = new Set(["login", "register"]);

/** Dynamic adapter: resolves to the local store or the HTTP API per call. */
export const api = new Proxy(
  {},
  {
    get(_target, prop) {
      const source = !CLOUD_ONLY.has(prop) && isLocalMode() ? mock : http;
      const value = source[prop];
      return typeof value === "function" ? value.bind(source) : value;
    },
  }
);

export const isDemoMode = CONFIG.demoMode;

export async function bootstrap() {
  ensureDemo();
  try {
    const result = await api.me();
    return result.user || null;
  } catch {
    return null;
  }
}