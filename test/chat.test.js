const test = require('node:test');
const assert = require('node:assert');
const { runTool, TOOLS, MODELS } = require('../src/chat');

const now = Date.now();
const data = {
  items: [
    { id: '1', source: 'manual', title: 'Dentist', detail: '', when: new Date(now + 864e5).toISOString(), done: false, priority: 1, updated: now },
    { id: '2', source: 'manual', title: 'Far away', detail: '', when: new Date(now + 100 * 864e5).toISOString(), done: false, priority: 1, updated: now },
    { id: '3', source: 'gmail', title: 'Hello', detail: 'From Bob', when: null, done: false, priority: 1, updated: now },
    { id: '4', source: 'rss', title: 'Post', detail: 'Blog', when: null, done: false, priority: 0, updated: now },
  ],
  jobs: [{ status: 'interview', title: 'Dev', company: 'Acme', site: 'seek', date: now }],
};

test('tools read data and clamp bad input', () => {
  assert.match(runTool('get_schedule', { days: 7 }, data), /Dentist/);
  assert.doesNotMatch(runTool('get_schedule', { days: 7 }, data), /Far away/);
  assert.match(runTool('get_schedule', { days: 99999 }, data), /Far away/); // clamped to 365
  assert.match(runTool('get_schedule', { days: 'x' }, data), /Dentist/); // default 14
  assert.match(runTool('get_inbox', { source: 'rss' }, data), /Post/);
  assert.doesNotMatch(runTool('get_inbox', { source: 'rss' }, data), /Hello/);
  assert.match(runTool('get_jobs', { status: 'bogus' }, data), /Acme/);
  assert.throws(() => runTool('delete_everything', {}, data));
});

test('tool and model lists', () => {
  assert.deepStrictEqual(TOOLS.map((t) => t.name), ['get_schedule', 'get_inbox', 'get_jobs']);
  assert.strictEqual(MODELS[0].id, 'claude-opus-5-5');
});
