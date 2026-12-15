// All text is set with textContent, never innerHTML: email subjects are untrusted.
const BUILT_IN_SOURCES = [
  ['gmail', 'Gmail'], ['github', 'GitHub'], ['huggingface', 'Hugging Face'], ['youtube', 'YouTube'], ['manual', 'My events'],
];
const sources = () => [...BUILT_IN_SOURCES, ...(S?.plugins || []).filter((p) => p.id).map((p) => [p.id, p.name])];
const SITE_COLOR = { indeed: 'var(--indeed)', seek: 'var(--seek)', linkedin: 'var(--linkedin)', other: 'var(--mute)' };
const JOB_STATUSES = ['applied', 'viewed', 'interview', 'offer', 'rejected'];

let S = null;
let view = 'agenda';
const hidden = new Set();

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el[k] = v;
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayKey = (d) => new Date(d).toDateString();
function dayLabel(d) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - t) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return new Date(d).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}
const BUILT_IN_IDS = new Set(BUILT_IN_SOURCES.map(([id]) => id));
// Plugin colors are checked (#hex) in the main process before they reach the page.
const srcColor = (s) => (BUILT_IN_IDS.has(s) ? `var(--${s})` : (S?.plugins || []).find((p) => p.id === s)?.color || 'var(--mute)');
const visible = (items) => items.filter((i) => !hidden.has(i.source));

function itemRow(it, showTime) {
  return h('div', { class: 'row' + (it.done ? ' done' : '') },
    h('div', { class: 'tag', style: `background:${srcColor(it.source)}` }),
    h('div', { class: 'body' }, h('div', { class: 'title' }, it.title), h('div', { class: 'sub' }, it.detail || it.source)),
    showTime && it.when ? h('div', { class: 'time' }, fmtTime(it.when)) : null,
    it.url ? h('a', { onclick: () => api.open(it.url) }, 'Open') : null,
    h('button', { class: 'act', onclick: () => api.setDone(it.id, !it.done) }, it.done ? 'Undo' : 'Done'),
    it.source === 'manual' ? h('button', { class: 'act', onclick: () => api.removeItem(it.id) }, 'Delete') : null,
  );
}

function renderSidebar() {
  const box = document.getElementById('sources');
  box.replaceChildren(...sources().map(([id, label]) => {
    const st = S.status[id]?.state;
    return h('div', { class: 'src' + (hidden.has(id) ? ' off' : ''), title: S.status[id]?.message || '', onclick: () => { hidden.has(id) ? hidden.delete(id) : hidden.add(id); render(); } },
      h('span', { class: 'dot ' + (st || '') }), label);
  }));
  for (const b of document.querySelectorAll('#nav button')) b.classList.toggle('on', b.dataset.view === view);
}

function quickAdd() {
  const title = h('input', { class: 'wide', placeholder: 'Add an event or reminder' });
  const when = h('input', { type: 'datetime-local' });
  const add = () => {
    if (!title.value.trim()) return;
    api.addItem({ title: title.value, when: when.value ? new Date(when.value).toISOString() : null });
    title.value = ''; when.value = '';
  };
  title.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  return h('div', { class: 'bar' }, title, when, h('button', { class: 'primary', onclick: add }, 'Add'));
}

function renderAgenda() {
  const dated = visible(S.items).filter((i) => i.when).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  const cutoff = Date.now() - 24 * 3600e3;
  const list = dated.filter((i) => Date.parse(i.when) >= cutoff);
  const out = [h('h2', {}, 'Schedule'), quickAdd()];
  if (!list.length) out.push(h('div', { class: 'empty' }, 'Nothing is scheduled. Add an event, or connect YouTube to see scheduled premieres.'));
  let last = '';
  for (const it of list) {
    const k = dayKey(it.when);
    if (k !== last) { out.push(h('div', { class: 'day' + (dayLabel(it.when) === 'Today' ? ' today' : '') }, dayLabel(it.when))); last = k; }
    out.push(itemRow(it, true));
  }
  const soon = visible(S.items).filter((i) => !i.when && !i.done && i.priority >= 2).slice(0, 6);
  if (soon.length) out.push(h('h3', {}, 'Needs attention'), ...soon.map((i) => itemRow(i)));
  return out;
}

let monthOffset = 0;
let selectedDay = null;

