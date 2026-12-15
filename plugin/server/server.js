#!/usr/bin/env node
// Minimal read-only MCP server (stdio, newline-delimited JSON-RPC). No dependencies.
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const SNAP = process.env.SCHED_HUB_SNAPSHOT || path.join(os.homedir(), '.config', 'sched-hub', 'snapshot.json');
const STALE_MS = 6 * 3600e3;

function load() {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(SNAP, 'utf8')); }
  catch { throw new Error(`Snapshot not found at ${SNAP}. Start the Sched Hub app and sync once.`); }
  return raw;
}
const note = (s) => (Date.now() - s.updated > STALE_MS ? `Note: snapshot is old (${new Date(s.updated).toISOString()}). Open the Sched Hub app to refresh.\n` : '');
const clip = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n);

const TOOLS = {
  get_schedule: {
    description: 'List dated items (events, scheduled YouTube videos) from now, sorted by time.',
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 1, maximum: 365, description: 'Days ahead. Default 14.' } } },
    run(a) {
      const s = load();
      const days = Math.min(Math.max(a.days || 14, 1), 365);
      const from = Date.now() - 3600e3, to = Date.now() + days * 864e5;
      const list = s.items.filter((i) => i.when && !i.done && Date.parse(i.when) >= from && Date.parse(i.when) <= to)
        .sort((x, y) => Date.parse(x.when) - Date.parse(y.when));
      return note(s) + (list.map((i) => `${i.when} | ${i.source} | ${clip(i.title)} | ${clip(i.detail)} | ${i.url || ''}`).join('\n') || 'Nothing scheduled.');
    },
  },
  get_inbox: {
    description: 'List undated items: unread email, GitHub work, Hugging Face and YouTube activity, plugin items. Highest priority first.',
    inputSchema: { type: 'object', properties: { source: { type: 'string', description: 'gmail, github, huggingface, youtube, manual or a plugin id' }, limit: { type: 'integer', minimum: 1, maximum: 200 } } },
    run(a) {
      const s = load();
      const list = s.items.filter((i) => !i.when && !i.done && (!a.source || i.source === a.source))
        .sort((x, y) => (y.priority - x.priority) || (y.updated - x.updated)).slice(0, Math.min(a.limit || 30, 200));
      return note(s) + (list.map((i) => `p${i.priority} | ${i.source} | ${clip(i.title)} | ${clip(i.detail)} | ${i.url || ''}`).join('\n') || 'Empty.');
    },
  },
  get_jobs: {
    description: 'List job applications found in Indeed, Seek and LinkedIn emails, newest first.',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['applied', 'viewed', 'interview', 'offer', 'rejected'] } } },
    run(a) {
      const s = load();
      const list = s.jobs.filter((j) => !a.status || j.status === a.status).sort((x, y) => y.date - x.date);
      return note(s) + (list.map((j) => `${j.status} | ${clip(j.title)} | ${clip(j.company)} | ${j.site} | ${new Date(j.date).toISOString().slice(0, 10)}`).join('\n') || 'No applications.');
    },
  },
};

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');

function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications need no reply
  const ok = (result) => send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });
  if (method === 'initialize') {
    return ok({ protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sched-hub', version: '0.1.0' } });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') {
    return ok({ tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true } })) });
  }
  if (method === 'tools/call') {
    const t = TOOLS[params?.name];
    if (!t) return fail(-32602, 'Unknown tool');
    try { return ok({ content: [{ type: 'text', text: t.run(params.arguments || {}) }] }); }
    catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e.message }] }); }
  }
  fail(-32601, 'Method not found');
}

readline.createInterface({ input: process.stdin }).on('line', (l) => {
  if (!l.trim()) return;
  try { handle(JSON.parse(l)); } catch { /* ignore bad input */ }
});
