import { ensureSchema, parseJson, publicNote, publicUser } from "./db.js";
import { hashPassword, randomHex, signToken, verifyPassword, verifyToken } from "./security.js";

export class ApiError extends Error {
  constructor(message, status = 400, code = "") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const UNLIMITED_ROLES = new Set(["owner", "admin", "premium", "local"]);
const USERNAME_RE = /^[a-zA-Z0-9_\u4e00-\u9fa5-]{3,20}$/;
const MAX_ANNOUNCEMENT = 500;
const MAX_CONTENT = 500000;
const MAX_IMPORT_NOTES = 1000;
const MAX_IMPORT_NOTEBOOKS = 200;
const SHARE_FORMATS = new Set(["text", "markdown"]);
const REMEMBER_TTL = 7 * 86400000;
const SESSION_TTL = 24 * 3600000;

function tokenTtl(remember) {
  return remember ? REMEMBER_TTL : SESSION_TTL;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function secret(env) {
  // This project is open source: never fall back to a built-in key, or anyone
  // could forge a token for any account. Require an explicit secret at deploy
  // time instead of silently running with a publicly known one.
  const value = env.TOKEN_SECRET;
  if (!value || String(value).length < 16) {
    throw new ApiError("服务端未配置 TOKEN_SECRET，请先完成部署配置。", 500, "server_misconfigured");
  }
  return String(value);
}

function isUnlimited(role) {
  return UNLIMITED_ROLES.has(role || "user");
}

function noteLimitOf(row) {
  return isUnlimited(row.role) ? Infinity : Number(row.note_limit) || 8;
}

async function body(request) {
  try {
    return (await request.json()) || {};
  } catch {
    return {};
  }
}

function cleanContent(value) {
  const text = String(value ?? "");
  if (text.length > MAX_CONTENT) {
    throw new ApiError("笔记内容过大，请拆分后再保存。", 413, "too_large");
  }
  return text;
}

function htmlToText(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function textResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function normalizeShareFormat(value) {
  if (value === "plain" || value === "text-page") return "text";
  if (value === "js" || value === "html") return "markdown";
  return SHARE_FORMATS.has(value) ? value : "markdown";
}

function shareDisplay(row) {
  return {
    title: row.share_show_title !== 0,
    author: row.share_show_author !== 0,
    date: row.share_show_date !== 0,
    views: row.share_show_views !== 0,
  };
}

/** Decode a URL path segment without throwing on malformed percent-encoding. */
function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}

/** Site-wide flags live on the owner row so no extra table is needed. */
async function getSiteConfig(db) {
  const row = await db
    .prepare(
      "SELECT registration_closed, invite_token, invite_expires_at, service_closed, announcement_closed, admin_manage_enabled FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
    )
    .first();
  return {
    registrationClosed: Boolean(row?.registration_closed),
    inviteToken: row?.invite_token || "",
    inviteExpiresAt: Number(row?.invite_expires_at) || 0,
    serviceClosed: Boolean(row?.service_closed),
    announcementClosed: Boolean(row?.announcement_closed),
    adminManageEnabled: Boolean(row?.admin_manage_enabled),
  };
}

/** Invite links stay valid until they expire or the owner regenerates them. */
function inviteIsUsable(site) {
  if (!site.inviteToken) return false;
  if (site.inviteExpiresAt && Date.now() > site.inviteExpiresAt) return false;
  return true;
}

function inviteMatches(site, input) {
  const given = String(input || "").trim();
  if (!given || !inviteIsUsable(site)) return false;
  const expected = site.inviteToken;
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/** Only the public flags are exposed before signing in. */
async function publicSite(env) {
  const site = await getSiteConfig(env.DB);
  return json({
    site: {
      registrationClosed: site.registrationClosed,
      serviceClosed: site.serviceClosed,
    },
  });
}

/** Destructive admin actions are opt-in and off by default. */
async function requireAdminManage(env, user) {
  if (user.role !== "admin") return;
  if (!(await getSiteConfig(env.DB)).adminManageEnabled) {
    throw new ApiError("站长尚未开启管理员管理功能", 403, "admin_manage_disabled");
  }
}

/** Shared guard for password reset, data clear and account deletion. */
function assertManageableTarget(user, target) {
  if (!target) throw new ApiError("用户不存在", 404, "not_found");
  if (target.role === "owner") throw new ApiError("不能管理站长账号", 403, "forbidden");
  if (target.id === user.id) {
    throw new ApiError("不能管理自己的账号，请使用账户设置。", 403, "forbidden");
  }
  if (user.role === "admin" && target.role === "admin") {
    throw new ApiError("管理员不能管理其他管理员", 403, "forbidden");
  }
}

async function currentUser(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const id = await verifyToken(token, secret(env));
  if (!id) throw new ApiError("登录已失效，请重新登录", 401, "unauthorized");
  const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!row) throw new ApiError("登录已失效，请重新登录", 401, "unauthorized");
  if (row.role !== "owner" && (await getSiteConfig(env.DB)).serviceClosed) {
    throw new ApiError("服务已关闭，仅站长可以登录使用。", 403, "service_closed");
  }
  return row;
}

function requireRole(user, roles) {
  if (!roles.includes(user.role)) {
    throw new ApiError("没有执行此操作的权限", 403, "forbidden");
  }
}

async function countNotes(db, userId) {
  const result = await db
    .prepare("SELECT COUNT(*) AS n FROM notes WHERE user_id = ? AND deleted = 0")
    .bind(userId)
    .first();
  return Number(result?.n) || 0;
}

async function enforceNoteLimit(db, user, extra = 1) {
  if (isUnlimited(user.role)) return;
  const used = await countNotes(db, user.id);
  if (used + extra > noteLimitOf(user)) {
    throw new ApiError(
      `普通账号最多保存 ${noteLimitOf(user)} 篇笔记，回收站中的笔记不计数。`,
      403,
      "note_limit"
    );
  }
}

function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${randomHex(4)}`;
}

/* ------------------------------ Auth ------------------------------ */

async function register(request, env) {
  const data = await body(request);
  const site = await getSiteConfig(env.DB);
  if (site.serviceClosed) {
    throw new ApiError("服务已关闭，暂时无法注册。", 403, "service_closed");
  }
  const invite = String(data.invite || "").trim();
  const usedInvite = inviteMatches(site, invite);
  if (site.registrationClosed && !usedInvite) {
    throw new ApiError("注册已关闭", 403, "registration_closed");
  }
  const username = String(data.username || "").trim();
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "");
  const name = String(data.name || "").trim();

  if (!USERNAME_RE.test(username)) {
    throw new ApiError("用户名需为 3–20 个字母、数字、下划线、短横线或中文");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError("邮箱格式不正确");
  }
  if (password.length < 8) throw new ApiError("密码至少需要 8 个字符");

  const exists = await env.DB.prepare(
    "SELECT id FROM users WHERE username = ? COLLATE NOCASE OR (email <> '' AND email = ? COLLATE NOCASE)"
  )
    .bind(username, email)
    .first();
  if (exists) throw new ApiError("用户名或邮箱已被注册", 409, "conflict");

  const id = uid("u");
  const now = Date.now();
  // The first account is the site owner. The count is read inside INSERT so
  // two concurrent registrations cannot both become owner.
  try {
    await env.DB.prepare(
      `INSERT INTO users
        (id, username, email, name, password_hash, role, note_limit, notebooks, settings, announcement, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, (SELECT CASE WHEN COUNT(*) = 0 THEN 'owner' ELSE 'user' END FROM users), 8, '[]', '{}', '', ?, ?)`
    )
      .bind(id, username, email, name || username, await hashPassword(password), now, now)
      .run();
  } catch (error) {
    // Concurrent registration with the same username/email lands here.
    if (/UNIQUE|constraint/i.test(String(error?.message || ""))) {
      throw new ApiError("用户名或邮箱已被注册", 409, "conflict");
    }
    throw error;
  }

  // Registration links are single-use: burn it as soon as the account exists.
  if (usedInvite) {
    await env.DB.prepare(
      "UPDATE users SET invite_token = NULL, invite_expires_at = NULL WHERE role = 'owner'"
    ).run();
  }

  const user = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  return json({ user: publicUser(user), token: await signToken(id, secret(env), tokenTtl(data.remember)) }, 201);
}

async function login(request, env) {
  const data = await body(request);
  const loginValue = String(data.login || "").trim().toLowerCase();
  const password = String(data.password || "");
  const row = await env.DB.prepare(
    "SELECT * FROM users WHERE username = ? COLLATE NOCASE OR (email <> '' AND email = ? COLLATE NOCASE)"
  )
    .bind(loginValue, loginValue)
    .first();
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new ApiError("用户名或密码不正确", 401, "invalid_credentials");
  }
  if (row.role !== "owner" && (await getSiteConfig(env.DB)).serviceClosed) {
    throw new ApiError("服务已关闭，仅站长可以登录使用。", 403, "service_closed");
  }
  return json({ user: publicUser(row), token: await signToken(row.id, secret(env), tokenTtl(data.remember)) });
}

async function updateProfile(request, env, user) {
  const data = await body(request);
  const patch = {};
  if (typeof data.name === "string") {
    const name = data.name.trim();
    if (!name || name.length > 40) throw new ApiError("昵称长度需要在 1–40 个字符之间");
    patch.name = name;
  }
  if (typeof data.email === "string") {
    const email = data.email.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError("邮箱格式不正确");
    if (email) {
      const taken = await env.DB.prepare(
        "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id <> ?"
      )
        .bind(email, user.id)
        .first();
      if (taken) throw new ApiError("邮箱已被其他账号使用", 409, "conflict");
    }
    patch.email = email;
  }
  if (Object.keys(patch).length) {
    await env.DB.prepare(
      `UPDATE users SET name = ?, email = ?, updated_at = ? WHERE id = ?`
    )
      .bind(patch.name ?? user.name, (patch.email ?? user.email) || "", Date.now(), user.id)
      .run();
  }
  const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
  return json({ user: publicUser(updated) });
}

async function changePassword(request, env, user) {
  const data = await body(request);
  if (!(await verifyPassword(data.oldPassword || "", user.password_hash))) {
    throw new ApiError("当前密码不正确");
  }
  const next = String(data.newPassword || "");
  if (next.length < 8) throw new ApiError("新密码至少需要 8 个字符");
  if (next === String(data.oldPassword || "")) throw new ApiError("新密码不能与当前密码相同");
  await env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .bind(await hashPassword(next), Date.now(), user.id)
    .run();
  return json({ ok: true });
}

async function deleteAccount(request, env, user) {
  if (user.role === "owner") {
    throw new ApiError("站长账号无法自助删除，请先移交站长身份。", 403, "owner_protected");
  }
  const data = await body(request);
  if (!(await verifyPassword(data.password || "", user.password_hash))) {
    throw new ApiError("密码不正确，无法删除账号", 403, "invalid_password");
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notes WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
  ]);
  return json({ ok: true });
}

/* ------------------------------ Notes ------------------------------ */

async function listNotes(env, user) {
  const result = await env.DB.prepare(
    "SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC"
  )
    .bind(user.id)
    .all();
  return json({ notes: (result.results || []).map(publicNote) });
}

async function createNote(request, env, user) {
  const data = await body(request);
  await enforceNoteLimit(env.DB, user);
  const now = Date.now();
  const note = {
    id: uid("n"),
    user_id: user.id,
    notebook_id: data.notebookId || null,
    title: String(data.title || "").slice(0, 200),
    content: cleanContent(data.content),
    tags: JSON.stringify(Array.isArray(data.tags) ? data.tags.slice(0, 20) : []),
    starred: 0,
    pinned: 0,
    archived: 0,
    deleted: 0,
    deleted_at: null,
    created_at: now,
    updated_at: now,
  };
  await env.DB.prepare(
    `INSERT INTO notes
      (id, user_id, notebook_id, title, content, tags, starred, pinned, archived, deleted, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)`
  )
    .bind(
      note.id,
      note.user_id,
      note.notebook_id,
      note.title,
      note.content,
      note.tags,
      note.created_at,
      note.updated_at
    )
    .run();
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(note.id).first();
  return json({ note: publicNote(row) }, 201);
}

async function findOwnNote(env, user, id) {
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?")
    .bind(id, user.id)
    .first();
  if (!row) throw new ApiError("笔记不存在", 404, "not_found");
  return row;
}

async function updateNote(request, env, user, id) {
  const data = await body(request);
  const patch = {};
  if (typeof data.title === "string") patch.title = data.title.slice(0, 200);
  if (typeof data.content === "string") patch.content = cleanContent(data.content);
  if ("notebookId" in data) patch.notebook_id = data.notebookId || null;
  if (Array.isArray(data.tags)) patch.tags = JSON.stringify(data.tags.slice(0, 20));
  for (const key of ["starred", "pinned", "archived", "locked"]) {
    if (key in data) patch[key] = data[key] ? 1 : 0;
  }
  const keys = Object.keys(patch);
  if (!keys.length) {
    return json({ note: publicNote(await findOwnNote(env, user, id)) });
  }
  const META_ONLY = ["locked", "starred", "pinned"];
  if (!keys.every((key) => META_ONLY.includes(key))) patch.updated_at = Date.now();
  const fields = Object.keys(patch);
  const result = await env.DB.prepare(
    `UPDATE notes SET ${fields.map((key) => `${key} = ?`).join(", ")} WHERE id = ? AND user_id = ?`
  )
    .bind(...fields.map((key) => patch[key]), id, user.id)
    .run();
  if (result?.meta?.changes === 0) throw new ApiError("笔记不存在", 404, "not_found");
  return json({ note: publicNote(await findOwnNote(env, user, id)) });
}

async function trashNote(env, user, id) {
  await findOwnNote(env, user, id);
  await env.DB.prepare(
    "UPDATE notes SET deleted = 1, deleted_at = ?, pinned = 0, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(Date.now(), Date.now(), id, user.id)
    .run();
  return json({ note: publicNote(await findOwnNote(env, user, id)) });
}

async function restoreNote(env, user, id) {
  const row = await findOwnNote(env, user, id);
  // Deleted notes are excluded from the quota, so all active notes count here.
  if (!isUnlimited(user.role) && (await countNotes(env.DB, user.id)) >= noteLimitOf(user)) {
    throw new ApiError(`普通账号最多保存 ${noteLimitOf(user)} 篇笔记。`, 403, "note_limit");
  }
  await env.DB.prepare(
    "UPDATE notes SET deleted = 0, deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?"
  )
    .bind(Date.now(), id, user.id)
    .run();
  return json({ note: publicNote(await findOwnNote(env, user, id)) });
}

async function deleteNote(env, user, id) {
  await findOwnNote(env, user, id);
  await env.DB.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  return json({ ok: true });
}

async function emptyTrash(env, user) {
  const result = await env.DB.prepare("DELETE FROM notes WHERE user_id = ? AND deleted = 1")
    .bind(user.id)
    .run();
  return json({ deleted: Number(result?.changes) || 0 });
}

/* ------------------------------ Share ------------------------------ */

async function shareNote(request, env, user, id, origin) {
  const existing = await findOwnNote(env, user, id);
  const data = await body(request);
  const days = Math.max(0, Math.min(3650, Number(data.expiresInDays) || 0));
  const password = String(data.password || "").slice(0, 40);
  const keepPassword = Boolean(data.keepPassword);
  const format = SHARE_FORMATS.has(data.format) ? data.format : "markdown";
  const custom = String(data.token || "").trim();
  if (custom && !UNLIMITED_ROLES.has(user.role)) {
    return json({ error: "自定义链接后缀仅对高级用户开放" }, 403);
  }
  let token = existing.share_token || uid("sh");
  if (custom) {
    if (!/^[A-Za-z0-9_-]{4,32}$/.test(custom)) {
      return json({ error: "链接后缀只能使用 4-32 位字母、数字、下划线或短横线" }, 400);
    }
    const clash = await env.DB.prepare("SELECT id FROM notes WHERE share_token = ? AND id <> ?")
      .bind(custom, id)
      .first();
    if (clash) return json({ error: "这个链接后缀已被占用" }, 409);
    token = custom;
  }
  const passwordHash = password
    ? await hashPassword(password)
    : keepPassword
      ? existing.share_password_hash
      : null;
  const show = {
    title: data.showTitle !== false,
    author: data.showAuthor !== false,
    date: data.showDate !== false,
    views: data.showViews !== false,
  };
  const expiresAt = days > 0 ? Date.now() + days * 86400000 : null;
  await env.DB.prepare(
    `UPDATE notes SET share_token = ?, share_expires_at = ?, share_password_hash = ?, share_format = ?,
       share_show_title = ?, share_show_author = ?, share_show_date = ?, share_show_views = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      token,
      expiresAt,
      passwordHash,
      format,
      show.title ? 1 : 0,
      show.author ? 1 : 0,
      show.date ? 1 : 0,
      show.views ? 1 : 0,
      id,
      user.id
    )
    .run();
  const url = new URL("share.html", origin || new URL(request.url).origin);
  url.searchParams.set("token", token);
  return json({
    share: {
      token,
      createdAt: Date.now(),
      expiresAt,
      hasPassword: Boolean(passwordHash),
      views: Number(existing.share_views) || 0,
      format,
      showTitle: show.title,
      showAuthor: show.author,
      showDate: show.date,
      showViews: show.views,
      url: url.toString(),
    },
    note: publicNote(await findOwnNote(env, user, id)),
  });
}

