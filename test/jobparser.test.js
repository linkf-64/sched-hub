const test = require('node:test');
const assert = require('node:assert');
const { parseJobEmail, mergeJobs, siteFromAddress } = require('../src/jobparser');

let n = 0;
const msg = (from, subject, snippet = '', date = 1000) => ({ id: `m${++n}`, from, subject, snippet, date });
const SEEK_APPS = 'SEEK Applications <noreply@s.seek.com.au>';

test('detects site from sender', () => {
  assert.strictEqual(siteFromAddress('SEEK <noreply@seek.com.au>'), 'seek');
  assert.strictEqual(siteFromAddress(SEEK_APPS), 'seek');
  assert.strictEqual(siteFromAddress('Indeed <alert@indeed.com>'), 'indeed');
  assert.strictEqual(siteFromAddress('LinkedIn <jobs-noreply@linkedin.com>'), 'linkedin');
  assert.strictEqual(siteFromAddress('x <a@evil-seek.com.au.example.com>'), null);
});

test('seek confirmation: role and company come from the preview text', () => {
  const j = parseJobEmail(msg(SEEK_APPS, 'Application submitted - verify key information to help it stand out',
    'Hi Alex, your application for Lab Assistant was successfully submitted to Acme Services Pty Ltd seek Hi Alex, Your application for Lab Assistant'));
  assert.strictEqual(j.status, 'applied');
  assert.strictEqual(j.title, 'Lab Assistant');
  assert.strictEqual(j.company, 'Acme Services Pty Ltd');
});

test('seek confirmation decodes HTML entities', () => {
  const j = parseJobEmail(msg(SEEK_APPS, 'Your application was successfully submitted',
    'Hi Alex, your application for Warehouse &amp; Food Packing Assistant (Casual) was successfully submitted to Northwind Foods seek Hi'));
  assert.strictEqual(j.title, 'Warehouse & Food Packing Assistant (Casual)');
  assert.strictEqual(j.company, 'Northwind Foods');
});

test('seek employer replies', () => {
  const a = parseJobEmail(msg('Jo Bloggs at Globex Pty Ltd via SEEK <noreply@seek.com.au>',
    'Globex Pty Ltd has responded to your application for Internal Sales & Warehouse',
    'Jo Bloggs from Globex Pty Ltd has sent you a message.'));
  assert.deepStrictEqual([a.status, a.company, a.title], ['viewed', 'Globex Pty Ltd', 'Internal Sales & Warehouse']);

  const b = parseJobEmail(msg('Jo at Initech via SEEK <noreply@seek.com.au>', 'Initech - Warehouse Storeperson Application',
    'Jo from Initech has sent you a message. Hi Alex, Thank you for taking the time to apply'));
  assert.deepStrictEqual([b.status, b.company, b.title], ['viewed', 'Initech', 'Warehouse Storeperson']);

  const c = parseJobEmail(msg('Jo at Initech via SEEK <noreply@seek.com.au>', 'Initech - your application for Labourer',
    'Unfortunately we will not be progressing your application'));
  assert.deepStrictEqual([c.status, c.company, c.title], ['rejected', 'Initech', 'Labourer']);
});

test('linkedin application and interview', () => {
  const j = parseJobEmail(msg('LinkedIn <jobs-noreply@linkedin.com>', 'Your application was sent to Globex'));
  assert.deepStrictEqual([j.status, j.company], ['applied', 'Globex']);
  const i = parseJobEmail(msg('SEEK <noreply@seek.com.au>', 'Interview invitation: ML Engineer at Initech'));
  assert.deepStrictEqual([i.status, i.company], ['interview', 'Initech']);
});

test('tips, alerts and social emails are ignored', () => {
  const L = 'LinkedIn <notifications-noreply@linkedin.com>';
  assert.strictEqual(parseJobEmail(msg(L, 'Alex, your Position is added! Take these next steps for more success.', 'Next steps based on the new position.')), null);
  assert.strictEqual(parseJobEmail(msg(L, 'This common mistake could be holding back your job hunt.')), null);
  assert.strictEqual(parseJobEmail(msg('LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', 'Contoso Health is hiring: Research Assistant', 'applied')), null);
  assert.strictEqual(parseJobEmail(msg('LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', "You may be a fit for Fabrikam Labs' Lab Technician role")), null);
  assert.strictEqual(parseJobEmail(msg('Indeed <alert@indeed.com>', '12 new jobs for you')), null);
  assert.strictEqual(parseJobEmail(msg('SEEK <jobmail@s.seek.com.au>', 'Save your search for matching jobs delivered to your inbox')), null);
  assert.strictEqual(parseJobEmail(msg('Bob <bob@example.com>', 'Your application to Globex')), null);
});

test('confirmation and employer reply merge into one record', () => {
  const a = parseJobEmail(msg(SEEK_APPS, 'Application submitted - verify key information to help it stand out',
    'Hi Alex, your application for Warehouse Storeperson was successfully submitted to Initech seek Hi', 1));
  const b = parseJobEmail(msg('Jo at Initech via SEEK <noreply@seek.com.au>', 'Initech - Warehouse Storeperson Application', 'Jo from Initech has sent you a message.', 2));
  let jobs = mergeJobs([], [b, a]);
  jobs = mergeJobs(jobs, [a, b]);
  assert.strictEqual(jobs.length, 1);
  assert.strictEqual(jobs[0].status, 'viewed');
  assert.strictEqual(jobs[0].history.length, 2);
});

test('a status you set by hand stays', () => {
  const a = parseJobEmail(msg(SEEK_APPS, 'Your application was successfully submitted', 'your application for Dev was successfully submitted to Acme seek', 1));
  const jobs = mergeJobs([], [a]);
  jobs[0].status = 'interview';
  jobs[0].manualStatus = true;
  const b = parseJobEmail(msg('Jo at Acme via SEEK <noreply@seek.com.au>', 'Acme - Dev Application', 'sent you a message', 2));
  const out = mergeJobs(jobs, [b]);
  assert.strictEqual(out[0].status, 'interview');
});
