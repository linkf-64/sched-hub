'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DP = require('../renderer/dateparse.js');
const { suggest, format, formatRange, startOfWeek } = DP;

// Wednesday 16 Dec 2026, 10:30 local.
const NOW = new Date(2026, 11, 16, 10, 30);

const iso = (y, mo, d, h = 0, mi = 0) => new Date(y, mo, d, h, mi).toISOString();
const S = (q, opts) => suggest(q, NOW, opts);
const first = (q, opts) => S(q, opts)[0];
const labels = (q, opts) => S(q, opts).map((s) => s.label);

function assertShape(list) {
  assert.ok(Array.isArray(list));
  assert.ok(list.length <= 6, 'at most 6 suggestions');
  for (const s of list) {
    assert.strictEqual(typeof s.label, 'string');
    assert.strictEqual(typeof s.sub, 'string');
    assert.strictEqual(typeof s.allDay, 'boolean');
    assert.ok(s.iso === null || typeof s.iso === 'string');
  }
}

// ------------------------------------------------------------ empty query

test('empty query gives the default list', () => {
  const list = S('');
  assertShape(list);
  assert.deepStrictEqual(list.map((s) => s.label), ['Later today', 'Tomorrow', 'This weekend', 'Next week', 'No date']);
  assert.strictEqual(list[0].iso, iso(2026, 11, 16, 12));
  assert.strictEqual(list[1].iso, iso(2026, 11, 17, 9));
  assert.strictEqual(list[2].iso, iso(2026, 11, 19, 10));
  assert.strictEqual(list[3].iso, iso(2026, 11, 21, 9));
  assert.deepStrictEqual(list[4], { label: 'No date', sub: '', iso: null, allDay: false });
  assert.deepStrictEqual(S('   '), list);
});

test('empty query skips "Later today" at night', () => {
  const list = suggest('', new Date(2026, 11, 16, 21, 0));
  assert.notStrictEqual(list[0].label, 'Later today');
  assert.strictEqual(list[0].label, 'Tomorrow');
});

test('empty query on a weekend offers Next Monday instead of This weekend', () => {
  const sat = new Date(2026, 11, 19, 10, 0);
  const list = suggest('', sat);
  const l = list.map((s) => s.label);
  assert.ok(!l.includes('This weekend'));
  assert.ok(l.includes('Next Monday'));
  assert.strictEqual(list.find((s) => s.label === 'Next Monday').iso, iso(2026, 11, 21, 9));
  assert.strictEqual(l[l.length - 1], 'No date');
});

test('empty query with defaultDate starts with that day', () => {
  const list = S('', { defaultDate: new Date(2026, 11, 18, 15, 0) });
  assertShape(list);
  assert.strictEqual(list[0].iso, iso(2026, 11, 18));
  assert.strictEqual(list[0].allDay, true);
  assert.strictEqual(list[1].iso, iso(2026, 11, 18, 9));
  assert.strictEqual(list[1].allDay, false);
  assert.strictEqual(list[list.length - 1].label, 'No date');
});

// ------------------------------------------------------------ day words

test('today / tod / tomorrow / tom / tmr', () => {
  assert.deepStrictEqual(first('today'), { label: 'Today', sub: '', iso: iso(2026, 11, 16), allDay: true });
  assert.strictEqual(first('tod').iso, iso(2026, 11, 16));
  assert.strictEqual(first('TODAY').iso, iso(2026, 11, 16));
  for (const q of ['tomorrow', 'tom', 'tmr', 'Tomorrow']) {
    const list = S(q);
    assert.strictEqual(list[0].iso, iso(2026, 11, 17), q);
    assert.strictEqual(list[0].allDay, true);
    assert.strictEqual(list[0].label, 'Tomorrow');
    assert.strictEqual(list[1].iso, iso(2026, 11, 17, 9), q);
    assert.strictEqual(list[1].allDay, false);
  }
});

test('today without time: second option is later today, not a past 9 am', () => {
  const list = S('today');
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[1].iso, iso(2026, 11, 16, 12));
});

test('tonight is 20:00 today', () => {
  const s = first('tonight');
  assert.strictEqual(s.iso, iso(2026, 11, 16, 20));
  assert.strictEqual(s.label, 'Today, 8:00 pm');
  assert.strictEqual(s.allDay, false);
});

// ------------------------------------------------------------ weekdays