async function revokeShare(env, user, id) {
  await findOwnNote(env, user, id);
  await env.DB.prepare(
    "UPDATE notes SET share_token = NULL, share_expires_at = NULL, share_password_hash = NULL, share_views = 0, share_format = 'markdown', share_show_title = 1, share_show_author = 1, share_show_date = 1, share_show_views = 1 WHERE id = ? AND user_id = ?"
  )
    .bind(id, user.id)
    .run();
  return json({ ok: true });
}

async function rawShare(env, token) {
  if ((await getSiteConfig(env.DB)).serviceClosed) {
    return textResponse("服务已关闭，分享链接暂时无法访问。", 503);
  }
  const row = await env.DB.prepare("SELECT * FROM notes WHERE share_token = ?").bind(token).first();
  if (!row) return textResponse("分享不存在或已被撤销", 404);
  if (row.share_expires_at && row.share_expires_at < Date.now()) {
    return textResponse("分享链接已过期", 410);
  }
  if (row.share_password_hash) {
    return textResponse("此分享需要访问密码，请使用网页链接查看。", 403);
  }
  await env.DB.prepare("UPDATE notes SET share_views = share_views + 1 WHERE id = ?").bind(row.id).run();
  return textResponse(htmlToText(row.content));
}

async function getShare(env, token) {
  const row = await env.DB.prepare("SELECT * FROM notes WHERE share_token = ?").bind(token).first();
  if (!row) throw new ApiError("分享不存在或已被撤销", 404, "not_found");
  if (row.share_expires_at && row.share_expires_at < Date.now()) {
    throw new ApiError("分享链接已过期", 410, "expired");
  }
  const author = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(row.user_id).first();
  if (row.share_password_hash) {
    return json({
      locked: true,
      title: row.title || "无标题笔记",
      author: author?.name || "匿名",
      updatedAt: Number(row.updated_at) || 0,
      display: shareDisplay(row),
    });
  }
  await env.DB.prepare("UPDATE notes SET share_views = share_views + 1 WHERE id = ?").bind(row.id).run();
  return json({
    locked: false,
    note: {
      title: row.title || "",
      content: row.content || "",
      tags: parseJson(row.tags, []),
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
    },
    author: author?.name || "匿名",
    views: (Number(row.share_views) || 0) + 1,
    format: normalizeShareFormat(row.share_format),
    display: shareDisplay(row),
  });
}

