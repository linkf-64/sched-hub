// Source plugins: one CommonJS file per source in <userData>/plugins/.
//
// A plugin exports:
//   id        'my-source' (2-32 chars: a-z, 0-9, -). Becomes the item source.
//   name      'My Source' (shown in the app)
//   color     '#33aaff' (optional)
//   settings  [{ key, label, secret?, placeholder?, help? }] (optional)
//   sync(config, helpers) -> { items: [...] }  (async)
//
// Plugins run with full Node.js access. The app runs a plugin file only after
// the user turns it on in Settings. Before that, it only lists the file name.
const fs = require('fs');
const path = require('path');

const BUILT_IN = new Set(['gmail', 'github', 'huggingface', 'youtube', 'manual', 'obsidian', 'snapshot', 'chat', 'notes']);
const ID_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const KEY_RE = /^[A-Za-z][\w]{0,39}$/;
const COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const SYNC_TIMEOUT_MS = 60 * 1000;
const MAX_ITEMS = 500;

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function validate(mod, file) {
  if (!mod || typeof mod !== 'object') throw new Error('Plugin must export an object.');
  if (!ID_RE.test(mod.id || '')) throw new Error('Plugin "id" must be 2-32 characters: a-z, 0-9 or -.');
  if (BUILT_IN.has(mod.id)) throw new Error(`Plugin id "${mod.id}" is reserved.`);
  if (typeof mod.sync !== 'function') throw new Error('Plugin must export a sync() function.');
  const settings = Array.isArray(mod.settings) ? mod.settings : [];
  for (const s of settings) if (!KEY_RE.test(s?.key || '')) throw new Error(`Bad setting key: ${s?.key}`);
  return {
    id: mod.id,
    name: clip(mod.name || mod.id, 40),
    description: clip(mod.description, 300),
    color: COLOR_RE.test(mod.color || '') ? mod.color : null,
    settings: settings.map((s) => ({
      key: s.key,
      label: clip(s.label || s.key, 60),
      secret: !!s.secret,
      placeholder: clip(s.placeholder, 120),
      help: clip(s.help, 300),
    })),
    file: path.basename(file),
    sync: mod.sync,
  };
}

// List every *.js file in dir. Only files in `enabled` are loaded (their code runs).
// A broken plugin does not stop the others.
function loadPlugins(dir, enabled = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const plugins = new Map(); // id -> plugin
  const files = []; // { file, enabled, id?, error? }
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    const entry = { file: name, enabled: !!enabled[name] };
    files.push(entry);
    if (!entry.enabled) continue;
    const file = path.join(dir, name);
    try {
      delete require.cache[require.resolve(file)];
      const p = validate(require(file), file);
      if (plugins.has(p.id)) throw new Error(`Duplicate plugin id "${p.id}".`);
      plugins.set(p.id, p);
      entry.id = p.id;
    } catch (e) {
      entry.error = String(e.message || e);
    }
  }
  return { plugins, files };
}

const validWhen = (w) => {
  if (!w) return null;
  const t = Date.parse(w);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// Make plugin output safe to store and show.
function sanitizeItems(pluginId, raw) {
  const list = Array.isArray(raw) ? raw.slice(0, MAX_ITEMS) : [];
  const seen = new Set();
  const out = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const localId = clip(it.id, 200) || clip(it.title, 200);
    if (!localId) continue;
    const id = `plugin:${pluginId}:${localId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const url = typeof it.url === 'string' && /^https?:\/\//i.test(it.url) ? it.url.slice(0, 2000) : null;
    const updated = Number.isFinite(Number(it.updated)) ? Number(it.updated) : Date.parse(it.updated) || Date.now();
    out.push({
      id,
      source: pluginId,
      kind: clip(it.kind || 'item', 30),
      title: clip(it.title, 300) || '(no title)',
      detail: clip(it.detail, 500),
      url,
      when: validWhen(it.when),
      end: it.when ? validWhen(it.end) : null,
      allDay: !!it.allDay,
      updated,
      priority: Math.min(Math.max(Math.round(Number(it.priority) || 0), 0), 2),
    });
  }
  return out;
}

async function runPlugin(plugin, config) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Plugin sync timed out after 60 s.')), SYNC_TIMEOUT_MS);
  });
  const helpers = { fetch: globalThis.fetch, clip };
  try {
    const r = await Promise.race([Promise.resolve().then(() => plugin.sync({ ...config }, helpers)), timeout]);
    if (r && r.skipped) return { skipped: true, items: [] };
    return { items: sanitizeItems(plugin.id, r && r.items) };
  } finally {
    clearTimeout(timer);
  }
}

// Copy the example plugins into the plugins folder. Never overwrites a file.
function installExamples(fromDir, toDir) {
  fs.mkdirSync(toDir, { recursive: true });
  const added = [];
  for (const f of fs.readdirSync(fromDir).filter((x) => x.endsWith('.js'))) {
    const dest = path.join(toDir, f);
    if (fs.existsSync(dest)) continue;
    fs.copyFileSync(path.join(fromDir, f), dest);
    added.push(f);
  }
  return added;
}

module.exports = { loadPlugins, runPlugin, sanitizeItems, installExamples, validate, BUILT_IN };