test('weekday names and prefixes give the next occurrence', () => {
  const cases = {
    mon: 21, monday: 21, tu: 22, tue: 22, tuesday: 22, thu: 17, thur: 17,
    fri: 18, friday: 18, sat: 19, sun: 20
  };
  for (const [q, d] of Object.entries(cases)) {
    const s = first(q);
    assert.strictEqual(s.iso, iso(2026, 11, d), q);
    assert.strictEqual(s.allDay, true, q);
  }
});

test('weekday with no time: all day + 9:00 am', () => {
  const list = S('fri');
  assert.strictEqual(list.length, 2);
  assert.deepStrictEqual(list[0], { label: 'Fri 18 Dec (all day)', sub: 'in 2 days', iso: iso(2026, 11, 18), allDay: true });
  assert.deepStrictEqual(list[1], { label: 'Fri 18 Dec, 9:00 am', sub: 'in 2 days', iso: iso(2026, 11, 18, 9), allDay: false });
});

test('today\'s weekday: today only if the time is still in the future', () => {
  assert.strictEqual(first('wed').iso, iso(2026, 11, 23));
  assert.strictEqual(first('wed 3pm').iso, iso(2026, 11, 16, 15));
  assert.strictEqual(first('wed 9am').iso, iso(2026, 11, 23, 9));
});

test('next <weekday>', () => {
  // Fri 18 is in the current week, so "next fri" is Fri 25.
  assert.strictEqual(first('next fri').iso, iso(2026, 11, 25));
  // Mon 21 is already next week.
  assert.strictEqual(first('next mon').iso, iso(2026, 11, 21));
  assert.strictEqual(first('next sun').iso, iso(2026, 11, 27));
  assert.strictEqual(first('this fri').iso, iso(2026, 11, 18));
});

test('next week / weekend / next alone', () => {
  assert.strictEqual(first('next week').iso, iso(2026, 11, 21));
  assert.strictEqual(S('next week')[1].iso, iso(2026, 11, 21, 9));
  assert.strictEqual(first('next').iso, iso(2026, 11, 21));
  assert.strictEqual(first('weekend').iso, iso(2026, 11, 19));
  assert.strictEqual(S('this weekend')[1].iso, iso(2026, 11, 19, 10));
  assert.strictEqual(first('next weekend').iso, iso(2026, 11, 26));
});

// ------------------------------------------------------------ relative

test('in N units', () => {
  assert.strictEqual(first('in 3 days').iso, iso(2026, 11, 19));
  assert.strictEqual(first('in 3 days').allDay, true);
  assert.strictEqual(first('in 2 weeks').iso, iso(2026, 11, 30));
  assert.strictEqual(first('in 45 min').iso, iso(2026, 11, 16, 11, 15));
  assert.strictEqual(first('in 45 min').sub, 'in 45 min');
  assert.strictEqual(first('in 2 hours').iso, iso(2026, 11, 16, 12, 30));
  assert.strictEqual(first('in 2 hours').sub, 'in 2 hours');
  assert.strictEqual(first('in 1h').iso, iso(2026, 11, 16, 11, 30));
  assert.strictEqual(first('in 30m').iso, iso(2026, 11, 16, 11, 0));
  assert.strictEqual(first('in an hour').iso, iso(2026, 11, 16, 11, 30));
  assert.strictEqual(first('in 1 month').iso, iso(2027, 0, 16));
  assert.strictEqual(first('in 3 days 5pm').iso, iso(2026, 11, 19, 17));
  assert.strictEqual(S('in 45 min').length, 1);
});

test('in N without unit offers hours, days and weeks', () => {
  const list = S('in 2');
  const isos = list.map((s) => s.iso);
  assert.ok(isos.includes(iso(2026, 11, 16, 12, 30)));
  assert.ok(isos.includes(iso(2026, 11, 18)));
  assert.ok(isos.includes(iso(2026, 11, 30)));
  assert.strictEqual(first('in 2 d').iso, iso(2026, 11, 18));
});

// ------------------------------------------------------------ explicit dates

test('day-month formats (Australian order)', () => {
  const forms = ['16 dec', '16 december', 'dec 16', '16/12', '16/12/2026', '16-12', '2026-12-16', '16th dec', '16/12/26'];
  for (const q of forms) {
    const s = first(q);
    assert.ok(s, q);
    assert.strictEqual(s.iso, iso(2026, 11, 16), q);
    assert.strictEqual(s.allDay, true, q);
  }
  assert.strictEqual(first('20/12').iso, iso(2026, 11, 20));
  assert.strictEqual(first('20/12').label, 'Sun 20 Dec (all day)');
});

