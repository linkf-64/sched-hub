// Small JSON file store. Tokens are encrypted with Electron safeStorage when available.
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  settings: {
    syncMinutes: 15,
    remindMinutes: 15,
    github: { token: '' },
    huggingface: { token: '', username: '' },
    youtube: { apiKey: '', channel: '', refreshToken: '' },
    gmail: { clientId: '', clientSecret: '', refreshToken: '' },
    obsidian: { vault: '', notesAuto: false },
    anthropic: { apiKey: '', model: 'claude-opus-5-5' },
    pluginFiles: {}, // plugin file name -> true when the user turned it on
    plugins: {}, // plugin id -> { key: value } (non-secret settings)
    pluginSecrets: {}, // plugin id -> { key: value } (encrypted on disk like the other secrets)
  },
  items: [], // synced + manual items
  notes: [], // personal Markdown notes (optionally linked to an Obsidian file)
  jobs: [],
  notified: {},
  reportNotes: {}, // week -> your notes
  notesWritten: {}, // week -> notes text last written to Obsidian
  lastSync: {},
};

const SECRET_FIELDS = [
  ['github', 'token'],
  ['huggingface', 'token'],
  ['youtube', 'apiKey'],
  ['youtube', 'refreshToken'],
  ['gmail', 'clientSecret'],
  ['gmail', 'refreshToken'],
  ['anthropic', 'apiKey'],
];

const enc = (safe, v) => 'enc:' + safe.encryptString(v).toString('base64');
const dec = (safe, v) => (typeof v === 'string' && v.startsWith('enc:') && safe ? safe.decryptString(Buffer.from(v.slice(4), 'base64')) : v);

class Store {
  constructor(dir, safeStorage) {
    this.file = path.join(dir, 'data.json');
    this.safe = safeStorage && safeStorage.isEncryptionAvailable() ? safeStorage : null;
    this.data = structuredClone(DEFAULTS);
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const def = structuredClone(DEFAULTS).settings;
      const rs = raw.settings || {};
      this.data = { ...structuredClone(DEFAULTS), ...raw, settings: { ...def, ...rs, anthropic: { ...def.anthropic, ...rs.anthropic } } };
      const st = this.data.settings;
      for (const [a, b] of SECRET_FIELDS) {
        if (st[a]?.[b]) st[a][b] = dec(this.safe, st[a][b]);
      }
      for (const vals of Object.values(st.pluginSecrets || {})) {
        for (const k of Object.keys(vals)) vals[k] = dec(this.safe, vals[k]);
      }
    } catch {
      /* first run */
    }
  }

  save() {
    const out = structuredClone(this.data);
    if (this.safe) {
      for (const [a, b] of SECRET_FIELDS) {
        const v = out.settings[a]?.[b];
        if (v) out.settings[a][b] = enc(this.safe, v);
      }
      for (const vals of Object.values(out.settings.pluginSecrets || {})) {
        for (const k of Object.keys(vals)) if (vals[k]) vals[k] = enc(this.safe, vals[k]);
      }
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  // Replace all synced items of one source, keep manual items and done flags.
  replaceSource(source, items) {
    const old = new Map(this.data.items.filter((i) => i.source === source).map((i) => [i.id, i]));
    const merged = items.map((i) => ({ ...i, done: old.get(i.id)?.done || false }));
    this.data.items = this.data.items.filter((i) => i.source !== source).concat(merged);
    this.data.lastSync[source] = Date.now();
    this.save();
  }

  upsertManual(item) {
    const i = this.data.items.findIndex((x) => x.id === item.id);
    if (i >= 0) this.data.items[i] = { ...this.data.items[i], ...item };
    else this.data.items.push({ source: 'manual', done: false, ...item });
    this.save();
  }

  removeItem(id) {
    this.data.items = this.data.items.filter((i) => i.id !== id);
    this.save();
  }

  setDone(id, done) {
    const it = this.data.items.find((i) => i.id === id);
    if (it) {
      it.done = done;
      it.doneAt = done ? Date.now() : null;
    }
    this.save();
  }
}

module.exports = { Store, DEFAULTS };