function renderMonth() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7)); // week starts Monday
  const dated = visible(S.items).filter((i) => i.when);
  const byDay = new Map();
  for (const it of dated) {
    const k = dayKey(it.when);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(it);
  }
  const todayKey = dayKey(now);
  const head = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('div', { class: 'mh' }, d));
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = dayKey(d);
    const its = (byDay.get(k) || []).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
    cells.push(h('div', {
      class: 'mc' + (d.getMonth() !== first.getMonth() ? ' other' : '') + (k === todayKey ? ' today' : '') + (k === selectedDay ? ' sel' : ''),
      onclick: () => { selectedDay = k; render(); },
    },
      h('div', { class: 'mn' }, d.getDate()),
      ...its.slice(0, 3).map((it) => h('div', { class: 'chip', style: `border-left-color:${srcColor(it.source)}`, title: it.title }, it.title)),
      its.length > 3 ? h('div', { class: 'more' }, `+${its.length - 3} more`) : null));
  }
  const out = [
    h('h2', {}, first.toLocaleDateString([], { month: 'long', year: 'numeric' })),
    h('div', { class: 'bar' },
      h('button', { onclick: () => { monthOffset--; render(); } }, '‹ Prev'),
      h('button', { onclick: () => { monthOffset = 0; selectedDay = todayKey; render(); } }, 'Today'),
      h('button', { onclick: () => { monthOffset++; render(); } }, 'Next ›')),
    quickAdd(),
    h('div', { class: 'month' }, ...head, ...cells),
  ];
  if (selectedDay) {
    const list = (byDay.get(selectedDay) || []).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
    out.push(h('h3', {}, dayLabel(selectedDay)));
    out.push(...(list.length ? list.map((i) => itemRow(i, true)) : [h('div', { class: 'empty' }, 'No events on this day.')]));
  }
  return out;
}

let reportDays = 7;

function statCard(label, value, sub) {
  return h('div', { class: 'stat' }, h('div', { class: 'num' }, value), h('div', { class: 'lbl' }, label), sub ? h('div', { class: 'sub' }, sub) : null);
}

function renderProgress() {
  const r = S.reports[reportDays];
  const e = r.jobs.events;
  const fmt = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const out = [
    h('h2', {}, 'Progress report'),
    h('div', { class: 'bar' },
      h('select', { onchange: (ev) => { reportDays = Number(ev.target.value); render(); } },
        h('option', { value: 7, selected: reportDays === 7 }, 'Last 7 days'),
        h('option', { value: 30, selected: reportDays === 30 }, 'Last 30 days')),
      h('span', { class: 'note', style: 'align-self:center' }, `${fmt(r.from)} to ${fmt(r.to)} · week ${r.week}`)),
    h('div', { class: 'stats' },
      statCard('Applications sent', e.applied.length),
      statCard('Employer replies', e.viewed.length),
      statCard('Interviews', e.interview.length),
      statCard('Rejections', e.rejected.length),
      statCard('YouTube uploads', r.youtube.uploads.length, `${r.youtube.comments} new comments`),
      statCard('Tasks done', r.done.length)),
    h('div', { class: 'note' }, `All time: ${r.jobs.total} applications tracked, ${r.jobs.responseRate}% with a response.`),
  ];

  // Notes for this week: saved in the app and in the weekly Obsidian note.
  const notes = h('textarea', { class: 'notes', rows: 6, placeholder: 'What went well this week? What is next? These notes go into your weekly report in Obsidian.' });
  notes.value = S.reportNotes[r.week] || '';
  const saved = h('span', { class: 'note' });
  out.push(h('h3', {}, `My notes for ${r.week}`), notes,
    h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: async () => { await api.saveNotes(r.week, notes.value); saved.textContent = 'Saved.'; } }, 'Save notes'), saved));

  // Obsidian panel
  const ob = S.status.obsidian || {};
  const vault = S.settings.obsidian.vault;
  const obMsg = h('span', { class: 'note' });
  out.push(h('h3', {}, 'Obsidian'),
    h('div', { class: 'row' },
      h('span', { class: 'dot ' + (ob.state || '') }),
      h('div', { class: 'body' },
        h('div', { class: 'title' }, vault ? vault : 'No vault chosen'),
        h('div', { class: 'sub' }, ob.state === 'error' ? ob.message
          : ob.at ? `Last export ${new Date(ob.at).toLocaleTimeString()} · Sched Hub/Progress Report.md and Sched Hub/Reports/${r.week}.md`
          : vault ? 'Not exported yet' : 'Choose your vault in Settings.')),
      vault ? h('button', { class: 'act', onclick: async () => { const s = await api.exportNow(); obMsg.textContent = s?.state === 'error' ? s.message : 'Exported.'; } }, 'Export now') : null,
      vault ? h('button', { class: 'act', onclick: () => api.openInObsidian(`Reports/${r.week}.md`) }, 'Open in Obsidian') : null,
      !vault ? h('button', { class: 'act', onclick: () => { view = 'settings'; render(); } }, 'Settings') : null),
    obMsg);

  const jobList = (title, list) => {
    if (!list.length) return;
    out.push(h('h3', {}, `${title} (${list.length})`));
    for (const j of list.slice(0, 25)) {
      out.push(h('div', { class: 'row' },
        h('div', { class: 'tag', style: `background:${SITE_COLOR[j.site] || SITE_COLOR.other}` }),
        h('div', { class: 'body' }, h('div', { class: 'title' }, j.title || '(no title)'), h('div', { class: 'sub' }, `${j.company} · ${j.site}`)),
        h('div', { class: 'time' }, fmt(j.eventDate))));
    }
  };
  jobList('Interviews', e.interview);
  jobList('Offers', e.offer);
  jobList('Employer replies', e.viewed);
  jobList('Applications sent', e.applied);
  jobList('Rejections', e.rejected);
  if (r.youtube.uploads.length) {
    out.push(h('h3', {}, `YouTube uploads (${r.youtube.uploads.length})`), ...r.youtube.uploads.map((i) => itemRow(i)));
  }
  return out;
}