test('year rollover for dates already passed', () => {
  assert.strictEqual(first('5 jan').iso, iso(2027, 0, 5));
  assert.strictEqual(first('5 jan').label, 'Tue 5 Jan 2027 (all day)');
  assert.strictEqual(first('1/12').iso, iso(2027, 11, 1));
  assert.strictEqual(first('15 dec').iso, iso(2027, 11, 15));
  assert.strictEqual(first('5/1/2026').iso, iso(2026, 0, 5)); // explicit year kept
});

test('day of month alone means this month or next', () => {
  assert.strictEqual(first('20th').iso, iso(2026, 11, 20));
  assert.strictEqual(first('5th').iso, iso(2027, 0, 5));
});

test('invalid dates give no result', () => {
  assert.deepStrictEqual(S('31 feb'), []);
  assert.deepStrictEqual(S('32/12'), []);
  assert.deepStrictEqual(S('16/13'), []);
});

test('weekday that does not match the date is rejected, matching one is accepted', () => {
  assert.strictEqual(first('fri 18 dec').iso, iso(2026, 11, 18));
  assert.deepStrictEqual(S('sat 20 dec'), []);
});

// ------------------------------------------------------------ times

test('time formats', () => {
  const cases = [
    ['3pm', 15, 0], ['3 pm', 15, 0], ['3:30pm', 15, 30], ['3:30 PM', 15, 30], ['15:00', 15, 0],
    ['noon', 12, 0], ['9pm', 21, 0], ['11am', 11, 0], ['3p', 15, 0], ['3 p.m.', 15, 0]
  ];
  for (const [q, h, m] of cases) {
    assert.strictEqual(first(q).iso, iso(2026, 11, 16, h, m), q);
  }
});

test('only a time: today if future, else tomorrow, plus the following day', () => {
  let list = S('3pm');
  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].iso, iso(2026, 11, 16, 15));
  assert.strictEqual(list[0].label, 'Today, 3:00 pm');
  assert.strictEqual(list[1].iso, iso(2026, 11, 17, 15));
  list = S('9am');
  assert.strictEqual(list[0].iso, iso(2026, 11, 17, 9));
  assert.strictEqual(list[1].iso, iso(2026, 11, 18, 9));
  assert.strictEqual(first('midnight').iso, iso(2026, 11, 17, 0));
});

test('only a time with defaultDate uses that day', () => {
  const list = S('3pm', { defaultDate: new Date(2026, 11, 18) });
  assert.strictEqual(list[0].iso, iso(2026, 11, 18, 15));
  assert.strictEqual(list[1].iso, iso(2026, 11, 19, 15));
  // defaultDate in the past is still used (user clicked that day).
  assert.strictEqual(first('9am', { defaultDate: new Date(2026, 11, 14) }).iso, iso(2026, 11, 14, 9));
});

test('"at N" picks am/pm sensibly', () => {
  assert.strictEqual(first('at 9').iso, iso(2026, 11, 17, 9)); // 9 am already past today
  assert.strictEqual(first('at 3').iso, iso(2026, 11, 16, 15));
  assert.strictEqual(first('at 11').iso, iso(2026, 11, 16, 11));
  assert.strictEqual(first('at 7').iso, iso(2026, 11, 17, 7));
  assert.strictEqual(first('at 18').iso, iso(2026, 11, 16, 18));
});

test('morning / afternoon / evening', () => {
  assert.strictEqual(first('tomorrow morning').iso, iso(2026, 11, 17, 9));
  assert.strictEqual(first('afternoon').iso, iso(2026, 11, 16, 14));
  assert.strictEqual(first('fri evening').iso, iso(2026, 11, 18, 18));
});

test('4-digit time only next to a date word', () => {
  assert.strictEqual(first('16 dec 1500').iso, iso(2026, 11, 16, 15));
  assert.strictEqual(first('fri 0930').iso, iso(2026, 11, 18, 9, 30));
  assert.deepStrictEqual(S('1500'), []);
});

// ------------------------------------------------------------ combos

