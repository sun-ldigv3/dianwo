-- Reference schema. The Worker creates these tables automatically on first
-- request and adds missing columns to older databases.

CREATE TABLE IF NOT EXISTS users (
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
  registration_closed INTEGER NOT NULL DEFAULT 0,
  invite_token TEXT,
  invite_expires_at INTEGER,
  service_closed INTEGER NOT NULL DEFAULT 0,
  admin_manage_enabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS notes (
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
);

CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_share ON notes(share_token);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL AND email <> '';