function renderInbox() {
  const undated = visible(S.items).filter((i) => !i.when)
    .sort((a, b) => (a.done - b.done) || (b.priority - a.priority) || (b.updated - a.updated));
  const out = [h('h2', {}, 'Inbox'), h('div', { class: 'note' }, 'Unread email, GitHub work and your Hugging Face and YouTube activity. Highest priority first.')];
  if (!undated.length) out.push(h('div', { class: 'empty' }, 'No items. Open Settings to connect a source.'));
  return out.concat(undated.map((i) => itemRow(i)));
}

function renderJobs() {
  const jobs = S.jobs;
  const site = h('select', {}, ...['seek', 'indeed', 'linkedin', 'other'].map((s) => h('option', { value: s }, s)));
  const company = h('input', { placeholder: 'Company' });
  const title = h('input', { class: 'wide', placeholder: 'Role' });
  const add = () => {
    if (!company.value.trim() && !title.value.trim()) return;
    api.addJob({ site: site.value, company: company.value, title: title.value });
    company.value = ''; title.value = '';
  };
  const out = [
    h('h2', {}, 'Job applications'),
    h('div', { class: 'note' }, 'Built from your Indeed, Seek and LinkedIn emails (last 90 days). You can also add one by hand and change any status.'),
    h('div', { class: 'bar' }, site, company, title, h('button', { class: 'primary', onclick: add }, 'Add')),
  ];
  const board = h('div', { class: 'board' }, ...JOB_STATUSES.map((st) => {
    const col = jobs.filter((j) => j.status === st).sort((a, b) => b.date - a.date);
    return h('div', { class: 'col' }, h('h4', {}, `${st} (${col.length})`), ...col.map((j) =>
      h('div', { class: 'card', style: `border-left-color:${SITE_COLOR[j.site] || SITE_COLOR.other}` },
        h('div', { style: 'font-weight:600' }, j.title || '(no title)'),
        h('div', { class: 'sub' }, `${j.company} · ${j.site} · ${new Date(j.date).toLocaleDateString()}`),
        h('select', { onchange: (e) => api.setJobStatus(j.id, e.target.value) }, ...JOB_STATUSES.map((s) => h('option', { value: s, selected: s === j.status }, s))),
        h('div', {}, j.url ? h('a', { class: 'act', onclick: () => api.open(j.url) }, 'Email') : null,
          h('button', { class: 'act', onclick: () => api.removeJob(j.id) }, 'Remove')),
      )));
  }));
  out.push(board);
  return out;
}

