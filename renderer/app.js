// Sched Hub renderer.
// Security: all text is set with textContent / text nodes, never innerHTML (email subjects are untrusted).
// Links only open through api.open(url).

/* ==========================================================================
   Constants and small helpers
   ========================================================================== */

const BUILT_IN_SOURCES = [
  ['gmail', 'Gmail'], ['github', 'GitHub'], ['huggingface', 'Hugging Face'], ['youtube', 'YouTube'], ['manual', 'My events'],
];
const BUILT_IN_IDS = new Set(BUILT_IN_SOURCES.map(([id]) => id));
const sources = () => [...BUILT_IN_SOURCES, ...(S?.plugins || []).filter((p) => p.id).map((p) => [p.id, p.name])];
const sourceName = (id) => sources().find(([s]) => s === id)?.[1] || id;
const SITE_COLOR = { indeed: 'var(--indeed)', seek: 'var(--seek)', linkedin: 'var(--linkedin)', other: 'var(--mute)' };
const JOB_STATUSES = ['applied', 'viewed', 'interview', 'offer', 'rejected'];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

let S = null;
let view = 'week';
const hidden = new Set();

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el[k] = v;
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

// Small line icons, built with DOM APIs (no images, no innerHTML).
const ICONS = {
  calendar: [['rect', { x: 3, y: 4, width: 18, height: 18, rx: 2 }], ['line', { x1: 16, y1: 2, x2: 16, y2: 6 }], ['line', { x1: 8, y1: 2, x2: 8, y2: 6 }], ['line', { x1: 3, y1: 10, x2: 21, y2: 10 }]],
  sync: [['polyline', { points: '23 4 23 10 17 10' }], ['polyline', { points: '1 20 1 14 7 14' }], ['path', { d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' }]],
  gear: [['circle', { cx: 12, cy: 12, r: 3 }], ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }]],
  plus: [['line', { x1: 12, y1: 5, x2: 12, y2: 19 }], ['line', { x1: 5, y1: 12, x2: 19, y2: 12 }]],
  search: [['circle', { cx: 11, cy: 11, r: 7 }], ['line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 }]],
  down: [['polyline', { points: '6 9 12 15 18 9' }]],
  left: [['polyline', { points: '15 18 9 12 15 6' }]],
  right: [['polyline', { points: '9 18 15 12 9 6' }]],
  clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['polyline', { points: '12 7 12 12 15 14' }]],
};
function icon(name, cls = 'ico') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of ICONS[name]) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  }
  return svg;
}

// Source colours. Plugin colours are checked (#hex) in the main process before they reach the page.
const srcColor = (s) => (BUILT_IN_IDS.has(s) ? `var(--${s})` : (S?.plugins || []).find((p) => p.id === s)?.color || 'var(--mute)');
const tint = (c, pct = 14) => `color-mix(in srgb, ${c} ${pct}%, white)`;
const visible = (items) => items.filter((i) => !hidden.has(i.source));
function initials(name) {
  const words = String(name).split(/\s+/).filter(Boolean);
  if (name === 'GitHub') return 'GH';
  if (name === 'YouTube') return 'YT';
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
  return String(name).slice(0, 2).toUpperCase();
}

/* ==========================================================================
   Dates (DateParse is written in dateparse.js; fall back when it is missing)
   ========================================================================== */

const DP = () => window.DateParse;
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayKey = (d) => new Date(d).toDateString();
const midnight = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const sameDay = (a, b) => dayKey(a) === dayKey(b);

