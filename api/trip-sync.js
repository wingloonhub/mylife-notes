// ============================================================
//  MyLife Hub — trip sync (Vercel serverless function)
// ============================================================
//  Lets another app of yours (MyTrip) put a trip straight onto My Schedule,
//  and keep it in step when the trip changes or goes away.
//
//  It works the same way api/send-reminders.js does: it signs in as you with
//  Firebase Auth REST (no service-account key) using the credentials already
//  in MLN_USERS, then reads and writes only that account's own items.
//
//  Nothing here is open: every call must carry the pairing key you created in
//  MyLife Hub → Settings → Connected apps. The key is stored in your own data,
//  so clearing it there cuts every connected app off immediately — no redeploy.
//
//  POST /api/trip-sync
//    { email, key, action: "test" | "upsert" | "delete", trip: { id, ... } }
//
//  trip (upsert): { id, name, location?, country?, startDate, endDate?,
//                   checkInTime?, checkOutTime?, notes? }
//
//  Vercel environment variables (all already set for send-reminders):
//    MLN_USERS   (required) JSON: [{"email":"you@x.com","password":"..."}]
//    FB_API_KEY  (optional) Firebase web apiKey (defaults to the public one)
//    FB_PROJECT  (optional) Firebase project id (default "mylife-notes")
// ============================================================

const { verifiedEmail } = require('./_auth.js');

const DEFAULT_API_KEY = 'AIzaSyAPWqJaH3hexwmO0PjtzUf17I-FpyLDO-A';
const DEFAULT_PROJECT = 'mylife-notes';
const CONNECT_ID = '_connect';          // where the pairing key lives
const PREFIX = 'mytrip_';               // one card per trip, named after it

/* ---- Firestore REST value <-> JS (same shapes as send-reminders.js) ---- */
function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'object') { const fields = {}; for (const k in v) fields[k] = toFs(v[k]); return { mapValue: { fields } }; }
  return { stringValue: String(v) };
}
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
const docUrl = (project, uid, id) =>
  `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}`;

async function getItem(project, uid, idToken, id) {
  const r = await fetch(docUrl(project, uid, id), { headers: { Authorization: 'Bearer ' + idToken } });
  if (!r.ok) return null;                              // 404 = never created
  const j = await r.json();
  const o = {};
  for (const k in (j.fields || {})) o[k] = fromFs(j.fields[k]);
  return o;
}
async function putItem(project, uid, idToken, id, cat, data) {
  const url = docUrl(project, uid, id) + '?updateMask.fieldPaths=cat&updateMask.fieldPaths=data&updateMask.fieldPaths=updatedAt';
  const r = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ fields: { cat: toFs(cat), data: toFs(data), updatedAt: toFs(Date.now()) } })
  });
  if (!r.ok) throw new Error('write failed: HTTP ' + r.status);
}
async function deleteItem(project, uid, idToken, id) {
  await fetch(docUrl(project, uid, id), { method: 'DELETE', headers: { Authorization: 'Bearer ' + idToken } });
}

/* ---- a MyTrip trip, as a My Schedule trip card ----
   Trip facts (name, where, dates) come from MyTrip and are refreshed on every
   sync. Anything you set on the card yourself — reminder timings, 🔕, your own
   notes — is read back first and kept, so syncing never undoes your edits. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
function tripToCard(trip, prev) {
  const d = Object.assign({
    // first sync only: sensible reminders you can change afterwards
    remWhen: 'both',
    startReminder: true, startRemindVal: 1, startRemindUnit: 'days', startRemindMin: 1440,
    endReminder: true, endRemindVal: 2, endRemindUnit: 'hours', endRemindMin: 120
  }, prev || {});
  const start = DATE.test(trip.startDate || '') ? trip.startDate : '';
  const end = DATE.test(trip.endDate || '') ? trip.endDate : start;
  d.cardType = 'trip';
  d.schedType = 'once';
  d.title = String(trip.name || 'Trip').slice(0, 120);
  d.location = String(trip.location || trip.country || '').slice(0, 160);
  d.startDate = start;
  d.endDate = end;
  d.time = TIME.test(trip.checkInTime || '') ? trip.checkInTime : (d.time || '15:00');
  d.end = TIME.test(trip.checkOutTime || '') ? trip.checkOutTime : (d.end || '12:00');
  d.when = start ? start + 'T' + d.time : '';
  if (trip.notes != null) d.notes = String(trip.notes).slice(0, 2000);
  d._fromMyTrip = String(trip.id);     // marks the card as MyTrip's to keep in step
  return d;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.status(405).json({ error: 'POST only' }); return; }
  const apiKey = process.env.FB_API_KEY || DEFAULT_API_KEY;
  const project = process.env.FB_PROJECT || DEFAULT_PROJECT;

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  let email = String(body.email || '').trim().toLowerCase();
  const key = String(body.key || '').trim();
  const token = String(body.idToken || '').trim();
  const action = String(body.action || 'upsert');
  const trip = body.trip || {};

  // Two ways in: a signed-in MyTrip, which proves who it is, or the pairing
  // key, which is still taken. See api/_auth.js for why an email alone is
  // not one of them.
  let proved = false;
  if (token) {
    try { email = await verifiedEmail(token); proved = true; }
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
  if (!['test', 'upsert', 'delete'].includes(action)) { res.status(400).json({ error: 'unknown action' }); return; }
  if (action !== 'test' && !trip.id) { res.status(400).json({ error: 'trip.id is required' }); return; }

  let users;
  try { users = JSON.parse(process.env.MLN_USERS || '[]'); } catch (e) { users = []; }
  const who = users.find(u => String(u.email || '').trim().toLowerCase() === email);
  if (!who) { res.status(403).json({ error: 'That email is not set up for syncing on this site.' }); return; }

  try {
    const { idToken, uid } = await signIn(who.email, who.password, apiKey);

    // How it is allowed in, as it stands in your own data right now
    const conn = await getItem(project, uid, idToken, CONNECT_ID);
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

    if (action === 'test') { res.status(200).json({ ok: true, connectedTo: email }); return; }

    const id = PREFIX + String(trip.id).replace(/[^A-Za-z0-9_-]/g, '');
    if (action === 'delete') {
      await deleteItem(project, uid, idToken, id);
      res.status(200).json({ ok: true, removed: id });
      return;
    }
    const existing = await getItem(project, uid, idToken, id);
    const prev = (existing && existing.cat === 'mysched') ? (existing.data || {}) : null;
    await putItem(project, uid, idToken, id, 'mysched', tripToCard(trip, prev));
    res.status(200).json({ ok: true, id, created: !prev });
  } catch (e) {
    res.status(502).json({ error: String((e && e.message) || e) });
  }
};
