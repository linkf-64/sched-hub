// Hugging Face: your recent models/spaces and open discussions on them. Official Hub API.
async function hf(token, url) {
  const res = await fetch(`https://huggingface.co${url}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  if (!res.ok) throw new Error(`Hugging Face ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function sync(settings) {
  const token = (settings.huggingface.token || '').trim();
  let user = settings.huggingface.username;
  if (!token && !user) return { skipped: true, items: [] };
  if (!user) user = (await hf(token, '/api/whoami-v2')).name;

  const items = [];
  const repos = [];
  for (const type of ['models', 'spaces', 'datasets']) {
    const list = await hf(token, `/api/${type}?author=${encodeURIComponent(user)}&sort=lastModified&direction=-1&limit=10`);
    for (const r of list) {
      repos.push({ type, id: r.id });
      items.push({
        id: `hf:${type}:${r.id}`,
        source: 'huggingface',
        kind: type.slice(0, -1),
        title: r.id,
        detail: `${type.slice(0, -1)} · ${r.likes ?? 0} likes${r.downloads != null ? ` · ${r.downloads} downloads` : ''}`,
        url: `https://huggingface.co/${type === 'models' ? '' : type + '/'}${r.id}`,
        when: null,
        updated: Date.parse(r.lastModified || r.createdAt || 0),
        priority: 0,
      });
    }
  }

  // Open discussions and pull requests on your repos (top 8 repos to stay polite).
  for (const r of repos.slice(0, 8)) {
    try {
      const d = await hf(token, `/api/${r.type}/${r.id}/discussions`);
      for (const x of (d.discussions || []).filter((x) => x.status === 'open').slice(0, 5)) {
        items.push({
          id: `hf:disc:${r.id}:${x.num}`,
          source: 'huggingface',
          kind: x.isPullRequest ? 'pull' : 'discussion',
          title: x.title,
          detail: `${x.isPullRequest ? 'Pull request' : 'Discussion'} on ${r.id}`,
          url: `https://huggingface.co/${r.type === 'models' ? '' : r.type + '/'}${r.id}/discussions/${x.num}`,
          when: null,
          updated: Date.parse(x.createdAt || 0),
          priority: 1,
        });
      }
    } catch {
      /* repo may not expose discussions */
    }
  }
  return { items };
}

module.exports = { sync };
