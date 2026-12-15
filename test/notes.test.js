const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const N = require('../src/notes');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'schedhub-notes-'));
const put = (vault, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
  fs.writeFileSync(path.join(vault, rel), text);
};
const linked = (vault, title, body) => {
  const note = { id: N.newId(), title, body, created: 1, updated: 1, obsidian: null };
  N.linkNote(vault, note);
  return note;
};

test('safeFileName removes bad characters and handles edge cases', () => {
  assert.strictEqual(N.safeFileName('a/b\\c:d*e?f"g<h>i|j#k^l[m]n'), 'abcdefghijklmn');
  assert.strictEqual(N.safeFileName('  many   spaces\there\n '), 'many spaces here');
  assert.strictEqual(N.safeFileName(''), 'Untitled');
  assert.strictEqual(N.safeFileName(null), 'Untitled');
  assert.strictEqual(N.safeFileName('///'), 'Untitled');
  assert.strictEqual(N.safeFileName('..'), 'Untitled');
  assert.strictEqual(N.safeFileName('.hidden'), 'hidden');
  assert.strictEqual(N.safeFileName('end.'), 'end');
  assert.strictEqual(N.safeFileName('CON'), 'CON_');
  assert.strictEqual(N.safeFileName('lpt1'), 'lpt1_');
  assert.strictEqual(N.safeFileName('Console'), 'Console');
  assert.strictEqual(N.safeFileName('x'.repeat(300)).length, 100);
  assert.strictEqual(N.safeFileName('Café ☕ notes'), 'Café ☕ notes');
});

test('resolveInVault rejects unsafe paths', () => {
  const v = tmp();
  assert.strictEqual(N.resolveInVault(v, 'a/b.md'), path.join(v, 'a', 'b.md'));
  assert.throws(() => N.resolveInVault(v, '../x.md'), /outside/);
  assert.throws(() => N.resolveInVault(v, 'a/../../x.md'), /outside/);
  assert.throws(() => N.resolveInVault(v, path.join(v, 'x.md')), /relative/);
  assert.throws(() => N.resolveInVault(v, '/etc/x.md'), /relative/);
  assert.throws(() => N.resolveInVault(v, '.obsidian/x.md'), /\.obsidian/);
  assert.throws(() => N.resolveInVault(v, 'a/.trash/x.md'), /\.trash/);
  assert.throws(() => N.resolveInVault(v, 'x.txt'), /\.md/);
  assert.throws(() => N.resolveInVault(v, 'x'), /\.md/);
  assert.throws(() => N.resolveInVault('', 'x.md'), /vault/);
  assert.throws(() => N.resolveInVault(path.join(v, 'nope'), 'x.md'), /not found/);
});

test('resolveInVault rejects a symlink that leaves the vault', (t) => {
  const v = tmp();
  const outside = tmp();
  try {
    fs.symlinkSync(outside, path.join(v, 'link'), 'dir');
  } catch {
    t.skip('symlinks not available');
    return;
  }
  assert.throws(() => N.resolveInVault(v, 'link/x.md'), /outside/);
});

test('listVaultNotes skips dot-folders, node_modules and non-.md files', () => {
  const v = tmp();
  put(v, 'a.md', 'a');
  put(v, 'sub/b.md', 'b');
  put(v, 'sub/c.txt', 'c');
  put(v, '.obsidian/x.md', 'x');
  put(v, '.trash/y.md', 'y');
  put(v, 'node_modules/z.md', 'z');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(path.join(v, 'a.md'), old, old);
  const list = N.listVaultNotes(v);
  assert.deepStrictEqual(list.map((f) => f.rel), ['sub/b.md', 'a.md']); // newest first
  assert.deepStrictEqual(list[0], { rel: 'sub/b.md', name: 'b', folder: 'sub', mtime: list[0].mtime });
  assert.strictEqual(list[1].folder, '');
  assert.strictEqual(N.listVaultNotes(v, { limit: 1 }).length, 1);
});

test('linkNote writes the body as is into Sched Hub/Notes with a unique name', () => {
  const v = tmp();
  put(v, 'Sched Hub/Notes/Plan.md', 'someone else');
  const n = linked(v, 'Plan', '# Hello\n');
  assert.strictEqual(n.obsidian.rel, 'Sched Hub/Notes/Plan 2.md');
  assert.strictEqual(fs.readFileSync(path.join(v, n.obsidian.rel), 'utf8'), '# Hello\n');
  assert.strictEqual(n.obsidian.hash, N.hash('# Hello\n'));
});

