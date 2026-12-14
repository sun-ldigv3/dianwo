// worker/src/db.js
var USER_COLUMNS = {
  role: "TEXT NOT NULL DEFAULT 'user'",
  note_limit: "INTEGER NOT NULL DEFAULT 8",
  notebooks: "TEXT NOT NULL DEFAULT '[]'",
  settings: "TEXT NOT NULL DEFAULT '{}'",
  announcement: "TEXT NOT NULL DEFAULT ''",
  announcement_at: "INTEGER",
  announcement_closed: "INTEGER NOT NULL DEFAULT 0",
  registration_closed: "INTEGER NOT NULL DEFAULT 0",
  invite_token: "TEXT",
  invite_expires_at: "INTEGER",
  service_closed: "INTEGER NOT NULL DEFAULT 0",
  admin_manage_enabled: "INTEGER NOT NULL DEFAULT 0",
  updated_at: "INTEGER NOT NULL DEFAULT 0"
};
var NOTE_COLUMNS = {
  share_token: "TEXT",
  share_expires_at: "INTEGER",
  share_password_hash: "TEXT",
  share_views: "INTEGER NOT NULL DEFAULT 0",
  share_format: "TEXT NOT NULL DEFAULT 'markdown'",
  share_show_title: "INTEGER NOT NULL DEFAULT 1",
  share_show_author: "INTEGER NOT NULL DEFAULT 1",
  share_show_date: "INTEGER NOT NULL DEFAULT 1",
  share_show_views: "INTEGER NOT NULL DEFAULT 1",
  locked: "INTEGER NOT NULL DEFAULT 0"
};
var readyByDb = /* @__PURE__ */ new WeakMap();
async function init(db) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      email TEXT COLLATE NOCASE,
      name TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user',
      note_limit INTEGER NOT NULL DEFAULT 8,
      notebooks TEXT NOT NULL DEFAULT '[]',
      settings TEXT NOT NULL DEFAULT '{}',
      announcement TEXT NOT NULL DEFAULT '',
      announcement_at INTEGER,
      announcement_closed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      notebook_id TEXT,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      starred INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at INTEGER,
      share_token TEXT,
      share_expires_at INTEGER,
      share_password_hash TEXT,
      share_views INTEGER NOT NULL DEFAULT 0,
      share_format TEXT NOT NULL DEFAULT 'markdown',
      share_show_title INTEGER NOT NULL DEFAULT 1,
      share_show_author INTEGER NOT NULL DEFAULT 1,
      share_show_date INTEGER NOT NULL DEFAULT 1,
      share_show_views INTEGER NOT NULL DEFAULT 1,
      locked INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`
  ];
  await db.batch(statements.map((sql) => db.prepare(sql)));
  const usersInfo = await db.prepare("PRAGMA table_info(users)").all();
  const userCols = new Set((usersInfo.results || []).map((row) => row.name));
  for (const [name, definition] of Object.entries(USER_COLUMNS)) {
    if (!userCols.has(name)) {
      await db.prepare(`ALTER TABLE users ADD COLUMN ${name} ${definition}`).run();
    }
  }
  const notesInfo = await db.prepare("PRAGMA table_info(notes)").all();
  const noteCols = new Set((notesInfo.results || []).map((row) => row.name));
  for (const [name, definition] of Object.entries(NOTE_COLUMNS)) {
    if (!noteCols.has(name)) {
      await db.prepare(`ALTER TABLE notes ADD COLUMN ${name} ${definition}`).run();
    }
  }
  await db.batch([
    db.prepare("CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, updated_at DESC)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_notes_share ON notes(share_token)")
  ]);
  try {
    await db.prepare(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL AND email <> ''"
    ).run();
  } catch {
  }
  await db.prepare("UPDATE users SET note_limit = 8 WHERE role = 'user' AND (note_limit IS NULL OR note_limit <= 0)").run();
}
function ensureSchema(env) {
  const db = env.DB;
  let pending = readyByDb.get(db);
  if (!pending) {
    pending = init(db).catch((error) => {
      readyByDb.delete(db);
      throw error;
    });
    readyByDb.set(db, pending);
  }
  return pending;
}
function parseJson(value, fallback) {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email || "",
    name: row.name || row.username,
    role: row.role || "user",
    noteLimit: Number(row.note_limit) || 0,
    plan: row.role || "free",
    createdAt: Number(row.created_at) || 0
  };
}
function publicNote(row) {
  if (!row) return null;
  const shareFormat = normalizeShareFormat(row.share_format);
  return {
    id: row.id,
    userId: row.user_id,
    notebookId: row.notebook_id || null,
    title: row.title || "",
    content: row.content || "",
    tags: parseJson(row.tags, []),
    starred: Boolean(row.starred),
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    deleted: Boolean(row.deleted),
    deletedAt: row.deleted_at || null,
    locked: Boolean(row.locked),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    share: row.share_token ? {
      token: row.share_token,
      createdAt: Number(row.created_at) || 0,
      expiresAt: row.share_expires_at || null,
      hasPassword: Boolean(row.share_password_hash),
      views: Number(row.share_views) || 0,
      format: shareFormat,
      showTitle: row.share_show_title !== 0,
      showAuthor: row.share_show_author !== 0,
      showDate: row.share_show_date !== 0,
      showViews: row.share_show_views !== 0,
      url: `share.html?token=${encodeURIComponent(row.share_token)}`
    } : null
  };
}
var SHARE_FORMATS = /* @__PURE__ */ new Set(["text", "markdown"]);
function normalizeShareFormat(value) {
  if (value === "plain" || value === "text-page") return "text";
  if (value === "js" || value === "html") return "markdown";
  return SHARE_FORMATS.has(value) ? value : "markdown";
}

// worker/src/security.js
var encoder = new TextEncoder();
var ITERATIONS = 2e4;
var LEGACY_ITERATIONS = 1e5;
function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function b64urlEncode(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(text) {
  const base64 = String(text).replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}
function randomHex(bytes = 16) {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}
async function hashPassword(password, salt = randomHex(16), iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(String(password)), "PBKDF2", false, [
    "deriveBits"
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(salt), iterations, hash: "SHA-256" },
    key,
    256
  );
  return `${salt}:${iterations}:${toHex(bits)}`;
}
async function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored.includes(":")) return false;
  const parts = stored.split(":");
  const legacy = parts.length === 2;
  const salt = parts[0];
  const iterations = legacy ? LEGACY_ITERATIONS : Number(parts[1]);
  const expected = legacy ? parts[1] : parts[2];
  if (!salt || !expected || !Number.isFinite(iterations) || iterations <= 0) return false;
  const actual = (await hashPassword(password, salt, iterations)).split(":")[2];
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
async function hmacKey(secret2) {
  return crypto.subtle.importKey("raw", encoder.encode(secret2), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ]);
}
async function signToken(userId, secret2, ttlMs = 30 * 864e5) {
  const payload = b64urlEncode(
    encoder.encode(
      JSON.stringify({ sub: userId, exp: Date.now() + ttlMs, iat: Date.now() })
    )
  );
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret2), encoder.encode(payload));
  return `${payload}.${b64urlEncode(signature)}`;
}
async function verifyToken(token, secret2) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [payload, signature] = token.split(".");
  try {
    const expected = await crypto.subtle.sign("HMAC", await hmacKey(secret2), encoder.encode(payload));
    const actual = b64urlDecode(signature);
    if (actual.length !== expected.byteLength) return null;
    let diff = 0;
    const view = new Uint8Array(expected);
    for (let i = 0; i < view.length; i += 1) diff |= view[i] ^ actual[i];
    if (diff !== 0) return null;
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    if (!data.sub || data.exp && data.exp < Date.now()) return null;
    return String(data.sub);
  } catch {
    return null;
  }
}

// worker/src/routes.js
var ApiError = class extends Error {
  constructor(message, status = 400, code = "") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
};
var UNLIMITED_ROLES = /* @__PURE__ */ new Set(["owner", "admin", "premium", "local"]);
var USERNAME_RE = /^[a-zA-Z0-9_\u4e00-\u9fa5-]{3,20}$/;
var MAX_ANNOUNCEMENT = 500;
var MAX_CONTENT = 5e5;
var MAX_IMPORT_NOTES = 1e3;
var MAX_IMPORT_NOTEBOOKS = 200;
var SHARE_FORMATS2 = /* @__PURE__ */ new Set(["text", "markdown"]);
var REMEMBER_TTL = 7 * 864e5;
var SESSION_TTL = 24 * 36e5;
function tokenTtl(remember) {
  return remember ? REMEMBER_TTL : SESSION_TTL;
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}
function secret(env) {
  const value = env.TOKEN_SECRET;
  if (!value || String(value).length < 16) {
    throw new ApiError("\u670D\u52A1\u7AEF\u672A\u914D\u7F6E TOKEN_SECRET\uFF0C\u8BF7\u5148\u5B8C\u6210\u90E8\u7F72\u914D\u7F6E\u3002", 500, "server_misconfigured");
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
    return await request.json() || {};
  } catch {
    return {};
  }
}
function cleanContent(value) {
  const text = String(value ?? "");
  if (text.length > MAX_CONTENT) {
    throw new ApiError("\u7B14\u8BB0\u5185\u5BB9\u8FC7\u5927\uFF0C\u8BF7\u62C6\u5206\u540E\u518D\u4FDD\u5B58\u3002", 413, "too_large");
  }
  return text;
}
function htmlToText(html) {
  return String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();
}
function textResponse(text, status = 200) {
  return new Response(text, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
function normalizeShareFormat2(value) {
  if (value === "plain" || value === "text-page") return "text";
  if (value === "js" || value === "html") return "markdown";
  return SHARE_FORMATS2.has(value) ? value : "markdown";
}
function shareDisplay(row) {
  return {
    title: row.share_show_title !== 0,
    author: row.share_show_author !== 0,
    date: row.share_show_date !== 0,
    views: row.share_show_views !== 0
  };
}
function safeDecode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}
async function getSiteConfig(db) {
  const row = await db.prepare(
    "SELECT registration_closed, invite_token, invite_expires_at, service_closed, announcement_closed, admin_manage_enabled FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
  ).first();
  return {
    registrationClosed: Boolean(row?.registration_closed),
    inviteToken: row?.invite_token || "",
    inviteExpiresAt: Number(row?.invite_expires_at) || 0,
    serviceClosed: Boolean(row?.service_closed),
    announcementClosed: Boolean(row?.announcement_closed),
    adminManageEnabled: Boolean(row?.admin_manage_enabled)
  };
}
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
async function publicSite(env) {
  const site = await getSiteConfig(env.DB);
  return json({
    site: {
      registrationClosed: site.registrationClosed,
      serviceClosed: site.serviceClosed
    }
  });
}
async function requireAdminManage(env, user) {
  if (user.role !== "admin") return;
  if (!(await getSiteConfig(env.DB)).adminManageEnabled) {
    throw new ApiError("\u7AD9\u957F\u5C1A\u672A\u5F00\u542F\u7BA1\u7406\u5458\u7BA1\u7406\u529F\u80FD", 403, "admin_manage_disabled");
  }
}
function assertManageableTarget(user, target) {
  if (!target) throw new ApiError("\u7528\u6237\u4E0D\u5B58\u5728", 404, "not_found");
  if (target.role === "owner") throw new ApiError("\u4E0D\u80FD\u7BA1\u7406\u7AD9\u957F\u8D26\u53F7", 403, "forbidden");
  if (target.id === user.id) {
    throw new ApiError("\u4E0D\u80FD\u7BA1\u7406\u81EA\u5DF1\u7684\u8D26\u53F7\uFF0C\u8BF7\u4F7F\u7528\u8D26\u6237\u8BBE\u7F6E\u3002", 403, "forbidden");
  }
  if (user.role === "admin" && target.role === "admin") {
    throw new ApiError("\u7BA1\u7406\u5458\u4E0D\u80FD\u7BA1\u7406\u5176\u4ED6\u7BA1\u7406\u5458", 403, "forbidden");
  }
}
async function currentUser(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const id = await verifyToken(token, secret(env));
  if (!id) throw new ApiError("\u767B\u5F55\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55", 401, "unauthorized");
  const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!row) throw new ApiError("\u767B\u5F55\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55", 401, "unauthorized");
  if (row.role !== "owner" && (await getSiteConfig(env.DB)).serviceClosed) {
    throw new ApiError("\u670D\u52A1\u5DF2\u5173\u95ED\uFF0C\u4EC5\u7AD9\u957F\u53EF\u4EE5\u767B\u5F55\u4F7F\u7528\u3002", 403, "service_closed");
  }
  return row;
}
function requireRole(user, roles) {
  if (!roles.includes(user.role)) {
    throw new ApiError("\u6CA1\u6709\u6267\u884C\u6B64\u64CD\u4F5C\u7684\u6743\u9650", 403, "forbidden");
  }
}
async function countNotes(db, userId) {
  const result = await db.prepare("SELECT COUNT(*) AS n FROM notes WHERE user_id = ? AND deleted = 0").bind(userId).first();
  return Number(result?.n) || 0;
}
async function enforceNoteLimit(db, user, extra = 1) {
  if (isUnlimited(user.role)) return;
  const used = await countNotes(db, user.id);
  if (used + extra > noteLimitOf(user)) {
    throw new ApiError(
      `\u666E\u901A\u8D26\u53F7\u6700\u591A\u4FDD\u5B58 ${noteLimitOf(user)} \u7BC7\u7B14\u8BB0\uFF0C\u56DE\u6536\u7AD9\u4E2D\u7684\u7B14\u8BB0\u4E0D\u8BA1\u6570\u3002`,
      403,
      "note_limit"
    );
  }
}
function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${randomHex(4)}`;
}
async function register(request, env) {
  const data = await body(request);
  const site = await getSiteConfig(env.DB);
  if (site.serviceClosed) {
    throw new ApiError("\u670D\u52A1\u5DF2\u5173\u95ED\uFF0C\u6682\u65F6\u65E0\u6CD5\u6CE8\u518C\u3002", 403, "service_closed");
  }
  const invite = String(data.invite || "").trim();
  const usedInvite = inviteMatches(site, invite);
  if (site.registrationClosed && !usedInvite) {
    throw new ApiError("\u6CE8\u518C\u5DF2\u5173\u95ED", 403, "registration_closed");
  }
  const username = String(data.username || "").trim();
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "");
  const name = String(data.name || "").trim();
  if (!USERNAME_RE.test(username)) {
    throw new ApiError("\u7528\u6237\u540D\u9700\u4E3A 3\u201320 \u4E2A\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u3001\u77ED\u6A2A\u7EBF\u6216\u4E2D\u6587");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError("\u90AE\u7BB1\u683C\u5F0F\u4E0D\u6B63\u786E");
  }
  if (password.length < 8) throw new ApiError("\u5BC6\u7801\u81F3\u5C11\u9700\u8981 8 \u4E2A\u5B57\u7B26");
  const exists = await env.DB.prepare(
    "SELECT id FROM users WHERE username = ? COLLATE NOCASE OR (email <> '' AND email = ? COLLATE NOCASE)"
  ).bind(username, email).first();
  if (exists) throw new ApiError("\u7528\u6237\u540D\u6216\u90AE\u7BB1\u5DF2\u88AB\u6CE8\u518C", 409, "conflict");
  const id = uid("u");
  const now = Date.now();
  try {
    await env.DB.prepare(
      `INSERT INTO users
        (id, username, email, name, password_hash, role, note_limit, notebooks, settings, announcement, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, (SELECT CASE WHEN COUNT(*) = 0 THEN 'owner' ELSE 'user' END FROM users), 8, '[]', '{}', '', ?, ?)`
    ).bind(id, username, email, name || username, await hashPassword(password), now, now).run();
  } catch (error) {
    if (/UNIQUE|constraint/i.test(String(error?.message || ""))) {
      throw new ApiError("\u7528\u6237\u540D\u6216\u90AE\u7BB1\u5DF2\u88AB\u6CE8\u518C", 409, "conflict");
    }
    throw error;
  }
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
  ).bind(loginValue, loginValue).first();
  if (!row || !await verifyPassword(password, row.password_hash)) {
    throw new ApiError("\u7528\u6237\u540D\u6216\u5BC6\u7801\u4E0D\u6B63\u786E", 401, "invalid_credentials");
  }
  if (row.role !== "owner" && (await getSiteConfig(env.DB)).serviceClosed) {
    throw new ApiError("\u670D\u52A1\u5DF2\u5173\u95ED\uFF0C\u4EC5\u7AD9\u957F\u53EF\u4EE5\u767B\u5F55\u4F7F\u7528\u3002", 403, "service_closed");
  }
  return json({ user: publicUser(row), token: await signToken(row.id, secret(env), tokenTtl(data.remember)) });
}
async function updateProfile(request, env, user) {
  const data = await body(request);
  const patch = {};
  if (typeof data.name === "string") {
    const name = data.name.trim();
    if (!name || name.length > 40) throw new ApiError("\u6635\u79F0\u957F\u5EA6\u9700\u8981\u5728 1\u201340 \u4E2A\u5B57\u7B26\u4E4B\u95F4");
    patch.name = name;
  }
  if (typeof data.email === "string") {
    const email = data.email.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError("\u90AE\u7BB1\u683C\u5F0F\u4E0D\u6B63\u786E");
    if (email) {
      const taken = await env.DB.prepare(
        "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id <> ?"
      ).bind(email, user.id).first();
      if (taken) throw new ApiError("\u90AE\u7BB1\u5DF2\u88AB\u5176\u4ED6\u8D26\u53F7\u4F7F\u7528", 409, "conflict");
    }
    patch.email = email;
  }
  if (Object.keys(patch).length) {
    await env.DB.prepare(
      `UPDATE users SET name = ?, email = ?, updated_at = ? WHERE id = ?`
    ).bind(patch.name ?? user.name, (patch.email ?? user.email) || "", Date.now(), user.id).run();
  }
  const updated = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
  return json({ user: publicUser(updated) });
}
async function changePassword(request, env, user) {
  const data = await body(request);
  if (!await verifyPassword(data.oldPassword || "", user.password_hash)) {
    throw new ApiError("\u5F53\u524D\u5BC6\u7801\u4E0D\u6B63\u786E");
  }
  const next = String(data.newPassword || "");
  if (next.length < 8) throw new ApiError("\u65B0\u5BC6\u7801\u81F3\u5C11\u9700\u8981 8 \u4E2A\u5B57\u7B26");
  if (next === String(data.oldPassword || "")) throw new ApiError("\u65B0\u5BC6\u7801\u4E0D\u80FD\u4E0E\u5F53\u524D\u5BC6\u7801\u76F8\u540C");
  await env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(next), Date.now(), user.id).run();
  return json({ ok: true });
}
async function deleteAccount(request, env, user) {
  if (user.role === "owner") {
    throw new ApiError("\u7AD9\u957F\u8D26\u53F7\u65E0\u6CD5\u81EA\u52A9\u5220\u9664\uFF0C\u8BF7\u5148\u79FB\u4EA4\u7AD9\u957F\u8EAB\u4EFD\u3002", 403, "owner_protected");
  }
  const data = await body(request);
  if (!await verifyPassword(data.password || "", user.password_hash)) {
    throw new ApiError("\u5BC6\u7801\u4E0D\u6B63\u786E\uFF0C\u65E0\u6CD5\u5220\u9664\u8D26\u53F7", 403, "invalid_password");
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notes WHERE user_id = ?").bind(user.id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id)
  ]);
  return json({ ok: true });
}
async function listNotes(env, user) {
  const result = await env.DB.prepare(
    "SELECT * FROM notes WHERE user_id = ? ORDER BY updated_at DESC"
  ).bind(user.id).all();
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
    updated_at: now
  };
  await env.DB.prepare(
    `INSERT INTO notes
      (id, user_id, notebook_id, title, content, tags, starred, pinned, archived, deleted, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)`
  ).bind(
    note.id,
    note.user_id,
    note.notebook_id,
    note.title,
    note.content,
    note.tags,
    note.created_at,
    note.updated_at
  ).run();
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ?").bind(note.id).first();
  return json({ note: publicNote(row) }, 201);
}
async function findOwnNote(env, user, id) {
  const row = await env.DB.prepare("SELECT * FROM notes WHERE id = ? AND user_id = ?").bind(id, user.id).first();
  if (!row) throw new ApiError("\u7B14\u8BB0\u4E0D\u5B58\u5728", 404, "not_found");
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
  ).bind(...fields.map((key) => patch[key]), id, user.id).run();
  if (result?.meta?.changes === 0) throw new ApiError("\u7B14\u8BB0\u4E0D\u5B58\u5728", 404, "not_found");
  return json({ note: publicNote(await findOwnNote(env, user, id)) });
}
async function trashNote(env, user, id) {
  await findOwnNote(env, user, id);
  await env.DB.prepare(
    "UPDATE notes SET deleted = 1, deleted_at = ?, pinned = 0, updated_at = ? WHERE id = ? AND user_id = ?"
  ).bind(Date.now(), Date.now(), id, user.id).run();
  return json({ note: publicNote(await findOwnNote(env, user, id)) });
}
async function restoreNote(env, user, id) {
  const row = await findOwnNote(env, user, id);
  if (!isUnlimited(user.role) && await countNotes(env.DB, user.id) >= noteLimitOf(user)) {
    throw new ApiError(`\u666E\u901A\u8D26\u53F7\u6700\u591A\u4FDD\u5B58 ${noteLimitOf(user)} \u7BC7\u7B14\u8BB0\u3002`, 403, "note_limit");
  }
  await env.DB.prepare(
    "UPDATE notes SET deleted = 0, deleted_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?"
  ).bind(Date.now(), id, user.id).run();
  return json({ note: publicNote(await findOwnNote(env, user, id)) });
}
async function deleteNote(env, user, id) {
  await findOwnNote(env, user, id);
  await env.DB.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").bind(id, user.id).run();
  return json({ ok: true });
}
async function emptyTrash(env, user) {
  const result = await env.DB.prepare("DELETE FROM notes WHERE user_id = ? AND deleted = 1").bind(user.id).run();
  return json({ deleted: Number(result?.changes) || 0 });
}
async function shareNote(request, env, user, id, origin) {
  const existing = await findOwnNote(env, user, id);
  const data = await body(request);
  const days = Math.max(0, Math.min(3650, Number(data.expiresInDays) || 0));
  const password = String(data.password || "").slice(0, 40);
  const keepPassword = Boolean(data.keepPassword);
  const format = SHARE_FORMATS2.has(data.format) ? data.format : "markdown";
  const custom = String(data.token || "").trim();
  if (custom && !UNLIMITED_ROLES.has(user.role)) {
    return json({ error: "\u81EA\u5B9A\u4E49\u94FE\u63A5\u540E\u7F00\u4EC5\u5BF9\u9AD8\u7EA7\u7528\u6237\u5F00\u653E" }, 403);
  }
  let token = existing.share_token || uid("sh");
  if (custom) {
    if (!/^[A-Za-z0-9_-]{4,32}$/.test(custom)) {
      return json({ error: "\u94FE\u63A5\u540E\u7F00\u53EA\u80FD\u4F7F\u7528 4-32 \u4F4D\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF" }, 400);
    }
    const clash = await env.DB.prepare("SELECT id FROM notes WHERE share_token = ? AND id <> ?").bind(custom, id).first();
    if (clash) return json({ error: "\u8FD9\u4E2A\u94FE\u63A5\u540E\u7F00\u5DF2\u88AB\u5360\u7528" }, 409);
    token = custom;
  }
  const passwordHash = password ? await hashPassword(password) : keepPassword ? existing.share_password_hash : null;
  const show = {
    title: data.showTitle !== false,
    author: data.showAuthor !== false,
    date: data.showDate !== false,
    views: data.showViews !== false
  };
  const expiresAt = days > 0 ? Date.now() + days * 864e5 : null;
  await env.DB.prepare(
    `UPDATE notes SET share_token = ?, share_expires_at = ?, share_password_hash = ?, share_format = ?,
       share_show_title = ?, share_show_author = ?, share_show_date = ?, share_show_views = ?
     WHERE id = ? AND user_id = ?`
  ).bind(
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
  ).run();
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
      url: url.toString()
    },
    note: publicNote(await findOwnNote(env, user, id))
  });
}
async function revokeShare(env, user, id) {
  await findOwnNote(env, user, id);
  await env.DB.prepare(
    "UPDATE notes SET share_token = NULL, share_expires_at = NULL, share_password_hash = NULL, share_views = 0, share_format = 'markdown', share_show_title = 1, share_show_author = 1, share_show_date = 1, share_show_views = 1 WHERE id = ? AND user_id = ?"
  ).bind(id, user.id).run();
  return json({ ok: true });
}
async function rawShare(env, token) {
  if ((await getSiteConfig(env.DB)).serviceClosed) {
    return textResponse("\u670D\u52A1\u5DF2\u5173\u95ED\uFF0C\u5206\u4EAB\u94FE\u63A5\u6682\u65F6\u65E0\u6CD5\u8BBF\u95EE\u3002", 503);
  }
  const row = await env.DB.prepare("SELECT * FROM notes WHERE share_token = ?").bind(token).first();
  if (!row) return textResponse("\u5206\u4EAB\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u64A4\u9500", 404);
  if (row.share_expires_at && row.share_expires_at < Date.now()) {
    return textResponse("\u5206\u4EAB\u94FE\u63A5\u5DF2\u8FC7\u671F", 410);
  }
  if (row.share_password_hash) {
    return textResponse("\u6B64\u5206\u4EAB\u9700\u8981\u8BBF\u95EE\u5BC6\u7801\uFF0C\u8BF7\u4F7F\u7528\u7F51\u9875\u94FE\u63A5\u67E5\u770B\u3002", 403);
  }
  await env.DB.prepare("UPDATE notes SET share_views = share_views + 1 WHERE id = ?").bind(row.id).run();
  return textResponse(htmlToText(row.content));
}
async function getShare(env, token) {
  const row = await env.DB.prepare("SELECT * FROM notes WHERE share_token = ?").bind(token).first();
  if (!row) throw new ApiError("\u5206\u4EAB\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u64A4\u9500", 404, "not_found");
  if (row.share_expires_at && row.share_expires_at < Date.now()) {
    throw new ApiError("\u5206\u4EAB\u94FE\u63A5\u5DF2\u8FC7\u671F", 410, "expired");
  }
  const author = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(row.user_id).first();
  if (row.share_password_hash) {
    return json({
      locked: true,
      title: row.title || "\u65E0\u6807\u9898\u7B14\u8BB0",
      author: author?.name || "\u533F\u540D",
      updatedAt: Number(row.updated_at) || 0,
      display: shareDisplay(row)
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
      updatedAt: Number(row.updated_at) || 0
    },
    author: author?.name || "\u533F\u540D",
    views: (Number(row.share_views) || 0) + 1,
    format: normalizeShareFormat2(row.share_format),
    display: shareDisplay(row)
  });
}
async function unlockShare(request, env, token) {
  const data = await body(request);
  const row = await env.DB.prepare("SELECT * FROM notes WHERE share_token = ?").bind(token).first();
  if (!row) throw new ApiError("\u5206\u4EAB\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u64A4\u9500", 404, "not_found");
  if (row.share_expires_at && row.share_expires_at < Date.now()) {
    throw new ApiError("\u5206\u4EAB\u94FE\u63A5\u5DF2\u8FC7\u671F", 410, "expired");
  }
  if (!row.share_password_hash || !await verifyPassword(data.password || "", row.share_password_hash)) {
    throw new ApiError("\u8BBF\u95EE\u5BC6\u7801\u4E0D\u6B63\u786E", 401, "invalid_password");
  }
  await env.DB.prepare("UPDATE notes SET share_views = share_views + 1 WHERE id = ?").bind(row.id).run();
  const author = await env.DB.prepare("SELECT name FROM users WHERE id = ?").bind(row.user_id).first();
  return json({
    note: {
      title: row.title || "",
      content: row.content || "",
      tags: parseJson(row.tags, []),
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0
    },
    author: author?.name || "\u533F\u540D",
    views: (Number(row.share_views) || 0) + 1,
    format: normalizeShareFormat2(row.share_format),
    display: shareDisplay(row)
  });
}
async function listNotebooks(env, user) {
  return json({ notebooks: parseJson(user.notebooks, []) });
}
async function saveNotebooks(env, user, notebooks) {
  await env.DB.prepare("UPDATE users SET notebooks = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(notebooks), Date.now(), user.id).run();
}
async function createNotebook(request, env, user) {
  const data = await body(request);
  const notebooks = parseJson(user.notebooks, []);
  const item = {
    id: uid("b"),
    name: String(data.name || "\u65B0\u7B14\u8BB0\u672C").slice(0, 40),
    color: String(data.color || "#346ddb"),
    createdAt: Date.now()
  };
  notebooks.push(item);
  await saveNotebooks(env, user, notebooks);
  return json({ notebook: item }, 201);
}
async function updateNotebook(request, env, user, id) {
  const data = await body(request);
  const notebooks = parseJson(user.notebooks, []);
  const index = notebooks.findIndex((item) => String(item.id) === id);
  if (index < 0) throw new ApiError("\u7B14\u8BB0\u672C\u4E0D\u5B58\u5728", 404, "not_found");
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
  ).bind(user.id, id).run();
  return json({ ok: true });
}
async function getSettings(env, user) {
  return json({ settings: parseJson(user.settings, {}) });
}
async function saveSettings(request, env, user) {
  const data = await body(request);
  const current = parseJson(user.settings, {});
  const merged = { ...current, ...data };
  await env.DB.prepare("UPDATE users SET settings = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(merged), Date.now(), user.id).run();
  return json({ settings: merged });
}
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
  ).bind(user.id).first();
  return json({
    stats: {
      notes: Number(row?.notes) || 0,
      archived: Number(row?.archived) || 0,
      trash: Number(row?.trash) || 0,
      starred: Number(row?.starred) || 0,
      words: Number(row?.words) || 0,
      storage: Number(row?.storage) || 0
    }
  });
}
async function exportData(env, user) {
  const result = await env.DB.prepare("SELECT * FROM notes WHERE user_id = ? ORDER BY created_at").bind(user.id).all();
  return json({
    app: "\u70B9\u6211",
    version: 1,
    exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
    user: { username: user.username, email: user.email, name: user.name },
    notebooks: parseJson(user.notebooks, []),
    notes: (result.results || []).map(publicNote),
    settings: parseJson(user.settings, {})
  });
}
async function importData(request, env, user) {
  const data = await body(request);
  const incomingNotes = Array.isArray(data.notes) ? data.notes : [];
  const incomingNotebooks = Array.isArray(data.notebooks) ? data.notebooks : [];
  if (!incomingNotes.length && !incomingNotebooks.length) {
    throw new ApiError("\u6587\u4EF6\u4E2D\u6CA1\u6709\u53EF\u5BFC\u5165\u7684\u6570\u636E");
  }
  if (incomingNotes.length > MAX_IMPORT_NOTES) {
    throw new ApiError(`\u5355\u6B21\u6700\u591A\u5BFC\u5165 ${MAX_IMPORT_NOTES} \u7BC7\u7B14\u8BB0\u3002`, 413, "too_large");
  }
  if (incomingNotebooks.length > MAX_IMPORT_NOTEBOOKS) {
    throw new ApiError(`\u5355\u6B21\u6700\u591A\u5BFC\u5165 ${MAX_IMPORT_NOTEBOOKS} \u4E2A\u7B14\u8BB0\u672C\u3002`, 413, "too_large");
  }
  await enforceNoteLimit(env.DB, user, incomingNotes.length);
  const notebooks = parseJson(user.notebooks, []);
  const map = /* @__PURE__ */ new Map();
  for (const item of incomingNotebooks) {
    const notebook = {
      id: uid("b"),
      name: String(item.name || "\u5BFC\u5165\u7684\u7B14\u8BB0\u672C").slice(0, 40),
      color: String(item.color || "#346ddb"),
      createdAt: Number(item.createdAt) || Date.now()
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
      String(item.title || "\u5BFC\u5165\u7684\u7B14\u8BB0").slice(0, 200),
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
  await env.DB.prepare("UPDATE users SET settings = ? WHERE id = ?").bind(JSON.stringify(settings), user.id).run();
  return json({ ok: true });
}
async function getAnnouncement(env) {
  const site = await getSiteConfig(env.DB);
  const owner = await env.DB.prepare(
    "SELECT name, announcement, announcement_at FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
  ).first();
  const text = site.announcementClosed ? "" : owner?.announcement || "";
  return json({
    announcement: {
      text,
      author: owner?.name || "\u7AD9\u957F",
      updatedAt: text ? Number(owner?.announcement_at) || 0 : 0,
      closed: site.announcementClosed
    }
  });
}
async function setAnnouncement(request, env, user) {
  requireRole(user, ["owner"]);
  const data = await body(request);
  const text = String(data.text ?? "").trim().slice(0, MAX_ANNOUNCEMENT);
  const now = Date.now();
  await env.DB.prepare("UPDATE users SET announcement = ?, announcement_at = ? WHERE id = ?").bind(text, text ? now : null, user.id).run();
  return json({
    announcement: { text, author: user.name || "\u7AD9\u957F", updatedAt: text ? now : 0 }
  });
}
async function listManagedUsers(env, user) {
  const condition = user.role === "owner" ? "WHERE u.id <> ?1" : "WHERE u.role IN ('user', 'premium') AND u.id <> ?1";
  const result = await env.DB.prepare(
    `SELECT u.id, u.username, u.email, u.name, u.role, u.note_limit, u.created_at,
       (SELECT COUNT(*) FROM notes n WHERE n.user_id = u.id AND n.deleted = 0) AS note_count
     FROM users u ${condition} ORDER BY u.created_at ASC`
  ).bind(user.id).all();
  return json({
    users: (result.results || []).map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email || "",
      name: row.name || row.username,
      role: row.role || "user",
      noteLimit: isUnlimited(row.role) ? 0 : Number(row.note_limit) || 8,
      noteCount: Number(row.note_count) || 0,
      createdAt: Number(row.created_at) || 0
    }))
  });
}
async function setUserRole(request, env, user, id) {
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  if (!target) throw new ApiError("\u7528\u6237\u4E0D\u5B58\u5728", 404, "not_found");
  if (target.role === "owner") throw new ApiError("\u4E0D\u80FD\u4FEE\u6539\u7AD9\u957F\u8D26\u53F7", 403, "forbidden");
  if (id === user.id) throw new ApiError("\u4E0D\u80FD\u4FEE\u6539\u81EA\u5DF1\u7684\u89D2\u8272", 403, "forbidden");
  if (user.role === "admin" && target.role === "admin") {
    throw new ApiError("\u7BA1\u7406\u5458\u4E0D\u80FD\u7BA1\u7406\u5176\u4ED6\u7BA1\u7406\u5458", 403, "forbidden");
  }
  const data = await body(request);
  const role = String(data.role || "");
  const allowed = user.role === "owner" ? ["admin", "premium", "user"] : ["premium", "user"];
  if (!allowed.includes(role)) throw new ApiError("\u65E0\u6CD5\u8BBE\u7F6E\u8BE5\u89D2\u8272", 403, "forbidden");
  await env.DB.prepare("UPDATE users SET role = ?, note_limit = ?, updated_at = ? WHERE id = ?").bind(role, role === "user" ? 8 : 0, Date.now(), id).run();
  return json({ user: publicUser(await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first()) });
}
async function setUserPassword(request, env, user, id) {
  requireRole(user, ["owner", "admin"]);
  await requireAdminManage(env, user);
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  assertManageableTarget(user, target);
  const data = await body(request);
  const password = String(data.password || "");
  if (password.length < 8) throw new ApiError("\u65B0\u5BC6\u7801\u81F3\u5C11\u9700\u8981 8 \u4E2A\u5B57\u7B26");
  if (password.length > 200) throw new ApiError("\u65B0\u5BC6\u7801\u4E0D\u80FD\u8D85\u8FC7 200 \u4E2A\u5B57\u7B26");
  await env.DB.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(password), Date.now(), id).run();
  return json({ ok: true });
}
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
    registrationClosed: typeof data.registrationClosed === "boolean" ? data.registrationClosed : current.registrationClosed,
    serviceClosed: typeof data.serviceClosed === "boolean" ? data.serviceClosed : current.serviceClosed,
    announcementClosed: typeof data.announcementClosed === "boolean" ? data.announcementClosed : current.announcementClosed,
    adminManageEnabled: typeof data.adminManageEnabled === "boolean" ? data.adminManageEnabled : current.adminManageEnabled
  };
  let inviteToken = current.inviteToken;
  let inviteExpiresAt = current.inviteExpiresAt;
  if (data.inviteAction === "generate") {
    inviteToken = randomHex(16);
    inviteExpiresAt = Date.now() + 864e5;
  } else if (data.inviteAction === "revoke") {
    inviteToken = "";
    inviteExpiresAt = 0;
  }
  await env.DB.prepare(
    `UPDATE users SET registration_closed = ?, service_closed = ?, announcement_closed = ?,
       admin_manage_enabled = ?, invite_token = ?, invite_expires_at = ?, updated_at = ? WHERE id = ?`
  ).bind(
    site.registrationClosed ? 1 : 0,
    site.serviceClosed ? 1 : 0,
    site.announcementClosed ? 1 : 0,
    site.adminManageEnabled ? 1 : 0,
    inviteToken || null,
    inviteExpiresAt || null,
    Date.now(),
    user.id
  ).run();
  return json({ site: { ...site, inviteToken, inviteExpiresAt } });
}
async function deleteManagedUser(env, user, id) {
  requireRole(user, ["owner", "admin"]);
  await requireAdminManage(env, user);
  const target = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  assertManageableTarget(user, target);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM notes WHERE user_id = ?").bind(id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id)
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
    )
  ]);
  return json({ ok: true });
}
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
    ).bind(Date.now(), user.id)
  ]);
  return json({ ok: true });
}
async function handleRequest(request, env) {
  await ensureSchema(env);
  const path = new URL(request.url).pathname;
  const method = request.method;
  if (path === "/api/health") return json({ ok: true });
  if (path.startsWith("/s/") && method === "GET") {
    let token = "";
    try {
      token = decodeURIComponent(path.slice(3));
    } catch {
      return textResponse("\u5206\u4EAB\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u64A4\u9500", 404);
    }
    return rawShare(env, token);
  }
  if (path.startsWith("/api/share/")) {
    if ((await getSiteConfig(env.DB)).serviceClosed) {
      throw new ApiError("\u670D\u52A1\u5DF2\u5173\u95ED\uFF0C\u5206\u4EAB\u94FE\u63A5\u6682\u65F6\u65E0\u6CD5\u8BBF\u95EE\u3002", 503, "service_closed");
    }
    let token;
    try {
      token = decodeURIComponent(path.slice("/api/share/".length));
    } catch {
      throw new ApiError("\u5206\u4EAB\u4E0D\u5B58\u5728\u6216\u5DF2\u88AB\u64A4\u9500", 404, "not_found");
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
  throw new ApiError("\u63A5\u53E3\u4E0D\u5B58\u5728", 404, "not_found");
}

// worker/src/index.js
function corsHeaders(request, env) {
  const origin = env.CORS_ORIGIN || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    ...origin === "*" ? {} : { "Access-Control-Allow-Credentials": "true", Vary: "Origin" }
  };
}
function errorResponse(error, request, env) {
  const status = error instanceof ApiError ? error.status : 500;
  const payload = {
    error: status === 500 ? "\u670D\u52A1\u5668\u6682\u65F6\u4E0D\u53EF\u7528" : error.message,
    code: error instanceof ApiError ? error.code : "internal"
  };
  if (status === 500) console.error(error);
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(request, env) }
  });
}
var index_default = {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    try {
      const response = await handleRequest(request, env);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }
};
export {
  index_default as default
};