function field(label, input) { return [h('label', {}, label), input]; }

function renderSettings() {
  const s = S.settings;
  const gh = h('input', { type: 'password', placeholder: s.github.set ? 'Saved. Leave blank to keep.' : 'Personal access token' });
  const hfTok = h('input', { type: 'password', placeholder: s.huggingface.set ? 'Saved. Leave blank to keep.' : 'Read token' });
  const hfUser = h('input', { value: s.huggingface.username, placeholder: 'Username (optional with token)' });
  const ytKey = h('input', { type: 'password', placeholder: s.youtube.set ? 'Saved. Leave blank to keep.' : 'Optional when Google is connected' });
  const ytCh = h('input', { value: s.youtube.channel, placeholder: '@handle or channel ID' });
  const gId = h('input', { value: s.gmail.clientId, placeholder: 'Google OAuth client ID' });
  const gSec = h('input', { type: 'password', placeholder: s.gmail.secretSet ? 'Saved. Leave blank to keep.' : 'Client secret' });
  const vault = h('input', { value: s.obsidian.vault, placeholder: 'Path to your Obsidian vault' });
  const browse = h('button', { onclick: async () => { const p = await api.pickVault(); if (p) vault.value = p; } }, 'Browse');
  const sync = h('input', { type: 'number', min: 2, value: s.syncMinutes });
  const rem = h('input', { type: 'number', min: 1, value: s.remindMinutes });
  const msg = h('div', { class: 'err' });
  const aKey = h('input', { type: 'password', placeholder: s.anthropic.set ? 'Saved. Leave blank to keep.' : 'sk-ant-...' });
  const aModel = h('select', {}, ...S.models.map((m) => h('option', { value: m.id, selected: m.id === s.anthropic.model }, m.label)));

  const save = async () => {
    await api.saveSettings({
      syncMinutes: sync.value, remindMinutes: rem.value,
      github: { token: gh.value }, huggingface: { token: hfTok.value, username: hfUser.value },
      youtube: { apiKey: ytKey.value, channel: ytCh.value }, gmail: { clientId: gId.value, clientSecret: gSec.value },
      obsidian: { vault: vault.value },
      anthropic: { apiKey: aKey.value, model: aModel.value },
    });
    api.sync();
  };
  const ytMsg = h('div', { class: 'err' });
  const connectYt = async () => {
    await save();
    ytMsg.textContent = 'Finish sign-in in your browser. Choose the account that owns your channel.';
    const r = await api.youtubeConnect();
    ytMsg.textContent = r.ok ? '' : r.error;
  };
  const connect = async () => {
    await save();
    msg.textContent = 'Finish sign-in in your browser. Choose your Gmail account.';
    const r = await api.gmailConnect();
    msg.textContent = r.ok ? '' : r.error;
  };

  const errs = [...sources(), ['obsidian', 'Obsidian']].filter(([id]) => S.status[id]?.state === 'error').map(([id, l]) => h('div', { class: 'err' }, `${l}: ${S.status[id].message}`));

  return [
    h('h2', {}, 'Settings'),
    h('div', { class: 'note' }, 'Keys stay on this computer and are encrypted with your system keyring when it is available. Use read-only tokens.'),
    ...errs,
    h('div', { class: 'form' },
      h('h3', { class: 'full' }, 'Google OAuth client and Gmail (read-only)'),
      ...field('Client ID', gId), ...field('Client secret', gSec),
      h('div', { class: 'full' }, h('button', { onclick: connect }, s.gmail.connected ? 'Reconnect Gmail' : 'Connect Gmail'),
        s.gmail.connected ? h('button', { class: 'act', onclick: () => api.gmailDisconnect() }, 'Disconnect') : null, msg),
      h('div', { class: 'note full' }, 'One OAuth client (type "Desktop app") serves both Gmail and YouTube. Turn on the Gmail API and the YouTube Data API v3. Add both Google accounts as test users.'),
      h('h3', { class: 'full' }, 'GitHub'), ...field('Access token', gh),
      h('div', { class: 'note full' }, 'Fine-grained token: read access to pull requests and issues. Add the "notifications" scope on a classic token.'),
      h('h3', { class: 'full' }, 'Hugging Face'), ...field('Read token', hfTok), ...field('Username', hfUser),
      h('h3', { class: 'full' }, 'YouTube'), ...field('API key', ytKey), ...field('Channel', ytCh),
      h('div', { class: 'full' }, h('button', { onclick: connectYt }, s.youtube.connected ? 'Reconnect YouTube account' : 'Connect YouTube account'),
        s.youtube.connected ? h('button', { class: 'act', onclick: () => api.youtubeDisconnect() }, 'Disconnect') : null, ytMsg),
      h('div', { class: 'note full' }, 'Sign in with the Google account that owns your channel. It can be a different account from Gmail. When connected, you need no API key. Leave Channel blank to use that account\'s channel.'),
      h('h3', { class: 'full' }, 'Obsidian'), ...field('Vault folder', h('div', { class: 'bar', style: 'margin:0' }, vault, browse)),
      h('div', { class: 'note full' }, 'The app writes Schedule.md, Inbox.md and Jobs.md into a "Sched Hub" folder in your vault. It overwrites only those 3 files.'),
      h('h3', { class: 'full' }, 'Ask Claude (Anthropic API)'), ...field('API key', aKey), ...field('Model', aModel),
      h('div', { class: 'note full' }, 'Get a key at console.anthropic.com. Each message is billed to your Anthropic account. When you ask a question, the app sends that question and the schedule, inbox or job items Claude asks for to Anthropic. Nothing is sent until you send a message.'),
      h('h3', { class: 'full' }, 'Timing'), ...field('Sync every (minutes)', sync), ...field('Remind before (minutes)', rem),
      h('div', { class: 'full' }, h('button', { class: 'primary', onclick: save }, 'Save and sync')),
    ),
    ...renderPlugins(),
  ];
}

