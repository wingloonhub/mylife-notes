// ============================================================
//  My Schedule — occurrence math, for serverless use
// ============================================================
//  The same rules the app uses to decide whether a recurring card happens on
//  a given day: repeatSel daily|weekly|monthly|yearly|custom (custom = every
//  N of customUnit), weekdays[] for weekly, startDate as the anchor that
//  drives the monthly day, the yearly date and the interval counting, and
//  repeatMode forever|until|count.
//
//  Lifted from api/send-reminders.js, which keeps its own copy: that file
//  runs on a cron and sends notifications, and is not worth disturbing to
//  save a duplicate. If the two ever need to change together, this is the
//  one to move send-reminders onto.
//
//  Everything here works in whole local days, as 'YYYY-MM-DD' strings and as
//  UTC-ms at local midnight. No timezone enters into "is it on this date".
// ============================================================

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dayMs(dateStr) {
  if (!DATE.test(dateStr || '')) return null;
  const y = +dateStr.slice(0, 4), m = +dateStr.slice(5, 7), d = +dateStr.slice(8, 10);
  const ms = Date.UTC(y, m - 1, d);
  // '2026-13-45' is the right shape and not a date. Date.UTC would roll it
  // forward to the following February and answer with a straight face.
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() + 1 !== m || back.getUTCDate() !== d) return null;
  return ms;
}
function dayStr(ms) { return new Date(ms).toISOString().slice(0, 10); }

function freqOf(d) {
  if (d.repeatSel === 'custom') {
    return { days: 'daily', weeks: 'weekly', months: 'monthly', years: 'yearly' }[d.customUnit] || 'weekly';
  }
  return d.repeatSel || d.freq || 'weekly';
}

/* Breaks: stretches when a recurring card simply isn't happening — a school
   holiday, a gym shut for a month. Must match the app, or a card it shows as
   paused would still turn up on a trip day. */
function onBreak(d, dateStr) {
  return (Array.isArray(d.breaks) ? d.breaks : [])
    .some((b) => b && b.from && b.to && b.to >= b.from && dateStr >= b.from && dateStr <= b.to);
}

/* Does the series fall on this local calendar date? Ignores the until/count
   caps, which occurrencesBetween applies as it counts. */
function occursOn(d, ms) {
  const anchor = dayMs(d.startDate);
  if (anchor != null && ms < anchor) return false;
  if (onBreak(d, dayStr(ms))) return false;
  const iv = Math.max(1, parseInt(d.interval, 10) || 1);
  const freq = freqOf(d);
  const dt = new Date(ms);

  if (freq === 'daily') return anchor == null ? true : Math.round((ms - anchor) / 86400000) % iv === 0;

  if (freq === 'weekly') {
    const wds = (Array.isArray(d.weekdays) && d.weekdays.length) ? d.weekdays.map(Number)
      : (d.weekday != null && d.weekday !== '' ? [Number(d.weekday)]
        : (anchor != null ? [new Date(anchor).getUTCDay()] : []));
    if (!wds.includes(dt.getUTCDay())) return false;
    if (anchor == null || iv === 1) return true;
    const monday = (x) => x - ((new Date(x).getUTCDay() + 6) % 7) * 86400000;
    return Math.round((monday(ms) - monday(anchor)) / 604800000) % iv === 0;
  }

  if (freq === 'monthly') {
    const a = anchor != null ? new Date(anchor) : null;
    const want = a ? a.getUTCDate() : Math.max(1, Math.min(31, parseInt(d.monthDay, 10) || 1));
    const dim = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    if (dt.getUTCDate() !== Math.min(want, dim)) return false;
    if (a == null || iv === 1) return true;
    return ((dt.getUTCFullYear() - a.getUTCFullYear()) * 12 + (dt.getUTCMonth() - a.getUTCMonth())) % iv === 0;
  }

  if (freq === 'yearly') {
    let am, ad, ay = null;
    if (anchor != null) { const a = new Date(anchor); am = a.getUTCMonth(); ad = a.getUTCDate(); ay = a.getUTCFullYear(); }
    else if (d.yearDate) { am = +d.yearDate.slice(5, 7) - 1; ad = +d.yearDate.slice(8, 10); }
    else return false;
    const dim = new Date(Date.UTC(dt.getUTCFullYear(), am + 1, 0)).getUTCDate();
    if (dt.getUTCMonth() !== am || dt.getUTCDate() !== Math.min(ad, dim)) return false;
    return ay == null ? true : (dt.getUTCFullYear() - ay) % iv === 0;
  }

  return false;
}

/**
 * Every date in [from, to] that this card falls on, as 'YYYY-MM-DD'.
 *
 * A one-off card is its own dates: a single day, or every day from startDate
 * to endDate, which is how a trip card covers the whole week it spans.
 *
 * A recurring card is counted from its anchor, because "the 10th time" and
 * "until the 3rd of March" can only be known by counting from the start —
 * so the scan begins at startDate and not at `from`, and is bounded.
 */
function occurrencesBetween(d, from, to) {
  const lo = dayMs(from);
  const hi = dayMs(to);
  if (lo == null || hi == null || hi < lo) return [];

  if (d.schedType !== 'recur') {
    const start = dayMs(d.startDate) ?? dayMs(String(d.when || '').slice(0, 10));
    if (start == null) return [];
    const end = dayMs(d.endDate) ?? start;
    const out = [];
    for (let ms = Math.max(start, lo); ms <= Math.min(end < start ? start : end, hi); ms += 86400000) {
      out.push(dayStr(ms));
    }
    return out;
  }

  const cap = (d.repeatMode === 'count') ? Math.max(1, parseInt(d.count, 10) || 1) : null;
  let cur = dayMs(d.startDate);
  if (cur == null) cur = lo;
  // Without a count to reach there is nothing to learn from the years before
  // the window, so the scan starts where the window does.
  if (!cap && cur < lo) cur = lo;

  // A count-capped series has to be walked from its anchor to know which
  // occurrence a day is, so a weekly card running since 2015 needs years of
  // days before it reaches the window. 40000 is a century of them, still
  // bounded, and cheap: the body is a few comparisons.
  const out = [];
  let seen = 0;
  for (let i = 0; i < 40000 && cur <= hi; i++, cur += 86400000) {
    if (!occursOn(d, cur)) continue;
    seen++;
    if (cap && seen > cap) break;
    const ds = dayStr(cur);
    if (d.repeatMode === 'until' && d.until && ds > d.until) break;
    if (cur >= lo) out.push(ds);
  }
  return out;
}

module.exports = { DATE, dayMs, dayStr, freqOf, onBreak, occursOn, occurrencesBetween };