function startOfWeek(d) {
  if (DP()?.startOfWeek) return DP().startOfWeek(d, 1);
  const x = midnight(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
function formatRange(a, b) {
  if (DP()?.formatRange) return DP().formatRange(a, b);
  const o = { day: 'numeric', month: 'short' };
  return `${a.toLocaleDateString([], o)} – ${b.toLocaleDateString([], { ...o, year: 'numeric' })}`;
}
function formatWhen(iso, allDay) {
  if (!iso) return 'No date';
  if (DP()?.format) return DP().format(iso, allDay);
  const d = new Date(iso);
  const date = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return allDay ? date : `${date}, ${hm(d)}`;
}
function suggestDates(query, defaultDate) {
  if (DP()?.suggest) {
    try { return DP().suggest(query, new Date(), { defaultDate }) || []; } catch { return []; }
  }
  // Fallback: no parser. Offer a few fixed choices.
  if (query.trim()) return [];
  const t = midnight(new Date());
  return [
    { label: 'Today', sub: t.toLocaleDateString([], { weekday: 'short' }), iso: t.toISOString(), allDay: true },
    { label: 'Tomorrow', sub: addDays(t, 1).toLocaleDateString([], { weekday: 'short' }), iso: addDays(t, 1).toISOString(), allDay: true },
    { label: 'No date', sub: '', iso: null, allDay: false },
  ];
}
// Time text for a card: "All day", "14:00" or "14:00 – 15:00".
function timeText(it) {
  if (it.allDay) return 'All day';
  const s = new Date(it.when);
  return it.end ? `${hm(s)} – ${hm(new Date(it.end))}` : hm(s);
}
function dayLabel(d) {
  const diff = Math.round((midnight(d) - midnight(new Date())) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return new Date(d).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}
function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
// Busy hours of one item: end - start, or 1 h when there is no end. All-day items count 0.
function busyHours(it) {
  if (it.allDay || !it.when) return 0;
  const len = it.end ? (Date.parse(it.end) - Date.parse(it.when)) / 3600e3 : 1;
  return len > 0 && len < 24 ? len : 1;
}
const fmtHours = (x) => `${Math.round(x * 10) / 10}h`;

/* ==========================================================================
   Floating layer: popovers, modals, toasts
   ========================================================================== */

const layer = document.getElementById('layer');
let pop = null; // the open popover: { el, anchor, onClose, refresh }

function closePop() {
  if (!pop) return;
  const p = pop;
  pop = null;
  p.el.remove();
  p.onClose?.();
}

// Show a floating card under (or above) an anchor element.
function openPop(el, anchor, opts = {}) {
  closePop();
  el.classList.add('pop');
  layer.append(el);
  pop = { el, anchor, ...opts };
  placePop();
  return pop;
}

function placePop() {
  if (!pop) return;
  const { el, anchor } = pop;
  const r = pop.rect || anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const ht = el.offsetHeight;
  let left = pop.alignRight ? r.right - w : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  let top = r.bottom + 6;
  if (top + ht > window.innerHeight - 8) top = Math.max(8, Math.min(r.top - ht - 6, window.innerHeight - ht - 8));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

document.addEventListener('mousedown', (e) => {
  if (!pop) return;
  if (pop.el.contains(e.target) || pop.anchor?.contains?.(e.target)) return;
  if (layer.querySelector('.modal-back')?.contains(e.target)) return;
  closePop();
});
window.addEventListener('resize', placePop);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const m = layer.querySelector('.modal-back');
  if (m) { m.remove(); return; }
  if (pop) closePop();
});

// Centered modal with a dimmed backdrop. Returns { close }.
function openModal(card) {
  const back = h('div', { class: 'modal-back' }, card);
  back.addEventListener('mousedown', (e) => { if (e.target === back) back.remove(); });
  card.classList.add('modal');
  layer.append(back);
  return { close: () => back.remove(), el: back };
}

let toastTimer;
function toast(text) {
  let t = document.getElementById('toast');
  if (!t) { t = h('div', { id: 'toast', class: 'toast' }); document.body.append(t); }
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

/* ==========================================================================
   Date picker: search bar, suggestions and a mini month calendar
   ========================================================================== */

// onPick({ label, iso, allDay }). defaultDate: the day "3pm" refers to.
function datePicker(onPick, defaultDate) {
  const search = h('input', { class: 'dp-search', placeholder: 'Search a date: tomorrow 3pm, fri, 20 dec…' });
  const list = h('div', { class: 'dp-list' });
  let items = [];
  let hi = 0;

  const drawList = () => {
    items = suggestDates(search.value, defaultDate);
    hi = Math.min(hi, Math.max(0, items.length - 1));
    if (!items.length) {
      list.replaceChildren(h('div', { class: 'dp-none' }, search.value.trim() ? 'No matching date' : 'Type a date'));
      return;
    }
    list.replaceChildren(...items.map((s, i) => h('div', {
      class: 'dp-row' + (i === hi ? ' hi' : ''),
      onmousedown: (e) => e.preventDefault(),
      onclick: () => onPick(s),
      onmouseenter: () => { hi = i; list.querySelectorAll('.dp-row').forEach((r, j) => r.classList.toggle('hi', j === hi)); },
    }, h('span', { class: 'dp-label' }, s.label), h('span', { class: 'dp-sub' }, s.sub || ''))));
  };
  search.addEventListener('input', () => { hi = 0; drawList(); });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (items.length) { hi = (hi + 1) % items.length; drawList(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { hi = (hi - 1 + items.length) % items.length; drawList(); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[hi]) onPick(items[hi]); }
  });

  // Mini month calendar: click a day = all day on that day.
  let month = new Date((defaultDate || new Date()).getFullYear(), (defaultDate || new Date()).getMonth(), 1);
  const cal = h('div', { class: 'mini' });
  const drawCal = () => {
    const start = startOfWeek(month);
    const title = month.toLocaleDateString([], { month: 'long', year: 'numeric' });
    const nav = h('div', { class: 'mini-head' },
      h('button', { class: 'mini-nav', title: 'Previous month', onclick: () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); drawCal(); } }, icon('left')),
      h('span', {}, title),
      h('button', { class: 'mini-nav', title: 'Next month', onclick: () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); drawCal(); } }, icon('right')));
    const grid = h('div', { class: 'mini-grid' }, ...DAY_NAMES.map((d) => h('span', { class: 'mini-dn' }, d.slice(0, 2))));
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      grid.append(h('button', {
        class: 'mini-day' + (d.getMonth() !== month.getMonth() ? ' other' : '') + (sameDay(d, new Date()) ? ' today' : '') + (defaultDate && sameDay(d, defaultDate) ? ' sel' : ''),
        onclick: () => onPick({ label: formatWhen(midnight(d).toISOString(), true), iso: midnight(d).toISOString(), allDay: true }),
      }, d.getDate()));
    }
    cal.replaceChildren(nav, grid);
  };
  drawList();
  drawCal();
  const el = h('div', { class: 'dp' }, h('div', { class: 'dp-searchrow' }, icon('search'), search), list, cal);
  return { el, search };
}

/* ==========================================================================
   Quick add
   ========================================================================== */

// Find a date phrase at the end of a title, e.g. "Dentist fri 3pm" -> { rest: 'Dentist', pick }.
function trailingDate(title, day) {
  if (!DP()?.suggest) return null;
  const words = title.trim().split(/\s+/);
  for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
    const phrase = words.slice(-n).join(' ');
    if (!/\d|^(today|tomorrow|tonight|mon|tue|wed|thu|fri|sat|sun|next|this|in)/i.test(phrase)) continue;
    let s;
    try { s = DP().suggest(phrase, new Date(), day ? { defaultDate: day } : {})[0]; } catch { s = null; }
    if (!s || !s.iso) continue;
    const rest = words.slice(0, -n).join(' ').replace(/\s+(at|on|by|for)$/i, '').trim();
    if (rest) return { rest, pick: s };
  }
  return null;
}

// Open the quick-add card under `anchor`. `day` pre-selects a date (all day).
function quickAdd(anchor, day = null) {
  let pick = day ? { label: formatWhen(midnight(day).toISOString(), true), iso: midnight(day).toISOString(), allDay: true } : { label: 'No date', iso: null, allDay: false };
  const title = h('input', { class: 'qa-title', placeholder: 'Add an event or reminder…', maxLength: 200 });
  const chipText = h('span', {});
  const chip = h('button', { class: 'chip-btn' }, icon('clock'), chipText, icon('down'));
  const whenRow = h('div', { class: 'qa-when hide' }, h('span', { class: 'qa-lbl' }, 'When'), chip);
  const hint = h('button', { class: 'qa-hint hide' });
  const dpBox = h('div', { class: 'qa-dp' });
  let dp = null;
  let guess = null;

  const drawChip = () => { chipText.textContent = pick.iso ? formatWhen(pick.iso, pick.allDay) : 'No date'; chip.classList.toggle('set', !!pick.iso); };
  const closeDp = () => { dp = null; dpBox.replaceChildren(); chip.classList.remove('open'); placePop(); };
  const openDp = () => {
    dp = datePicker((s) => { pick = s; drawChip(); closeDp(); title.focus(); }, day || undefined);
    dp.search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDp(); title.focus(); } });
    dpBox.replaceChildren(dp.el);
    chip.classList.add('open');
    placePop();
    dp.search.focus();
  };
  chip.addEventListener('click', () => (dp ? closeDp() : openDp()));

  const update = () => {
    whenRow.classList.toggle('hide', !title.value.length);
    guess = trailingDate(title.value, day);
    if (guess && !(pick.iso && pick.iso === guess.pick.iso)) {
      hint.textContent = `Use: ${formatWhen(guess.pick.iso, guess.pick.allDay)}?`;
      hint.classList.remove('hide');
    } else hint.classList.add('hide');
    placePop();
  };
  hint.addEventListener('click', () => {
    if (!guess) return;
    pick = guess.pick;
    title.value = guess.rest;
    drawChip();
    update();
    title.focus();
  });

  const add = async () => {
    const t = title.value.trim();
    if (!t) return;
    closePop();
    await api.addItem({ title: t, when: pick.iso, allDay: !!pick.allDay });
    toast('Added');
  };
  title.addEventListener('input', update);
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); add(); }
    if (e.key === 'Escape') { e.preventDefault(); closePop(); }
  });

  const card = h('div', { class: 'qa' },
    h('div', { class: 'qa-top' }, icon('plus', 'ico qa-ico'), title),
    hint, whenRow, dpBox,
    h('div', { class: 'qa-foot' }, h('span', {}, 'Enter to add · Esc to close'), h('button', { class: 'primary small', onclick: add }, 'Add')));
  drawChip();
  update();
  openPop(card, anchor);
  title.focus();
}

