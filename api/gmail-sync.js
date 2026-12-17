// MyLife Hub — Gmail → cards (category: office)
//
//  Ping URL:  https://<your-site>/api/gmail-sync?key=YOUR_CRON_SECRET
//  Add it to the same scheduler that pings send-reminders.
//
//  Environment (Vercel → Settings → Environment Variables):
//    CRON_SECRET          (required) same one send-reminders uses
//    MLN_USERS            (required) already set — the first entry owns the mailbox
//                                    unless GMAIL_OWNER names another by email
//    GOOGLE_CLIENT_ID     (required) from the Google Cloud OAuth client
//    GOOGLE_CLIENT_SECRET (required)   "
//    GMAIL_REFRESH_TOKEN  (required) obtained once, by hand — see README-gmail.md
//    GMAIL_QUERY          (optional) Gmail search that decides what becomes a card.
//                                    Default: 'label:office newer_than:7d'
//    GMAIL_KEEP           (optional) how many cards to keep. Default 10.
//
//  Why a refresh token and not a password: Gmail has no password login for apps.
//  Note the OAuth app must be "In Production", NOT "Testing" — a testing app's
//  refresh token dies after 7 days and the sync silently stops.

const DEFAULT_API_KEY = process.env.FB_API_KEY || '';
const DEFAULT_PROJECT = process.env.FB_PROJECT || '';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