test('combinations in any order', () => {
  const cases = [
    ['fri 3pm', iso(2026, 11, 18, 15)],
    ['3pm fri', iso(2026, 11, 18, 15)],
    ['tomorrow at 9', iso(2026, 11, 17, 9)],
    ['16 dec 14:00', iso(2026, 11, 16, 14)],
    ['14:00 16 dec', iso(2026, 11, 16, 14)],
    ['next mon morning', iso(2026, 11, 21, 9)],
    ['tomorrow 3pm', iso(2026, 11, 17, 15)],
    ['on fri at 3:30pm', iso(2026, 11, 18, 15, 30)],
    ['dec 24 noon', iso(2026, 11, 24, 12)],
    ['5 jan 2027 10am', iso(2027, 0, 5, 10)],
    ['  Fri    3PM  ', iso(2026, 11, 18, 15)]
  ];
  for (const [q, want] of cases) {
    const list = S(q);
    assert.strictEqual(list.length, 1, q);
    assert.strictEqual(list[0].iso, want, q);
    assert.strictEqual(list[0].allDay, false, q);
  }
  assert.strictEqual(first('fri 3pm').label, 'Fri 18 Dec, 3:00 pm');
  assert.strictEqual(first('tomorrow 3pm').label, 'Tomorrow, 3:00 pm');
});

// ------------------------------------------------------------ partial typing

test('partial typing: t', () => {
  const list = S('t');
  assertShape(list);
  const isos = list.map((s) => s.iso + '|' + s.allDay);
  assert.ok(isos.includes(iso(2026, 11, 16) + '|true'), 'today');
  assert.ok(isos.includes(iso(2026, 11, 17) + '|true'), 'tomorrow (also Thu)');
  assert.ok(isos.includes(iso(2026, 11, 22) + '|true'), 'tue');
  assert.strictEqual(list[0].label, 'Today');
});

test('partial typing: t on a Monday shows Today, Tomorrow, Tue, Thu', () => {
  const mon = new Date(2026, 11, 14, 10, 0);
  const l = suggest('t', mon).map((s) => s.label);
  assert.ok(l.includes('Today'));
  assert.ok(l.includes('Tomorrow'));
  assert.ok(l.includes('Thu 17 Dec (all day)'));
  assert.ok(l.length <= 6);
});

test('partial typing: fr, sa, nex, 16 d, 3:', () => {
  assert.strictEqual(first('fr').iso, iso(2026, 11, 18));
  assert.strictEqual(first('sa').iso, iso(2026, 11, 19));
  assert.strictEqual(first('nex').iso, iso(2026, 11, 21));
  assert.strictEqual(first('next f').iso, iso(2026, 11, 25));
  assert.strictEqual(first('16 d').iso, iso(2026, 11, 16));
  assert.strictEqual(first('3:').iso, iso(2026, 11, 16, 15));
  assert.strictEqual(first('16/12/2').iso, iso(2026, 11, 16));
  assert.strictEqual(first('tomorrow 3p').iso, iso(2026, 11, 17, 15));
  assert.ok(S('in').length > 0);
});

test('partial typing: a bare number gives a time and a day of month', () => {
  const list = S('1');
  assertShape(list);
  assert.strictEqual(list[0].iso, iso(2026, 11, 16, 13));
  assert.ok(list.some((s) => s.iso === iso(2027, 0, 1) && s.allDay));
});

// ------------------------------------------------------------ garbage / safety

test('garbage gives an empty list', () => {
  for (const q of ['hello', 'xyz 3pm', 'zzzz', '!!!', 'fri fri', 'tomorrow today', 'in banana', '99pm', '2026', '25:00']) {
    assert.deepStrictEqual(S(q), [], q);
  }
});

test('never throws on odd input', () => {
  const odd = [null, undefined, 42, {}, [], '\u0000', 'a'.repeat(5000), '1 2 3 4 5 6 7 8 9 10', '////', '-', ':'];
  for (const q of odd) {
    assert.doesNotThrow(() => suggest(q, NOW));
    assertShape(suggest(q, NOW));
  }
  assert.doesNotThrow(() => suggest('fri', 'not a date'));
  assert.doesNotThrow(() => suggest('3pm', NOW, { defaultDate: 'garbage' }));
  assert.doesNotThrow(() => suggest('fri', NOW, null));
});