/* ==========================================================================
   Item card popover (Open / Done / Delete)
   ========================================================================== */

function itemPop(it, anchor) {
  // End time in the same style as the start, e.g. "Today, 12:30 pm – 1:30 pm".
  const endText = it.end && !it.allDay ? (sameDay(it.end, it.when) ? formatWhen(it.end).split(', ').pop() : formatWhen(it.end)) : '';
  const when = it.when ? formatWhen(it.when, it.allDay) + (endText ? ` – ${endText}` : '') : 'No date';
  const card = h('div', { class: 'ipop' },
    h('div', { class: 'ipop-src' }, h('span', { class: 'sdot' }), sourceName(it.source)),
    h('div', { class: 'ipop-title' }, it.title),
    it.detail ? h('div', { class: 'ipop-detail' }, it.detail) : null,
    h('div', { class: 'ipop-when' }, icon('clock'), when),
    h('div', { class: 'ipop-acts' },
      it.url ? h('button', { class: 'primary small', onclick: () => { api.open(it.url); closePop(); } }, 'Open') : null,
      h('button', { class: 'small', onclick: () => { api.setDone(it.id, !it.done); closePop(); } }, it.done ? 'Undo' : 'Done'),
      it.source === 'manual' ? h('button', { class: 'small danger', onclick: () => { api.removeItem(it.id); closePop(); toast('Deleted'); } }, 'Delete') : null));
  card.querySelector('.sdot').style.background = srcColor(it.source);
  openPop(card, anchor);
}

// A list row for Inbox, day lists and reports.
function itemRow(it, showTime) {
  const tag = h('div', { class: 'tag' });
  tag.style.background = srcColor(it.source);
  return h('div', { class: 'row' + (it.done ? ' done' : '') },
    tag,
    h('div', { class: 'body' }, h('div', { class: 'title' }, it.title), h('div', { class: 'sub' }, it.detail || sourceName(it.source))),
    showTime && it.when ? h('div', { class: 'time' }, timeText(it)) : null,
    it.url ? h('button', { class: 'link', onclick: () => api.open(it.url) }, 'Open') : null,
    h('button', { class: 'link', onclick: () => api.setDone(it.id, !it.done) }, it.done ? 'Undo' : 'Done'),
    it.source === 'manual' ? h('button', { class: 'link', onclick: () => api.removeItem(it.id) }, 'Delete') : null,
  );
}

/* ==========================================================================
   Top bar
   ========================================================================== */

function renderTopbar() {
  for (const b of document.querySelectorAll('#nav button')) b.classList.toggle('on', b.dataset.view === view);
  document.getElementById('openSettings').classList.toggle('on', view === 'settings');
  const syncing = Object.values(S.status || {}).some((s) => s?.state === 'syncing');
  const btn = document.getElementById('syncAll');
  btn.classList.toggle('spin', syncing);
  btn.title = syncing ? 'Syncing…' : 'Sync all sources';
}

/* ==========================================================================
   Source filter dropdown (replaces the old sidebar)
   ========================================================================== */

function sourceFilter() {
  const all = sources();
  const shown = all.filter(([id]) => !hidden.has(id)).length;
  const errors = all.filter(([id]) => S.status[id]?.state === 'error').length;
  const label = shown === all.length ? 'All sources' : `${shown} of ${all.length} sources`;
  const btn = h('button', { class: 'dd-btn' }, label, errors ? h('span', { class: 'dot error', title: `${errors} source error(s)` }) : null, icon('down'));

  const panel = () => {
    const rows = all.map(([id, name]) => {
      const st = S.status[id];
      const box = h('input', { type: 'checkbox', checked: !hidden.has(id), onchange: (e) => { e.target.checked ? hidden.delete(id) : hidden.add(id); render(); } });
      const color = h('span', { class: 'sdot' });
      color.style.background = srcColor(id);
      const stTitle = st ? (st.state === 'error' ? `Error: ${st.message}` : st.state === 'skipped' ? (st.message || 'Not set up') : st.state === 'syncing' ? 'Syncing…' : 'Up to date') : 'Not synced yet';
      return h('label', { class: 'dd-row', title: stTitle }, box, color, h('span', { class: 'dd-name' }, name), h('span', { class: 'dot ' + (st?.state || ''), title: stTitle }));
    });
    return h('div', { class: 'dd' },
      ...rows,
      h('div', { class: 'dd-foot' },
        h('button', { class: 'link', onclick: () => { hidden.clear(); render(); } }, 'Show all'),
        h('button', { class: 'link', onclick: () => api.sync() }, 'Sync now')));
  };
  btn.addEventListener('click', () => {
    if (pop?.kind === 'filter') { closePop(); return; }
    openPop(panel(), btn);
    pop.kind = 'filter';
    // Keep it open and fresh while state changes.
    pop.refresh = (newBtn) => {
      const el = panel();
      el.classList.add('pop');
      pop.el.replaceWith(el);
      pop.el = el;
      if (newBtn) pop.anchor = newBtn;
      pop.kind = 'filter';
      placePop();
    };
  });
  btn.dataset.filter = '1';
  return btn;
}

/* ==========================================================================
   Week view
   ========================================================================== */

let weekOffset = 0;

