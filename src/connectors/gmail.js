// Google sign-in for Gmail and YouTube (both read-only). OAuth 2.0 desktop flow with PKCE on a loopback port.
// You create your own Google Cloud OAuth client (type "Desktop app") and paste the client ID and secret.
const http = require('http');
const crypto = require('crypto');
const { parseJobEmail } = require('../jobparser');

const SCOPES = {
  gmail: 'https://www.googleapis.com/auth/gmail.readonly',
  youtube: 'https://www.googleapis.com/auth/youtube.readonly',
};
// Only emails that can be about an application. Job alerts and social mail are skipped here.
const JOB_QUERY =
  'from:(indeed.com OR seek.com.au OR seek.co.nz OR seek.com OR linkedin.com) ' +
  '{application applied applying interview unfortunately offer responded "sent you a message"} newer_than:90d';

const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Opens the consent page with openUrl, waits for the redirect, returns a refresh token.
// scope: 'gmail' or 'youtube'. Each can sign in with a different Google account.
async function authorize({ clientId, clientSecret }, openUrl, scope = 'gmail') {
  if (!clientId || !clientSecret) throw new Error('Enter the Gmail client ID and secret first.');
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const code = await new Promise((resolve, reject) => {
    let port = 0;
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/cb') return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h3>Done. You can close this tab and return to the app.</h3>');
      server.close();
      clearTimeout(timer);
      if (u.searchParams.get('state') !== state) return reject(new Error('State mismatch.'));
      if (u.searchParams.get('error')) return reject(new Error(u.searchParams.get('error')));
      resolve({ code: u.searchParams.get('code'), port });
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error('Sign-in timed out.'));
    }, 5 * 60 * 1000);
    server.listen(0, '127.0.0.1', () => {
      port = server.address().port;
      const redirect = `http://127.0.0.1:${port}/cb`;
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: 'code',
        scope: SCOPES[scope],
        access_type: 'offline',
        prompt: 'consent select_account',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
      });
      openUrl(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
    });
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code: code.code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: `http://127.0.0.1:${code.port}/cb`,
    }),
  });
  const j = await res.json();
  if (!j.refresh_token) throw new Error(j.error_description || 'Google did not return a refresh token.');
  return { refreshToken: j.refresh_token, scope: j.scope || '' };
}

async function accessToken({ clientId, clientSecret, refreshToken }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
  });
  const j = await res.json();
  if (!j.access_token) throw new Error(j.error_description || 'Gmail sign-in expired. Connect again.');
  return j.access_token;
}

async function api(token, path) {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Gmail ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function fetchMeta(token, ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 10) {
    const batch = await Promise.all(
      ids.slice(i, i + 10).map((id) => api(token, `messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`)),
    );
    for (const m of batch) {
      const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
      out.push({
        id: m.id,
        threadId: m.threadId,
        from: h.from || '',
        subject: h.subject || '(no subject)',
        snippet: m.snippet || '',
        date: Number(m.internalDate),
        labels: m.labelIds || [],
        url: `https://mail.google.com/mail/u/0/#all/${m.threadId}`,
      });
    }
  }
  return out;
}

async function sync(settings) {
  const g = settings.gmail;
  if (!g.refreshToken) return { skipped: true, items: [], jobs: [] };
  const token = await accessToken(g);

  const inbox = await api(token, `messages?maxResults=25&q=${encodeURIComponent('is:unread in:inbox category:primary newer_than:14d')}`);
  const mails = await fetchMeta(token, (inbox.messages || []).map((m) => m.id));
  const items = mails.map((m) => ({
    id: `gmail:${m.id}`,
    source: 'gmail',
    kind: 'email',
    title: m.subject,
    detail: `From ${m.from.replace(/<.*>/, '').trim() || m.from}`,
    url: m.url,
    when: null,
    updated: m.date,
    priority: 1,
  }));

  // Read up to 400 matching emails (4 pages).
  const jobIds = [];
  let pageToken = '';
  for (let page = 0; page < 4; page++) {
    const r = await api(token, `messages?maxResults=100&q=${encodeURIComponent(JOB_QUERY)}${pageToken ? `&pageToken=${pageToken}` : ''}`);
    jobIds.push(...(r.messages || []).map((m) => m.id));
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  const jobMails = await fetchMeta(token, jobIds);
  const jobs = jobMails.map(parseJobEmail).filter(Boolean);
  return { items, jobs };
}

module.exports = { sync, authorize, accessToken };