/* ---- Firestore value encoding (same shapes send-reminders uses) ---- */
function toFs(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (typeof v === 'object') { const f = {}; for (const k in v) f[k] = toFs(v[k]); return { mapValue: { fields: f } }; }
  return { stringValue: String(v) };
}
function fromFs(val) {
  if (!val) return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return parseInt(val.integerValue, 10);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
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
async function listItems(project, uid, idToken) {
  const out = [];
  let pageToken = '';
  do {
    let url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items?pageSize=300`;
    if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + idToken } });
    const j = await r.json();
    (j.documents || []).forEach(d => {
      const id = d.name.split('/').pop();
      const f = d.fields || {};
      out.push({ id, cat: fromFs(f.cat), data: fromFs(f.data) || {} });
    });
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}
async function putItem(project, uid, idToken, id, cat, data) {
  const masks = 'updateMask.fieldPaths=cat&updateMask.fieldPaths=data&updateMask.fieldPaths=updatedAt';
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}?${masks}`;
  const r = await fetch(url, {
    method: 'PATCH', headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { cat: toFs(cat), data: toFs(data), updatedAt: toFs(Date.now()) } })
  });
  if (!r.ok) throw new Error('write failed: HTTP ' + r.status);
}
async function deleteItem(project, uid, idToken, id) {
  await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}`,
    { method: 'DELETE', headers: { Authorization: 'Bearer ' + idToken } });
}
async function tg(token, chatId, text) {
  const r = await fetch('https://api.telegram.org/bot' + String(token).trim() + '/sendMessage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId).trim(), text })
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error('Telegram rejected the message: ' + (j.description || ('HTTP ' + r.status)));
  return j;
}

/* ---- Gmail ---- */
/* Access tokens last an hour, so every run starts by refreshing. The refresh
   token itself is long-lived ONLY while the OAuth app is "In Production". */
async function accessToken() {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: process.env.GMAIL_REFRESH_TOKEN || '',
      grant_type: 'refresh_token'
    }).toString()
  });
  const j = await r.json();
  if (!j.access_token) {
    // invalid_grant almost always means the app is still in Testing (7-day tokens),
    // the password changed, or consent was withdrawn.
    throw new Error('Google refused the refresh token: ' + (j.error_description || j.error || ('HTTP ' + r.status)));
  }
  return j.access_token;
}
function header(msg, name) {
  const hs = (msg.payload && msg.payload.headers) || [];
  const want = name.toLowerCase();
  for (const h of hs) if (String(h.name || '').toLowerCase() === want) return h.value || '';
  return '';
}
/* "Jane Smith <jane@x.com>" → { name: 'Jane Smith', email: 'jane@x.com' } */
function parseFrom(raw) {
  const s = String(raw || '').trim();
  const lt = s.lastIndexOf('<'), gt = s.lastIndexOf('>');
  if (lt >= 0 && gt > lt) {
    let name = s.slice(0, lt).trim();
    if (name.length > 1 && name.charAt(0) === '"' && name.charAt(name.length - 1) === '"') name = name.slice(1, -1);
    const email = s.slice(lt + 1, gt).trim();
    return { name: name || email, email };
  }
  return { name: s, email: s };
}
async function gmailJson(url, token) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Gmail: ' + ((j.error && j.error.message) || ('HTTP ' + r.status)));
  return j;
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const secret = process.env.CRON_SECRET;
  const key = (req.query && req.query.key) || '';
  if (secret && key !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }

  const apiKey = process.env.FB_API_KEY || DEFAULT_API_KEY;
  const project = process.env.FB_PROJECT || DEFAULT_PROJECT;
  const query = process.env.GMAIL_QUERY || 'label:office newer_than:7d';
  const keep = Math.max(1, Math.min(50, parseInt(process.env.GMAIL_KEEP || '10', 10) || 10));
  const dry = (req.query && req.query.dry) === '1';

  let users = [];
  try { users = JSON.parse(process.env.MLN_USERS || '[]'); }
  catch (e) { res.status(500).json({ error: 'MLN_USERS is not valid JSON' }); return; }
  const owner = (process.env.GMAIL_OWNER || '').trim().toLowerCase();
  const u = owner ? users.find(x => String(x.email || '').toLowerCase() === owner) : users[0];
  if (!u) { res.status(500).json({ error: 'no user in MLN_USERS' + (owner ? ' matching GMAIL_OWNER' : '') }); return; }

  try {
    const token = await accessToken();

    // 1. Which messages qualify. Ask for a few more than we keep so the newest
    //    always wins even when several land between two runs.
    const list = await gmailJson(GMAIL + '/messages?maxResults=' + (keep + 5) + '&q=' + encodeURIComponent(query), token);
    const ids = (list.messages || []).map(m => m.id);

    const { idToken, uid } = await signIn(u.email, u.password, apiKey);
    const all = await listItems(project, uid, idToken);
    const existing = all.filter(i => i.cat === 'office');
    const have = new Set(existing.map(i => i.id));
    // First run: fill the category without firing a message for each old mail.
    const firstRun = existing.length === 0;

    // 2. Fetch only what is new. format=metadata means headers and the snippet
    //    come back, never the body — the message itself stays in Gmail.
    const made = [];
    for (const gid of ids) {
      const id = 'gm_' + gid;
      if (have.has(id)) continue;
      const m = await gmailJson(GMAIL + '/messages/' + gid +
        '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date', token);
      const from = parseFrom(header(m, 'From'));
      const ms = parseInt(m.internalDate || '0', 10) || Date.now();
      const data = {
        subject: header(m, 'Subject') || '(no subject)',
        fromName: from.name, fromEmail: from.email,
        snippet: m.snippet || '',
        at: ms,
        gmailId: gid, threadId: m.threadId || gid,
        link: 'https://mail.google.com/mail/u/0/#all/' + (m.threadId || gid)
      };
      if (!dry) await putItem(project, uid, idToken, id, 'office', data);
      made.push({ id, ...data });
    }

    // 3. Keep the newest `keep`; the rest go. Cards are only ever a window on
    //    the mailbox, so deleting one here never deletes the email.
    const union = existing.map(i => ({ id: i.id, at: (i.data && i.data.at) || 0 }))
      .concat(made.map(c => ({ id: c.id, at: c.at })));
    union.sort((a, b) => b.at - a.at);
    const dropped = union.slice(keep);
    if (!dry) for (const d of dropped) await deleteItem(project, uid, idToken, d.id);

    // 4. Tell Telegram about what arrived, oldest first so the newest reads last.
    const settings = (all.find(i => i.cat === '_settings') || {}).data || {};
    const tgToken = settings.telegramToken, chat = settings.telegramChatId;
    let sent = 0;
    const kept = new Set(union.slice(0, keep).map(x => x.id));
    const toTell = made.filter(c => kept.has(c.id)).sort((a, b) => a.at - b.at);
    if (tgToken && chat && !firstRun && !dry) {
      for (const c of toTell) {
        try {
          await tg(tgToken, chat, '📧 ' + c.fromName + '\n' + c.subject +
            (c.snippet ? '\n\n' + c.snippet.slice(0, 300) : ''));
          sent++;
        } catch (e) { /* one bad message must not stop the sync */ }
      }
    }

    res.status(200).json({
      ok: true, query, keep, dry,
      matched: ids.length, created: made.length, deleted: dropped.length,
      telegramSent: sent,
      note: firstRun ? 'first run — cards imported without notifying' : undefined
    });
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
};
