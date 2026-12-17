// Write Markdown notes into <vault>/Sched Hub/. Only this folder is touched.
const fs = require('fs');
const path = require('path');
const { buildReport, reportMarkdown, isoWeek, extractNotes } = require('./report');

const line = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').trim();
const link = (text, url) => (url ? `[${line(text).replace(/[[\]]/g, '')}](${url})` : line(text));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function agenda(items) {
  const dated = items.filter((i) => i.when && !i.done).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  const out = ['---', 'tags: [sched-hub]', `updated: ${new Date().toISOString()}`, '---', '# Schedule', ''];
  let last = '';
  for (const it of dated) {
    const d = new Date(it.when);
    if (ymd(d) !== last) { last = ymd(d); out.push('', `## ${last}`); }
    out.push(`- [ ] ${hm(d)} ${link(it.title, it.url)} (${it.source})`);
  }
  if (!dated.length) out.push('Nothing scheduled.');
  return out.join('\n') + '\n';
}

function inbox(items) {
  const list = items.filter((i) => !i.when && !i.done).sort((a, b) => (b.priority - a.priority) || (b.updated - a.updated));
  const out = ['---', 'tags: [sched-hub]', `updated: ${new Date().toISOString()}`, '---', '# Inbox', ''];
  for (const it of list) out.push(`- [ ] ${link(it.title, it.url)}${it.detail ? `: ${line(it.detail)}` : ''} (${it.source})`);
  if (!list.length) out.push('Empty.');
  return out.join('\n') + '\n';
}

function jobs(list) {
  const out = ['---', 'tags: [sched-hub, jobs]', `updated: ${new Date().toISOString()}`, '---', '# Job applications', '',
    '| Status | Role | Company | Site | Date |', '|---|---|---|---|---|'];
  for (const j of [...list].sort((a, b) => b.date - a.date)) {
    out.push(`| ${j.status} | ${link(j.title || '(no title)', j.url)} | ${line(j.company)} | ${j.site} | ${ymd(new Date(j.date))} |`);
  }
  return out.join('\n') + '\n';
}

function exportToVault(vault, data) {
  if (!vault) return { skipped: true };
  const root = path.resolve(vault);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error('Obsidian vault folder not found.');
  const dir = path.join(root, 'Sched Hub');
  fs.mkdirSync(dir, { recursive: true });
  // Weekly report: from Monday 00:00 of this week until now. One file per week keeps a history.
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const weekDays = Math.max((now - monday) / 864e5, 0.01);
  fs.mkdirSync(path.join(dir, 'Reports'), { recursive: true });

  // "My notes" sync: if the weekly note was edited in Obsidian since the last export, take that text.
  const week = isoWeek(now);
  const weekFile = path.join(dir, 'Reports', `${week}.md`);
  data.reportNotes = data.reportNotes || {};
  data.notesWritten = data.notesWritten || {};
  let notesChanged = false;
  if (fs.existsSync(weekFile)) {
    const inFile = extractNotes(fs.readFileSync(weekFile, 'utf8'));
    if (inFile !== null && inFile !== (data.notesWritten[week] || '')) {
      data.reportNotes[week] = inFile;
      notesChanged = true;
    }
  }
  const notes = data.reportNotes[week] || '';
  data.notesWritten[week] = notes;

  const files = {
    'Schedule.md': agenda(data.items),
    'Inbox.md': inbox(data.items),
    'Jobs.md': jobs(data.jobs),
    'Progress Report.md': reportMarkdown(buildReport(data, 7), notes, false),
    [path.join('Reports', `${week}.md`)]: reportMarkdown(buildReport(data, weekDays), notes),
  };
  for (const [name, text] of Object.entries(files)) {
    const f = path.join(dir, name);
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, f);
  }
  return { ok: true, dir, at: Date.now(), files: Object.keys(files), notesChanged };
}

module.exports = { exportToVault, agenda, inbox, jobs };
