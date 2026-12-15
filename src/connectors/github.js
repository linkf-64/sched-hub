// GitHub: review requests, assigned issues/PRs, and unread notifications. Official REST API.
async function gh(token, url) {
  const res = await fetch(url.startsWith('http') ? url : `https://api.github.com${url}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function sync(settings) {
  const token = (settings.github.token || '').trim();
  if (!token) return { skipped: true, items: [] };
  const items = [];

  const searches = [
    ['review', 'is:open is:pr review-requested:@me archived:false', 'Review requested'],
    ['assigned', 'is:open is:issue assignee:@me archived:false', 'Issue assigned to you'],
    ['assignedpr', 'is:open is:pr assignee:@me archived:false', 'PR assigned to you'],
    ['mine', 'is:open is:pr author:@me archived:false', 'Your open PR'],
  ];
  for (const [tag, q, label] of searches) {
    const r = await gh(token, `/search/issues?per_page=30&sort=updated&q=${encodeURIComponent(q)}`);
    for (const i of r.items) {
      items.push({
        id: `gh:${tag}:${i.id}`,
        source: 'github',
        kind: tag,
        title: i.title,
        detail: `${label} · ${i.repository_url.split('/').slice(-2).join('/')}#${i.number}`,
        url: i.html_url,
        when: null,
        updated: Date.parse(i.updated_at),
        priority: tag === 'review' ? 2 : 1,
      });
    }
  }

  // Fine-grained tokens cannot read notifications. Skip them, keep the rest.
  let notes = [];
  try {
    notes = await gh(token, '/notifications?per_page=30');
  } catch {
    /* classic token with "notifications" scope needed */
  }
  for (const n of notes) {
    items.push({
      id: `gh:note:${n.id}`,
      source: 'github',
      kind: 'notification',
      title: n.subject.title,
      detail: `${n.reason.replace(/_/g, ' ')} · ${n.repository.full_name}`,
      url: n.repository.html_url,
      when: null,
      updated: Date.parse(n.updated_at),
      priority: 0,
    });
  }
  return { items };
}

module.exports = { sync };