test('sync pulls a change made in Obsidian', () => {
  const v = tmp();
  const n = linked(v, 'Pull', 'one');
  fs.writeFileSync(path.join(v, n.obsidian.rel), 'two from obsidian');
  const r = N.syncLinkedNotes(v, [n]);
  assert.strictEqual(r.changed, true);
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(n.body, 'two from obsidian');
  assert.strictEqual(n.obsidian.hash, N.hash('two from obsidian'));
  assert.ok(n.updated > 1);
  assert.strictEqual(N.syncLinkedNotes(v, [n]).changed, false); // stable
});

test('sync pushes a change made in the app', () => {
  const v = tmp();
  const n = linked(v, 'Push', 'one');
  n.body = 'two from app';
  const r = N.syncLinkedNotes(v, [n]);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(fs.readFileSync(path.join(v, n.obsidian.rel), 'utf8'), 'two from app');
  assert.strictEqual(n.obsidian.hash, N.hash('two from app'));
});

test('sync does not write back a deleted file, and marks it missing', () => {
  const v = tmp();
  const n = linked(v, 'Gone', 'keep me');
  const rel = n.obsidian.rel;
  fs.unlinkSync(path.join(v, rel));
  const r = N.syncLinkedNotes(v, [n]);
  assert.strictEqual(fs.existsSync(path.join(v, rel)), false);
  assert.strictEqual(n.obsidian.missing, true);
  assert.strictEqual(n.body, 'keep me'); // the app copy is safe
  assert.match(r.errors[0], /no longer in the vault/);
  assert.throws(() => N.pushLinkedNote(v, n), /no longer in the vault/);
});

test('sync follows a file that was renamed or moved in Obsidian', () => {
  const v = tmp();
  const n = linked(v, 'Old name', 'same text here');
  fs.mkdirSync(path.join(v, 'Moved'));
  fs.renameSync(path.join(v, n.obsidian.rel), path.join(v, 'Moved', 'New name.md'));
  N.syncLinkedNotes(v, [n]);
  assert.strictEqual(n.obsidian.rel, 'Moved/New name.md');
  assert.strictEqual(n.obsidian.missing, false);
  n.body = 'edited in app';
  N.syncLinkedNotes(v, [n]);
  assert.strictEqual(fs.readFileSync(path.join(v, 'Moved', 'New name.md'), 'utf8'), 'edited in app');
  assert.strictEqual(fs.existsSync(path.join(v, 'Sched Hub', 'Notes', 'Old name.md')), false);
});

test('a pull sets updated to now and raises rev', () => {
  const v = tmp();
  const n = linked(v, 'Pull', 'a');
  n.rev = 3;
  n.updated = Date.now() + 1e9; // newer than the file time
  const before = Date.now();
  const f = path.join(v, n.obsidian.rel);
  fs.writeFileSync(f, 'b');
  fs.utimesSync(f, new Date(2020, 0, 1), new Date(2020, 0, 1)); // sync tools can keep an old time
  N.syncLinkedNotes(v, [n]);
  assert.strictEqual(n.body, 'b');
  assert.strictEqual(n.rev, 4);
  assert.ok(n.updated >= before && n.updated <= Date.now());
});

test('a case-only rename never replaces a different file', () => {
  const v = tmp();
  put(v, 'Sched Hub/Notes/Plan.md', 'user file');
  const n = linked(v, 'plan', 'note text');
  if (n.obsidian.rel !== 'Sched Hub/Notes/plan.md') return; // case-insensitive disk: names cannot differ only by case
  n.title = 'Plan';
  N.pushLinkedNote(v, n);
  assert.strictEqual(fs.readFileSync(path.join(v, 'Sched Hub/Notes/Plan.md'), 'utf8'), 'user file');
  assert.strictEqual(n.obsidian.rel, 'Sched Hub/Notes/Plan 2.md');
});