async function unlockShare(request, env, token) {
  const data = await body(request);
  const row = await env.DB.prepare("SELECT * FROM notes WHERE share_token = ?").bind(token).first();
  if (!row) throw new ApiError("分享不存在或已被撤销", 404, "not_found");
  if (row.share_expires_at && row.share_expires_at < Date.now()) {
    throw new ApiError("分享链接已过期", 410, "expired");
  }
  if (!row.share_password_hash || !(await verifyPassword(data.password || "", row.share_password_hash))) {
    throw new ApiError("访问密码不正确", 401, "invalid_password");
  }
  await env.DB.prepare("UPDATE notes SET share_views = share_views + 1 WHERE id = ?").bind(row.id).run();
  const author = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(row.user_id).first();
  return json({
    note: {
      title: row.title || "",
      content: row.content || "",
      tags: parseJson(row.tags, []),
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
    },
    author: author?.name || "匿名",
    views: (Number(row.share_views) || 0) + 1,
    format: normalizeShareFormat(row.share_format),
    display: shareDisplay(row),
  });
}

/* ------------------------------ Notebooks / settings ------------------------------ */

async function listNotebooks(env, user) {
  return json({ notebooks: parseJson(user.notebooks, []) });
}

async function saveNotebooks(env, user, notebooks) {
  await env.DB.prepare("UPDATE users SET notebooks = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(notebooks), Date.now(), user.id)
    .run();
}

async function createNotebook(request, env, user) {
  const data = await body(request);
  const notebooks = parseJson(user.notebooks, []);
  const item = {
    id: uid("b"),
    name: String(data.name || "新笔记本").slice(0, 40),
    color: String(data.color || "#346ddb"),
    createdAt: Date.now(),
  };
  notebooks.push(item);
  await saveNotebooks(env, user, notebooks);
  return json({ notebook: item }, 201);
}

async function updateNotebook(request, env, user, id) {
  const data = await body(request);
  const notebooks = parseJson(user.notebooks, []);
  const index = notebooks.findIndex((item) => String(item.id) === id);
  if (index < 0) throw new ApiError("笔记本不存在", 404, "not_found");
  if (typeof data.name === "string") notebooks[index].name = data.name.slice(0, 40);
  if (typeof data.color === "string") notebooks[index].color = data.color;
  await saveNotebooks(env, user, notebooks);
  return json({ notebook: notebooks[index] });
}

async function deleteNotebook(env, user, id) {
  const notebooks = parseJson(user.notebooks, []).filter((item) => String(item.id) !== id);
  await saveNotebooks(env, user, notebooks);
  await env.DB.prepare(
    "UPDATE notes SET notebook_id = NULL WHERE user_id = ? AND notebook_id = ?"
  )
    .bind(user.id, id)
    .run();
  return json({ ok: true });
}

async function getSettings(env, user) {
  return json({ settings: parseJson(user.settings, {}) });
}

async function saveSettings(request, env, user) {
  const data = await body(request);
  const current = parseJson(user.settings, {});
  const merged = { ...current, ...data };
  await env.DB.prepare("UPDATE users SET settings = ?, updated_at = ? WHERE id = ?")
    .bind(JSON.stringify(merged), Date.now(), user.id)
    .run();
  return json({ settings: merged });
}

/* ------------------------------ Stats / data ------------------------------ */

async function stats(env, user) {
  const row = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN deleted = 0 AND archived = 0 THEN 1 ELSE 0 END) AS notes,
       SUM(CASE WHEN deleted = 0 AND archived = 1 THEN 1 ELSE 0 END) AS archived,
       SUM(CASE WHEN deleted = 1 THEN 1 ELSE 0 END) AS trash,
       SUM(CASE WHEN deleted = 0 AND starred = 1 THEN 1 ELSE 0 END) AS starred,
       SUM(CASE WHEN deleted = 0 THEN LENGTH(content) ELSE 0 END) AS words,
       SUM(CASE WHEN deleted = 0 THEN LENGTH(content) + LENGTH(title) ELSE 0 END) AS storage
     FROM notes WHERE user_id = ?`
  )
    .bind(user.id)
    .first();
  return json({
    stats: {
      notes: Number(row?.notes) || 0,
      archived: Number(row?.archived) || 0,
      trash: Number(row?.trash) || 0,
      starred: Number(row?.starred) || 0,
      words: Number(row?.words) || 0,
      storage: Number(row?.storage) || 0,
    },
  });
}

async function exportData(env, user) {
  const result = await env.DB.prepare("SELECT * FROM notes WHERE user_id = ? ORDER BY created_at")
    .bind(user.id)
    .all();
  return json({
    app: "点我",
    version: 1,
    exportedAt: new Date().toISOString(),
    user: { username: user.username, email: user.email, name: user.name },
    notebooks: parseJson(user.notebooks, []),
    notes: (result.results || []).map(publicNote),
    settings: parseJson(user.settings, {}),
  });
}

async function importData(request, env, user) {
  const data = await body(request);
  const incomingNotes = Array.isArray(data.notes) ? data.notes : [];
  const incomingNotebooks = Array.isArray(data.notebooks) ? data.notebooks : [];
  if (!incomingNotes.length && !incomingNotebooks.length) {
    throw new ApiError("文件中没有可导入的数据");
  }
  if (incomingNotes.length > MAX_IMPORT_NOTES) {
    throw new ApiError(`单次最多导入 ${MAX_IMPORT_NOTES} 篇笔记。`, 413, "too_large");
  }
  if (incomingNotebooks.length > MAX_IMPORT_NOTEBOOKS) {
    throw new ApiError(`单次最多导入 ${MAX_IMPORT_NOTEBOOKS} 个笔记本。`, 413, "too_large");
  }
  await enforceNoteLimit(env.DB, user, incomingNotes.length);

  const notebooks = parseJson(user.notebooks, []);
  const map = new Map();
  for (const item of incomingNotebooks) {
    const notebook = {
      id: uid("b"),
      name: String(item.name || "导入的笔记本").slice(0, 40),
      color: String(item.color || "#346ddb"),
      createdAt: Number(item.createdAt) || Date.now(),
    };
    notebooks.push(notebook);
    map.set(String(item.id), notebook.id);
  }
  await saveNotebooks(env, user, notebooks);

  const statements = incomingNotes.map((item) => {
    const now = Date.now();
    return env.DB.prepare(
      `INSERT INTO notes
        (id, user_id, notebook_id, title, content, tags, starred, pinned, archived, deleted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
    ).bind(
      uid("n"),
      user.id,
      map.get(String(item.notebookId)) || null,
      String(item.title || "导入的笔记").slice(0, 200),
      cleanContent(item.content),
      JSON.stringify(Array.isArray(item.tags) ? item.tags : []),
      item.starred ? 1 : 0,
      Number(item.createdAt) || now,
      now
    );
  });
  if (statements.length) await env.DB.batch(statements);
  return json({ notes: incomingNotes.length, notebooks: incomingNotebooks.length });
}