function renderWeek() {
  const start = addDays(startOfWeek(new Date()), weekOffset * 7);
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const end = addDays(start, 7);
  const today = new Date();

  const inWeek = visible(S.items).filter((i) => i.when && Date.parse(i.when) >= start && Date.parse(i.when) < end);
  const bySrc = new Map();
  for (const it of inWeek) {
    if (!bySrc.has(it.source)) bySrc.set(it.source, []);
    bySrc.get(it.source).push(it);
  }
  const rows = sources().filter(([id]) => !hidden.has(id) && (bySrc.has(id) || id === 'manual'));

  const addBtn = h('button', { class: 'primary add-btn' }, icon('plus'), 'Add');
  addBtn.addEventListener('click', () => quickAdd(addBtn));
  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'tb-left' }, sourceFilter()),
    h('div', { class: 'tb-center' },
      h('button', { class: 'icon-btn sm', title: 'Previous week', onclick: () => { weekOffset--; render(); } }, icon('left')),
      h('span', { class: 'range' }, formatRange(start, addDays(start, 6))),
      h('button', { class: 'icon-btn sm', title: 'Next week', onclick: () => { weekOffset++; render(); } }, icon('right')),
      h('button', { class: 'today-btn' + (weekOffset === 0 ? ' muted' : ''), onclick: () => { weekOffset = 0; render(); } }, 'Today')),
    h('div', { class: 'tb-right' }, addBtn));

  const grid = h('div', { class: 'wgrid' });
  const isToday = (d) => sameDay(d, today);

  // Header row
  grid.append(h('div', { class: 'wh corner' }, h('span', { class: 'mute' }, 'Sources')));
  for (const d of days) {
    grid.append(h('div', { class: 'wh' + (isToday(d) ? ' today' : '') + (d === days[6] ? ' last' : '') },
      h('span', { class: 'wh-dn' }, DAY_NAMES[(d.getDay() + 6) % 7]),
      h('span', { class: 'wh-num' }, d.getDate())));
  }

  // "To do": undated high-priority items, compact, one wide cell.
  const todo = visible(S.items).filter((i) => !i.when && !i.done && i.priority >= 2)
    .sort((a, b) => (b.priority - a.priority) || (b.updated - a.updated));
  if (todo.length) {
    grid.append(h('div', { class: 'rh' }, avatar('To do', 'var(--accent)'), h('div', { class: 'rh-txt' }, h('div', { class: 'rh-name' }, 'To do'), h('div', { class: 'rh-sub' }, `${todo.length} open, no date`))));
    const strip = h('div', { class: 'todo-strip last' }, ...todo.slice(0, 8).map((it) => card(it, false)));
    if (todo.length > 8) strip.append(h('button', { class: 'link', onclick: () => { view = 'inbox'; render(); } }, `+${todo.length - 8} more in Inbox`));
    grid.append(strip);
  }

  // One row per source.
  for (const [id, name] of rows) {
    const its = (bySrc.get(id) || []).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
    grid.append(h('div', { class: 'rh' }, avatar(name, srcColor(id)),
      h('div', { class: 'rh-txt' }, h('div', { class: 'rh-name' }, name), h('div', { class: 'rh-sub' }, its.length ? `${its.length} this week` : 'Nothing this week'))));
    for (const d of days) {
      const cell = h('div', { class: 'wc' + (isToday(d) ? ' today' : '') + (d === days[6] ? ' last' : '') }, ...its.filter((i) => sameDay(i.when, d)).map((it) => card(it, true)));
      cell.addEventListener('click', (e) => { if (e.target === cell) quickAdd(cell, d); });
      cell.title = 'Click to add on this day';
      grid.append(cell);
    }
  }
  if (!rows.length) grid.append(h('div', { class: 'wempty' }, 'All sources are hidden. Use the sources menu to show them.'));

  // Summary row
  const dayStats = days.map((d) => {
    const its = inWeek.filter((i) => sameDay(i.when, d));
    return { n: its.length, busy: its.reduce((s, i) => s + busyHours(i), 0) };
  });
  const totalN = dayStats.reduce((s, x) => s + x.n, 0);
  const totalB = dayStats.reduce((s, x) => s + x.busy, 0);
  grid.append(h('div', { class: 'ws first' }, h('div', { class: 'ws-n' }, `${totalN} item${totalN === 1 ? '' : 's'} this week`), h('div', { class: 'ws-b' }, `${fmtHours(totalB)} busy`)));
  dayStats.forEach((x, i) => grid.append(h('div', { class: 'ws' + (isToday(days[i]) ? ' today' : '') + (i === 6 ? ' last' : '') },
    h('div', { class: 'ws-n' }, `${x.n} item${x.n === 1 ? '' : 's'}`), h('div', { class: 'ws-b' }, `${fmtHours(x.busy)} busy`))));

  return [toolbar, h('div', { class: 'wwrap' }, grid)];
}

function avatar(name, color) {
  const a = h('span', { class: 'avatar' }, initials(name));
  a.style.background = tint(color, 16);
  a.style.color = color;
  return a;
}

// Small event card in the week grid and month grid.
function card(it, withTime) {
  const c = srcColor(it.source);
  const el = h('div', { class: 'card' + (it.done ? ' done' : ''), title: it.detail ? `${it.title}\n${it.detail}` : it.title },
    withTime ? h('div', { class: 'card-time' }, timeText(it)) : null,
    h('div', { class: 'card-title' }, it.title));
  el.style.background = tint(c);
  el.style.borderLeftColor = c;
  el.addEventListener('click', (e) => { e.stopPropagation(); itemPop(it, el); });
  return el;
}

/* ==========================================================================
   Month view
   ========================================================================== */

let monthOffset = 0;
let selectedDay = null;

function renderMonth() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
  const start = startOfWeek(first);
  const byDay = new Map();
  for (const it of visible(S.items).filter((i) => i.when)) {
    const k = dayKey(it.when);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(it);
  }
  const todayKey = dayKey(now);
  const head = DAY_NAMES.map((d) => h('div', { class: 'mh' }, d));
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(start, i);
    const k = dayKey(d);
    const its = (byDay.get(k) || []).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
    const cell = h('div', { class: 'mc' + (d.getMonth() !== first.getMonth() ? ' other' : '') + (k === todayKey ? ' today' : '') + (k === selectedDay ? ' sel' : '') },
      h('button', { class: 'mn', onclick: () => { selectedDay = k; render(); } }, d.getDate()),
      ...its.slice(0, 3).map((it) => card(it, false)),
      its.length > 3 ? h('button', { class: 'more', onclick: () => { selectedDay = k; render(); } }, `+${its.length - 3} more`) : null);
    // Empty space: select the day and open quick add for it.
    cell.addEventListener('click', (e) => {
      if (e.target !== cell) return;
      selectedDay = k;
      render();
      const again = [...document.querySelectorAll('.mc')][i];
      quickAdd(again || cell, d);
    });
    cells.push(cell);
  }
  const addBtn = h('button', { class: 'primary add-btn' }, icon('plus'), 'Add');
  addBtn.addEventListener('click', () => quickAdd(addBtn, selectedDay ? new Date(selectedDay) : null));
  const out = [
    h('div', { class: 'toolbar' },
      h('div', { class: 'tb-left' }, sourceFilter()),
      h('div', { class: 'tb-center' },
        h('button', { class: 'icon-btn sm', title: 'Previous month', onclick: () => { monthOffset--; render(); } }, icon('left')),
        h('span', { class: 'range' }, first.toLocaleDateString([], { month: 'long', year: 'numeric' })),
        h('button', { class: 'icon-btn sm', title: 'Next month', onclick: () => { monthOffset++; render(); } }, icon('right')),
        h('button', { class: 'today-btn' + (monthOffset === 0 ? ' muted' : ''), onclick: () => { monthOffset = 0; selectedDay = todayKey; render(); } }, 'Today')),
      h('div', { class: 'tb-right' }, addBtn)),
    h('div', { class: 'month' }, ...head, ...cells),
  ];
  if (selectedDay) {
    const list = (byDay.get(selectedDay) || []).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
    const addDay = h('button', { class: 'small' }, icon('plus'), 'Add on this day');
    addDay.addEventListener('click', () => quickAdd(addDay, new Date(selectedDay)));
    out.push(h('div', { class: 'section-head' }, h('h3', {}, dayLabel(selectedDay)), addDay));
    out.push(...(list.length ? list.map((i) => itemRow(i, true)) : [h('div', { class: 'empty' }, 'Nothing on this day.')]));
  }
  return out;
}