test('an imported file keeps its name when only the text changes', () => {
  const v = tmp();
  put(v, 'Meeting #3.md', 'agenda');
  const n = { id: 'x', title: 'Meeting #3', body: 'agenda', obsidian: { vault: N.vaultId(v), rel: 'Meeting #3.md', hash: N.hash('agenda'), title: 'Meeting #3' } };
  n.body = 'agenda + notes';
  N.pushLinkedNote(v, n);
  assert.strictEqual(n.obsidian.rel, 'Meeting #3.md');
  assert.strictEqual(fs.readFileSync(path.join(v, 'Meeting #3.md'), 'utf8'), 'agenda + notes');
  n.title = 'Meeting three';
  N.pushLinkedNote(v, n); // a real title change renames
  assert.strictEqual(n.obsidian.rel, 'Meeting three.md');
});

test('notes linked to another vault are not synced with a file of the same name', () => {
  const a = tmp();
  const b = tmp();
  const n = linked(a, 'Todo', 'from vault A');
  put(b, 'Sched Hub/Notes/Todo.md', 'vault B text');
  const r = N.syncLinkedNotes(b, [n]);
  assert.strictEqual(n.body, 'from vault A');
  assert.strictEqual(fs.readFileSync(path.join(b, 'Sched Hub/Notes/Todo.md'), 'utf8'), 'vault B text');
  assert.match(r.errors[0], /different vault/);
  assert.throws(() => N.pushLinkedNote(b, n), /different vault/);
});

test('trashNoteFile refuses a .trash folder that is a symlink', () => {
  const v = tmp();
  const elsewhere = tmp();
  const n = linked(v, 'T', 'x');
  fs.symlinkSync(elsewhere, path.join(v, '.trash'));
  assert.throws(() => N.trashNoteFile(v, n.obsidian.rel), /not a normal folder/);
  assert.strictEqual(fs.existsSync(path.join(v, n.obsidian.rel)), true);
  assert.deepStrictEqual(fs.readdirSync(elsewhere), []);
});

test('sync keeps both copies when both sides changed', () => {
  const v = tmp();
  const n = linked(v, 'Both', 'base');
  fs.writeFileSync(path.join(v, n.obsidian.rel), 'obsidian text');
  n.body = 'app text';
  const r = N.syncLinkedNotes(v, [n]);
  assert.strictEqual(r.changed, true);
  assert.strictEqual(fs.readFileSync(path.join(v, n.obsidian.rel), 'utf8'), 'app text');
  const copies = fs.readdirSync(path.join(v, 'Sched Hub', 'Notes')).filter((f) => f.includes('(conflict '));
  assert.strictEqual(copies.length, 1);
  assert.match(copies[0], /^Both \(conflict \d{4}-\d{2}-\d{2} \d{4}\)\.md$/);
  assert.strictEqual(fs.readFileSync(path.join(v, 'Sched Hub', 'Notes', copies[0]), 'utf8'), 'obsidian text');
  assert.deepStrictEqual(r.conflicts, [`Sched Hub/Notes/${copies[0]}`]);
});

test('sync does not touch a vault folder that is gone', () => {
  const v = tmp();
  const n = linked(v, 'X', 'x');
  fs.rmSync(v, { recursive: true });
  assert.throws(() => N.syncLinkedNotes(v, [n]), /not found/);
  assert.strictEqual(fs.existsSync(v), false);
});

test('pushLinkedNote renames the file when the title changes', () => {
  const v = tmp();
  const n = linked(v, 'Old name', 'text');
  put(v, 'Sched Hub/Notes/New name.md', 'other file');
  n.title = 'New name';
  N.pushLinkedNote(v, n);
  assert.strictEqual(n.obsidian.rel, 'Sched Hub/Notes/New name 2.md');
  assert.strictEqual(fs.existsSync(path.join(v, 'Sched Hub/Notes/Old name.md')), false);
  assert.strictEqual(fs.readFileSync(path.join(v, 'Sched Hub/Notes/New name.md'), 'utf8'), 'other file');
  assert.strictEqual(fs.readFileSync(path.join(v, n.obsidian.rel), 'utf8'), 'text');
});

test('trashNoteFile moves the file into .trash', () => {
  const v = tmp();
  const n = linked(v, 'Bin', 'b');
  const dest = N.trashNoteFile(v, n.obsidian.rel);
  assert.strictEqual(dest, path.join(v, '.trash', 'Bin.md'));
  assert.strictEqual(fs.existsSync(path.join(v, n.obsidian.rel)), false);
});