async function clearData(env, user) {
  await env.DB.prepare("DELETE FROM notes WHERE user_id = ?").bind(user.id).run();
  await saveNotebooks(env, user, []);
  const settings = parseJson(user.settings, {});
  await env.DB.prepare("UPDATE users SET settings = ? WHERE id = ?")
    .bind(JSON.stringify(settings), user.id)
    .run();
  return json({ ok: true });
}

/* ------------------------------ Announcement ------------------------------ */

async function getAnnouncement(env) {
  const site = await getSiteConfig(env.DB);
  const owner = await env.DB.prepare(
    "SELECT name, announcement, announcement_at FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
  ).first();
  const text = site.announcementClosed ? "" : owner?.announcement || "";
  return json({
    announcement: {
      text,
      author: owner?.name || "站长",
      updatedAt: text ? Number(owner?.announcement_at) || 0 : 0,
      closed: site.announcementClosed,
    },
  });
}

async function setAnnouncement(request, env, user) {
  requireRole(user, ["owner"]);
  const data = await body(request);
  const text = String(data.text ?? "").trim().slice(0, MAX_ANNOUNCEMENT);
  const now = Date.now();
  await env.DB.prepare("UPDATE users SET announcement = ?, announcement_at = ? WHERE id = ?")
    .bind(text, text ? now : null, user.id)
    .run();
  return json({
    announcement: { text, author: user.name || "站长", updatedAt: text ? now : 0 },
  });
}