/* ==========================================================================
   Inbox
   ========================================================================== */

function renderInbox() {
  const undated = visible(S.items).filter((i) => !i.when)
    .sort((a, b) => (a.done - b.done) || (b.priority - a.priority) || (b.updated - a.updated));
  const out = [
    h('div', { class: 'page-head' },
      h('div', { class: 'row-head' }, h('h2', {}, 'Inbox'), h('div', { class: 'grow' }), sourceFilter()),
      h('div', { class: 'note' }, 'Unread email, GitHub work and your Hugging Face and YouTube activity. Highest priority first.')),
  ];
  if (!undated.length) out.push(h('div', { class: 'empty' }, 'No items. Open Settings to connect a source.'));
  return out.concat(h('div', { class: 'list' }, ...undated.map((i) => itemRow(i))));
}

/* ==========================================================================
   Jobs
   ========================================================================== */

function renderJobs() {
  const jobs = S.jobs;
  const site = h('select', {}, ...['seek', 'indeed', 'linkedin', 'other'].map((s) => h('option', { value: s }, s)));
  const company = h('input', { placeholder: 'Company' });
  const title = h('input', { class: 'wide', placeholder: 'Role' });
  const add = () => {
    if (!company.value.trim() && !title.value.trim()) return;
    api.addJob({ site: site.value, company: company.value, title: title.value });
    company.value = ''; title.value = '';
    toast('Added');
  };
  title.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const out = [
    h('div', { class: 'page-head' }, h('h2', {}, 'Job applications'),
      h('div', { class: 'note' }, 'Built from your Indeed, Seek and LinkedIn emails (last 90 days). You can also add one by hand and change any status.')),
    h('div', { class: 'bar panel' }, site, company, title, h('button', { class: 'primary', onclick: add }, 'Add')),
  ];
  const board = h('div', { class: 'board' }, ...JOB_STATUSES.map((st) => {
    const col = jobs.filter((j) => j.status === st).sort((a, b) => b.date - a.date);
    return h('div', { class: 'col' }, h('h4', {}, st, h('span', { class: 'count' }, col.length)), ...col.map((j) => {
      const c = h('div', { class: 'jcard' },
        h('div', { class: 'jt' }, j.title || '(no title)'),
        h('div', { class: 'sub' }, `${j.company} · ${j.site} · ${new Date(j.date).toLocaleDateString([], { day: 'numeric', month: 'short' })}`),
        h('div', { class: 'jacts' },
          h('select', { onchange: (e) => api.setJobStatus(j.id, e.target.value) }, ...JOB_STATUSES.map((s) => h('option', { value: s, selected: s === j.status }, s))),
          j.url ? h('button', { class: 'link', onclick: () => api.open(j.url) }, 'Email') : null,
          h('button', { class: 'link', onclick: () => api.removeJob(j.id) }, 'Remove')));
      c.style.borderLeftColor = SITE_COLOR[j.site] || SITE_COLOR.other;
      return c;
    }));
  }));
  out.push(board);
  return out;
}

/* ==========================================================================
   Notes (the editor DOM stays alive; state pushes only refresh the list)
   ========================================================================== */

const notesUI = {
  el: null, list: null, search: null, title: null, body: null, status: null, toolbar: null, autoBox: null, editor: null,
  sess: { id: null, rev: 0 }, // the open note (id null = new, not saved yet) and the version the editor holds
  dirty: false,
  timer: null,
  chain: Promise.resolve(),
};
const notesReady = () => typeof api.noteSave === 'function';
const findNote = (id) => (S.notes || []).find((n) => n.id === id);
const curNoteId = () => notesUI.sess.id;

function noteSnippet(n) {
  const line = String(n.body || '').split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean);
  return line || 'No text';
}

function openNote(id) {
  const N = notesUI;
  flushNote();
  const n = id ? findNote(id) : null;
  N.sess = { id: n ? n.id : null, seen: !!n, rev: n ? n.rev || 0 : 0 };
  N.title.value = n ? n.title : '';
  N.body.value = n ? n.body : '';
  N.dirty = false;
  N.status.textContent = '';
  refreshNotes();
}

function scheduleNoteSave() {
  const N = notesUI;
  N.dirty = true;
  N.status.textContent = 'Saving…';
  clearTimeout(N.timer);
  N.timer = setTimeout(saveNote, 600);
}

function flushNote() {
  if (notesUI.dirty) { clearTimeout(notesUI.timer); saveNote(); }
}

// Saves run one after another, in a chain. The session object gets its id from the
// first save, so later saves of the same new note update it instead of making a copy.
function saveNote() {
  const N = notesUI;
  if (!N.dirty) return N.chain;
  const sess = N.sess;
  const title = N.title.value;
  const body = N.body.value;
  N.dirty = false;
  if (!sess.id && !title.trim() && !body.trim()) { N.status.textContent = ''; return N.chain; }
  N.chain = N.chain.then(async () => {
    try {
      // baseRev: the version this edit started from. Main keeps a newer version as a conflict copy.
      const r = await api.noteSave({ ...(sess.id ? { id: sess.id, baseRev: sess.rev } : {}), title, body });
      if (!r?.ok) {
        if (sess === N.sess) N.status.textContent = 'Not saved: ' + (r?.error || 'unknown error');
      } else {
        if (!sess.id) sess.id = r.id;
        sess.rev = r.rev;
        if (r.conflict) toast(`A newer version was kept as "${r.conflict}"`);
        if (sess === N.sess && !N.dirty) N.status.textContent = r.error ? `Saved in the app. Obsidian: ${r.error}` : 'Saved';
      }
    } catch (e) {
      if (sess === N.sess) N.status.textContent = 'Not saved: ' + (e.message || e);
    }
    refreshNotes();
  });
  return N.chain;
}

