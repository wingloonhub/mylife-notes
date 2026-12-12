// ============================================================
//  MyLife Hub — schedule pull (Vercel serverless function)
// ============================================================
//  The other direction from api/trip-sync.js. That one lets MyTrip put a
//  trip onto My Schedule; this one lets MyTrip ask what ELSE is on those
//  days, so a trip booked over something you already had on says so.
//
//  Same door, same lock: the pairing key you created in MyLife Hub →
//  Settings → Connected apps. Clearing it there cuts every connected app
//  off immediately, this one included.
//
//  It only ever reads, and only the days asked for.
//
//  POST /api/schedule-pull
//    { email, key, from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }
//  →  { ok: true, items: [ { id, date, time, end, title, location, notes,
//                            kind, recurring, allDay } ] }
//
//  Cards MyTrip itself put there are left out — they carry _fromMyTrip, and
//  handing a trip back to the app that sent it is just an echo.
//
//  Vercel environment variables (the same ones send-reminders already uses):
//    MLN_USERS   (required) JSON: [{"email":"you@x.com","password":"..."}]
//    FB_API_KEY  (optional) Firebase web apiKey
//    FB_PROJECT  (optional) Firebase project id (default "mylife-notes")
// ============================================================

const { DATE, occurrencesBetween } = require('./_mysched.js');
const { verifiedEmail } = require('./_auth.js');

const DEFAULT_API_KEY = 'AIzaSyAPWqJaH3hexwmO0PjtzUf17I-FpyLDO-A';
const DEFAULT_PROJECT = 'mylife-notes';
const CONNECT_ID = '_connect';

// The notebooks that put something on a date. My Schedule is the one you see;
// Events and Appointments are its older shelves, still holding things.
const CATS = ['mysched', 'events', 'appointments'];
const KIND = { mysched: 'Schedule', events: 'Event', appointments: 'Appointment' };

// Nothing is read beyond this; a window wider than a long holiday is a sign
// something is wrong rather than a reason to read a decade of someone's life.
const MAX_DAYS = 400;
const MAX_ITEMS = 1000;

/* ---- Firestore REST value -> JS (same shapes as trip-sync.js) ---- */
function fromFs(val) {
  if (!val) return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return parseInt(val.integerValue, 10);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map(fromFs);
  if ('mapValue' in val) { const o = {}; const f = val.mapValue.fields || {}; for (const k in f) o[k] = fromFs(f[k]); return o; }
  return null;
}

async function signIn(email, password, apiKey) {
  const r = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + apiKey, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const j = await r.json();
  if (!j.idToken) throw new Error('login failed: ' + ((j.error && j.error.message) || 'unknown'));
  return { idToken: j.idToken, uid: j.localId };
}

async function getItem(project, uid, idToken, id) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}`;
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + idToken } });
  if (!r.ok) return null;
  const j = await r.json();
  const o = {};
  for (const k in (j.fields || {})) o[k] = fromFs(j.fields[k]);
  return o;
}

/* Every dated card, by notebook. One query rather than a read of the lot:
   the recipes and the passwords are no business of a trip. */
async function datedItems(project, uid, idToken) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}:runQuery`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'items' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'cat' },
            op: 'IN',
            value: { arrayValue: { values: CATS.map((c) => ({ stringValue: c })) } }
          }
        },
        limit: MAX_ITEMS
      }
    })
  });
  if (!r.ok) throw new Error('read failed: HTTP ' + r.status);
  const rows = await r.json();
  const out = [];
  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (!row || !row.document) continue;
    const f = row.document.fields || {};
    const o = {};
    for (const k in f) o[k] = fromFs(f[k]);
    o._id = String(row.document.name || '').split('/').pop();
    out.push(o);
  }
  return out;
}

const TIME = /^\d{2}:\d{2}$/;
const clean = (v, max) => String(v == null ? '' : v).slice(0, max);

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const apiKey = process.env.FB_API_KEY || DEFAULT_API_KEY;
  const project = process.env.FB_PROJECT || DEFAULT_PROJECT;

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  let email = String(body.email || '').trim().toLowerCase();
  const key = String(body.key || '').trim();
  const idToken = String(body.idToken || '').trim();
  const from = String(body.from || '').trim();
  const to = String(body.to || '').trim();

  // Two ways in. A signed-in MyTrip proves who it is, and needs nothing
  // pasted; a pairing key is still taken, for anything that cannot sign in
  // and for the days when one app is deployed and the other is not.
  let proved = false;
  if (idToken) {
    try { email = await verifiedEmail(idToken); proved = true; }
    catch (e) {
      // A sign-in that cannot be checked is only a refusal when it was the
      // only thing offered. With a key as well, fall back to it rather than
      // break a connection that was working — which is exactly what happens
      // on the day this is deployed and MYTRIP_API_KEY is not set yet.
      if (!key) { res.status(403).json({ error: String((e && e.message) || e) }); return; }
      email = String(body.email || '').trim().toLowerCase();
    }
  }
  if (!email) { res.status(400).json({ error: 'email is required' }); return; }
  if (!proved && !key) { res.status(400).json({ error: 'Sign in to MyTrip, or paste a pairing key.' }); return; }
  if (!DATE.test(from) || !DATE.test(to)) { res.status(400).json({ error: 'from and to must be YYYY-MM-DD' }); return; }
  if (to < from) { res.status(400).json({ error: 'to is before from' }); return; }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  if (days > MAX_DAYS) { res.status(400).json({ error: `That is ${days} days. Ask for ${MAX_DAYS} or fewer.` }); return; }

  let users;
  try { users = JSON.parse(process.env.MLN_USERS || '[]'); } catch (e) { users = []; }
  const who = users.find((u) => String(u.email || '').trim().toLowerCase() === email);
  if (!who) { res.status(403).json({ error: 'That email is not set up for syncing on this site.' }); return; }

  try {
    const { idToken: idToken2, uid } = await signIn(who.email, who.password, apiKey);

    const conn = await getItem(project, uid, idToken2, CONNECT_ID);
    const cdata = (conn && conn.data) || {};
    // The switch is checked before either door, because the screen it lives
    // on says "MyTrip cannot sync or read, however it signs in" — and a key
    // left in place from months ago is one of the ways it signs in.
    if (cdata.allowMyTrip === false) {
      res.status(403).json({ error: 'MyTrip is switched off in MyLife Hub → Settings → Connected apps.' });
      return;
    }
    if (!proved) {
      const stored = cdata.key || '';
      if (!stored || stored !== key) {
        res.status(403).json({ error: 'That pairing key does not match. Create a new one in MyLife Hub → Settings → Connected apps.' });
        return;
      }
    }

    const rows = await datedItems(project, uid, idToken2);
    const items = [];
    for (const row of rows) {
      const d = row.data || {};
      // MyTrip's own trip cards. Handing one back would be an echo.
      if (d._fromMyTrip) continue;
      if (d.done === true) continue;

      for (const date of occurrencesBetween(d, from, to)) {
        items.push({
          id: row._id + '@' + date,
          date,
          time: TIME.test(d.time || '') ? d.time : '',
          end: TIME.test(d.end || '') ? d.end : '',
          title: clean(d.title || d.name || 'Untitled', 120),
          location: clean(d.location || '', 160),
          notes: clean(d.notes || '', 500),
          kind: KIND[row.cat] || 'Schedule',
          recurring: d.schedType === 'recur',
          allDay: !TIME.test(d.time || '')
        });
      }
    }

    items.sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
    res.status(200).json({ ok: true, from, to, items });
  } catch (e) {
    res.status(502).json({ error: String((e && e.message) || e) });
  }
};