/* ------------------------------ Admin ------------------------------ */

async function listManagedUsers(env, user) {
  const condition =
    user.role === "owner" ? "WHERE u.id <> ?1" : "WHERE u.role IN ('user', 'premium') AND u.id <> ?1";
  const result = await env.DB.prepare(
    `SELECT u.id, u.username, u.email, u.name, u.role, u.note_limit, u.created_at,
       (SELECT COUNT(*) FROM notes n WHERE n.user_id = u.id AND n.deleted = 0) AS note_count
     FROM users u ${condition} ORDER BY u.created_at ASC`
  )
    .bind(user.id)
    .all();
  return json({
    users: (result.results || []).map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email || "",
      name: row.name || row.username,
      role: row.role || "user",
      noteLimit: isUnlimited(row.role) ? 0 : Number(row.note_limit) || 8,
      noteCount: Number(row.note_count) || 0,
      createdAt: Number(row.created_at) || 0,
    })),
  });
}

async function setUserRole(request, env, user, id) {
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!target) throw new ApiError("用户不存在", 404, "not_found");
  if (target.role === "owner") throw new ApiError("不能修改站长账号", 403, "forbidden");
  if (id === user.id) throw new ApiError("不能修改自己的角色", 403, "forbidden");
  if (user.role === "admin" && target.role === "admin") {
    throw new ApiError("管理员不能管理其他管理员", 403, "forbidden");
  }

  const data = await body(request);
  const role = String(data.role || "");
  const allowed = user.role === "owner" ? ["admin", "premium", "user"] : ["premium", "user"];
  if (!allowed.includes(role)) throw new ApiError("无法设置该角色", 403, "forbidden");

  await env.DB.prepare("UPDATE users SET role = ?, note_limit = ?, updated_at = ? WHERE id = ?")
    .bind(role, role === "user" ? 8 : 0, Date.now(), id)
    .run();
  return json({ user: publicUser(await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first()) });
}

