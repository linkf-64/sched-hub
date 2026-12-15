// Personal notes. They always live in the app; a linked note is also a Markdown file in the
// Obsidian vault and stays in two-way sync. Pure helpers + fs helpers, no Electron.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const NOTES_FOLDER = 'Sched Hub/Notes';
const outside = (r) => r === '..' || r.startsWith('..' + path.sep) || path.isAbsolute(r);
const BLOCKED_DIRS = new Set(['.obsidian', '.trash']);
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

const hash = (s) => crypto.createHash('sha1').update(String(s ?? ''), 'utf8').digest('hex');
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
const newId = () => `note:${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;

// A file name (without .md) that is safe on Linux, macOS and Windows, and for Obsidian links.
function safeFileName(title) {
  let s = String(title ?? '')
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[/\\:*?"<>|#^[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, ''); // no hidden files, no trailing dots (Windows)
  if (s.length > 100) s = s.slice(0, 100).replace(/[.\s]+$/g, '');
  if (!s) return 'Untitled';
  if (RESERVED.test(s.split('.')[0])) s = s + '_';
  return s;
}

function vaultRoot(vault) {
  if (typeof vault !== 'string' || !vault.trim()) throw new Error('No Obsidian vault chosen.');
  const root = path.resolve(vault);
  let st;
  try {
    st = fs.statSync(root);
  } catch {
    throw new Error('Obsidian vault folder not found.');
  }
  if (!st.isDirectory()) throw new Error('Obsidian vault folder not found.');
  return root;
}

// Resolve a vault-relative path to an absolute path. Throws for anything outside the vault,
// inside .obsidian/ or .trash/, or not a .md file.
function resolveInVault(vault, rel) {
  const root = vaultRoot(vault);
  if (typeof rel !== 'string' || !rel.trim()) throw new Error('No file path given.');
  if (rel.includes('\0')) throw new Error('Invalid file path.');
  const r = rel.replace(/\\/g, '/');
  if (path.isAbsolute(rel) || r.startsWith('/') || /^[a-zA-Z]:/.test(r)) throw new Error('File path must be relative to the vault.');
  const abs = path.resolve(root, r);
  const inside = path.relative(root, abs);
  if (!inside || outside(inside)) throw new Error('File path is outside the vault.');
  const parts = inside.split(path.sep);
  if (parts.some((p) => BLOCKED_DIRS.has(p.toLowerCase()))) throw new Error('Files in .obsidian or .trash are not allowed.');
  if (path.extname(abs).toLowerCase() !== '.md') throw new Error('Only .md files are allowed.');
  // Symlink escape: the real path of the deepest existing part must stay in the real vault.
  const realRoot = fs.realpathSync(root);
  let probe = abs;
  while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe);
  const realProbe = fs.realpathSync(probe);
  const rr = path.relative(realRoot, realProbe);
  if (outside(rr)) throw new Error('File path is outside the vault.');
  return abs;
}

// Vault-relative path with forward slashes.
function toRel(vault, abs) {
  return path.relative(path.resolve(vault), abs).split(path.sep).join('/');
}

function listVaultNotes(vault, { limit = 1000 } = {}) {
  const root = vaultRoot(vault);
  const out = [];
  const MAX = 50000; // hard stop for huge folders
  const walk = (dir, relDir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= MAX) return;
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const abs = path.join(dir, e.name);
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(abs, rel); // symlinks are not directories here, so they are not followed
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        let mtime = 0;
        try {
          mtime = fs.statSync(abs).mtimeMs;
        } catch {
          continue;
        }
        out.push({ rel, name: e.name.slice(0, -3), folder: relDir, mtime });
      }
    }
  };
  walk(root, '');
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, Math.max(0, limit));
}

// The file content is the user's text only. The title is the file name.
const noteToFile = (note) => String(note?.body ?? '');

function readNoteFile(vault, rel) {
  const abs = resolveInVault(vault, rel);
  const body = fs.readFileSync(abs, 'utf8');
  return { body, mtime: fs.statSync(abs).mtimeMs };
}

function writeAbs(abs, text) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, abs);
}

function writeNoteFile(vault, rel, body) {
  writeAbs(resolveInVault(vault, rel), String(body ?? ''));
}

// True when a file with exactly this name (same case) exists. existsSync alone ignores case on
// macOS and Windows, and a case-only match must not count as "free" on Linux.
function existsExact(abs) {
  try {
    return fs.readdirSync(path.dirname(abs)).includes(path.basename(abs));
  } catch {
    return false;
  }
}

// A free path "<folder>/<name>.md", or "<name> 2.md", "<name> 3.md", ... `own` is the note's current
// path. Only that exact path counts as free. A case-only rename is allowed when no other file has
// the new spelling (on case-insensitive disks the old file is the same file).
function uniqueNoteRel(vault, folder, name, own = null) {
  const base = folder ? `${folder.replace(/\/+$/, '')}/` : '';
  for (let i = 1; i < 1000; i++) {
    const rel = `${base}${name}${i > 1 ? ` ${i}` : ''}.md`;
    if (own && rel === own) return rel;
    const abs = resolveInVault(vault, rel);
    const sameAsOwn = own && rel.toLowerCase() === own.toLowerCase();
    const taken = existsExact(abs) || (!sameAsOwn && fs.existsSync(abs));
    if (!taken) return rel;
  }
  throw new Error('Could not find a free file name.');
}

// The real path of the vault. Linked notes remember it, so a note is never synced with
// a file of the same name in a different vault.
const vaultId = (vault) => fs.realpathSync(vaultRoot(vault));

function sameVault(vault, note) {
  const ob = note.obsidian;
  if (!ob) return false;
  const id = vaultId(vault);
  if (!ob.vault) ob.vault = id; // notes linked before this field existed: adopt the current vault
  return ob.vault === id;
}

// Bookkeeping after each successful sync of a note's text.
function synced(note, rel, text, extra = {}) {
  note.obsidian = { ...note.obsidian, rel, syncedAt: Date.now(), hash: hash(text), size: Buffer.byteLength(text), title: note.title, missing: false, ...extra };
}

// Link a note: write it into <vault>/Sched Hub/Notes/ under a unique name.
function linkNote(vault, note, folder = NOTES_FOLDER) {
  const rel = uniqueNoteRel(vault, folder, safeFileName(note.title));
  const text = noteToFile(note);
  writeNoteFile(vault, rel, text);
  note.obsidian = { vault: vaultId(vault) };
  synced(note, rel, text);
  return rel;
}

// Write the app copy of a linked note to its file. Renames the file when the title changed.
// If the file was changed in Obsidian since the last sync, keep that text as a conflict copy.
function pushLinkedNote(vault, note) {
  const ob = note.obsidian;
  if (!sameVault(vault, note)) throw new Error('This note is linked to a file in a different vault.');
  if (ob.missing) throw new Error(`The file ${ob.rel} is no longer in the vault. Unlink the note, then send it again.`);
  let rel = ob.rel;
  const want = safeFileName(note.title);
  const cur = path.posix.basename(rel, path.posix.extname(rel));
  // Rename only when the user changed the title in the app. An imported file keeps its name,
  // even when that name has characters a new file name would not get.
  const titleChanged = ob.title !== undefined ? ob.title !== note.title : false;
  if (titleChanged && want !== cur) {
    const dir = path.posix.dirname(rel);
    const newRel = uniqueNoteRel(vault, dir === '.' ? '' : dir, want, rel);
    const oldAbs = resolveInVault(vault, rel);
    const newAbs = resolveInVault(vault, newRel);
    if (newRel !== rel && fs.existsSync(oldAbs)) {
      fs.mkdirSync(path.dirname(newAbs), { recursive: true });
      fs.renameSync(oldAbs, newAbs);
    }
    rel = newRel;
  }
  const abs = resolveInVault(vault, rel);
  const text = noteToFile(note);
  let conflict = null;
  if (fs.existsSync(abs)) {
    const inFile = fs.readFileSync(abs, 'utf8');
    const fh = hash(inFile);
    if (fh !== ob.hash && fh !== hash(text)) conflict = writeConflictCopy(vault, rel, inFile);
  }
  writeAbs(abs, text);
  synced(note, rel, text);
  return { rel, conflict };
}

function writeConflictCopy(vault, rel, text) {
  const dir = path.posix.dirname(rel);
  const name = `${path.posix.basename(rel, path.posix.extname(rel))} (conflict ${stamp(new Date())})`;
  const crel = uniqueNoteRel(vault, dir === '.' ? '' : dir, name);
  writeNoteFile(vault, crel, text);
  return crel;
}

// A linked file that is gone may have been renamed or moved in Obsidian. Look for exactly one
// .md file with the last synced text (same size first, so few files are read).
function findMoved(vault, ob) {
  if (!ob.hash || typeof ob.size !== 'number') return null;
  const root = vaultRoot(vault);
  const hits = [];
  for (const f of listVaultNotes(vault, { limit: 20000 })) {
    const abs = path.join(root, ...f.rel.split('/'));
    try {
      if (fs.statSync(abs).size !== ob.size) continue;
      if (hash(fs.readFileSync(abs, 'utf8')) === ob.hash) hits.push(f.rel);
    } catch {
      /* skip unreadable files */
    }
    if (hits.length > 1) return null;
  }
  return hits[0] || null;
}

// Two-way sync of all linked notes. Changes `notes` in place.
function syncLinkedNotes(vault, notes) {
  const errors = [];
  const conflicts = [];
  let changed = false;
  if (!Array.isArray(notes) || !notes.some((n) => n && n.obsidian)) return { changed, errors, conflicts };
  vaultRoot(vault); // throws when the vault is gone, so nothing is recreated in a missing folder
  for (const note of notes) {
    if (!note?.obsidian?.rel) continue;
    try {
      if (!sameVault(vault, note)) {
        errors.push(`${note.title || 'Untitled'}: linked to a file in a different vault (not synced)`);
        continue;
      }
      let abs = resolveInVault(vault, note.obsidian.rel);
      if (!fs.existsSync(abs)) {
        // Gone from the vault. If it was renamed or moved in Obsidian, follow it. Otherwise do not
        // write it back: the user may have deleted it on purpose. The app copy stays safe.
        const moved = findMoved(vault, note.obsidian);
        if (moved) {
          note.obsidian = { ...note.obsidian, rel: moved, missing: false };
          abs = resolveInVault(vault, moved);
          changed = true;
        } else {
          if (!note.obsidian.missing) {
            note.obsidian = { ...note.obsidian, missing: true };
            changed = true;
          }
          errors.push(`${note.title || 'Untitled'}: ${note.obsidian.rel} is no longer in the vault`);
          continue;
        }
      } else if (note.obsidian.missing) {
        note.obsidian = { ...note.obsidian, missing: false };
        changed = true;
      }
      const file = readNoteFile(vault, note.obsidian.rel);
      const fh = hash(file.body);
      const ah = hash(noteToFile(note));
      const base = note.obsidian.hash;
      if (fh === ah) {
        if (base !== fh) {
          synced(note, note.obsidian.rel, file.body);
          changed = true;
        }
      } else if (ah === base) {
        // Changed in Obsidian only: pull. Use the time of the pull (not the file time, which
        // sync tools may set to an older time), so an open editor sees the change.
        note.body = file.body;
        note.updated = Date.now();
        note.rev = (note.rev || 0) + 1;
        synced(note, note.obsidian.rel, file.body);
        changed = true;
      } else {
        // Changed in the app (and maybe also in Obsidian): push. Both changed -> conflict copy.
        const r = pushLinkedNote(vault, note);
        if (r.conflict) conflicts.push(r.conflict);
        changed = true;
      }
    } catch (e) {
      errors.push(`${note.title || 'Untitled'}: ${e.message || e}`);
    }
  }
  return { changed, errors, conflicts };
}

// Move a vault file into <vault>/.trash/ (Obsidian's own trash), with a unique name.
function trashNoteFile(vault, rel) {
  const abs = resolveInVault(vault, rel);
  if (!fs.existsSync(abs)) return null;
  const root = vaultRoot(vault);
  const trash = path.join(root, '.trash');
  let st = null;
  try {
    st = fs.lstatSync(trash);
  } catch {
    /* not there yet */
  }
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error('The vault .trash folder is not a normal folder. The file was not moved.');
  fs.mkdirSync(trash, { recursive: true });
  const rr = path.relative(fs.realpathSync(root), fs.realpathSync(trash));
  if (outside(rr) || !rr) throw new Error('The vault .trash folder is outside the vault. The file was not moved.');
  const ext = path.extname(abs);
  const base = path.basename(abs, ext);
  let dest = path.join(trash, base + ext);
  for (let i = 2; fs.existsSync(dest); i++) dest = path.join(trash, `${base} ${i}${ext}`);
  fs.renameSync(abs, dest);
  return dest;
}

module.exports = {
  NOTES_FOLDER,
  hash,
  newId,
  safeFileName,
  resolveInVault,
  toRel,
  listVaultNotes,
  noteToFile,
  readNoteFile,
  writeNoteFile,
  uniqueNoteRel,
  existsExact,
  vaultId,
  writeConflictCopy,
  linkNote,
  pushLinkedNote,
  syncLinkedNotes,
  trashNoteFile,
};