test('suggestions are de-duplicated by iso + allDay', () => {
  for (const q of ['t', 'th', 's', '1', 'in 2', 'we', 'next', '']) {
    const list = S(q);
    const keys = list.map((s) => s.iso + '|' + s.allDay);
    assert.strictEqual(new Set(keys).size, keys.length, q);
    assert.ok(list.length <= 6, q);
  }
  // "thu" and "tomorrow" are the same day here: only once.
  const list = S('th');
  assert.strictEqual(list.filter((s) => s.iso === iso(2026, 11, 17) && s.allDay).length, 1);
});

test('default now is the current time', () => {
  const list = suggest('tomorrow');
  const t = new Date();
  const want = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).toISOString();
  assert.strictEqual(list[0].iso, want);
});

// ------------------------------------------------------------ format

test('format', () => {
  assert.strictEqual(format(iso(2026, 11, 16, 15), false, NOW), 'Today, 3:00 pm');
  assert.strictEqual(format(iso(2026, 11, 16), true, NOW), 'Today');
  assert.strictEqual(format(iso(2026, 11, 17), true, NOW), 'Tomorrow');
  assert.strictEqual(format(iso(2026, 11, 15, 8), false, NOW), 'Yesterday, 8:00 am');
  assert.strictEqual(format(iso(2026, 11, 18, 9), false, NOW), 'Fri 18 Dec, 9:00 am');
  assert.strictEqual(format(iso(2027, 0, 6), true, NOW), 'Wed 6 Jan 2027');
  assert.strictEqual(format(iso(2026, 11, 20, 0, 5), false, NOW), 'Sun 20 Dec, 12:05 am');
  assert.strictEqual(format(iso(2026, 11, 20, 12), false, NOW), 'Sun 20 Dec, 12:00 pm');
  assert.strictEqual(format(new Date(2026, 11, 20, 23, 59), false, NOW), 'Sun 20 Dec, 11:59 pm');
  assert.strictEqual(format(null), '');
  assert.strictEqual(format('nonsense'), '');
  assert.strictEqual(typeof format(new Date().toISOString()), 'string');
});

test('formatRange', () => {
  assert.strictEqual(formatRange(new Date(2026, 11, 15), new Date(2026, 11, 21)), '15 – 21 Dec 2026');
  assert.strictEqual(formatRange(new Date(2026, 10, 30), new Date(2026, 11, 6)), '30 Nov – 6 Dec 2026');
  assert.strictEqual(formatRange(new Date(2026, 11, 29), new Date(2027, 0, 4)), '29 Dec 2026 – 4 Jan 2027');
  assert.strictEqual(formatRange('bad', new Date()), '');
});

test('startOfWeek', () => {
  const mon = startOfWeek(NOW);
  assert.strictEqual(mon.getTime(), new Date(2026, 11, 14).getTime());
  assert.strictEqual(startOfWeek(NOW, 1).getTime(), new Date(2026, 11, 14).getTime());
  assert.strictEqual(startOfWeek(NOW, 0).getTime(), new Date(2026, 11, 13).getTime());
  assert.strictEqual(startOfWeek(new Date(2026, 11, 20, 23)).getTime(), new Date(2026, 11, 14).getTime());
  assert.strictEqual(startOfWeek(new Date(2026, 11, 14, 0, 0)).getTime(), new Date(2026, 11, 14).getTime());
  assert.strictEqual(startOfWeek(new Date(2027, 0, 1)).getTime(), new Date(2026, 11, 28).getTime());
  assert.strictEqual(startOfWeek(new Date(2026, 11, 20), 0).getTime(), new Date(2026, 11, 20).getTime());
});

// ------------------------------------------------------------ browser load

test('loads as a browser global without module/require/eval', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'dateparse.js'), 'utf8');
  assert.ok(!/\beval\s*\(|new Function/.test(code));
  const sandbox = { self: {} };
  vm.runInNewContext(code, sandbox);
  const G = sandbox.self.DateParse;
  assert.ok(G);
  for (const k of ['suggest', 'format', 'formatRange', 'startOfWeek']) assert.strictEqual(typeof G[k], 'function');
  const s = G.suggest('fri 3pm', NOW);
  assert.strictEqual(s.length, 1);
  assert.strictEqual(s[0].iso, iso(2026, 11, 18, 15));
  assert.strictEqual(G.format(iso(2026, 11, 18, 9), false, NOW), 'Fri 18 Dec, 9:00 am');
});