async function setUserPassword(request, env, user, id) {
  requireRole(user, ["owner", "admin"]);
  await requireAdminManage(env, user);
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  assertManageableTarget(user, target);

  const data = await body(request);
  const password = String(data.password || "");
  if (password.length < 8) throw new ApiError("新密码至少需要 8 个字符");
  if (password.length > 200) throw new ApiError("新密码不能超过 200 个字符");

  await env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .bind(await hashPassword(password), Date.now(), id)
    .run();
  return json({ ok: true });
}

/* ------------------------------ Owner site management ------------------------------ */

async function getSite(env, user) {
  requireRole(user, ["owner", "admin"]);
  const site = await getSiteConfig(env.DB);
  if (user.role !== "owner") {
    const { inviteToken, inviteExpiresAt, ...shared } = site;
    return json({ site: shared });
  }
  return json({ site });
}

async function setSite(request, env, user) {
  requireRole(user, ["owner"]);
  const data = await body(request);
  const current = await getSiteConfig(env.DB);
  const site = {
    registrationClosed:
      typeof data.registrationClosed === "boolean" ? data.registrationClosed : current.registrationClosed,
    serviceClosed: typeof data.serviceClosed === "boolean" ? data.serviceClosed : current.serviceClosed,
    announcementClosed:
      typeof data.announcementClosed === "boolean" ? data.announcementClosed : current.announcementClosed,
    adminManageEnabled:
      typeof data.adminManageEnabled === "boolean" ? data.adminManageEnabled : current.adminManageEnabled,
  };
  let inviteToken = current.inviteToken;
  let inviteExpiresAt = current.inviteExpiresAt;
  if (data.inviteAction === "generate") {
    // Registration links are valid for 24 hours and burn after first use.
    inviteToken = randomHex(16);
    inviteExpiresAt = Date.now() + 86400000;
  } else if (data.inviteAction === "revoke") {
    inviteToken = "";
    inviteExpiresAt = 0;
  }
  await env.DB.prepare(
    `UPDATE users SET registration_closed = ?, service_closed = ?, announcement_closed = ?,
       admin_manage_enabled = ?, invite_token = ?, invite_expires_at = ?, updated_at = ? WHERE id = ?`
  )
    .bind(
      site.registrationClosed ? 1 : 0,
      site.serviceClosed ? 1 : 0,
      site.announcementClosed ? 1 : 0,
      site.adminManageEnabled ? 1 : 0,
      inviteToken || null,
      inviteExpiresAt || null,
      Date.now(),
      user.id
    )
    .run();
  return json({ site: { ...site, inviteToken, inviteExpiresAt } });
}

