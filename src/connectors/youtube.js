// YouTube Data API v3.
// With Google sign-in (youtube.readonly) it reads your own channel, including private
// scheduled videos. Without it, an API key reads public data for the channel you name.
const { accessToken } = require('./gmail');

async function yt(auth, path, params) {
  const qs = new URLSearchParams(auth.key ? { ...params, key: auth.key } : params);
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${qs}`, auth.token ? { headers: { Authorization: `Bearer ${auth.token}` } } : {});
  if (!res.ok) throw new Error(`YouTube ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function sync(settings) {
  const g = settings.gmail;
  const apiKey = (settings.youtube.apiKey || '').trim();
  const { channel } = settings.youtube;
  // Own YouTube sign-in first; else an older combined Google sign-in.
  const ytRefresh = settings.youtube.refreshToken || (/youtube/.test(g.scope || '') ? g.refreshToken : '');
  const oauth = !!ytRefresh;

  let auth, lookup;
  if (oauth) {
    auth = { token: await accessToken({ ...g, refreshToken: ytRefresh }) };
    lookup = channel ? (channel.startsWith('UC') ? { id: channel } : { forHandle: channel.replace(/^@?/, '@') }) : { mine: 'true' };
  } else if (apiKey && channel) {
    auth = { key: apiKey };
    lookup = channel.startsWith('UC') ? { id: channel } : { forHandle: channel.replace(/^@?/, '@') };
  } else {
    return { skipped: true, items: [] };
  }

  const ch = await yt(auth, 'channels', { part: 'contentDetails,snippet', ...lookup });
  const c = ch.items?.[0];
  if (!c) throw new Error('YouTube channel not found. Check the handle or channel ID.');

  const uploads = c.contentDetails.relatedPlaylists.uploads;
  const pl = await yt(auth, 'playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: '15' });
  const ids = pl.items.map((i) => i.contentDetails.videoId).join(',');
  const items = [];

  if (ids) {
    const vids = await yt(auth, 'videos', { part: 'snippet,liveStreamingDetails,statistics,status', id: ids });
    for (const v of vids.items) {
      const sched = v.liveStreamingDetails?.scheduledStartTime;
      const upcoming = sched && Date.parse(sched) > Date.now();
      const publishAt = v.status?.publishAt; // visible only to the owner (OAuth)
      const when = upcoming ? sched : publishAt && Date.parse(publishAt) > Date.now() ? publishAt : null;
      items.push({
        id: `yt:${v.id}`,
        source: 'youtube',
        kind: when ? 'scheduled' : 'upload',
        title: v.snippet.title,
        detail: when
          ? `Scheduled ${upcoming ? 'stream or premiere' : 'publish'}`
          : `${v.status?.privacyStatus || 'public'} · ${v.statistics?.viewCount ?? 0} views · ${v.statistics?.commentCount ?? 0} comments`,
        url: `https://www.youtube.com/watch?v=${v.id}`,
        when: when ? new Date(when).toISOString() : null,
        updated: Date.parse(v.snippet.publishedAt),
        priority: when ? 2 : 0,
      });
    }
  }

  // Recent comments on your channel (last 7 days).
  try {
    const cm = await yt(auth, 'commentThreads', { part: 'snippet', allThreadsRelatedToChannelId: c.id, maxResults: '20', order: 'time' });
    for (const t of cm.items || []) {
      const top = t.snippet.topLevelComment.snippet;
      if (Date.now() - Date.parse(top.publishedAt) > 7 * 864e5) continue;
      items.push({
        id: `yt:comment:${t.id}`,
        source: 'youtube',
        kind: 'comment',
        title: String(top.textOriginal || '').slice(0, 140),
        detail: `Comment from ${top.authorDisplayName}${t.snippet.totalReplyCount ? ` · ${t.snippet.totalReplyCount} replies` : ''}`,
        url: `https://www.youtube.com/watch?v=${t.snippet.videoId}&lc=${t.id}`,
        when: null,
        updated: Date.parse(top.publishedAt),
        priority: t.snippet.totalReplyCount ? 0 : 1,
      });
    }
  } catch {
    /* comments can be off for a channel */
  }
  return { items };
}

module.exports = { sync };