function confirmDeleteNote(n) {
  const also = h('input', { type: 'checkbox' });
  let m;
  const card = h('div', { class: 'confirm' },
    h('h3', {}, 'Delete this note?'),
    h('div', { class: 'note' }, `"${n.title || 'Untitled'}" is removed from Sched Hub.`),
    n.linked ? h('label', { class: 'check' }, also, 'Also move the Obsidian file to Obsidian\'s trash') : null,
    h('div', { class: 'modal-acts' },
      h('button', { onclick: () => m.close() }, 'Cancel'),
      h('button', { class: 'danger-solid', onclick: async () => {
        m.close();
        clearTimeout(notesUI.timer);
        notesUI.dirty = false;
        // Run in the save chain, so a save that is still waiting cannot bring the note back.
        let r;
        notesUI.chain = notesUI.chain.then(async () => { r = await api.noteDelete(n.id, n.linked && also.checked); });
        await notesUI.chain;
        if (curNoteId() === n.id) openNote(null);
        toast(r?.error ? `Note deleted. Obsidian file: ${r.error}` : 'Note deleted');
      } }, 'Delete')));
  m = openModal(card);
}

async function importModal() {
  const search = h('input', { class: 'modal-search', placeholder: 'Search your vault' });
  const list = h('div', { class: 'imp-list' }, h('div', { class: 'empty' }, 'Loading…'));
  const err = h('div', { class: 'err' });
  const m = openModal(h('div', { class: 'import' },
    h('div', { class: 'modal-head' }, h('h3', {}, 'Import from Obsidian'), h('button', { class: 'link', onclick: () => m.close() }, 'Close')),
    h('div', { class: 'dp-searchrow' }, icon('search'), search), err, list));
  search.focus();
  let files = [];
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const f = files.filter((x) => !q || `${x.name} ${x.folder}`.toLowerCase().includes(q)).slice(0, 200);
    list.replaceChildren(...(f.length ? f.map((x) => h('button', {
      class: 'imp-row',
      onclick: async () => {
        const r = await api.noteImport(x.rel);
        if (!r?.ok) { err.textContent = r?.error || 'Import failed.'; return; }
        m.close();
        S = await api.state();
        openNote(r.id);
        toast('Imported');
      },
    }, h('span', { class: 'imp-name' }, x.name), h('span', { class: 'imp-folder' }, x.folder || '/'), h('span', { class: 'imp-time' }, ago(x.mtime)))) : [h('div', { class: 'empty' }, files.length ? 'No matching files.' : 'No notes found in the vault.')]));
  };
  search.addEventListener('input', draw);
  const r = await api.notesVaultList();
  if (!r?.ok) { list.replaceChildren(); err.textContent = r?.error || 'Could not read the vault.'; return; }
  files = [...r.files].sort((a, b) => b.mtime - a.mtime);
  draw();
}

function buildNotes() {
  const N = notesUI;
  N.search = h('input', { class: 'n-search', placeholder: 'Search notes' });
  N.search.addEventListener('input', () => refreshNotes());
  N.list = h('div', { class: 'n-list' });
  N.title = h('input', { class: 'n-title', placeholder: 'Title', maxLength: 200 });
  N.body = h('textarea', { class: 'n-body', placeholder: 'Write in plain text or Markdown…' });
  N.status = h('span', { class: 'n-status' });
  N.toolbar = h('div', { class: 'n-tools' });
  N.title.addEventListener('input', scheduleNoteSave);
  N.body.addEventListener('input', scheduleNoteSave);
  // Save at once when the editor loses focus, so little is left for the window close.
  N.title.addEventListener('blur', flushNote);
  N.body.addEventListener('blur', flushNote);
  N.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); N.body.focus(); } });
  N.autoBox = h('label', { class: 'switch-row' });
  const newBtn = h('button', { class: 'primary small', onclick: () => { openNote(null); N.title.focus(); } }, icon('plus'), 'New note');
  N.editor = h('div', { class: 'n-editor' }, h('div', { class: 'n-bar' }, N.toolbar, N.status), N.title, N.body);
  N.el = h('div', { class: 'notes-view' },
    h('div', { class: 'page-head row-head' }, h('h2', {}, 'Notes'),
      h('div', { class: 'grow' }), N.autoBox,
      h('button', { class: 'small', onclick: importModal }, 'Import from Obsidian')),
    h('div', { class: 'n-split' },
      h('div', { class: 'n-side' }, h('div', { class: 'n-side-top' }, h('div', { class: 'n-searchbox' }, icon('search'), N.search), newBtn), N.list),
      N.editor));
}

function refreshNotes() {
  const N = notesUI;
  if (!N.el) return;
  const notes = [...(S.notes || [])].sort((a, b) => b.updated - a.updated);
  const vault = S.settings.obsidian?.vault;

  // Header toggle: save new notes to Obsidian automatically.
  if (vault) {
    const cb = h('input', { type: 'checkbox', checked: !!S.settings.obsidian.notesAuto, onchange: (e) => api.saveSettings({ obsidian: { notesAuto: e.target.checked } }) });
    N.autoBox.replaceChildren(cb, h('span', {}, 'Save new notes to Obsidian automatically'));
    N.autoBox.classList.remove('hide');
  } else N.autoBox.classList.add('hide');

  // List
  const q = N.search.value.trim().toLowerCase();
  const shown = notes.filter((n) => !q || `${n.title}\n${n.body}`.toLowerCase().includes(q));
  N.list.replaceChildren(...(shown.length ? shown.map((n) => h('button', {
    class: 'n-item' + (n.id === N.sess.id ? ' on' : ''),
    onclick: () => openNote(n.id),
  },
    h('div', { class: 'n-item-top' }, h('span', { class: 'n-item-title' }, n.title || 'Untitled'), n.linked ? h('span', { class: 'badge', title: n.file || '' }, 'Obsidian') : null),
    h('div', { class: 'n-item-snip' }, noteSnippet(n)),
    h('div', { class: 'n-item-time' }, ago(n.updated)))) : [h('div', { class: 'empty small' }, q ? 'No matching notes.' : 'No notes yet.')]));

  // The open note has a newer version (for example from Obsidian): load it when there are no
  // unsaved edits, also when the editor has focus (keep the cursor where it was).
  const cur = N.sess.id ? findNote(N.sess.id) : null;
  if (cur) N.sess.seen = true;
  // Deleted elsewhere: clear the editor (only for a note we saw before, not one being saved now).
  if (N.sess.seen && !cur && !N.dirty) { N.sess = { id: null, rev: 0 }; N.title.value = ''; N.body.value = ''; }
  else if (cur && (cur.rev || 0) > N.sess.rev && !N.dirty) {
    for (const [el, v] of [[N.title, cur.title], [N.body, cur.body]]) {
      if (el.value === v) continue;
      const a = el.selectionStart, b = el.selectionEnd, f = document.activeElement === el;
      el.value = v;
      if (f) el.setSelectionRange(Math.min(a, v.length), Math.min(b, v.length));
    }
    N.sess.rev = cur.rev || 0;
  }

  // Toolbar
  const tools = [];
  if (cur?.linked) {
    tools.push(h('span', { class: 'linked' + (cur.missing ? ' missing' : ''), title: cur.file || '' }, h('span', { class: 'badge' }, 'Obsidian'),
      cur.missing ? `File not found: ${cur.file || ''}. Unlink, then send it again.` : `Linked · ${cur.file || ''}`),
      h('button', { class: 'small', onclick: () => api.noteOpenInObsidian(cur.id) }, 'Open in Obsidian'),
      h('button', { class: 'small', onclick: async () => { await api.noteUnlink(cur.id); toast('Unlinked'); } }, 'Unlink'));
  } else {
    const send = h('button', {
      class: 'small', disabled: !vault || !cur,
      title: !vault ? 'Choose your vault in Settings' : !cur ? 'Write something first' : 'Write this note into your Obsidian vault',
      onclick: async () => {
        await saveNote();
        const r = await api.noteLink(N.sess.id);
        toast(r?.ok ? 'Sent to Obsidian' : r?.error || 'Could not send.');
      },
    }, 'Send to Obsidian');
    tools.push(send);
    if (!vault) tools.push(h('button', { class: 'link small-text', onclick: () => { view = 'settings'; render(); } }, 'Choose your vault in Settings'));
  }
  if (cur) tools.push(h('div', { class: 'grow' }), h('button', { class: 'small danger', onclick: () => confirmDeleteNote(cur) }, 'Delete'));
  N.toolbar.replaceChildren(...tools);
}