async function deleteManagedUser(env, user, id) {
  requireRole(user, ["owner", "admin"]);
  await requireAdminManage(env, user);
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  assertManageableTarget(user, target);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notes WHERE user_id = ?").bind(id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);
  return json({ ok: true });
}

async function clearManagedUser(env, user, id) {
  requireRole(user, ["owner", "admin"]);
  await requireAdminManage(env, user);
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  assertManageableTarget(user, target);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notes WHERE user_id = ?").bind(id),
    env.DB.prepare("UPDATE users SET notebooks = '[]', settings = '{}', updated_at = ? WHERE id = ?").bind(
      Date.now(),
      id
    ),
  ]);
  return json({ ok: true });
}

/** Wipe everything except the requesting owner's own account. */
async function resetSite(env, user) {
  requireRole(user, ["owner"]);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notes"),
    env.DB.prepare("DELETE FROM users WHERE id <> ?").bind(user.id),
    env.DB.prepare(
      `UPDATE users SET notebooks = '[]', settings = '{}', announcement = '', announcement_at = NULL,
         announcement_closed = 0, registration_closed = 0, service_closed = 0,
         admin_manage_enabled = 0, updated_at = ?
       WHERE id = ?`
    ).bind(Date.now(), user.id),
  ]);
  return json({ ok: true });
}

/* ------------------------------ Dispatch ------------------------------ */

