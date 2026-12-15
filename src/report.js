// Progress report: what happened in a period, built from items and jobs.
const DAY = 864e5;

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ISO week label, for example "2026-W50".
function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / DAY + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad(week)}`;
}

function buildReport(data, days = 7, now = Date.now()) {
  const from = now - days * DAY;
  const inRange = (t) => t >= from && t <= now;
  const jobs = data.jobs || [];
  const items = data.items || [];

  // Job events in the period, from each record's history.
  const events = { applied: [], viewed: [], interview: [], offer: [], rejected: [] };
  for (const j of jobs) {
    for (const h of j.history || [{ status: j.status, date: j.date }]) {
      if (inRange(h.date) && events[h.status]) events[h.status].push({ ...j, eventDate: h.date });
    }
  }
  for (const k of Object.keys(events)) events[k].sort((a, b) => b.eventDate - a.eventDate);

  const totals = { applied: 0, viewed: 0, interview: 0, offer: 0, rejected: 0 };
  for (const j of jobs) if (totals[j.status] !== undefined) totals[j.status]++;
  const responded = jobs.filter((j) => j.status !== 'applied').length;

  const yt = items.filter((i) => i.source === 'youtube');
  const uploads = yt.filter((i) => i.kind === 'upload' && inRange(i.updated)).sort((a, b) => b.updated - a.updated);
  const upcoming = items
    .filter((i) => i.when && !i.done && Date.parse(i.when) > now && Date.parse(i.when) <= now + 7 * DAY)
    .sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  const comments = yt.filter((i) => i.kind === 'comment' && inRange(i.updated)).length;

  const gh = items.filter((i) => i.source === 'github');
  const done = items.filter((i) => i.done && i.doneAt && inRange(i.doneAt)).sort((a, b) => b.doneAt - a.doneAt);

  return {
    days,
    from,
    to: now,
    week: isoWeek(new Date(now)),
    jobs: {
      events,
      totals,
      total: jobs.length,
      responseRate: jobs.length ? Math.round((responded / jobs.length) * 100) : 0,
    },
    youtube: { uploads, comments },
    upcoming,
    github: {
      reviews: gh.filter((i) => i.kind === 'review').length,
      assigned: gh.filter((i) => i.kind === 'assigned' || i.kind === 'assignedpr').length,
      myPrs: gh.filter((i) => i.kind === 'mine').length,
    },
    unreadEmail: items.filter((i) => i.source === 'gmail' && !i.done).length,
    done,
  };
}

const line = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const link = (text, url) => (url ? `[${line(text).replace(/[[\]]/g, '')}](${url})` : line(text));
const cell = (s) => line(s).replace(/\|/g, '\\|');

const NOTES_START = '<!-- my-notes:start -->';
const NOTES_END = '<!-- my-notes:end -->';

// Text between the markers, or null when the markers are missing.
function extractNotes(md) {
  const a = md.indexOf(NOTES_START);
  const b = md.indexOf(NOTES_END);
  if (a < 0 || b < a) return null;
  return md.slice(a + NOTES_START.length, b).trim();
}

// editable: true for the weekly note (notes sync back), false for the rolling Progress Report.
function reportMarkdown(r, notes = '', editable = true) {
  const d = (t) => ymd(new Date(t));
  const e = r.jobs.events;
  const out = [
    '---',
    'tags: [sched-hub, progress-report]',
    `period: ${d(r.from)} to ${d(r.to)}`,
    `week: ${r.week}`,
    `applications: ${e.applied.length}`,
    `replies: ${e.viewed.length}`,
    `interviews: ${e.interview.length}`,
    `uploads: ${r.youtube.uploads.length}`,
    '---',
    `# Progress report: ${d(r.from)} to ${d(r.to)}`,
    '',
    '## My notes',
    '',
    ...(editable
      ? ['> Edit only between the two markers. Sched Hub rebuilds the rest of this note.', '', NOTES_START, notes || '', NOTES_END]
      : [notes || '_No notes yet._', '', `> To edit these notes, use the Sched Hub app or [[Sched Hub/Reports/${r.week}]].`]),
    '',
    '## Summary',
    '',
    '| Area | This period |',
    '|---|---|',
    `| Applications sent | ${e.applied.length} |`,
    `| Employer replies | ${e.viewed.length} |`,
    `| Interviews | ${e.interview.length} |`,
    `| Offers | ${e.offer.length} |`,
    `| Rejections | ${e.rejected.length} |`,
    `| YouTube uploads | ${r.youtube.uploads.length} |`,
    `| YouTube comments | ${r.youtube.comments} |`,
    `| Tasks done | ${r.done.length} |`,
    '',
    `All time: ${r.jobs.total} applications tracked, ${r.jobs.responseRate}% with a response.`,
    '',
  ];
  const jobTable = (title, list) => {
    if (!list.length) return;
    out.push(`## ${title}`, '', '| Date | Role | Company | Site |', '|---|---|---|---|');
    for (const j of list) out.push(`| ${d(j.eventDate)} | ${cell(j.title)} | ${cell(j.company)} | ${j.site} |`);
    out.push('');
  };
  jobTable('Interviews', e.interview);
  jobTable('Offers', e.offer);
  jobTable('Employer replies', e.viewed);
  jobTable('Applications sent', e.applied);
  jobTable('Rejections', e.rejected);

  if (r.youtube.uploads.length) {
    out.push('## YouTube uploads', '');
    for (const v of r.youtube.uploads) out.push(`- ${d(v.updated)} ${link(v.title, v.url)}`);
    out.push('');
  }
  out.push('## Next 7 days', '');
  if (!r.upcoming.length) out.push('Nothing scheduled.');
  for (const i of r.upcoming) out.push(`- [ ] ${d(Date.parse(i.when))} ${link(i.title, i.url)} (${i.source})`);
  out.push('', '## Open work', '',
    `- GitHub: ${r.github.reviews} review requests, ${r.github.assigned} assigned, ${r.github.myPrs} open PRs`,
    `- Unread email: ${r.unreadEmail}`, '');
  if (r.done.length) {
    out.push('## Done', '');
    for (const i of r.done) out.push(`- [x] ${link(i.title, i.url)} (${i.source})`);
    out.push('');
  }
  return out.join('\n');
}

module.exports = { buildReport, reportMarkdown, isoWeek, extractNotes };
