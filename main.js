const { app, BrowserWindow, ipcMain, Notification, shell, safeStorage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { exportToVault } = require('./src/obsidian');
const { buildReport } = require('./src/report');
const { Store } = require('./src/store');
const { mergeJobs } = require('./src/jobparser');

const connectors = {
  gmail: require('./src/connectors/gmail'),
  github: require('./src/connectors/github'),
  huggingface: require('./src/connectors/huggingface'),
  youtube: require('./src/connectors/youtube'),
};

let win;
let store;
let timer;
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
}

function publicState() {
  const d = store.data;
  // Never send secrets to the page, only whether they are set.
  const s = d.settings;
  return {
    items: d.items,
    jobs: d.jobs,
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
      obsidian: { vault: s.obsidian.vault },
      gmail: { clientId: s.gmail.clientId, secretSet: !!s.gmail.clientSecret, connected: !!s.gmail.refreshToken, youtube: /youtube/.test(s.gmail.scope || '') },
    },
  };
}

async function syncSource(name) {
  status[name] = { state: 'syncing' };
  push();
  try {
    const r = await connectors[name].sync(store.data.settings);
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

const syncAll = () => Promise.all(Object.keys(connectors).map(syncSource));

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
      when: it.when || null,
      kind: 'event',
      updated: Date.now(),
      priority: 1,
    });
    push();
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
  win.webContents.once('did-finish-load', () => syncAll());
});

app.on('window-all-closed', () => app.quit());
