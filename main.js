const { app, BrowserWindow, ipcMain, Notification, shell, safeStorage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { exportToVault } = require('./src/obsidian');
const { buildReport } = require('./src/report');
const { Store } = require('./src/store');
const { mergeJobs } = require('./src/jobparser');
const plugins = require('./src/plugins');
const { Chat, MODELS, DEFAULT_MODEL } = require('./src/chat');
const notes = require('./src/notes');

const connectors = {
  gmail: require('./src/connectors/gmail'),
  github: require('./src/connectors/github'),
  huggingface: require('./src/connectors/huggingface'),
  youtube: require('./src/connectors/youtube'),
};

let win;
let store;
let timer;
let pluginsDir;
let loaded = { plugins: new Map(), files: [] };
const chat = new Chat();

function reloadPlugins() {
  loaded = plugins.loadPlugins(pluginsDir, store.data.settings.pluginFiles);
  // Drop items of plugins that are no longer active.
  const active = new Set(loaded.plugins.keys());
  store.data.items = store.data.items.filter((i) => !i.id.startsWith('plugin:') || active.has(i.source));
  for (const k of Object.keys(status)) if (!connectors[k] && !plugins.BUILT_IN.has(k) && !active.has(k)) delete status[k];
  store.save();
}

function pluginConfig(id) {
  const s = store.data.settings;
  return { ...(s.plugins[id] || {}), ...(s.pluginSecrets[id] || {}) };
}
const status = {}; // per source: { state: 'ok'|'error'|'skipped'|'syncing', message }

function push() {
  if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
  clearTimeout(outTimer);
  outTimer = setTimeout(writeOutputs, 2000);
}

let outTimer;
// Write secret-free outputs: a JSON snapshot for the Claude plugin and Markdown for Obsidian.
function writeOutputs() {
  const d = store.data;
  try {
    const snap = path.join(app.getPath('userData'), 'snapshot.json');
    fs.writeFileSync(snap + '.tmp', JSON.stringify({ updated: Date.now(), items: d.items, jobs: d.jobs }), { mode: 0o600 });
    fs.renameSync(snap + '.tmp', snap);
  } catch (e) {
    status.snapshot = { state: 'error', message: String(e.message) };
  }
  try {
    const r = exportToVault(d.settings.obsidian.vault, d);
    status.obsidian = r.skipped ? { state: 'skipped', message: 'No vault chosen' } : { state: 'ok', at: r.at, dir: r.dir };
    if (!r.skipped) {
      store.save(); // keeps notesWritten, and notes edited in Obsidian
      if (r.notesChanged && win && !win.isDestroyed()) win.webContents.send('state', publicState());
    }
  } catch (e) {
    status.obsidian = { state: 'error', message: String(e.message || e) };
  }
  try {
    syncNotes();
  } catch (e) {
    status.notes = { state: 'error', message: String(e.message || e) };
  }
}

// Two-way sync of notes linked to Obsidian files. Sends state only when something changed.
function syncNotes() {
  const d = store.data;
  d.notes = Array.isArray(d.notes) ? d.notes : [];
  const vault = d.settings.obsidian.vault;
  if (!d.notes.some((n) => n.obsidian)) return;
  if (!vault) {
    status.notes = { state: 'skipped', message: 'No vault chosen' };
    return;
  }
  try {
    const r = notes.syncLinkedNotes(vault, d.notes);
    status.notes = r.errors.length ? { state: 'error', message: r.errors.join('; ') } : { state: 'ok', at: Date.now() };
    if (r.changed) {
      store.save();
      if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
    }
  } catch (e) {
    status.notes = { state: 'error', message: String(e.message || e) };
  }
}

const clipNote = (n) => ({
  title: String(n?.title ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200),
  body: String(n?.body ?? '').slice(0, 200000),
});
const findNote = (id) => (typeof id === 'string' ? store.data.notes.find((n) => n.id === id) : null);

function publicPlugins() {
  const s = store.data.settings;
  return loaded.files.map((f) => {
    const p = f.id && loaded.plugins.get(f.id);
    if (!p) return { file: f.file, enabled: f.enabled, error: f.error || null };
    const vals = s.plugins[p.id] || {};
    const secrets = s.pluginSecrets[p.id] || {};
    return {
      file: f.file,
      enabled: true,
      id: p.id,
      name: p.name,
      description: p.description,
      color: p.color,
      // Secret values never go to the page, only whether they are set.
      settings: p.settings.map((x) => (x.secret ? { ...x, set: !!secrets[x.key] } : { ...x, value: vals[x.key] ?? '' })),
    };
  });
}

function publicState() {
  const d = store.data;
  // Never send secrets to the page, only whether they are set.
  const s = d.settings;
  return {
    plugins: publicPlugins(),
    pluginsDir,
    models: MODELS.map(({ id, label }) => ({ id, label })),
    items: d.items,
    jobs: d.jobs,
    notes: (d.notes || []).map((n) => ({ id: n.id, title: n.title, body: n.body, created: n.created, updated: n.updated, rev: n.rev || 0, linked: !!n.obsidian, file: n.obsidian?.rel || null, missing: !!n.obsidian?.missing })),
    reportNotes: d.reportNotes || {},
    reports: { 7: buildReport(d, 7), 30: buildReport(d, 30) },
    status,
    lastSync: d.lastSync,
    settings: {
      syncMinutes: s.syncMinutes,
      remindMinutes: s.remindMinutes,
      github: { set: !!s.github.token },
      huggingface: { set: !!s.huggingface.token, username: s.huggingface.username },
      youtube: { set: !!s.youtube.apiKey, channel: s.youtube.channel, connected: !!s.youtube.refreshToken },
      obsidian: { vault: s.obsidian.vault, notesAuto: !!s.obsidian.notesAuto },
      anthropic: { set: !!s.anthropic.apiKey, model: s.anthropic.model || DEFAULT_MODEL },
      gmail: { clientId: s.gmail.clientId, secretSet: !!s.gmail.clientSecret, connected: !!s.gmail.refreshToken, youtube: /youtube/.test(s.gmail.scope || '') },
    },
  };
}

async function syncSource(name) {
  status[name] = { state: 'syncing' };
  push();
  try {
    const plugin = loaded.plugins.get(name);
    const r = plugin ? await plugins.runPlugin(plugin, pluginConfig(name)) : await connectors[name].sync(store.data.settings);
    if (r.skipped) {
      status[name] = { state: 'skipped', message: 'Not set up' };
    } else {
      store.replaceSource(name, r.items);
      if (r.jobs) {
        // Rebuild email-based jobs each sync, so parser fixes apply to old records.
        // Keep jobs you added or changed by hand, and jobs older than the 90-day email window.
        const windowStart = Date.now() - 88 * 864e5;
        const keep = store.data.jobs.filter((j) => j.manualStatus || j.id.startsWith('job:manual') || j.date < windowStart);
        store.data.jobs = mergeJobs(keep, r.jobs);
        store.save();
      }
      status[name] = { state: 'ok' };
    }
  } catch (e) {
    status[name] = { state: 'error', message: String(e.message || e) };
    console.error(`[sync] ${name} failed: ${status[name].message}`);
  }
  push();
}

const syncAll = () => Promise.all([...Object.keys(connectors), ...loaded.plugins.keys()].map(syncSource));

function schedule() {
  clearInterval(timer);
  const mins = Math.max(2, Number(store.data.settings.syncMinutes) || 15);
  timer = setInterval(syncAll, mins * 60 * 1000);
}

// Reminders: run every 30 s. Notify once per item.
function checkReminders() {
  const lead = (Number(store.data.settings.remindMinutes) || 15) * 60 * 1000;
  const now = Date.now();
  for (const it of store.data.items) {
    if (!it.when || it.done) continue;
    const t = Date.parse(it.when);
    const key = `${it.id}@${it.when}`;
    if (t - now <= lead && t > now - 5 * 60 * 1000 && !store.data.notified[key]) {
      store.data.notified[key] = now;
      store.save();
      if (Notification.isSupported()) {
        const n = new Notification({ title: it.title, body: `${it.source} · starts ${new Date(t).toLocaleTimeString()}` });
        n.on('click', () => it.url && shell.openExternal(it.url));
        n.show();
      }
    }
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    title: 'Sched Hub',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Only open http(s) links, in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'), safeStorage);
  if (!Array.isArray(store.data.notes)) store.data.notes = [];
  pluginsDir = path.join(app.getPath('userData'), 'plugins');
  reloadPlugins();

  ipcMain.handle('state', () => publicState());
  ipcMain.handle('sync', async (_e, name) => (name ? syncSource(name) : syncAll()));
  ipcMain.handle('open', (_e, url) => /^https?:\/\//.test(url) && shell.openExternal(url));

  ipcMain.handle('saveSettings', (_e, patch) => {
    const s = store.data.settings;
    // Blank secret fields mean "keep the old value".
    const take = (obj, key, v) => {
      if (v !== undefined && v !== '') obj[key] = v;
    };
    take(s, 'syncMinutes', Number(patch.syncMinutes) || undefined);
    take(s, 'remindMinutes', Number(patch.remindMinutes) || undefined);
    take(s.github, 'token', patch.github?.token?.trim());
    take(s.huggingface, 'token', patch.huggingface?.token?.trim());
    if (patch.huggingface?.username !== undefined) s.huggingface.username = patch.huggingface.username.trim();
    take(s.youtube, 'apiKey', patch.youtube?.apiKey?.trim());
    if (patch.youtube?.channel !== undefined) s.youtube.channel = patch.youtube.channel.trim();
    if (patch.gmail?.clientId !== undefined) s.gmail.clientId = patch.gmail.clientId.trim();
    take(s.gmail, 'clientSecret', patch.gmail?.clientSecret?.trim());
    if (patch.obsidian?.vault !== undefined) s.obsidian.vault = patch.obsidian.vault.trim();
    if (typeof patch.obsidian?.notesAuto === 'boolean') s.obsidian.notesAuto = patch.obsidian.notesAuto;
    take(s.anthropic, 'apiKey', patch.anthropic?.apiKey?.trim());
    if (MODELS.some((m) => m.id === patch.anthropic?.model)) s.anthropic.model = patch.anthropic.model;
    store.save();
    schedule();
    push();
  });

  ipcMain.handle('saveNotes', (_e, week, text) => {
    if (!/^\d{4}-W\d{2}$/.test(week)) return;
    store.data.reportNotes = store.data.reportNotes || {};
    store.data.reportNotes[week] = String(text || '').slice(0, 20000).trim();
    store.save();
    clearTimeout(outTimer);
    writeOutputs();
    push();
  });
  ipcMain.handle('exportNow', () => {
    writeOutputs();
    if (win && !win.isDestroyed()) win.webContents.send('state', publicState());
    return status.obsidian;
  });
  // Open a note in Obsidian with its obsidian:// link. Only files inside the vault's Sched Hub folder.
  ipcMain.handle('openInObsidian', (_e, name) => {
    const vault = store.data.settings.obsidian.vault;
    if (!vault || !/^[\w .-]+(\/[\w .-]+)?\.md$/.test(name)) return false;
    const file = path.join(path.resolve(vault), 'Sched Hub', name);
    shell.openExternal(`obsidian://open?path=${encodeURIComponent(file)}`);
    return true;
  });

  // Plugins
  ipcMain.handle('setPluginEnabled', (_e, file, on) => {
    if (!loaded.files.some((f) => f.file === file)) return;
    if (on) store.data.settings.pluginFiles[file] = true;
    else delete store.data.settings.pluginFiles[file];
    reloadPlugins();
    push();
    if (on) for (const id of loaded.plugins.keys()) syncSource(id);
  });
  ipcMain.handle('savePlugin', (_e, id, values) => {
    const p = loaded.plugins.get(id);
    if (!p || !values || typeof values !== 'object') return;
    const s = store.data.settings;
    s.plugins[id] = s.plugins[id] || {};
    s.pluginSecrets[id] = s.pluginSecrets[id] || {};
    for (const f of p.settings) {
      const v = values[f.key];
      if (typeof v !== 'string') continue;
      if (f.secret) {
        if (v.trim()) s.pluginSecrets[id][f.key] = v.trim().slice(0, 4000); // blank keeps the old value
      } else {
        s.plugins[id][f.key] = v.trim().slice(0, 4000);
      }
    }
    store.save();
    syncSource(id);
  });
  ipcMain.handle('clearPluginSecret', (_e, id, key) => {
    if (store.data.settings.pluginSecrets[id]) delete store.data.settings.pluginSecrets[id][key];
    store.save();
    push();
  });
  ipcMain.handle('reloadPlugins', () => {
    reloadPlugins();
    push();
    syncAll();
  });
  ipcMain.handle('openPluginsFolder', () => shell.openPath(pluginsDir));
  ipcMain.handle('installExamples', () => {
    const added = plugins.installExamples(path.join(__dirname, 'examples', 'plugins'), pluginsDir);
    reloadPlugins();
    push();
    return added;
  });

  // Ask Claude
  const chatEmit = (ev) => win && !win.isDestroyed() && win.webContents.send('chat', ev);
  ipcMain.handle('chatSend', (_e, text) => {
    if (typeof text !== 'string' || !text.trim()) return;
    const s = store.data.settings.anthropic;
    chat.send(text, { apiKey: s.apiKey, model: s.model || DEFAULT_MODEL, getData: () => store.data, emit: chatEmit });
  });
  ipcMain.handle('chatStop', () => chat.stop());
  ipcMain.handle('chatClear', () => chat.clear());

  ipcMain.handle('pickVault', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose your Obsidian vault folder', properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });

  ipcMain.handle('gmailConnect', async () => {
    try {
      const r = await connectors.gmail.authorize(store.data.settings.gmail, (u) => shell.openExternal(u), 'gmail');
      store.data.settings.gmail.refreshToken = r.refreshToken;
      store.data.settings.gmail.scope = r.scope;
      store.save();
      await syncSource('gmail');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });
  ipcMain.handle('youtubeConnect', async () => {
    try {
      const r = await connectors.gmail.authorize(store.data.settings.gmail, (u) => shell.openExternal(u), 'youtube');
      store.data.settings.youtube.refreshToken = r.refreshToken;
      store.save();
      await syncSource('youtube');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });
  ipcMain.handle('youtubeDisconnect', () => {
    store.data.settings.youtube.refreshToken = '';
    store.save();
    syncSource('youtube');
  });
  ipcMain.handle('gmailDisconnect', () => {
    store.data.settings.gmail.refreshToken = '';
    store.data.settings.gmail.scope = '';
    store.data.items = store.data.items.filter((i) => i.source !== 'gmail');
    store.save();
    push();
  });

  ipcMain.handle('addItem', (_e, it) => {
    store.upsertManual({
      id: it.id || `manual:${Date.now()}`,
      title: String(it.title || '').slice(0, 200),
      detail: String(it.detail || '').slice(0, 500),
      when: it.when && Number.isFinite(Date.parse(it.when)) ? it.when : null,
      allDay: !!it.allDay,
      kind: 'event',
      updated: Date.now(),
      priority: 1,
    });
    push();
  });
  // Notes
  ipcMain.handle('noteSave', (_e, n) => {
    if (!n || typeof n !== 'object') return { ok: false, error: 'Invalid note.' };
    const { title, body } = clipNote(n);
    const now = Date.now();
    const s = store.data.settings.obsidian;
    let error = null;
    let conflict = null;
    let note;
    if (n.id !== undefined && n.id !== null) {
      // A save for a note that is gone (deleted while a save waited) must not bring it back.
      note = findNote(n.id);
      if (!note) return { ok: false, error: 'This note was deleted.' };
      // The editor started from an older version (for example, a newer text came from Obsidian
      // while the editor was open). Keep that newer text as a conflict copy, then save the edit.
      if (typeof n.baseRev === 'number' && (note.rev || 0) !== n.baseRev && note.body !== body) {
        try {
          if (note.obsidian && !note.obsidian.missing) conflict = notes.writeConflictCopy(s.vault, note.obsidian.rel, note.body);
          else {
            const copy = { id: notes.newId(), title: `${note.title || 'Untitled'} (conflict)`, body: note.body, created: now, updated: now, rev: 1, obsidian: null, noAutoLink: true };
            store.data.notes.push(copy);
            conflict = copy.title;
          }
        } catch (e) {
          return { ok: false, error: `Not saved: a newer version exists and could not be kept (${e.message || e}).` };
        }
      }
      note.title = title;
      note.body = body;
      note.updated = now;
      note.rev = (note.rev || 0) + 1;
    } else {
      note = { id: notes.newId(), title, body, created: now, updated: now, rev: 1, obsidian: null };
      store.data.notes.push(note);
    }
    try {
      if (note.obsidian) notes.pushLinkedNote(s.vault, note);
      else if (s.notesAuto && s.vault && !note.noAutoLink) notes.linkNote(s.vault, note);
    } catch (e) {
      error = String(e.message || e); // the note is still saved in the app
    }
    store.save();
    push();
    return { ok: true, id: note.id, rev: note.rev, ...(error ? { error } : {}), ...(conflict ? { conflict } : {}) };
  });
  ipcMain.handle('noteDelete', (_e, id, alsoFile = false) => {
    const note = findNote(id);
    if (!note) return { ok: false, error: 'Note not found.' };
    let error = null;
    if (alsoFile === true && note.obsidian) {
      try {
        notes.trashNoteFile(store.data.settings.obsidian.vault, note.obsidian.rel);
      } catch (e) {
        error = String(e.message || e);
      }
    }
    store.data.notes = store.data.notes.filter((x) => x !== note);
    store.save();
    push();
    return error ? { ok: true, error } : { ok: true };
  });
  ipcMain.handle('noteLink', (_e, id) => {
    const note = findNote(id);
    if (!note) return { ok: false, error: 'Note not found.' };
    if (note.obsidian) return { ok: true, file: note.obsidian.rel };
    const vault = store.data.settings.obsidian.vault;
    if (!vault) return { ok: false, error: 'Choose an Obsidian vault in Settings first.' };
    try {
      const file = notes.linkNote(vault, note);
      delete note.noAutoLink;
      store.save();
      push();
      return { ok: true, file };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });
  ipcMain.handle('noteUnlink', (_e, id) => {
    const note = findNote(id);
    if (!note) return { ok: false, error: 'Note not found.' };
    note.obsidian = null;
    note.noAutoLink = true; // "auto link" must not link it again on the next save
    store.save();
    push();
    return { ok: true };
  });
  ipcMain.handle('notesVaultList', () => {
    try {
      return { ok: true, files: notes.listVaultNotes(store.data.settings.obsidian.vault) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });
  ipcMain.handle('noteImport', (_e, rel) => {
    const vault = store.data.settings.obsidian.vault;
    try {
      const abs = notes.resolveInVault(vault, rel);
      const r = notes.toRel(vault, abs);
      const have = store.data.notes.find((n) => n.obsidian && n.obsidian.rel === r);
      if (have) return { ok: true, id: have.id };
      const file = notes.readNoteFile(vault, r);
      if (file.body.length > 200000) return { ok: false, error: 'This file is too large to import (max 200000 characters).' };
      const now = Date.now();
      const note = {
        id: notes.newId(),
        title: path.posix.basename(r, path.posix.extname(r)).slice(0, 200),
        body: file.body,
        created: now,
        updated: now,
        rev: 1,
        obsidian: {
          vault: notes.vaultId(vault),
          rel: r,
          syncedAt: now,
          hash: notes.hash(file.body),
          size: Buffer.byteLength(file.body),
          title: path.posix.basename(r, path.posix.extname(r)).slice(0, 200),
        },
      };
      store.data.notes.push(note);
      store.save();
      push();
      return { ok: true, id: note.id };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });
  ipcMain.handle('noteOpenInObsidian', (_e, id) => {
    const note = findNote(id);
    if (!note?.obsidian) return { ok: false, error: 'This note is not linked to Obsidian.' };
    try {
      const abs = notes.resolveInVault(store.data.settings.obsidian.vault, note.obsidian.rel);
      shell.openExternal(`obsidian://open?path=${encodeURIComponent(abs)}`);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  });

  ipcMain.handle('removeItem', (_e, id) => (store.removeItem(id), push()));
  ipcMain.handle('setDone', (_e, id, done) => (store.setDone(id, !!done), push()));

  ipcMain.handle('addJob', (_e, j) => {
    const now = Date.now();
    store.data.jobs.push({
      id: `job:manual:${now}`,
      key: `manual|${now}`,
      site: j.site || 'other',
      company: String(j.company || '').slice(0, 120),
      title: String(j.title || '').slice(0, 160),
      status: j.status || 'applied',
      manualStatus: true,
      date: now,
      url: j.url || null,
      history: [{ status: j.status || 'applied', date: now }],
    });
    store.save();
    push();
  });
  ipcMain.handle('setJobStatus', (_e, id, st) => {
    const j = store.data.jobs.find((x) => x.id === id);
    if (j) {
      j.status = st;
      j.manualStatus = true;
      j.history.push({ status: st, date: Date.now() });
      store.save();
      push();
    }
  });
  ipcMain.handle('removeJob', (_e, id) => {
    store.data.jobs = store.data.jobs.filter((x) => x.id !== id);
    store.save();
    push();
  });

  createWindow();
  schedule();
  setInterval(checkReminders, 30 * 1000);
  setInterval(syncNotes, 60 * 1000);
  let lastFocusSync = 0;
  win.on('focus', () => {
    if (Date.now() - lastFocusSync < 5000) return;
    lastFocusSync = Date.now();
    syncNotes();
  });
  win.webContents.once('did-finish-load', () => syncAll());
});

app.on('window-all-closed', () => app.quit());
