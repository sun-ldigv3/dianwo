import { uid } from "./utils.js";

const KEYS = {
  users: "dianwo.users.v1",
  notes: "dianwo.notes.v1",
  notebooks: "dianwo.notebooks.v1",
  settings: "dianwo.settings.v1",
  session: "dianwo.session.v1",
  announcement: "dianwo.announcement.v1",
  site: "dianwo.site.v1",
  seeded: "dianwo.seeded.v1",
  version: "dianwo.version.v1",
};

export const DATA_VERSION = 1;

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn("localStorage write failed", error);
  }
}

function readSession() {
  try {
    const raw = sessionStorage.getItem(KEYS.session);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeSession(value) {
  try {
    sessionStorage.setItem(KEYS.session, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

function clearSession() {
  try {
    sessionStorage.removeItem(KEYS.session);
  } catch {
    /* ignore */
  }
}

export function simpleHash(value = "") {
  let hash = 0x811c9dc5;
  const source = `dianwo::${value}`;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/* ------------------------------ Collections ------------------------------ */

export const users = {
  all: () => read(KEYS.users, []),
  save: (list) => write(KEYS.users, list),
  findById(id) {
    return this.all().find((user) => user.id === id) || null;
  },
  findByLogin(login) {
    const value = String(login || "").trim().toLowerCase();
    return (
      this.all().find(
        (user) =>
          user.username.toLowerCase() === value || (user.email || "").toLowerCase() === value
      ) || null
    );
  },
  create({ username, email, passwordHash, name }) {
    const list = this.all();
    const user = {
      id: uid("u"),
      username,
      email: email || "",
      name: name || username,
      passwordHash,
      role: "user",
      noteLimit: 8,
      plan: "free",
      createdAt: Date.now(),
    };
    list.push(user);
    this.save(list);
    return user;
  },
  update(id, patch) {
    const list = this.all();
    const index = list.findIndex((user) => user.id === id);
    if (index < 0) return null;
    list[index] = { ...list[index], ...patch };
    this.save(list);
    return list[index];
  },
};

export const notes = {
  all: () => read(KEYS.notes, []),
  save: (list) => write(KEYS.notes, list),
  forUser(userId) {
    return this.all().filter((note) => note.userId === userId);
  },
  find(userId, id) {
    return this.all().find((note) => note.id === id && note.userId === userId) || null;
  },
  create(userId, data = {}) {
    const now = Date.now();
    const note = {
      id: uid("n"),
      userId,
      notebookId: data.notebookId || null,
      title: data.title || "",
      content: data.content || "",
      tags: Array.isArray(data.tags) ? data.tags : [],
      starred: Boolean(data.starred),
      pinned: Boolean(data.pinned),
      archived: Boolean(data.archived),
      locked: Boolean(data.locked),
      deleted: false,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      ...data,
    };
    const list = this.all();
    list.unshift(note);
    this.save(list);
    return note;
  },
  update(userId, id, patch = {}) {
    const list = this.all();
    const index = list.findIndex((note) => note.id === id && note.userId === userId);
    if (index < 0) return null;
    const metaOnly = Object.keys(patch).every((key) =>
      ["locked", "starred", "pinned", "share"].includes(key)
    );
    list[index] = {
      ...list[index],
      ...patch,
      updatedAt: patch.updatedAt ?? (metaOnly ? list[index].updatedAt : Date.now()),
    };
    this.save(list);
    return list[index];
  },
  remove(userId, id) {
    const list = this.all();
    const next = list.filter((note) => !(note.id === id && note.userId === userId));
    this.save(next);
    return next.length !== list.length;
  },
  trash(userId, id) {
    return this.update(userId, id, {
      deleted: true,
      deletedAt: Date.now(),
      pinned: false,
    });
  },
  restore(userId, id) {
    return this.update(userId, id, { deleted: false, deletedAt: null });
  },
};

export const notebooks = {
  all: () => read(KEYS.notebooks, []),
  save: (list) => write(KEYS.notebooks, list),
  forUser(userId) {
    return this.all().filter((notebook) => notebook.userId === userId);
  },
  find(userId, id) {
    return this.all().find((notebook) => notebook.id === id && notebook.userId === userId) || null;
  },
  create(userId, data = {}) {
    const notebook = {
      id: uid("b"),
      userId,
      name: data.name || "新笔记本",
      color: data.color || "#346ddb",
      createdAt: Date.now(),
    };
    const list = this.all();
    list.push(notebook);
    this.save(list);
    return notebook;
  },
  update(userId, id, patch = {}) {
    const list = this.all();
    const index = list.findIndex((notebook) => notebook.id === id && notebook.userId === userId);
    if (index < 0) return null;
    list[index] = { ...list[index], ...patch };
    this.save(list);
    return list[index];
  },
  remove(userId, id) {
    const list = this.all();
    this.save(list.filter((notebook) => !(notebook.id === id && notebook.userId === userId)));
    const allNotes = thisNotes();
    let changed = false;
    for (const note of allNotes) {
      if (note.userId === userId && note.notebookId === id) {
        note.notebookId = null;
        changed = true;
      }
    }
    if (changed) notes.save(allNotes);
  },
};

function thisNotes() {
  return notes.all();
}

export const settings = {
  all: () => read(KEYS.settings, {}),
  forUser(userId) {
    const all = this.all();
    return {
      defaultEditorMode: "plain",
      autosave: false,
      autosaveDelay: 5,
      dateFormat: "relative",
      showStorage: false,
      spellcheck: false,
      sort: "updated",
      showWordCount: true,
      confirmDelete: true,
      ...(all[userId] || {}),
    };
  },
  save(userId, patch) {
    const all = this.all();
    all[userId] = { ...(all[userId] || {}), ...patch };
    write(KEYS.settings, all);
    return all[userId];
  },
};

export const announcement = {
  get() {
    return read(KEYS.announcement, { text: "", author: "", updatedAt: 0, closed: false });
  },
  set(text, author) {
    const clean = String(text || "").trim().slice(0, 500);
    const value = {
      text: clean,
      author: author || "站长",
      updatedAt: clean ? Date.now() : 0,
      closed: this.get().closed || false,
    };
    write(KEYS.announcement, value);
    return value;
  },
};

export const siteConfig = {
  get() {
    return read(KEYS.site, {
      registrationClosed: false,
      inviteToken: "",
      inviteExpiresAt: 0,
      serviceClosed: false,
      announcementClosed: false,
      adminManageEnabled: false,
    });
  },
  set(patch) {
    const value = { ...this.get(), ...patch };
    write(KEYS.site, value);
    return value;
  },
};

export const session = {
  get() {
    const local = read(KEYS.session, null);
    const memory = readSession();
    const data = local || memory;
    if (!data) return null;
    if (data.expiresAt && data.expiresAt < Date.now()) {
      this.clear();
      return null;
    }
    return data;
  },
  set(userId, { persistent = true } = {}) {
    const ttl = persistent ? 1000 * 60 * 60 * 24 * 7 : 1000 * 60 * 60 * 24;
    const data = {
      userId,
      token: uid("s"),
      createdAt: Date.now(),
      expiresAt: Date.now() + ttl,
      persistent: Boolean(persistent),
    };
    if (persistent) {
      write(KEYS.session, data);
      clearSession();
    } else {
      writeSession(data);
      try {
        localStorage.removeItem(KEYS.session);
      } catch {
        /* ignore */
      }
    }
    return data;
  },
  clear() {
    try {
      localStorage.removeItem(KEYS.session);
      sessionStorage.removeItem(KEYS.session);
    } catch {
      /* ignore */
    }
  },
  user() {
    const data = this.get();
    if (!data) return null;
    return users.findById(data.userId);
  },
};

/* ------------------------------ Seed ------------------------------ */

export function ensureSeed() {
  if (!read(KEYS.seeded, false)) {
    write(KEYS.seeded, true);
    write(KEYS.version, DATA_VERSION);
  }
}

const LOCAL_USER_ID = "u_local";

/**
 * Local mode uses a dedicated account with its own empty note list.
 * It never seeds the demo notebooks/notes, and existing local data is kept.
 */
export function ensureLocalUser() {
  if (!users.findById(LOCAL_USER_ID)) {
    users.save([
      ...users.all(),
      {
        id: LOCAL_USER_ID,
        username: "local",
        name: "local",
        email: "",
        passwordHash: "",
        role: "local",
        noteLimit: 0,
        plan: "local",
        createdAt: Date.now(),
      },
    ]);
  }
  // Prevent the demo seed from injecting sample notes on next boot.
  write(KEYS.seeded, true);
  session.set(LOCAL_USER_ID);
  return users.findById(LOCAL_USER_ID);
}

export function exportUserData(userId) {
  const user = users.findById(userId);
  return {
    app: "点我",
    version: DATA_VERSION,
    exportedAt: new Date().toISOString(),
    user: user ? { username: user.username, email: user.email, name: user.name } : null,
    notebooks: notebooks.forUser(userId),
    notes: notes.forUser(userId),
    settings: settings.forUser(userId),
  };
}

export function importUserData(userId, payload) {
  if (!payload || typeof payload !== "object") throw new Error("文件格式不正确");
  const incomingNotes = Array.isArray(payload.notes) ? payload.notes : [];
  const incomingNotebooks = Array.isArray(payload.notebooks) ? payload.notebooks : [];
  if (!incomingNotes.length && !incomingNotebooks.length) {
    throw new Error("文件中没有可导入的数据");
  }
  if (incomingNotes.length > 1000) throw new Error("单次最多导入 1000 篇笔记");
  if (incomingNotebooks.length > 200) throw new Error("单次最多导入 200 个笔记本");

  const notebookMap = new Map();
  const existingNotebooks = notebooks.all();
  for (const source of incomingNotebooks) {
    const notebook = {
      id: uid("b"),
      userId,
      name: source.name || "导入的笔记本",
      color: source.color || "#346ddb",
      createdAt: source.createdAt || Date.now(),
    };
    existingNotebooks.push(notebook);
    notebookMap.set(source.id, notebook.id);
  }
  notebooks.save(existingNotebooks);

  const existingNotes = notes.all();
  for (const source of incomingNotes) {
    const now = Date.now();
    existingNotes.push({
      id: uid("n"),
      userId,
      notebookId: notebookMap.get(source.notebookId) || null,
      title: source.title || "导入的笔记",
      content: source.content || "",
      tags: Array.isArray(source.tags) ? source.tags : [],
      starred: Boolean(source.starred),
      pinned: false,
      archived: Boolean(source.archived),
      locked: Boolean(source.locked),
      deleted: false,
      deletedAt: null,
      createdAt: source.createdAt || now,
      updatedAt: now,
    });
  }
  notes.save(existingNotes);
  return { notes: incomingNotes.length, notebooks: incomingNotebooks.length };
}

export function clearUserData(userId) {
  notes.save(notes.all().filter((note) => note.userId !== userId));
  notebooks.save(notebooks.all().filter((notebook) => notebook.userId !== userId));
  const all = settings.all();
  delete all[userId];
  write(KEYS.settings, all);
}

export function storageUsage() {
  let bytes = 0;
  for (const key of Object.values(KEYS)) {
    try {
      bytes += (localStorage.getItem(key) || "").length * 2;
    } catch {
      /* ignore */
    }
  }
  return bytes;
}

export function resetAllLocalData() {
  for (const key of Object.values(KEYS)) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}