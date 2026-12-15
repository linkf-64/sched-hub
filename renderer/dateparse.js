/* Sched Hub — natural-language date parsing and suggestions.
 *
 * Pure logic, no DOM, no dependencies, no eval. Works in Node (require) and
 * in the renderer (sets self.DateParse).
 *
 * API:
 *   suggest(query, now = new Date(), opts = {}) -> [{ label, sub, iso, allDay }]
 *   format(iso, allDay = false, now = new Date()) -> "Today, 3:00 pm"
 *   formatRange(startDate, endDate) -> "15 – 21 Dec 2026"
 *   startOfWeek(date, weekStartsOn = 1) -> Date (local midnight)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DateParse = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var MAX_RESULTS = 6;
  var MAX_TOKENS = 8;
  var MAX_COMBOS = 256;
  var NO_DATE = { label: 'No date', sub: '', iso: null, allDay: false };

  // ---------------------------------------------------------------- dates

  // Realm-safe Date check (works for Dates from another window / vm context).
  function isDateObj(d) {
    return Object.prototype.toString.call(d) === '[object Date]';
  }

  function isValidDate(d) {
    return isDateObj(d) && !isNaN(d.getTime());
  }

  function toDate(x) {
    if (isDateObj(x)) return new Date(x.getTime());
    if (typeof x === 'string' || typeof x === 'number') return new Date(x);
    return new Date(NaN);
  }

  function nowOr(now) {
    var d = now === undefined || now === null ? new Date() : toDate(now);
    return isValidDate(d) ? d : new Date();
  }

  function midnight(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
  }

  function atTime(day, h, m) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
  }

  // Calendar-day difference a - b (DST safe through rounding).
  function dayDiff(a, b) {
    return Math.round((midnight(a).getTime() - midnight(b).getTime()) / 864e5);
  }

  function startOfWeek(date, weekStartsOn) {
    var ws = weekStartsOn === 0 ? 0 : weekStartsOn == null ? 1 : Number(weekStartsOn) % 7;
    var d = toDate(date === undefined ? new Date() : date);
    if (!isValidDate(d)) d = new Date();
    var back = (d.getDay() - ws + 7) % 7;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back);
  }

  // --------------------------------------------------------------- format

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function fmtTime(d) {
    var h = d.getHours();
    var ap = h < 12 ? 'am' : 'pm';
    return (h % 12 || 12) + ':' + pad2(d.getMinutes()) + ' ' + ap;
  }

  function fmtAbsDay(d, now) {
    var s = DAY_SHORT[d.getDay()] + ' ' + d.getDate() + ' ' + MONTH_SHORT[d.getMonth()];
    if (d.getFullYear() !== now.getFullYear()) s += ' ' + d.getFullYear();
    return s;
  }

  function fmtDay(d, now) {
    var diff = dayDiff(d, now);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Tomorrow';
    if (diff === -1) return 'Yesterday';
    return fmtAbsDay(d, now);
  }

  function format(iso, allDay, now) {
    try {
      if (iso === null || iso === undefined || iso === '') return '';
      var d = toDate(iso);
      if (!isValidDate(d)) return '';
      var n = nowOr(now);
      var s = fmtDay(d, n);
      return allDay ? s : s + ', ' + fmtTime(d);
    } catch (e) {
      return '';
    }
  }

  function formatRange(startDate, endDate) {
    try {
      var a = toDate(startDate);
      var b = toDate(endDate);
      if (!isValidDate(a) || !isValidDate(b)) return '';
      var D = ' – ';
      if (a.getFullYear() !== b.getFullYear()) {
        return a.getDate() + ' ' + MONTH_SHORT[a.getMonth()] + ' ' + a.getFullYear() + D +
          b.getDate() + ' ' + MONTH_SHORT[b.getMonth()] + ' ' + b.getFullYear();
      }
      if (a.getMonth() !== b.getMonth()) {
        return a.getDate() + ' ' + MONTH_SHORT[a.getMonth()] + D +
          b.getDate() + ' ' + MONTH_SHORT[b.getMonth()] + ' ' + b.getFullYear();
      }
      if (a.getDate() === b.getDate()) {
        return a.getDate() + ' ' + MONTH_SHORT[a.getMonth()] + ' ' + a.getFullYear();
      }
      return a.getDate() + D + b.getDate() + ' ' + MONTH_SHORT[b.getMonth()] + ' ' + b.getFullYear();
    } catch (e) {
      return '';
    }
  }

  // Secondary "how far away" text.
  function relText(date, allDay, now) {
    var dd = dayDiff(date, now);
    if (dd === 0) {
      if (allDay) return '';
      var mins = Math.round((date.getTime() - now.getTime()) / 60000);
      if (mins < 0) return 'earlier today';
      if (mins < 1) return 'now';
      if (mins < 60) return 'in ' + mins + ' min';
      var h = Math.round(mins / 60);
      return 'in ' + h + (h === 1 ? ' hour' : ' hours');
    }
    if (dd === 1 || dd === -1) return '';
    if (dd < 0) return -dd + ' days ago';
    if (dd < 7) return 'in ' + dd + ' days';
    if (dd < 14) return 'next week';
    if (dd < 60) return 'in ' + Math.floor(dd / 7) + ' weeks';
    if (dd < 365) {
      var mo = Math.round(dd / 30.4);
      return 'in ' + mo + (mo === 1 ? ' month' : ' months');
    }
    var y = Math.round(dd / 365);
    return 'in ' + y + (y === 1 ? ' year' : ' years');
  }

  function entry(date, allDay, now) {
    var label = fmtDay(date, now);
    if (allDay) {
      if (label !== 'Today' && label !== 'Tomorrow') label += ' (all day)';
    } else {
      label += ', ' + fmtTime(date);
    }
    return { label: label, sub: relText(date, allDay, now), iso: date.toISOString(), allDay: !!allDay };
  }

  // Named preset ("Tomorrow") with the absolute date-time as sub text.
  function named(label, date, now) {
    var sub = dayDiff(date, now) === 0 ? fmtTime(date) : fmtAbsDay(date, now) + ', ' + fmtTime(date);
    return { label: label, sub: sub, iso: date.toISOString(), allDay: false };
  }

  function dedupe(list) {
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var k = list[i].iso + '|' + list[i].allDay;
      if (seen[k]) continue;
      seen[k] = true;
      out.push(list[i]);
    }
    return out;
  }

  // ------------------------------------------------------------ vocabulary

  var WORDS = [];
  function addWords(list, atom, exactOnly) {
    list.split(' ').forEach(function (w) {
      WORDS.push({ w: w, a: atom, exactOnly: !!exactOnly });
    });
  }

  addWords('today tod', { k: 'rday', off: 0 });
  addWords('tonight', { k: 'rday', off: 0, time: { k: 'time', h: 20, m: 0 } });
  addWords('tomorrow tom tmr tmrw tomo', { k: 'rday', off: 1 });
  [
    [1, 'monday mon'],
    [2, 'tuesday tue tues tu'],
    [3, 'wednesday wed weds'],
    [4, 'thursday thu thur thurs'],
    [5, 'friday fri'],
    [6, 'saturday sat'],
    [0, 'sunday sun']
  ].forEach(function (p) {
    addWords(p[1], { k: 'wd', wd: p[0] });
  });
  addWords('next nxt', { k: 'next' });
  addWords('this', { k: 'this' });
  addWords('week', { k: 'week' });
  addWords('weekend', { k: 'weekend' });
  addWords('noon midday', { k: 'time', h: 12, m: 0 });
  addWords('midnight', { k: 'time', h: 0, m: 0 });
  addWords('morning', { k: 'time', h: 9, m: 0 });
  addWords('afternoon arvo', { k: 'time', h: 14, m: 0 });
  addWords('evening', { k: 'time', h: 18, m: 0 });
  [
    'january jan', 'february feb', 'march mar', 'april apr', 'may', 'june jun',
    'july jul', 'august aug', 'september sep sept', 'october oct', 'november nov', 'december dec'
  ].forEach(function (s, i) {
    addWords(s, { k: 'month', m: i });
  });
  addWords('at @', { k: 'at' }, true);
  addWords('on the of by for', { k: 'skip' }, true);

  function uniqAtoms(atoms) {
    var seen = {};
    return atoms.filter(function (a) {
      var key = JSON.stringify(a);
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  function lookup(tok) {
    var exact = WORDS.filter(function (e) { return e.w === tok; });
    var list = exact.length ? exact : WORDS.filter(function (e) {
      return !e.exactOnly && e.w.indexOf(tok) === 0;
    });
    return uniqAtoms(list.map(function (e) { return e.a; }));
  }

  var UNITS = [
    ['minutes', 'min'], ['minute', 'min'], ['mins', 'min'], ['min', 'min'], ['m', 'min'],
    ['hours', 'h'], ['hour', 'h'], ['hrs', 'h'], ['hr', 'h'], ['h', 'h'],
    ['days', 'd'], ['day', 'd'], ['d', 'd'],
    ['weeks', 'w'], ['week', 'w'], ['wks', 'w'], ['wk', 'w'], ['w', 'w'],
    ['months', 'mo'], ['month', 'mo'], ['mo', 'mo']
  ];

  function unitsFor(s) {
    var exact = UNITS.filter(function (u) { return u[0] === s; });
    var list = exact.length ? exact : UNITS.filter(function (u) { return u[0].indexOf(s) === 0; });
    var out = [];
    list.forEach(function (u) { if (out.indexOf(u[1]) < 0) out.push(u[1]); });
    return out;
  }

  // ------------------------------------------------------------- tokenize

  // Bare hours without am/pm: 1-6 => pm, 7-11 => am, 12+ as given.
  function guessHour(h, literal) {
    if (!literal && h >= 1 && h <= 6) return h + 12;
    return h;
  }

  function minutesFrom(s) {
    if (!s) return 0;
    var m = s.length === 1 ? Number(s) * 10 : Number(s);
    return m;
  }

  function atomize(t, prevAt) {
    var m;
    if (/^[a-z@]+$/.test(t)) return lookup(t);

    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) {
      return [{ k: 'date', y: +m[1], m: +m[2] - 1, d: +m[3] }];
    }
    if ((m = /^(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2}|\d{4}))?$/.exec(t))) {
      var y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
      return [{ k: 'date', d: +m[1], m: +m[2] - 1, y: y }];
    }
    // Partial while typing: "16/12/2", "16/12/", "16/".
    if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-]\d{0,3}$/.exec(t))) {
      return [{ k: 'date', d: +m[1], m: +m[2] - 1, y: null }];
    }
    if ((m = /^(\d{1,2})[\/.\-]$/.exec(t))) {
      return +m[1] >= 1 && +m[1] <= 31 ? [{ k: 'dom', d: +m[1] }] : null;
    }
    // Ordinals: 1st, 2nd, 16th (and partial "16t").
    if ((m = /^(\d{1,2})(st|nd|rd|th|s|n|r|t)$/.exec(t))) {
      return +m[1] >= 1 && +m[1] <= 31 ? [{ k: 'dom', d: +m[1] }] : null;
    }
    // 3pm, 3:30pm, 3p, 12am.
    if ((m = /^(\d{1,2})(?::(\d{0,2}))?(am|pm|a|p)$/.exec(t))) {
      var h12 = +m[1];
      var mm = minutesFrom(m[2]);
      if (h12 < 1 || h12 > 12 || mm > 59) return null;
      var h24 = h12 % 12 + (m[3].charAt(0) === 'p' ? 12 : 0);
      return [{ k: 'time', h: h24, m: mm }];
    }
    // 15:00, 3:30, 09:15, partial "3:".
    if ((m = /^(\d{1,2}):(\d{0,2})$/.exec(t))) {
      var hh = +m[1];
      var mi = minutesFrom(m[2]);
      if (hh > 23 || mi > 59) return null;
      var literal = m[1].charAt(0) === '0' || hh >= 13 || hh === 0;
      return [{ k: 'time', h: guessHour(hh, literal), m: mi }];
    }
    // Bare 1-2 digit number: an hour or a day of month.
    if ((m = /^\d{1,2}$/.exec(t))) {
      var n = +t;
      var out = [];
      if (n <= 23) out.push({ k: 'time', h: guessHour(n, t.charAt(0) === '0' && t.length === 2), m: 0 });
      if (!prevAt && n >= 1 && n <= 31) out.push({ k: 'dom', d: n });
      return out.length ? out : null;
    }
    // 4 digits: 1500 (time, only next to a date word) or a year.
    if ((m = /^(\d{2})(\d{2})$/.exec(t))) {
      var o = [];
      if (+m[1] <= 23 && +m[2] <= 59) o.push({ k: 'time', h: +m[1], m: +m[2], needsDay: !prevAt });
      var yr = +t;
      if (!prevAt && yr >= 1970 && yr <= 2100) o.push({ k: 'year', y: yr });
      return o.length ? o : null;
    }
    return null;
  }

  function tokenize(q) {
    var s = q.toLowerCase()
      .replace(/a\.m\.?/g, 'am')
      .replace(/p\.m\.?/g, 'pm')
      .replace(/o['’]?clock/g, ' ')
      .replace(/@/g, ' @ ')
      .replace(/[,;!?()]+/g, ' ')
      .trim();
    if (!s) return [];
    var raw = s.split(/\s+/).map(function (x) { return x.replace(/\.+$/, ''); }).filter(Boolean);
    var toks = [];
    for (var i = 0; i < raw.length; i++) {
      var t = raw[i];
      if (/^\d{1,2}(:\d{0,2})?$/.test(t) && /^(am|pm|a|p)$/.test(raw[i + 1] || '')) {
        t += raw[i + 1];
        i++;
      }
      toks.push(t);
    }
    return toks;
  }

  // Returns an array (one entry per token) of alternative atoms, or null.
  function parseTokens(toks) {
    if (toks.length > MAX_TOKENS) return null;
    var alts = [];
    var prevAt = false;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      if (t === 'in') {
        var n = 1;
        var unitStr = '';
        var nt = toks[i + 1];
        if (nt !== undefined) {
          var m = /^(\d{1,4}|an?|one)([a-z]*)$/.exec(nt);
          if (!m) return null;
          n = /^\d/.test(m[1]) ? Number(m[1]) : 1;
          unitStr = m[2];
          i++;
          if (!unitStr && toks[i + 1] && /^[a-z]+$/.test(toks[i + 1]) && unitsFor(toks[i + 1]).length) {
            unitStr = toks[i + 1];
            i++;
          }
        }
        var units = unitStr ? unitsFor(unitStr) : ['h', 'd', 'w'];
        if (!units.length) return null;
        alts.push(units.map(function (u) { return { k: 'rel', n: n, u: u }; }));
        prevAt = false;
        continue;
      }
      var a = atomize(t, prevAt);
      if (!a || !a.length) return null;
      prevAt = a.length === 1 && a[0].k === 'at';
      alts.push(a);
    }
    return alts;
  }

  // -------------------------------------------------------------- resolve

  function resolveExplicit(x, today) {
    var d = x.d;
    var c, k;
    if (d < 1 || d > 31) return null;
    if (x.m === null || x.m === undefined) {
      for (k = 0; k < 13; k++) {
        c = new Date(today.getFullYear(), today.getMonth() + k, d);
        if (c.getDate() === d && c >= today) return c;
      }
      return null;
    }
    if (x.m < 0 || x.m > 11) return null;
    if (x.y !== null && x.y !== undefined) {
      c = new Date(x.y, x.m, d);
      return c.getMonth() === x.m && c.getFullYear() === x.y ? c : null;
    }
    for (k = 0; k < 9; k++) {
      c = new Date(today.getFullYear() + k, x.m, d);
      if (c.getMonth() === x.m && c >= today) return c;
    }
    return null;
  }

  function resolveWeekday(wd, s, today, now) {
    var dow = today.getDay();
    var coming = ((wd - dow + 7) % 7) || 7;
    if (s.next) {
      var toSunday = (7 - dow) % 7;
      return addDays(today, coming <= toSunday ? coming + 7 : coming);
    }
    if (wd === dow) {
      var t = s.time;
      var useToday = t ? atTime(today, t.h, t.m) > now : !!s.this;
      return useToday ? today : addDays(today, 7);
    }
    return addDays(today, coming);
  }

  function resolveWeekend(s, today) {
    var dow = today.getDay();
    var off = (6 - dow + 7) % 7; // Sat -> 0, Sun -> 6
    if (s.next) off = dow === 0 ? 6 : off + 7;
    else if (dow === 0) off = 0;
    return addDays(today, off);
  }

  // One interpretation -> [{ date, allDay, rank }] or null if it makes no sense.
  function resolve(combo, now, opts) {
    var s = {};
    for (var i = 0; i < combo.length; i++) {
      var a = combo[i];
      switch (a.k) {
        case 'skip':
          break;
        case 'at':
          s.at = true;
          break;
        case 'rday':
          if (s.rday) return null;
          s.rday = a;
          if (a.time) {
            if (s.time) return null;
            s.time = a.time;
          }
          break;
        case 'time':
        case 'wd':
        case 'month':
        case 'dom':
        case 'year':
        case 'date':
        case 'rel':
          if (s[a.k]) return null;
          s[a.k] = a;
          break;
        case 'next':
        case 'this':
        case 'week':
        case 'weekend':
          if (s[a.k]) return null;
          s[a.k] = true;
          break;
        default:
          return null;
      }
    }
    if (s.next && s.this) return null;

    var explicit = null;
    if (s.date) {
      if (s.dom || s.month || s.year) return null;
      explicit = s.date;
    } else if (s.dom || s.month || s.year) {
      if (!s.dom) return null;
      if (s.year && !s.month) return null;
      explicit = { d: s.dom.d, m: s.month ? s.month.m : null, y: s.year ? s.year.y : null };
    }

    var sources = (s.rday ? 1 : 0) + (s.wd ? 1 : 0) + (explicit ? 1 : 0) +
      (s.week ? 1 : 0) + (s.weekend ? 1 : 0) + (s.rel ? 1 : 0);
    if (s.wd && explicit) sources--;
    if (sources > 1) return null;

    if (s.next || s.this) {
      if (!(s.wd || s.week || s.weekend)) {
        if (s.next && sources === 0) s.week = true; // "next" alone, "next 3pm"
        else return null;
      }
      if (s.wd && explicit) return null;
    }
    if (s.week && s.this) return null;
    if (s.time && s.time.needsDay && sources === 0 && !s.week) return null;

    var t = s.time || null;
    var today = midnight(now);
    var day = null;
    var defHour = 9;

    if (s.rel) {
      var n = s.rel.n;
      if (n > 1000) return null;
      if (s.rel.u === 'min' || s.rel.u === 'h') {
        if (t || sources > 1) return null;
        var ms = n * (s.rel.u === 'min' ? 60000 : 3600000);
        var dt = new Date(now.getTime() + ms);
        dt.setSeconds(0, 0);
        return [{ date: dt, allDay: false, rank: 0 }];
      }
      if (s.rel.u === 'd') day = addDays(today, n);
      else if (s.rel.u === 'w') day = addDays(today, 7 * n);
      else {
        day = new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
        if (day.getDate() !== today.getDate()) {
          day = new Date(today.getFullYear(), today.getMonth() + n + 1, 0); // clamp to month end
        }
      }
    } else if (s.rday) {
      day = addDays(today, s.rday.off);
    } else if (explicit) {
      day = resolveExplicit(explicit, today);
      if (!day) return null;
      if (s.wd && day.getDay() !== s.wd.wd) return null;
    } else if (s.wd) {
      day = resolveWeekday(s.wd.wd, s, today, now);
    } else if (s.weekend) {
      day = resolveWeekend(s, today);
      defHour = 10;
    } else if (s.week) {
      day = addDays(today, ((8 - today.getDay()) % 7) || 7);
    } else if (t) {
      var dd = opts && opts.defaultDate ? toDate(opts.defaultDate) : null;
      var base = dd && isValidDate(dd) ? midnight(dd)
        : atTime(today, t.h, t.m) > now ? today : addDays(today, 1);
      return [
        { date: atTime(base, t.h, t.m), allDay: false, rank: 0 },
        { date: atTime(addDays(base, 1), t.h, t.m), allDay: false, rank: 1 }
      ];
    } else {
      return null;
    }

    if (t) return [{ date: atTime(day, t.h, t.m), allDay: false, rank: 0 }];

    var out = [{ date: day, allDay: true, rank: 0 }];
    var second = atTime(day, defHour, 0);
    if (second > now) {
      out.push({ date: second, allDay: false, rank: 1 });
    } else if (dayDiff(day, now) === 0) {
      var later = laterToday(now);
      if (later) out.push({ date: later, allDay: false, rank: 1 });
    }
    return out;
  }

  // Next full hour + 1 hour, only if still today and before 22:00.
  function laterToday(now) {
    var later = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 2, 0, 0, 0);
    return dayDiff(later, now) === 0 && later.getHours() < 22 ? later : null;
  }

  // Cartesian product of token alternatives, capped.
  function combos(alts) {
    var out = [];
    (function walk(i, acc) {
      if (out.length >= MAX_COMBOS) return;
      if (i === alts.length) {
        out.push(acc.slice());
        return;
      }
      for (var j = 0; j < alts[i].length; j++) {
        acc.push(alts[i][j]);
        walk(i + 1, acc);
        acc.pop();
      }
    })(0, []);
    return out;
  }

  // -------------------------------------------------------------- suggest

  function defaults(now, opts) {
    var list = [];
    var today = midnight(now);
    var dd = opts && opts.defaultDate ? toDate(opts.defaultDate) : null;
    if (dd && isValidDate(dd)) {
      var day = midnight(dd);
      list.push(entry(day, true, now));
      list.push(entry(atTime(day, 9, 0), false, now));
    }
    var later = laterToday(now);
    if (later) list.push(named('Later today', later, now));
    list.push(named('Tomorrow', atTime(addDays(today, 1), 9, 0), now));
    var dow = today.getDay();
    var nextMon = addDays(today, ((8 - dow) % 7) || 7);
    if (dow === 6 || dow === 0) list.push(named('Next Monday', atTime(nextMon, 9, 0), now));
    else list.push(named('This weekend', atTime(addDays(today, 6 - dow), 10, 0), now));
    list.push(named('Next week', atTime(nextMon, 9, 0), now));
    var out = dedupe(list).slice(0, MAX_RESULTS - 1);
    out.push({ label: NO_DATE.label, sub: NO_DATE.sub, iso: NO_DATE.iso, allDay: NO_DATE.allDay });
    return out;
  }

  function suggest(query, now, opts) {
    try {
      var n = nowOr(now);
      var o = opts && typeof opts === 'object' ? opts : {};
      var q = query === null || query === undefined ? '' : String(query);
      if (!q.trim()) return defaults(n, o);
      var toks = tokenize(q);
      if (!toks.length) return [];

      var alts = parseTokens(toks);
      if (!alts) return [];

      var primary = [];
      var secondary = [];
      combos(alts).forEach(function (c) {
        var r = resolve(c, n, o);
        if (!r) return;
        r.forEach(function (x) {
          if (!isValidDate(x.date)) return;
          (x.rank === 0 ? primary : secondary).push(entry(x.date, x.allDay, n));
        });
      });
      return dedupe(primary.concat(secondary)).slice(0, MAX_RESULTS);
    } catch (e) {
      return [];
    }
  }

  return { suggest: suggest, format: format, formatRange: formatRange, startOfWeek: startOfWeek };
});
