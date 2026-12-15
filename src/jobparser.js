// Parse job-site emails (Indeed, Seek, LinkedIn) into application records.

const SITES = [
  { site: 'indeed', re: /(^|[.@])indeed\.com$/i },
  { site: 'seek', re: /(^|[.@])seek\.com(\.au|\.nz)?$/i },
  { site: 'linkedin', re: /(^|[.@])linkedin\.com$/i },
];

function parseFrom(from) {
  const m = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+@([^<>\s]+))>\s*$/.exec(from || '') || /^()\s*<?([^<>\s]+@([^<>\s]+))>?\s*$/.exec(from || '');
  return m ? { name: m[1].trim(), domain: m[3].toLowerCase() } : { name: '', domain: '' };
}

function siteFromAddress(from) {
  const { domain } = parseFrom(from);
  for (const s of SITES) if (s.re.test(domain)) return s.site;
  return null;
}

const decode = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[͏​-‍ ]+/g, ' ');

// Emails from job sites that are not about one of your applications.
const IGNORE = /position is added|save your search|common mistake|recently posted|you may know|accepted your invitation|want to connect|who viewed your profile|your profile|is hiring|may be a fit|job alert|new jobs?\b|jobs? for you|recommended jobs?|top job picks|similar jobs?/i;

// Order matters: the first match wins.
const STATUS_RULES = [
  ['rejected', /unfortunately|not moving forward|not been successful|unsuccessful|other candidates|no longer (being )?considered|position has been filled|decided not to proceed|not progress(ing)? your application|will not be progressing/i],
  ['offer', /job offer|offer of employment|pleased to offer|\boffer letter\b/i],
  ['interview', /interview|schedule a (call|chat)|phone screen|book a time|invite you to (an? )?(meet|chat|call)/i],
  ['viewed', /(was|been) viewed|viewed your application|application viewed|employer (has )?viewed|reviewed your application|has responded to your application|sent you a message/i],
  ['applied', /application (was )?(successfully )?(sent|submitted|received)|application for .+ (was|has been) (successfully )?(sent|submitted|received)|you applied|thanks? for applying|applied (to|for)|we received your application|your application to/i],
];

function classify(subject, snippet) {
  for (const [status, re] of STATUS_RULES) if (re.test(subject || '')) return status;
  for (const [status, re] of STATUS_RULES) if (re.test(snippet || '')) return status;
  return null;
}

function clean(s) {
  return decode(s).replace(/\s+/g, ' ').replace(/^[\s:–—-]+|[\s:.–—-]+$/g, '').trim() || null;
}

// Seek employer message: "Name at Company via SEEK".
function seekEmployer(fromName) {
  const m = /^.+? at (.+?) via SEEK$/i.exec(fromName || '');
  return m ? clean(m[1]) : null;
}

function extractRoleCompany(subject, snippet, fromName) {
  const s = decode(subject);
  const sn = decode(snippet);
  let m;
  // Seek confirmation (in the preview text): "your application for ROLE was successfully submitted to COMPANY"
  if ((m = /application for (.+?) was (?:successfully )?(?:submitted|sent) to (.+?)(?:\.\s|\s+seek\b|\.?$)/i.exec(sn))) return { title: clean(m[1]), company: clean(m[2]) };
  // Seek employer reply subjects
  if ((m = /^(.+?) has responded to your application for (.+)$/i.exec(s))) return { title: clean(m[2]), company: clean(m[1]) };
  if ((m = /^(.+?) - your application for (.+)$/i.exec(s))) return { title: clean(m[2]), company: clean(m[1]) };
  if ((m = /^(.+?) - (.+?) application$/i.exec(s))) return { title: clean(m[2]), company: clean(m[1]) };
  // "Your application for ROLE was sent to COMPANY"
  if ((m = /application for (.+?) (?:was sent to|has been sent to|at|with) (.+)$/i.exec(s))) return { title: clean(m[1]), company: clean(m[2]) };
  // LinkedIn: "Your application was sent to COMPANY" / "Your application was viewed by COMPANY"
  if ((m = /application (?:was )?(?:sent|viewed) (?:to|by) (.+?)(?: for (.+))?$/i.exec(s))) return { title: clean(m[2]), company: clean(m[1]) };
  if ((m = /application to (.+?)(?: for (.+))?$/i.exec(s))) return { title: clean(m[2]), company: clean(m[1]) };
  // Indeed: "Indeed Application: ROLE"
  if ((m = /indeed application:\s*(.+)$/i.exec(s))) return { title: clean(m[1]), company: seekEmployer(fromName) };
  // Generic: "ROLE at COMPANY"
  if ((m = /^(?:.*?:\s*)?(.+?) at (.+?)(?:\s[-|–].*)?$/i.exec(s))) return { title: clean(m[1]), company: clean(m[2]) };
  return { title: null, company: seekEmployer(fromName) };
}

// message: { id, from, subject, snippet, date (ms), url }
function parseJobEmail(message) {
  const site = siteFromAddress(message.from);
  if (!site) return null;
  const subject = decode(message.subject);
  const snippet = decode(message.snippet);
  if (IGNORE.test(subject)) return null;
  const fromName = parseFrom(message.from).name;
  const employer = seekEmployer(fromName);
  let status = classify(subject, snippet);
  if (!status && employer) status = 'viewed'; // an employer wrote to you
  if (!status) return null;
  const rc = extractRoleCompany(subject, snippet, fromName);
  const company = employer || rc.company;
  if (!company && !rc.title) return null; // too little to track
  return {
    id: `job:${message.id}`,
    site,
    status,
    title: rc.title || clean(subject),
    company: company || 'Unknown company',
    date: message.date,
    url: message.url || null,
    emailId: message.id,
  };
}

const ORDER = ['applied', 'viewed', 'interview', 'offer', 'rejected'];
const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const jobKey = (j) => `${j.site}|${norm(j.company)}|${norm(j.title)}`;

// Merge email-derived records into one record per site+company+title.
// The newest email sets the status, unless you changed the status by hand.
function mergeJobs(existing, incoming) {
  const map = new Map(existing.map((j) => [j.key || jobKey(j), j]));
  for (const j of [...incoming].sort((a, b) => a.date - b.date)) {
    const k = jobKey(j);
    const cur = map.get(k);
    if (!cur) {
      map.set(k, { ...j, key: k, history: [{ status: j.status, date: j.date }] });
      continue;
    }
    if (cur.history.some((h) => h.date === j.date && h.status === j.status)) continue;
    cur.history.push({ status: j.status, date: j.date });
    cur.history.sort((a, b) => a.date - b.date);
    const latest = cur.history[cur.history.length - 1];
    if (!cur.manualStatus) cur.status = latest.status;
    cur.date = latest.date;
    if (!cur.url && j.url) cur.url = j.url;
  }
  return [...map.values()];
}

module.exports = { siteFromAddress, classify, extractRoleCompany, parseJobEmail, mergeJobs, jobKey, ORDER };
