const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadPlugins, runPlugin, sanitizeItems, installExamples } = require('../src/plugins');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'schedhub-plugins-'));

test('a plugin that is off is listed but its code does not run', () => {
  const dir = tmp();
  const marker = path.join(dir, 'ran.txt');
  fs.writeFileSync(path.join(dir, 'a.js'), `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x'); module.exports = { id: 'aa', sync() {} };`);
  const off = loadPlugins(dir, {});
  assert.strictEqual(off.plugins.size, 0);
  assert.deepStrictEqual(off.files.map((f) => [f.file, f.enabled]), [['a.js', false]]);
  assert.strictEqual(fs.existsSync(marker), false);
  const on = loadPlugins(dir, { 'a.js': true });
  assert.ok(on.plugins.has('aa'));
  assert.strictEqual(fs.existsSync(marker), true);
});

test('bad plugins report an error and do not stop others', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'bad.js'), `module.exports = { id: 'gmail', sync() {} };`);
  fs.writeFileSync(path.join(dir, 'broken.js'), `throw new Error('boom');`);
  fs.writeFileSync(path.join(dir, 'good.js'), `module.exports = { id: 'good', name: 'Good', color: 'red;x', sync() {} };`);
  const r = loadPlugins(dir, { 'bad.js': true, 'broken.js': true, 'good.js': true });
  assert.match(r.files.find((f) => f.file === 'bad.js').error, /reserved/);
  assert.match(r.files.find((f) => f.file === 'broken.js').error, /boom/);
  assert.strictEqual(r.plugins.get('good').color, null); // only #hex colors pass
});

test('plugin items are cleaned before they are stored', () => {
  const items = sanitizeItems('rss', [
    { id: 'a', title: 'Hello', url: 'javascript:alert(1)', when: 'not a date', priority: 9 },
    { id: 'a', title: 'duplicate' },
    { title: 'No id but a title', url: 'https://example.com/x', when: '2026-12-20T10:00:00Z' },
    null,
    { id: 'empty' },
  ]);
  assert.strictEqual(items.length, 3);
  assert.deepStrictEqual([items[0].id, items[0].source, items[0].url, items[0].when, items[0].priority], ['plugin:rss:a', 'rss', null, null, 2]);
  assert.strictEqual(items[1].when, '2026-12-20T10:00:00.000Z');
  assert.strictEqual(items[2].title, '(no title)');
});

test('runPlugin passes settings and returns cleaned items', async () => {
  const p = { id: 'x1', sync: async (cfg) => ({ items: [{ id: '1', title: cfg.word }] }) };
  const r = await runPlugin(p, { word: 'hi' });
  assert.deepStrictEqual(r.items.map((i) => [i.id, i.title]), [['plugin:x1:1', 'hi']]);
  assert.deepStrictEqual(await runPlugin({ id: 'x2', sync: () => ({ skipped: true }) }, {}), { skipped: true, items: [] });
});

test('example plugins load, and copying never overwrites', () => {
  const dir = tmp();
  const added = installExamples(path.join(__dirname, '..', 'examples', 'plugins'), dir);
  assert.deepStrictEqual(added.sort(), ['ical.js', 'rss.js']);
  assert.deepStrictEqual(installExamples(path.join(__dirname, '..', 'examples', 'plugins'), dir), []);
  const r = loadPlugins(dir, { 'ical.js': true, 'rss.js': true });
  assert.deepStrictEqual([...r.plugins.keys()].sort(), ['ical', 'rss']);
});

test('ical plugin reads events from an .ics file', async () => {
  const ical = require('../examples/plugins/ical.js');
  const start = new Date(Date.now() + 2 * 864e5);
  const ymd = start.toISOString().slice(0, 10).replace(/-/g, '');
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:e1', `DTSTART:${ymd}T090000Z`, 'SUMMARY:Team\\, sync', '  up', 'LOCATION:Room 1', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:e2', `DTSTART;VALUE=DATE:${ymd}`, 'SUMMARY:Holiday', 'STATUS:CANCELLED', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  const fetch = async () => ({ ok: true, text: async () => ics });
  const r = await ical.sync({ url: 'webcal://cal.example.com/x.ics' }, { fetch });
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].title, 'Team, sync up');
  assert.match(r.items[0].when, /T09:00:00.000Z$/);
});

test('rss plugin reads RSS and Atom', async () => {
  const rss = require('../examples/plugins/rss.js');
  const now = new Date().toUTCString();
  const feeds = {
    'https://a.example/rss': `<rss><channel><title>Blog A</title><item><title>Post &amp; one</title><link>https://a.example/1</link><guid>g1</guid><pubDate>${now}</pubDate></item></channel></rss>`,
    'https://b.example/atom': `<feed><title>Blog B</title><entry><title><![CDATA[Atom post]]></title><link href="https://b.example/2"/><id>t2</id><updated>${new Date().toISOString()}</updated></entry></feed>`,
  };
  const fetch = async (u) => ({ ok: true, text: async () => feeds[u] });
  const r = await rss.sync({ feeds: Object.keys(feeds).join(', ') }, { fetch });
  assert.deepStrictEqual(r.items.map((i) => [i.title, i.detail, i.url]), [['Post & one', 'Blog A', 'https://a.example/1'], ['Atom post', 'Blog B', 'https://b.example/2']]);
});

test('plugin items keep allDay and a valid end time', () => {
  const [a, b] = sanitizeItems('cal', [
    { id: '1', title: 'Holiday', when: '2026-12-20T00:00:00Z', allDay: true },
    { id: '2', title: 'Call', when: '2026-12-20T10:00:00Z', end: 'nope' },
  ]);
  assert.deepStrictEqual([a.allDay, a.end, b.allDay, b.end], [true, null, false, null]);
});
