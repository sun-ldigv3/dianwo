const USER_COLUMNS = {
  role: "TEXT NOT NULL DEFAULT 'user'",
  note_limit: "INTEGER NOT NULL DEFAULT 8",
  notebooks: "TEXT NOT NULL DEFAULT '[]'",
  settings: "TEXT NOT NULL DEFAULT '{}'",
  announcement: "TEXT NOT NULL DEFAULT ''",
  announcement_at: "INTEGER",
  announcement_closed: "INTEGER NOT NULL DEFAULT 0",
  registration_closed: "INTEGER NOT NULL DEFAULT 0",
  service_closed: "INTEGER NOT NULL DEFAULT 0",
  updated_at: "INTEGER NOT NULL DEFAULT 0",
};

const NOTE_COLUMNS = {
  share_token: "TEXT",
  share_expires_at: "INTEGER",
  share_password_hash: "TEXT",
  share_views: "INTEGER NOT NULL DEFAULT 0",
  share_format: "TEXT NOT NULL DEFAULT 'markdown'",
};

const readyByDb = new WeakMap();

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
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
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
    db.prepare("CREATE INDEX IF NOT EXISTS idx_notes_share ON notes(share_token)"),
  ]);

  // Best effort: an old database may contain duplicate emails.
  try {
    await db
      .prepare(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL AND email <> ''"
      )
      .run();
  } catch {
    /* keep existing data if the index cannot be created */
  }

  await db.prepare("UPDATE users SET note_limit = 8 WHERE role = 'user' AND (note_limit IS NULL OR note_limit <= 0)").run();
}

/** Cached per database binding so normal requests do not re-run DDL. */
export function ensureSchema(env) {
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

export function parseJson(value, fallback) {
  if (typeof value !== "string" || !value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email || "",
    name: row.name || row.username,
    role: row.role || "user",
    noteLimit: Number(row.note_limit) || 0,
    plan: row.role || "free",
    createdAt: Number(row.created_at) || 0,
  };
}

export function publicNote(row) {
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
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    share: row.share_token
      ? {
          token: row.share_token,
          createdAt: Number(row.created_at) || 0,
          expiresAt: row.share_expires_at || null,
          hasPassword: Boolean(row.share_password_hash),
          views: Number(row.share_views) || 0,
          format: shareFormat,
          // Relative so it works on any deployment host; the client absolutises it.
          url:
            shareFormat === "text"
              ? `/s/${encodeURIComponent(row.share_token)}`
              : `share.html?token=${encodeURIComponent(row.share_token)}`,
        }
      : null,
  };
}

const SHARE_FORMATS = new Set(["text", "text-page", "markdown", "html"]);

function normalizeShareFormat(value) {
  if (value === "plain") return "text-page";
  if (value === "js") return "markdown";
  return SHARE_FORMATS.has(value) ? value : "markdown";
}

export function publicNotebook(item) {
  return {
    id: String(item.id || ""),
    name: String(item.name || "新笔记本"),
    color: String(item.color || "#346ddb"),
    createdAt: Number(item.createdAt) || Date.now(),
  };
}