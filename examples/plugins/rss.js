// Example Sched Hub plugin: RSS and Atom feeds.
// Shows new posts from up to 10 feeds in the Inbox. No key needed.
const decode = (s) =>
  String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

const tag = (xml, name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(xml);
  return m ? decode(m[1]) : '';
};

function parseFeed(xml) {
  const feedTitle = tag(xml.replace(/<(item|entry)[\s>][\s\S]*$/i, ''), 'title');
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/(item|entry)>/gi) || [];
  return blocks.map((b) => {
    const atomLink = /<link[^>]*href="([^"]+)"/i.exec(b);
    return {
      feedTitle,
      title: tag(b, 'title'),
      link: tag(b, 'link') || (atomLink ? atomLink[1] : ''),
      id: tag(b, 'guid') || tag(b, 'id'),
      date: Date.parse(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')) || 0,
    };
  });
}

module.exports = {
  id: 'rss',
  name: 'RSS feeds',
  description: 'New posts from RSS and Atom feeds.',
  color: '#f26522',
  settings: [
    { key: 'feeds', label: 'Feed URLs', placeholder: 'https://example.com/feed.xml, https://...', help: 'Up to 10 feed URLs, separated by commas or spaces.' },
    { key: 'days', label: 'Days to show', placeholder: '7' },
  ],
  async sync(config, { fetch }) {
    const urls = String(config.feeds || '').split(/[\s,]+/).filter((u) => /^https?:\/\//i.test(u)).slice(0, 10);
    if (!urls.length) return { skipped: true };
    const since = Date.now() - (Number(config.days) || 7) * 864e5;
    const items = [];
    const errors = [];
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'SchedHub-RSS/1.0' } });
        if (!res.ok) throw new Error(`${res.status}`);
        for (const p of parseFeed(await res.text())) {
          if (p.date && p.date < since) continue;
          items.push({
            id: p.id || p.link || p.title,
            kind: 'post',
            title: p.title,
            detail: p.feedTitle || new URL(url).hostname,
            url: p.link,
            updated: p.date || Date.now(),
            priority: 0,
          });
        }
      } catch (e) {
        errors.push(`${new URL(url).hostname}: ${e.message}`);
      }
    }
    if (!items.length && errors.length) throw new Error(errors.join('; '));
    return { items };
  },
};