function renderPlugins() {
  const out = [
    h('h3', {}, 'Plugins'),
    h('div', { class: 'warn' }, 'A plugin is a program. It can read your files and use the network. Turn on only plugins from people you trust, and read the code first.'),
    h('div', { class: 'bar' },
      h('button', { onclick: () => api.openPluginsFolder() }, 'Open plugins folder'),
      h('button', { onclick: () => api.reloadPlugins() }, 'Reload plugins'),
      h('button', { onclick: () => api.installExamples() }, 'Add example plugins')),
    h('div', { class: 'note' }, `Folder: ${S.pluginsDir}`),
  ];
  if (!S.plugins.length) out.push(h('div', { class: 'empty' }, 'No plugins. Put a .js plugin file in the plugins folder, or click "Add example plugins".'));
  for (const p of S.plugins) {
    const toggle = h('input', { type: 'checkbox', checked: p.enabled, onchange: (e) => api.setPluginEnabled(p.file, e.target.checked) });
    const head = h('div', { class: 'plugin-head' }, h('label', { class: 'switch' }, toggle, h('span', {}, p.name || p.file)), h('span', { class: 'note' }, p.file));
    const box = h('div', { class: 'plugin' + (p.enabled ? '' : ' off') }, head);
    if (p.error) box.append(h('div', { class: 'err' }, p.error));
    const st = p.id && S.status[p.id];
    if (st?.state === 'error') box.append(h('div', { class: 'err' }, st.message));
    if (p.description) box.append(h('div', { class: 'note' }, p.description));
    if (p.id && p.settings.length) {
      const inputs = {};
      const form = h('div', { class: 'form' });
      for (const f of p.settings) {
        const input = f.secret
          ? h('input', { type: 'password', placeholder: f.set ? 'Saved. Leave blank to keep.' : f.placeholder })
          : h('input', { value: f.value, placeholder: f.placeholder });
        inputs[f.key] = input;
        form.append(h('label', {}, f.label), input);
        if (f.help) form.append(h('div', { class: 'note full' }, f.help));
        if (f.secret && f.set) form.append(h('div', { class: 'full' }, h('button', { class: 'act', onclick: () => api.clearPluginSecret(p.id, f.key) }, `Remove saved ${f.label}`)));
      }
      const save = () => api.savePlugin(p.id, Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value])));
      form.append(h('div', { class: 'full' }, h('button', { class: 'primary', onclick: save }, 'Save and sync')));
      box.append(form);
    }
    out.push(box);
  }
  return out;
}

// Ask Claude. The chat DOM stays alive between renders, so a reply keeps streaming.
const chatLog = [];
let chatBusy = false;
let chatEl = null;