export async function handleRequest(request, env) {
  await ensureSchema(env);
  const path = new URL(request.url).pathname;
  const method = request.method;

  if (path === "/api/health") return json({ ok: true });

  // Raw plain-text share links: /s/<token> responds with text/plain only.
  if (path.startsWith("/s/") && method === "GET") {
    let token = "";
    try {
      token = decodeURIComponent(path.slice(3));
    } catch {
      return textResponse("分享不存在或已被撤销", 404);
    }
    return rawShare(env, token);
  }

  // Public share endpoints.
  if (path.startsWith("/api/share/")) {
    if ((await getSiteConfig(env.DB)).serviceClosed) {
      throw new ApiError("服务已关闭，分享链接暂时无法访问。", 503, "service_closed");
    }
    let token;
    try {
      token = decodeURIComponent(path.slice("/api/share/".length));
    } catch {
      throw new ApiError("分享不存在或已被撤销", 404, "not_found");
    }
    if (path.endsWith("/unlock") && method === "POST") return unlockShare(request, env, token.slice(0, -7));
    if (method === "GET") return getShare(env, token);
  }

  if (path === "/api/auth/register" && method === "POST") return register(request, env);
  if (path === "/api/auth/login" && method === "POST") return login(request, env);
  if (path === "/api/site" && method === "GET") return publicSite(env);

  const user = await currentUser(request, env);

  if (path === "/api/auth/logout" && method === "POST") return json({ ok: true });
  if (path === "/api/auth/me" && method === "GET") return json({ user: publicUser(user) });
  if (path === "/api/auth/profile" && method === "PATCH") return updateProfile(request, env, user);
  if (path === "/api/auth/password" && method === "POST") return changePassword(request, env, user);
  if (path === "/api/auth/account" && method === "DELETE") return deleteAccount(request, env, user);

  if (path === "/api/notes") {
    if (method === "GET") return listNotes(env, user);
    if (method === "POST") return createNote(request, env, user);
  }
  if (path === "/api/notes/trash/empty" && method === "POST") return emptyTrash(env, user);

  let match = path.match(/^\/api\/notes\/([^/]+)$/);
  if (match) {
    const id = safeDecode(match[1]);
    if (method === "PATCH") return updateNote(request, env, user, id);
    if (method === "DELETE") return deleteNote(env, user, id);
  }
  match = path.match(/^\/api\/notes\/([^/]+)\/(trash|restore)$/);
  if (match && method === "POST") {
    return match[2] === "trash" ? trashNote(env, user, match[1]) : restoreNote(env, user, match[1]);
  }
  match = path.match(/^\/api\/notes\/([^/]+)\/share$/);
  if (match) {
    if (method === "POST") {
      return shareNote(request, env, user, safeDecode(match[1]), env.SITE_ORIGIN || new URL(request.url).origin);
    }
    if (method === "DELETE") return revokeShare(env, user, safeDecode(match[1]));
  }

  if (path === "/api/notebooks") {
    if (method === "GET") return listNotebooks(env, user);
    if (method === "POST") return createNotebook(request, env, user);
  }
  match = path.match(/^\/api\/notebooks\/([^/]+)$/);
  if (match) {
    const id = safeDecode(match[1]);
    if (method === "PATCH") return updateNotebook(request, env, user, id);
    if (method === "DELETE") return deleteNotebook(env, user, id);
  }

  if (path === "/api/settings") {
    if (method === "GET") return getSettings(env, user);
    if (method === "PATCH") return saveSettings(request, env, user);
  }
  if (path === "/api/stats" && method === "GET") return stats(env, user);
  if (path === "/api/data/export" && method === "GET") return exportData(env, user);
  if (path === "/api/data/import" && method === "POST") return importData(request, env, user);
  if (path === "/api/data" && method === "DELETE") return clearData(env, user);

  if (path === "/api/announcement") {
    if (method === "GET") return getAnnouncement(env);
    if (method === "PUT") return setAnnouncement(request, env, user);
  }

  if (path === "/api/admin/users") {
    requireRole(user, ["owner", "admin"]);
    if (method === "GET") return listManagedUsers(env, user);
  }
  match = path.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
  if (match && method === "PATCH") {
    requireRole(user, ["owner", "admin"]);
    return setUserRole(request, env, user, safeDecode(match[1]));
  }
  match = path.match(/^\/api\/admin\/users\/([^/]+)\/clear$/);
  if (match && method === "POST") {
    return clearManagedUser(env, user, safeDecode(match[1]));
  }
  match = path.match(/^\/api\/admin\/users\/([^/]+)\/password$/);
  if (match && method === "POST") {
    return setUserPassword(request, env, user, safeDecode(match[1]));
  }
  match = path.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (match && method === "DELETE") {
    return deleteManagedUser(env, user, safeDecode(match[1]));
  }
  if (path === "/api/admin/site") {
    if (method === "GET") return getSite(env, user);
    if (method === "POST") return setSite(request, env, user);
  }
  if (path === "/api/admin/reset" && method === "POST") return resetSite(env, user);

  throw new ApiError("接口不存在", 404, "not_found");
}