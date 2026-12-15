// Example Sched Hub plugin: iCal (.ics) calendar link.
// Works with the secret iCal address of Google Calendar, Outlook, Proton and others.
// Limit: repeating events (RRULE) show only their first date.

// Join folded lines (RFC 5545: a line that starts with a space continues the previous line).
const unfold = (s) => s.replace(/\r?\n[ \t]/g, '');
const unescape = (s) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

// 20261215T093000Z, 20261215T093000 (local time) or 20261215 (all day).
function parseDate(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value || '');
  if (!m) return null;
  const [, y, mo, d, h = '00', mi = '00', s = '00', z] = m;
  const date = z ? new Date(Date.UTC(+y, mo - 1, +d, +h, +mi, +s)) : new Date(+y, mo - 1, +d, +h, +mi, +s);
  return { iso: date.toISOString(), allDay: !value.includes('T') };
}

function parseEvents(text) {
  const events = [];
  for (const block of unfold(text).split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0];
    const ev = {};
    for (const line of body.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const name = line.slice(0, i).split(';')[0].toUpperCase();
      ev[name] = line.slice(i + 1);
    }
    const start = parseDate(ev.DTSTART);
    if (!start) continue;
    events.push({
      uid: ev.UID || '',
      title: unescape(ev.SUMMARY || '(no title)'),
      location: unescape(ev.LOCATION || ''),
      url: ev.URL || '',
      start,
      repeats: !!ev.RRULE,
      cancelled: (ev.STATUS || '').toUpperCase() === 'CANCELLED',
    });
  }
  return events;
}

module.exports = {
  id: 'ical',
  name: 'Calendar (iCal)',
  description: 'Events from an iCal (.ics) link.',
  color: '#4285f4',
  settings: [
    { key: 'url', label: 'iCal link', secret: true, placeholder: 'https://.../basic.ics', help: 'Use the secret iCal address. Anyone with this link can read the calendar, so the app stores it encrypted.' },
    { key: 'days', label: 'Days ahead', placeholder: '30' },
  ],
  async sync(config, { fetch }) {
    let url = String(config.url || '').trim();
    if (!url) return { skipped: true };
    url = url.replace(/^webcal:\/\//i, 'https://');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Calendar returned ${res.status}.`);
    const now = Date.now();
    const until = now + (Number(config.days) || 30) * 864e5;
    const items = [];
    for (const ev of parseEvents(await res.text())) {
      const t = Date.parse(ev.start.iso);
      if (ev.cancelled || t < now - 864e5 || t > until) continue;
      items.push({
        id: `${ev.uid}@${ev.start.iso}`,
        kind: 'event',
        title: ev.title,
        detail: [ev.start.allDay ? 'All day' : '', ev.location, ev.repeats ? 'Repeats' : ''].filter(Boolean).join(' · ') || 'Calendar event',
        url: /^https?:\/\//i.test(ev.url) ? ev.url : null,
        when: ev.start.iso,
        updated: t,
        priority: 1,
      });
    }
    return { items };
  },
};