function chatBubble(m) {
  const el = h('div', { class: 'msg ' + m.role }, h('div', { class: 'who' }, m.role === 'user' ? 'You' : 'Claude'), h('div', { class: 'text' + (m.role === 'assistant' && !m.done ? ' pending' : '') }, m.text));
  if (m.notes.length) el.append(...m.notes.map((n) => h('div', { class: 'note' }, n)));
  return el;
}

function renderChatLog() {
  const log = chatEl.querySelector('.log');
  log.replaceChildren(...(chatLog.length ? chatLog.map(chatBubble) : [h('div', { class: 'empty' }, 'Ask about your schedule, inbox or job applications. For example: "What is on this week?" or "Which applications got a reply?"')]));
  log.scrollTop = log.scrollHeight;
  chatEl.querySelector('.send').disabled = chatBusy;
  chatEl.querySelector('.stop').style.display = chatBusy ? '' : 'none';
}

function renderChat() {
  if (!chatEl) {
    const input = h('textarea', { class: 'notes', rows: 3, placeholder: 'Ask Claude about your data. Enter sends, Shift+Enter makes a new line.' });
    const send = () => {
      const text = input.value.trim();
      if (!text || chatBusy) return;
      chatLog.push({ role: 'user', text, notes: [] }, { role: 'assistant', text: '', notes: [] });
      chatBusy = true;
      input.value = '';
      renderChatLog();
      api.chatSend(text);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    chatEl = h('div', { class: 'chat' },
      h('h2', {}, 'Ask Claude'),
      h('div', { class: 'note chat-key' }),
      h('div', { class: 'log' }),
      input,
      h('div', { class: 'bar' },
        h('button', { class: 'primary send', onclick: send }, 'Send'),
        h('button', { class: 'stop', onclick: () => api.chatStop() }, 'Stop'),
        h('button', { onclick: () => { api.chatClear(); chatLog.length = 0; chatBusy = false; renderChatLog(); } }, 'New chat')));
  }
  const model = S.models.find((m) => m.id === S.settings.anthropic.model);
  chatEl.querySelector('.chat-key').textContent = S.settings.anthropic.set
    ? `Model: ${model ? model.label : S.settings.anthropic.model}. Claude can read your items, but cannot change them. Messages are billed to your Anthropic account.`
    : 'Add your Anthropic API key in Settings to use this.';
  renderChatLog();
  return [chatEl];
}

api.onChat((ev) => {
  const last = chatLog[chatLog.length - 1];
  if (!last || last.role !== 'assistant') return;
  if (ev.type === 'delta') {
    last.text += ev.text;
    const t = chatEl?.querySelector('.log .msg:last-child .text');
    if (t) { t.textContent = last.text; t.parentElement.parentElement.scrollTop = 1e9; }
    return;
  }
  if (ev.type === 'tool') last.notes.push({ get_schedule: 'Read your schedule.', get_inbox: 'Read your inbox.', get_jobs: 'Read your job applications.' }[ev.name] || `Used ${ev.name}.`);
  if (ev.type === 'note') last.notes.push(ev.text);
  if (ev.type === 'error') { last.notes.push(ev.message); last.done = true; chatBusy = false; }
  if (ev.type === 'done') { if (ev.stopped) last.notes.push('Stopped.'); last.done = true; chatBusy = false; }
  if (chatEl) renderChatLog();
});

function render() {
  if (!S) return;
  renderSidebar();
  const views = { agenda: renderAgenda, month: renderMonth, inbox: renderInbox, jobs: renderJobs, progress: renderProgress, chat: renderChat, settings: renderSettings };
  const main = document.getElementById('main');
  // Do not rebuild a form while the user types in it.
  const typing = main.contains(document.activeElement) && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
  if (typing && main.dataset.view === view && (view === 'settings' || view === 'progress' || view === 'chat')) return;
  main.dataset.view = view;
  main.replaceChildren(...views[view]());
}

document.getElementById('nav').addEventListener('click', (e) => { if (e.target.dataset.view) { view = e.target.dataset.view; render(); } });
document.getElementById('syncAll').addEventListener('click', () => api.sync());
api.onState((s) => { S = s; render(); });
api.state().then((s) => { S = s; render(); });