function renderNotes() {
  if (!notesReady()) {
    return [h('div', { class: 'page-head' }, h('h2', {}, 'Notes')), h('div', { class: 'empty' }, 'Notes are not available in this version of the app yet.')];
  }
  if (!notesUI.el) buildNotes();
  refreshNotes();
  return [notesUI.el];
}

/* ==========================================================================
   Progress report + Obsidian panel
   ========================================================================== */

let reportDays = 7;

function statCard(label, value, sub) {
  return h('div', { class: 'stat' }, h('div', { class: 'num' }, value), h('div', { class: 'lbl' }, label), sub ? h('div', { class: 'sub' }, sub) : null);
}

function renderProgress() {
  const r = S.reports[reportDays];
  const e = r.jobs.events;
  const fmt = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const out = [
    h('div', { class: 'page-head row-head' }, h('h2', {}, 'Progress report'), h('div', { class: 'grow' }),
      h('div', { class: 'seg' }, ...[7, 30].map((n) => h('button', { class: reportDays === n ? 'on' : '', onclick: () => { reportDays = n; render(); } }, `Last ${n} days`)))),
    h('div', { class: 'note' }, `${fmt(r.from)} to ${fmt(r.to)} · week ${r.week}`),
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
        h('div', { class: 'title' }, vault || 'No vault chosen'),
        h('div', { class: 'sub' }, ob.state === 'error' ? ob.message
          : ob.at ? `Last export ${new Date(ob.at).toLocaleTimeString()} · Sched Hub/Progress Report.md and Sched Hub/Reports/${r.week}.md`
            : vault ? 'Not exported yet' : 'Choose your vault in Settings.')),
      vault ? h('button', { class: 'link', onclick: async () => { const s = await api.exportNow(); obMsg.textContent = s?.state === 'error' ? s.message : 'Exported.'; } }, 'Export now') : null,
      vault ? h('button', { class: 'link', onclick: () => api.openInObsidian(`Reports/${r.week}.md`) }, 'Open in Obsidian') : null,
      !vault ? h('button', { class: 'link', onclick: () => { view = 'settings'; render(); } }, 'Settings') : null),
    obMsg);

  const jobList = (title, list) => {
    if (!list.length) return;
    out.push(h('h3', {}, `${title} (${list.length})`));
    for (const j of list.slice(0, 25)) {
      const tag = h('div', { class: 'tag' });
      tag.style.background = SITE_COLOR[j.site] || SITE_COLOR.other;
      out.push(h('div', { class: 'row' }, tag,
        h('div', { class: 'body' }, h('div', { class: 'title' }, j.title || '(no title)'), h('div', { class: 'sub' }, `${j.company} · ${j.site}`)),
        h('div', { class: 'time' }, fmt(j.eventDate))));
    }
  };
  jobList('Interviews', e.interview);
  jobList('Offers', e.offer);
  jobList('Employer replies', e.viewed);
  jobList('Applications sent', e.applied);
  jobList('Rejections', e.rejected);
  if (r.youtube.uploads.length) out.push(h('h3', {}, `YouTube uploads (${r.youtube.uploads.length})`), ...r.youtube.uploads.map((i) => itemRow(i)));
  return out;
}

/* ==========================================================================
   Settings + plugins
   ========================================================================== */

function field(label, input) { return [h('label', {}, label), input]; }
function section(title, ...kids) { return h('div', { class: 'card-sec' }, h('h3', {}, title), h('div', { class: 'form' }, ...kids)); }

function renderSettings() {
  const s = S.settings;
  const gh = h('input', { type: 'password', placeholder: s.github.set ? 'Saved. Leave blank to keep.' : 'Personal access token' });
  const hfTok = h('input', { type: 'password', placeholder: s.huggingface.set ? 'Saved. Leave blank to keep.' : 'Read token' });
  const hfUser = h('input', { value: s.huggingface.username, placeholder: 'Username (optional with token)' });
  const ytKey = h('input', { type: 'password', placeholder: s.youtube.set ? 'Saved. Leave blank to keep.' : 'Optional when Google is connected' });
  const ytCh = h('input', { value: s.youtube.channel, placeholder: '@handle or channel ID' });
  const gId = h('input', { value: s.gmail.clientId, placeholder: 'Google OAuth client ID' });
  const gSec = h('input', { type: 'password', placeholder: s.gmail.secretSet ? 'Saved. Leave blank to keep.' : 'Client secret' });
  const vault = h('input', { class: 'wide', value: s.obsidian.vault, placeholder: 'Path to your Obsidian vault' });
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
    toast('Saved');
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

  const errs = [...sources(), ['obsidian', 'Obsidian'], ['notes', 'Obsidian notes']].filter(([id]) => S.status[id]?.state === 'error').map(([id, l]) => h('div', { class: 'err box' }, `${l}: ${S.status[id].message}`));

  return [
    h('div', { class: 'settings' },
      h('div', { class: 'page-head row-head' }, h('h2', {}, 'Settings'), h('div', { class: 'grow' }), h('button', { class: 'primary', onclick: save }, 'Save and sync')),
      h('div', { class: 'note' }, 'Keys stay on this computer and are encrypted with your system keyring when it is available. Use read-only tokens.'),
      ...errs,
      section('Google OAuth client and Gmail (read-only)',
        ...field('Client ID', gId), ...field('Client secret', gSec),
        h('div', { class: 'full acts' }, h('button', { onclick: connect }, s.gmail.connected ? 'Reconnect Gmail' : 'Connect Gmail'),
          s.gmail.connected ? h('button', { class: 'link', onclick: () => api.gmailDisconnect() }, 'Disconnect') : null, msg),
        h('div', { class: 'note full' }, 'One OAuth client (type "Desktop app") serves both Gmail and YouTube. Turn on the Gmail API and the YouTube Data API v3. Add both Google accounts as test users.')),
      section('GitHub', ...field('Access token', gh),
        h('div', { class: 'note full' }, 'Fine-grained token: read access to pull requests and issues. Add the "notifications" scope on a classic token.')),
      section('Hugging Face', ...field('Read token', hfTok), ...field('Username', hfUser)),
      section('YouTube', ...field('API key', ytKey), ...field('Channel', ytCh),
        h('div', { class: 'full acts' }, h('button', { onclick: connectYt }, s.youtube.connected ? 'Reconnect YouTube account' : 'Connect YouTube account'),
          s.youtube.connected ? h('button', { class: 'link', onclick: () => api.youtubeDisconnect() }, 'Disconnect') : null, ytMsg),
        h('div', { class: 'note full' }, 'Sign in with the Google account that owns your channel. It can be a different account from Gmail. When connected, you need no API key. Leave Channel blank to use that account\'s channel.')),
      section('Obsidian', ...field('Vault folder', h('div', { class: 'inline' }, vault, browse)),
        h('div', { class: 'note full' }, 'The app writes Schedule.md, Inbox.md and Jobs.md into a "Sched Hub" folder in your vault, and the notes you send to Obsidian.')),
      section('Ask Claude (Anthropic API)', ...field('API key', aKey), ...field('Model', aModel),
        h('div', { class: 'note full' }, 'Get a key at console.anthropic.com. Each message is billed to your Anthropic account. When you ask a question, the app sends that question and the schedule, inbox or job items Claude asks for to Anthropic. Nothing is sent until you send a message.')),
      section('Timing', ...field('Sync every (minutes)', sync), ...field('Remind before (minutes)', rem)),
      h('div', { class: 'bar' }, h('button', { class: 'primary', onclick: save }, 'Save and sync')),
      ...renderPlugins()),
  ];
}

function renderPlugins() {
  const out = [
    h('h3', { class: 'sec-title' }, 'Plugins'),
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
    const dot = h('span', { class: 'sdot' });
    dot.style.background = p.color || 'var(--mute)';
    const head = h('div', { class: 'plugin-head' }, h('label', { class: 'switch' }, toggle, dot, h('span', {}, p.name || p.file)), h('span', { class: 'note' }, p.file));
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
        if (f.secret && f.set) form.append(h('div', { class: 'full' }, h('button', { class: 'link', onclick: () => api.clearPluginSecret(p.id, f.key) }, `Remove saved ${f.label}`)));
      }
      const save = () => { api.savePlugin(p.id, Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]))); toast('Saved'); };
      form.append(h('div', { class: 'full' }, h('button', { class: 'primary', onclick: save }, 'Save and sync')));
      box.append(form);
    }
    out.push(box);
  }
  return out;
}

/* ==========================================================================
   Ask Claude (the chat DOM stays alive between renders, so a reply keeps streaming)
   ========================================================================== */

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
  chatEl.querySelector('.stop').classList.toggle('hide', !chatBusy);
}

function renderChat() {
  if (!chatEl) {
    const input = h('textarea', { class: 'chat-input', rows: 3, placeholder: 'Ask Claude about your data. Enter sends, Shift+Enter makes a new line.' });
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
      h('div', { class: 'page-head row-head' }, h('h2', {}, 'Ask Claude'), h('div', { class: 'grow' }),
        h('button', { class: 'small', onclick: () => { api.chatClear(); chatLog.length = 0; chatBusy = false; renderChatLog(); } }, 'New chat')),
      h('div', { class: 'note chat-key' }),
      h('div', { class: 'log' }),
      h('div', { class: 'composer' }, input,
        h('div', { class: 'composer-acts' },
          h('button', { class: 'stop small' }, 'Stop'),
          h('button', { class: 'primary send' }, 'Send'))));
    chatEl.querySelector('.stop').addEventListener('click', () => api.chatStop());
    chatEl.querySelector('.send').addEventListener('click', send);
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

/* ==========================================================================
   Render loop
   ========================================================================== */

const VIEWS = { week: renderWeek, month: renderMonth, inbox: renderInbox, jobs: renderJobs, notes: renderNotes, progress: renderProgress, chat: renderChat, settings: renderSettings };
const isTextInput = (el) => el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(el.type)));

function render() {
  if (!S) return;
  renderTopbar();
  const main = document.getElementById('main');
  main.dataset.view = view;
  main.classList.toggle('wide-view', view === 'week' || view === 'month' || view === 'jobs' || view === 'notes');
  // Persistent views (chat, notes) refresh themselves in place.
  if (view === 'notes' && notesUI.el && main.firstChild === notesUI.el) { refreshNotes(); return; }
  if (view === 'chat' && chatEl && main.firstChild === chatEl) { renderChat(); return; }
  // Do not rebuild a form while the user types in it.
  if (main.dataset.built === view && main.contains(document.activeElement) && isTextInput(document.activeElement)) return;
  const scroll = main.dataset.built === view ? main.scrollTop : 0;
  const wrapScroll = main.querySelector('.wwrap')?.scrollLeft || 0;
  main.replaceChildren(...VIEWS[view]());
  main.dataset.built = view;
  main.scrollTop = scroll;
  const w = main.querySelector('.wwrap');
  if (w) w.scrollLeft = wrapScroll;
  // An open source filter stays open and follows the new button.
  if (pop?.kind === 'filter') {
    const b = main.querySelector('[data-filter]');
    if (b) pop.refresh(b); else closePop();
  }
}

function go(v) {
  if (view === 'notes' && v !== 'notes') flushNote();
  closePop();
  view = v;
  render();
}

// Top bar icons and handlers
document.getElementById('logo').append(icon('calendar'));
document.getElementById('syncAll').append(icon('sync'));
document.getElementById('openSettings').append(icon('gear'));
document.getElementById('nav').addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.view; if (v) go(v); });
document.getElementById('syncAll').addEventListener('click', () => api.sync());
document.getElementById('openSettings').addEventListener('click', () => go('settings'));
window.addEventListener('beforeunload', flushNote);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushNote(); });

api.onState((s) => { S = s; render(); });
api.state().then((s) => { S = s; render(); });
