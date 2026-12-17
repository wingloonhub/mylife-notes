// ============================================================
//  MyLife Hub — reminder sender (Vercel serverless function)
// ============================================================
//  Runs on a timer (pinged every ~15 min). For each configured user it logs in
//  as that user (Firebase Auth REST — no service-account key needed), reads ONLY
//  that user's events/to-dos + Telegram settings, and sends due reminders to their
//  Telegram. Each user's data stays private (each login only unlocks its own data).
//
//  Ping URL:  https://<your-site>/api/send-reminders?key=YOUR_CRON_SECRET
//
//  Vercel environment variables:
//    MLN_USERS    (required) JSON: [{"email":"you@x.com","password":"..."},{"email":"wife@x.com","password":"..."}]
//    CRON_SECRET  (required) any random string; must match ?key= in the ping URL
//    FB_API_KEY   (optional) Firebase web apiKey  (defaults to the project's public key below)
//    FB_PROJECT   (optional) Firebase project id  (default "mylife-notes")
//    TZ_OFFSET_MIN(optional) minutes east of UTC for local time (default 480 = Malaysia)
// ============================================================

const DEFAULT_API_KEY = 'AIzaSyAPWqJaH3hexwmO0PjtzUf17I-FpyLDO-A';
const DEFAULT_PROJECT = 'mylife-notes';

/* ---- Firestore REST value <-> JS ---- */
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
async function listItems(project, uid, idToken) {
  const out = [];
  let pageToken = '';
  do {
    let url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items?pageSize=300`;
    if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + idToken } });
    const j = await r.json();
    (j.documents || []).forEach(d => {
      const o = { id: d.name.split('/').pop() };
      for (const k in (d.fields || {})) o[k] = fromFs(d.fields[k]);
      out.push(o);
    });
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}
async function patchData(project, uid, idToken, id, data) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}?updateMask.fieldPaths=data`;
  await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ fields: { data: toFs(data) } })
  });
}
async function putItem(project, uid, idToken, id, cat, data) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}?updateMask.fieldPaths=cat&updateMask.fieldPaths=data`;
  await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ fields: { cat: toFs(cat), data: toFs(data) } })
  });
}
async function deleteItem(project, uid, idToken, id) {
  await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}/items/${id}`,
    { method: 'DELETE', headers: { Authorization: 'Bearer ' + idToken } });
}
/* ---- shared collection (live-shared items: schedules, activities, etc.) ---- */
async function listShared(project, idToken, email) {
  const url = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents:runQuery`;
  const body = { structuredQuery: { from: [{ collectionId: 'shared' }], where: { fieldFilter: { field: { fieldPath: 'participants' }, op: 'ARRAY_CONTAINS', value: { stringValue: email } } } } };
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => []);
  const out = [];
  (Array.isArray(j) ? j : []).forEach(row => {
    if (!row.document) return;
    const o = { id: row.document.name.split('/').pop(), _shared: true };
    for (const k in (row.document.fields || {})) o[k] = fromFs(row.document.fields[k]);
    out.push(o);
  });
  return out;
}
async function putShared(project, idToken, id, fields) {
  const masks = Object.keys(fields).map(k => 'updateMask.fieldPaths=' + k).join('&');
  const fsFields = {}; for (const k in fields) fsFields[k] = toFs(fields[k]);
  await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/shared/${id}?${masks}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken }, body: JSON.stringify({ fields: fsFields })
  });
}
async function deleteShared(project, idToken, id) {
  await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/shared/${id}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + idToken } });
}

/* materialise the next 7 days of activities from the schedule definitions (idempotent). A shared schedule makes a SHARED activity. */
async function ensureActivities(project, uid, email, idToken, items, now, offMin) {
  const today = dateStrInTz(now, offMin);
  let acts = items.filter(i => i.cat === 'activity');
  const have = new Set(acts.map(a => a.id));
  const valid = new Set();
  const jobs = [];
  const schedules = items.filter(i => i.cat === 'schedule');
  for (let off = 0; off < 7; off++) {
    const dayMs = now + off * 86400000;
    const dateStr = dateStrInTz(dayMs, offMin);
    const dow = new Date(dayMs + offMin * 60000).getUTCDay();
    for (const sc of schedules) {
      const d = sc.data || {};
      (d.slots || []).forEach((slot, idx) => {
        if (Number(slot.day) !== dow) return;
        if (d.repeatMode === 'until' && d.until && dateStr > d.until) return;
        const id = sc.id + '__' + dateStr + '__' + idx;
        valid.add(id);
        if (have.has(id)) return;
        have.add(id);
        const data = { scheduleId: sc.id, title: d.title || 'Activity', location: d.location || '', lat: d.lat, lng: d.lng, date: dateStr, start: slot.start || '', end: slot.end || '', startReminder: d.startReminder !== false, startRemindMin: (parseInt(d.startRemindMin, 10) > 0 ? parseInt(d.startRemindMin, 10) : 60), startReminder2: !!d.startReminder2, startRemind2Min: (parseInt(d.startRemind2Min, 10) > 0 ? parseInt(d.startRemind2Min, 10) : 15), endReminder: !!d.endReminder, endRemindMin: (parseInt(d.endRemindMin, 10) > 0 ? parseInt(d.endRemindMin, 10) : 20), cancelled: false };
        jobs.push(putItem(project, uid, idToken, id, 'activity', data));
        acts.push({ id, cat: 'activity', data });
      });
    }
  }
  // keep only activities that still belong: drop past days AND future days now orphaned
  // (schedule expired, schedule deleted, or that time slot removed).
  const survivors = [];
  for (const a of acts) {
    const date = (a.data && a.data.date) || '';
    if (date < today || !valid.has(a.id)) jobs.push(a._shared ? deleteShared(project, idToken, a.id) : deleteItem(project, uid, idToken, a.id));
    else survivors.push(a);
  }
  await Promise.all(jobs);
  return survivors;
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

/* ---- Premier League (+ Champions League) live-score push ---- */
async function fetchComp(key, comp) {
  const r = await fetch('https://api.football-data.org/v4/competitions/' + comp + '/matches', { headers: { 'X-Auth-Token': key } });
  const j = await r.json();
  if (!r.ok) throw new Error((j && j.message) || ('HTTP ' + r.status));
  return j.matches || [];
}
async function fetchWcMatches(key) {
  const pl = await fetchComp(key, 'PL');
  let cl = []; try { cl = await fetchComp(key, 'CL'); } catch (e) {} // CL is a bonus — never fail the tick over it
  return { pl, cl };
}
function wcStage(stage, group) {
  if (stage === 'GROUP_STAGE') return group ? group.replace('GROUP_', 'Group ') : 'Group stage';
  return ({ REGULAR_SEASON: 'Premier League', LAST_32: 'Round of 32', LAST_16: 'Round of 16', QUARTER_FINALS: 'Quarter-final',
    SEMI_FINALS: 'Semi-final', THIRD_PLACE: 'Third place', FINAL: 'Final' }[stage]
    || (stage ? stage.replace(/_/g, ' ') : ''));
}
// compare matches against the user's stored snapshot; send goal/kick-off/full-time updates.
// returns the number of messages sent.
async function pushWorldCup(matches, stateItem, project, uid, idToken, token, chat) {
  const seen = (stateItem && stateItem.data && stateItem.data.m) || {};
  let changed = false, sent = 0;
  for (const m of matches) {
    const st = m.status;
    if (st !== 'IN_PLAY' && st !== 'PAUSED' && st !== 'LIVE' && st !== 'FINISHED') continue;
    const f = (m.score && m.score.fullTime) || {};
    const hs = f.home == null ? 0 : f.home, as = f.away == null ? 0 : f.away;
    const live = (st === 'IN_PLAY' || st === 'PAUSED' || st === 'LIVE'), fin = (st === 'FINISHED');
    const sig = (fin ? 'F' : 'L') + '|' + hs + '-' + as;
    const prev = seen[m.id];
    if (prev === sig) continue;
    const home = (m.homeTeam && m.homeTeam.name) || 'Home', away = (m.awayTeam && m.awayTeam.name) || 'Away';
    // label with the competition name; add the round for knockout stages ("Champions League · Semi-final")
    const stageTxt = wcStage(m.stage, m.group);
    const compName = (m.competition && m.competition.name) || '';
    const stage = compName
      ? (m.stage && m.stage !== 'REGULAR_SEASON' && m.stage !== 'LEAGUE_STAGE' ? compName + ' · ' + stageTxt : compName)
      : stageTxt;
    const line = `${home} ${hs}–${as} ${away}`;
    let msg = null;
    // Only message for matches we're actually tracking live. A finished match we never
    // saw live (e.g. it ended before tracking started, or on the very first run) is just
    // recorded silently — this prevents a blast of full-time messages for old results.
    if (fin) { if (prev && prev[0] === 'L') msg = `🏁 FULL-TIME — ${stage}\n${line}`; }
    else if (!prev) msg = `⚽ Kick-off — ${stage}\n${home} vs ${away}`;
    else { const prevScore = prev.slice(2); if (prevScore !== (hs + '-' + as)) msg = `⚽ GOAL — ${stage}\n${line}`; }
    if (msg) { try { await tg(token, chat, msg); sent++; } catch (e) {} }
    seen[m.id] = sig; changed = true;
  }
  if (changed) { try { await putItem(project, uid, idToken, '_wcstate', '_wcstate', { m: seen, updated: Date.now() }); } catch (e) {} }
  return sent;
}

/* ---- date helpers (interpret the app's naive local times in the user's tz) ---- */
function naiveToUTC(s, offMin) {
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - offMin * 60000;
}
function dateStrInTz(ms, offMin) {
  const d = new Date(ms + offMin * 60000), p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}
function dateMinusDays(dateStr, days) {
  const [Y, M, D] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(Y, M - 1, D)); d.setUTCDate(d.getUTCDate() - days);
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function fmtDateTime(ms, offMin) {
  const d = new Date(ms + offMin * 60000), p = n => String(n).padStart(2, '0');
  let h = d.getUTCHours(), ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12;
  return DAY[d.getUTCDay()] + ', ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + h + ':' + p(d.getUTCMinutes()) + ' ' + ap;
}
function fmtDateOnly(dateStr) {
  const [Y, M, D] = dateStr.split('-').map(Number);
  return D + ' ' + MON[M - 1] + ' ' + Y;
}
function fmtTime(ms, offMin) {
  const d = new Date(ms + offMin * 60000);
  let h = d.getUTCHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12;
  return h + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' ' + ap;
}
function fmtHM12(hm) {
  if (!hm) return '';
  const [h, m] = hm.split(':').map(Number);
  const ap = h < 12 ? 'AM' : 'PM';
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ' ' + ap;
}
// next future UTC ms for weekday dayIdx (0=Sun..6=Sat) at "HH:MM" in the user's local tz
function nextWeekdayOccurrenceUTC(dayIdx, startHM, offMin, now) {
  const [h, m] = startHM.split(':').map(Number);
  const localNow = new Date(now + offMin * 60000);
  const diff = (dayIdx - localNow.getUTCDay() + 7) % 7;
  let occUTC = Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate() + diff, h, m) - offMin * 60000;
  if (occUTC <= now) occUTC += 7 * 86400000;
  return occUTC;
}
function trafficFactor(now, offMin) {
  const d = new Date(now + offMin * 60000);
  const wd = d.getUTCDay() >= 1 && d.getUTCDay() <= 5;
  const h = d.getUTCHours() + d.getUTCMinutes() / 60;
  if (wd && h >= 7 && h < 9.5) return 1.6;
  if (wd && h >= 17 && h < 20) return 1.7;
  if (h >= 22 || h < 6) return 1.1;
  return 1.3;
}
async function travelLine(loc, destLat, destLng, now, offMin) {
  if (!loc || typeof loc.lat !== 'number' || typeof destLat !== 'number') return '';
  try {
    const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + loc.lon + ',' + loc.lat + ';' + destLng + ',' + destLat + '?overview=false').then(x => x.json());
    const route = r.routes && r.routes[0];
    if (route) {
      const km = (route.distance / 1000).toFixed(1);
      const mins = Math.max(1, Math.round(route.duration / 60 * trafficFactor(now, offMin)));
      return ` You're about ${km} km away — roughly ${mins} min to get there.`;
    }
  } catch (e) {}
  return '';
}
async function travelMins(loc, destLat, destLng, now, offMin) {
  if (!loc || typeof loc.lat !== 'number' || typeof destLat !== 'number') return null;
  try {
    const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + loc.lon + ',' + loc.lat + ';' + destLng + ',' + destLat + '?overview=false').then(x => x.json());
    const route = r.routes && r.routes[0];
    if (route) return Math.max(1, Math.round(route.duration / 60 * trafficFactor(now, offMin)));
  } catch (e) {}
  return null;
}

/* ---- Trip Planner reminders (warm, female-bot style; timed off departure / return flight) ---- */
const TRIP_DEP = [
  { id: 'dep_1w', off: 7 * 24 * 60 },
  { id: 'dep_3d', off: 3 * 24 * 60 },
  { id: 'dep_1d', off: 1 * 24 * 60 },
  { id: 'dep_10h', off: 10 * 60 },
  { id: 'dep_1h', off: 1 * 60 }
];
const TRIP_RET = [
  { id: 'ret_1d', off: 1 * 24 * 60 },
  { id: 'ret_10h', off: 10 * 60 },
  { id: 'ret_1h', off: 1 * 60 }
];
function tripCtx(d) {
  const ho = d.hotel || {};
  const depBase = d.outWhen || (d.startDate ? d.startDate + 'T09:00' : '');
  const retBase = d.retWhen || (d.endDate ? d.endDate + 'T09:00' : '');
  // hotel reminders need a precise time — only set a base when both date AND time are present
  const ciBase = (ho.checkInDate && ho.checkInTime) ? ho.checkInDate + 'T' + ho.checkInTime : '';
  const coBase = (ho.checkOutDate && ho.checkOutTime) ? ho.checkOutDate + 'T' + ho.checkOutTime : '';
  const fmtD = s => { const p = (s || '').split('T')[0]; return p ? fmtDateOnly(p) : ''; };
  const fmtT = s => { const p = (s || '').split('T')[1]; return p ? fmtHM12(p.slice(0, 5)) : ''; };
  return {
    depBase, retBase, ciBase, coBase,
    dest: d.title || 'your trip',
    depDate: fmtD(depBase), depTime: fmtT(depBase),
    retDate: fmtD(retBase), retTime: fmtT(retBase),
    retFrom: d.retFrom || d.title || 'there',
    retTo: d.retTo || 'home',
    hotelName: ho.name || 'your hotel',
    ciTime: fmtT(ciBase), coTime: fmtT(coBase)
  };
}
function tripReminderMsg(id, c) {
  switch (id) {
    case 'dep_1w': return `Hi, just a gentle reminder — your ${c.dest} trip is coming up in 1 week.\nYour departure is on ${c.depDate} at ${c.depTime}. This is a good time to check your itinerary, bookings, passport, travel documents, and things you may need to prepare early.`;
    case 'dep_3d': return `Hi, your ${c.dest} trip is only 3 days away.\nYou'll be departing on ${c.depDate} at ${c.depTime}. You may want to start packing, check the weather, confirm your transport, and make sure your important documents are ready.`;
    case 'dep_1d': return `Hi, your ${c.dest} trip is tomorrow.\nYour departure is on ${c.depDate} at ${c.depTime}. Please remember to charge your devices, pack your essentials, prepare your travel documents, and set your alarm so everything is ready.`;
    case 'dep_10h': return `Hi, just a reminder — your ${c.dest} trip departure is in 10 hours.\nYou'll be leaving on ${c.depDate} at ${c.depTime}. Please do a final check on your luggage, tickets, passport, wallet, chargers, and transport arrangement.`;
    case 'dep_1h': return `Hi, it's almost time. Your ${c.dest} trip departure is in 1 hour.\nDeparture time is ${c.depDate} at ${c.depTime}. Please make sure you have your phone, wallet, travel documents, keys, and luggage with you before leaving.`;
    case 'ret_1d': return `Hi, just a gentle reminder — your flight back to ${c.retTo} is tomorrow.\nPlease start packing your luggage, check your passport and travel documents, and make sure nothing important is left behind in ${c.retFrom}.`;
    case 'ret_10h': return `Hi, your return flight to ${c.retTo} is in 10 hours.\nPlease do a final check on your luggage, passport, wallet, phone, chargers, and airport transfer arrangement. Hope your ${c.dest} trip has been a wonderful one.`;
    case 'ret_1h': return `Hi, it's almost time to fly back to ${c.retTo}. Your departure is in 1 hour.\nPlease make sure you have your passport, boarding pass, phone, wallet, luggage, and all your important belongings with you.`;
    case 'hotel_checkin': return `Hi, your check-in at ${c.hotelName} is in 1 hour, at ${c.ciTime}. Please get your booking confirmation, passport, and payment method ready.`;
    case 'hotel_checkout': return `Hi, checkout from ${c.hotelName} is in 1 hour, at ${c.coTime}. Please do a final room check and make sure nothing is left behind.`;
  }
  return '';
}

/* ---- Reminder category (one-time / recurring; nag every 30m/1h until turned off) ---- */
/* No cap on how long a reminder nags: it keeps going, across days, until the
   user turns it off in the app. Kept in step with remNagging() in app.js. For a
   recurring card the next occurrence supersedes the old one on its own. */
/* Occurrences the user has turned off. _acks is the list the app now keeps so
   that turning off a month you can see coming does not lift the stop on the one
   before it; _ackKey is the single field it used to keep, still honoured so
   cards saved before the change behave exactly as they did. */
function remAcked(d, key) {
  if (!key) return false;
  if (d._ackKey === key) return true;
  return Array.isArray(d._acks) && d._acks.indexOf(key) >= 0;
}
function remSched(d) { if (d.schedule) return d.schedule; if (d.type === 'recurring') return d.recurMode || 'weekly'; return 'once'; }
function remCurrent(d, now, offMin) { // the occurrence that should currently be nagging, or null
  const sched = remSched(d); const time = d.time || '00:00'; const p = n => String(n).padStart(2, '0');
  const [hh, mm] = time.split(':').map(Number);
  if (sched === 'once') { const w = naiveToUTC(d.when || '', offMin); if (isNaN(w)) return null; return now >= w ? { startMs: w, key: 'once' } : null; }
  if (sched === 'weekly') {
    let wd = d.weekday != null ? Number(d.weekday) : (d.startDate ? new Date(naiveToUTC(d.startDate + 'T00:00', offMin) + offMin * 60000).getUTCDay() : NaN);
    if (isNaN(wd)) return null;
    const nl = new Date(now + offMin * 60000); const back = (nl.getUTCDay() - wd + 7) % 7;
    const cd = new Date(Date.UTC(nl.getUTCFullYear(), nl.getUTCMonth(), nl.getUTCDate() - back));
    const cand = naiveToUTC(`${cd.getUTCFullYear()}-${p(cd.getUTCMonth() + 1)}-${p(cd.getUTCDate())}T${p(hh)}:${p(mm)}`, offMin);
    const cur = cand <= now ? cand : cand - 7 * 86400000;
    return { startMs: cur, key: dateStrInTz(cur, offMin) };
  }
  if (sched === 'fortnightly') {
    const base = d.startDate ? naiveToUTC(d.startDate + 'T' + time, offMin) : NaN;
    if (isNaN(base) || now < base) return null;
    const cur = base + Math.floor((now - base) / (14 * 86400000)) * 14 * 86400000;
    return { startMs: cur, key: dateStrInTz(cur, offMin) };
  }
  // monthly — a fixed day-of-month
  let md = d.monthDay != null ? parseInt(d.monthDay, 10) : (d.startDate ? new Date(naiveToUTC(d.startDate + 'T00:00', offMin) + offMin * 60000).getUTCDate() : NaN);
  if (isNaN(md)) return null;
  const occ = (y, m) => { const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return naiveToUTC(`${y}-${p(m + 1)}-${p(Math.min(md, dim))}T${p(hh)}:${p(mm)}`, offMin); };
  const nl = new Date(now + offMin * 60000); const y = nl.getUTCFullYear(), m = nl.getUTCMonth();
  const thisM = occ(y, m);
  if (now >= thisM) return { startMs: thisM, key: dateStrInTz(thisM, offMin) };
  const prevM = occ(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1);
  return { startMs: prevM, key: dateStrInTz(prevM, offMin) };
}
function remMessage(d, first) {
  const title = d.title || 'that thing';
  const desc = (d.description || '').trim();
  if (first) {
    let m = `Hey love, remember ${title}?`;
    if (desc) m += `\n\n${desc}`;
    m += `\n\nJust wanted to remind you before the day gets busy.`;
    return m;
  }
  return `Love, this is still not done yet — ${title}.\n\nNo pressure, I'll just keep reminding you until you switch this off.`;
}

/* ---- My Schedule occurrence math (all in the user's local wall-clock) ----
   Model: repeatSel daily|weekly|monthly|yearly|custom (custom = interval N of customUnit),
   weekdays[] multi-select for weekly, anchor = startDate (drives monthly day / yearly date and
   interval counting), repeatMode forever|until|count. Mirrors the client implementation. */
/* The same fold-forward the app does: an expense's reminder settings live under
   d.rem in the Reminder category's own shape. Older cards carried
   remindLead / remindTime / remindFreq, and are read as the schedule they were
   in fact firing on. Assigning it back onto d means the next write persists it. */
function expRemOf(d) {
  if (!d.rem || typeof d.rem !== 'object') {
    const time = /^\d{2}:\d{2}$/.test(d.remindTime || '') ? d.remindTime : '09:00';
    const r = { active: true, freq: d.remindFreq || 'once', time: time };
    const lead = Math.max(0, parseInt(d.remindLead, 10) || 0);
    if (d.kind === 'iou') {
      r.schedule = 'once';
      if (/^\d{4}-\d{2}-\d{2}$/.test(d.due || '')) {
        const t = new Date(d.due + 'T00:00:00Z');
        t.setUTCDate(t.getUTCDate() - lead);
        r.when = t.toISOString().slice(0, 10) + 'T' + time;
      } else r.when = '';
    } else {
      r.schedule = 'monthly';
      const day = parseInt(d.day, 10);
      r.monthDay = String(day >= 1 && day <= 31 ? Math.max(1, day - lead) : 1);
    }
    d.rem = r;
  }
  if (d.rem.active == null) d.rem.active = true;
  return d.rem;
}
function ordinalOf(n) {
  const v = parseInt(n, 10); if (isNaN(v)) return String(n);
  const s = ['th', 'st', 'nd', 'rd'], k = v % 100;
  return v + (s[(k - 20) % 10] || s[k] || s[0]);
}
/* Money speaks the way every other reminder does — same voice as remMessage,
   same first-time / still-nagging split. Only the middle line differs, because
   money has figures to state. */
function expMessage(d, first, left) {
  const iou = d.kind === 'iou';
  const amt = expMoney(d.amount);
  const hasAmt = d.amount != null && d.amount !== '' && !isNaN(parseFloat(d.amount));
  const who = iou ? ((d.person || 'someone').trim() || 'someone') : '';
  const owed = iou && d.dir === 'owed';
  const title = iou
    ? (owed ? `${who} owes you ${expFmt(left)}` : `you owe ${who} ${expFmt(left)}`)
    : (d.title || 'that monthly bill');

  if (!first) {
    // "until you switch this off" is the Reminder category's line. Money has a
    // thing that actually ends it, so say that instead.
    const until = !iou ? "until it's paid"
                       : (owed ? "until it's settled" : "until you've paid it off");
    return `Love, this is still not done yet — ${title}.`
         + `\n\nNo pressure, I'll just keep reminding you ${until}.`;
  }
  let m = `Hey love, remember ${title}?`;
  const bits = [];
  if (iou) {
    if (d.what) bits.push(d.what);
    if (d.due) bits.push('due ' + fmtDateOnly(d.due));
    if (left !== amt) bits.push(expFmt(amt - left) + ' of ' + expFmt(amt) + ' already paid');
  } else {
    bits.push(d.varies
      ? (hasAmt ? 'Around ' + expFmt(amt) + ' a month, though it changes' : 'The amount changes each month, so do check it')
      : expFmt(amt) + ' a month');
    if (d.expCat) bits.push(d.expCat);
  }
  if (bits.length) m += `\n\n${bits.join(' · ')}`;
  m += `\n\nJust wanted to remind you before the day gets busy.`;
  return m;
}
function expLateMessage(d, left, late) {
  const owed = d.dir === 'owed';
  const who = (d.person || 'someone').trim() || 'someone';
  let m = `Love, ${owed ? who + ' still owes you' : 'you still owe ' + who} ${expFmt(left)}`
        + ` — ${late} days past ${fmtDateOnly(d.due)}.`;
  if (d.what) m += `\n\n${d.what}`;
  m += `\n\nNo pressure, just keeping it where you can see it.`;
  return m;
}
// ---- Expenses: the few sums the money reminders need ----
const EXP_NAG = { '30m': 1800000, '1h': 3600000, '2h': 7200000, '4h': 14400000 };
function expMoney(v) { const n = parseFloat(v); return isNaN(n) ? 0 : n; }
function expFmt(n) { return 'RM ' + expMoney(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
// what is LEFT on an IOU after its part payments — the same sum the app shows
function expOutstanding(d) {
  const paid = (Array.isArray(d.payments) ? d.payments : [])
    .reduce((n, p) => n + (p && !isNaN(parseFloat(p.amount)) ? parseFloat(p.amount) : 0), 0);
  return Math.max(0, expMoney(d.amount) - paid);
}
// whole days from one 'YYYY-MM-DD' to another; positive means `to` is still ahead
function daysBetween(fromStr, toStr) {
  const a = Date.parse(fromStr + 'T00:00:00Z'), b = Date.parse(toStr + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b)) return NaN;
  return Math.round((b - a) / 86400000);
}
// the next time a "charged on day N" falls, counting today. A short month takes
// its last day, so a 31st bill still lands in February rather than vanishing.
function chargeDateOnOrAfter(todayStr, day) {
  const y0 = +todayStr.slice(0, 4), m0 = +todayStr.slice(5, 7) - 1;
  for (let k = 0; k < 3; k++) {
    const y = y0 + Math.floor((m0 + k) / 12), m = (m0 + k) % 12;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const dd = Math.min(day, last);
    const s = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    if (s >= todayStr) return s;
  }
  return null;
}
function msDateStr(ms) { return new Date(ms).toISOString().slice(0, 10); }
function msFreq(d) {
  if (d.repeatSel === 'custom') return { days: 'daily', weeks: 'weekly', months: 'monthly', years: 'yearly' }[d.customUnit] || 'weekly';
  return d.repeatSel || d.freq || 'weekly';
}
/* Breaks: stretches when a recurring card isn't happening (school holidays and
   the like). Must match the app's myschedOnBreak exactly, or a card the app
   shows as paused would still be sending reminders. */
function msOnBreak(d, dateStr) {
  // no "to" means an open break: paused from that day until the user ends it
  return (Array.isArray(d.breaks) ? d.breaks : [])
    .some(b => b && b.from && (!b.to || b.to >= b.from) && dateStr >= b.from && (!b.to || dateStr <= b.to));
}
/* One occurrence the user waved off with the bell — "not this time". Must
   match the app's myschedSkipped, or a day the app shows as skipped would
   still get its reminder. */
function msSkipped(d, dateStr) {
  return (Array.isArray(d.skips) ? d.skips : []).indexOf(dateStr) >= 0;
}
function msOccursOn(d, dayMs) { // dayMs = UTC ms at local midnight of the date in question
  const anchorMs = d.startDate ? Date.UTC(+d.startDate.slice(0, 4), +d.startDate.slice(5, 7) - 1, +d.startDate.slice(8, 10)) : null;
  if (anchorMs != null && dayMs < anchorMs) return false;
  const ds0 = msDateStr(dayMs);
  if (msOnBreak(d, ds0)) return false;   // on a break — no reminders until it resumes
  if (msSkipped(d, ds0)) return false;   // skipped just this once — the series is untouched
  const iv = Math.max(1, parseInt(d.interval, 10) || 1);
  const freq = msFreq(d);
  const dt = new Date(dayMs);
  if (freq === 'daily') return anchorMs == null ? true : Math.round((dayMs - anchorMs) / 86400000) % iv === 0;
  if (freq === 'weekly') {
    const wds = (Array.isArray(d.weekdays) && d.weekdays.length) ? d.weekdays.map(Number)
      : (d.weekday != null && d.weekday !== '' ? [Number(d.weekday)] : (anchorMs != null ? [new Date(anchorMs).getUTCDay()] : []));
    if (!wds.includes(dt.getUTCDay())) return false;
    if (anchorMs == null || iv === 1) return true;
    const monday = ms => ms - ((new Date(ms).getUTCDay() + 6) % 7) * 86400000;
    return Math.round((monday(dayMs) - monday(anchorMs)) / 604800000) % iv === 0;
  }
  if (freq === 'monthly') {
    const a = anchorMs != null ? new Date(anchorMs) : null;
    const want = a ? a.getUTCDate() : Math.max(1, Math.min(31, parseInt(d.monthDay, 10) || 1));
    const dim = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    if (dt.getUTCDate() !== Math.min(want, dim)) return false;
    if (a == null || iv === 1) return true;
    return ((dt.getUTCFullYear() - a.getUTCFullYear()) * 12 + (dt.getUTCMonth() - a.getUTCMonth())) % iv === 0;
  }
  if (freq === 'yearly') {
    let am, ad, ay = null;
    if (anchorMs != null) { const a = new Date(anchorMs); am = a.getUTCMonth(); ad = a.getUTCDate(); ay = a.getUTCFullYear(); }
    else if (d.yearDate) { am = +d.yearDate.slice(5, 7) - 1; ad = +d.yearDate.slice(8, 10); }
    else return false;
    const dim = new Date(Date.UTC(dt.getUTCFullYear(), am + 1, 0)).getUTCDate();
    if (dt.getUTCMonth() !== am || dt.getUTCDate() !== Math.min(ad, dim)) return false;
    return ay == null ? true : (dt.getUTCFullYear() - ay) % iv === 0;
  }
  return false;
}
/* next FUTURE start as { when: 'YYYY-MM-DDTHH:MM', key } — for one-time cards that's just d.when.
   Honours until/count endings; bounded day scan (~10 years). */
function myschedOccur(d, now, userOff) {
  if (d.schedType !== 'recur') return d.when ? { when: d.when, key: d.when } : null;
  const time = /^\d\d:\d\d$/.test(d.time || '') ? d.time : '09:00';
  const local = new Date(now + userOff * 60000);
  const todayMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const nowNaive = local.toISOString().slice(0, 16);
  const cnt = (d.repeatMode === 'count') ? Math.max(1, parseInt(d.count, 10) || 1) : null;
  let cur = d.startDate ? Date.UTC(+d.startDate.slice(0, 4), +d.startDate.slice(5, 7) - 1, +d.startDate.slice(8, 10)) : todayMs;
  if (!cnt && cur < todayMs) cur = todayMs; // no counting needed → scan from today
  let seen = 0;
  for (let i = 0; i < 3700; i++) {
    if (msOccursOn(d, cur)) {
      seen++;
      if (cnt && seen > cnt) return null;
      const ds = msDateStr(cur);
      if (d.repeatMode === 'until' && d.until && ds > d.until) return null;
      const whenN = ds + 'T' + time;
      if (whenN > nowNaive) return { when: whenN, key: ds };
    }
    cur += 86400000;
  }
  return null;
}
/* today's date string if the series occurs today (within until/count caps) — drives end reminders */
function myschedTodayOccur(d, now, userOff) {
  const local = new Date(now + userOff * 60000);
  const todayMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const todayStr = msDateStr(todayMs);
  if (d.repeatMode === 'until' && d.until && todayStr > d.until) return null;
  if (!msOccursOn(d, todayMs)) return null;
  if (d.repeatMode === 'count') {
    const cnt = Math.max(1, parseInt(d.count, 10) || 1);
    let cur = d.startDate ? Date.UTC(+d.startDate.slice(0, 4), +d.startDate.slice(5, 7) - 1, +d.startDate.slice(8, 10)) : todayMs;
    let seen = 0;
    for (let i = 0; i < 3700 && cur <= todayMs; i++) { if (msOccursOn(d, cur)) seen++; cur += 86400000; }
    if (seen > cnt) return null;
  }
  return todayStr;
}

async function processUser(u, apiKey, project, offMin, now, debug, tgtest, wcMatches, wctest, triptest) {
  const { idToken, uid } = await signIn(u.email, u.password, apiKey);
  const email = (u.email || '').trim().toLowerCase();
  const items = await listItems(project, uid, idToken);
  // include live-shared items (trips, parties, grocery, events, etc.). NOTE: schedule sharing was
  // removed — but old shared schedule/activity docs can linger in the `shared` collection and would
  // otherwise create duplicate (and un-cancellable) reminders, so we skip those here.
  try { const sh = await listShared(project, idToken, email); for (const si of sh) { if (si.cat === 'schedule' || si.cat === 'activity') continue; items.push(si); } } catch (e) {}
  const settings = (items.find(i => i.cat === '_settings') || {}).data || {};
  const token = settings.telegramToken, chat = settings.telegramChatId;
  const moneyChat = (settings.telegramMoneyChatId || '').trim() || chat;   // money keeps to itself when given its own chat
  if (tgtest) {
    if (!token || !chat) return { uid, tgtest: 'no Telegram token/chat in Settings' };
    try { await tg(token, chat, '✅ Scheduler test — closed-app reminders can reach this chat.'); return { uid, tgtest: 'SENT OK' }; }
    catch (e) { return { uid, tgtest: 'FAILED', error: String((e && e.message) || e) }; }
  }
  if (wctest) {
    if (!token || !chat) return { uid, wctest: 'no Telegram token/chat in Settings' };
    const fin = ((wcMatches && wcMatches.pl) || []).filter(m => m.status === 'FINISHED').sort((a, b) => (b.utcDate || '').localeCompare(a.utcDate || ''))[0];
    if (!fin) return { uid, wctest: 'no finished match found' };
    const f = (fin.score && fin.score.fullTime) || {};
    const home = (fin.homeTeam && fin.homeTeam.name) || 'Home', away = (fin.awayTeam && fin.awayTeam.name) || 'Away';
    const sample = `🏁 FULL-TIME — ${wcStage(fin.stage, fin.group)}\n${home} ${f.home == null ? 0 : f.home}–${f.away == null ? 0 : f.away} ${away}\n\n(test message — Premier League score alerts are working ✅)`;
    try { await tg(token, chat, sample); return { uid, wctest: 'SENT OK' }; }
    catch (e) { return { uid, wctest: 'FAILED', error: String((e && e.message) || e) }; }
  }
  if (triptest) {
    if (!token || !chat) return { uid, triptest: 'no Telegram token/chat in Settings' };
    const sampleTrip = { title: 'Japan', outWhen: '2026-11-20T09:00', retWhen: '2026-11-28T18:30', retFrom: 'Japan', retTo: 'Malaysia',
      hotel: { name: 'Tokyo Hotel', checkInDate: '2026-11-20', checkInTime: '15:00', checkOutDate: '2026-11-28', checkOutTime: '11:00' } };
    const c = tripCtx(sampleTrip);
    try {
      await tg(token, chat, '🧳 Trip Planner reminder preview — here\'s how your reminders will sound (sample trip: Japan):');
      for (const id of ['dep_1d', 'ret_1d', 'hotel_checkin', 'hotel_checkout']) await tg(token, chat, tripReminderMsg(id, c));
      return { uid, triptest: 'SENT OK' };
    } catch (e) { return { uid, triptest: 'FAILED', error: String((e && e.message) || e) }; }
  }
  const userOff = (typeof settings.tzOffset === 'number') ? settings.tzOffset : offMin;
  // per-card lead time (minutes before start) → ms, with sensible fallback
  const leadMsOf = (d) => (parseInt(d.startRemindMin, 10) > 0 ? parseInt(d.startRemindMin, 10) : 60) * 60000;
  // materialise the next 7 days of activities from the weekly schedule, then drive reminders from those
  const activities = await ensureActivities(project, uid, email, idToken, items, now, userOff);
  if (debug) {
    return {
      uid, nowLocal: new Date(now + userOff * 60000).toISOString().slice(0, 16).replace('T', ' '),
      tzOffset: userOff, telegramSet: !!(token && chat),
      events: items.filter(i => i.cat === 'events' || i.cat === 'appointments').map(it => { const d = it.data || {}; const t = naiveToUTC(d.when, userOff); return { cat: it.cat, title: d.title, when: d.when, leadMin: leadMsOf(d) / 60000, dueNow: !isNaN(t) && d.startReminder !== false && now >= t - leadMsOf(d) && now < t, alreadyNotified: d._notifiedFor || null }; }),
      mysched: items.filter(i => i.cat === 'mysched').map(it => { const d = it.data || {}; const occ = myschedOccur(d, now, userOff); const t = occ ? naiveToUTC(occ.when, userOff) : NaN; return { title: d.title, type: d.schedType, freq: d.freq || null, nextOccur: occ ? occ.when : null, off: !!d.done, leadMin: leadMsOf(d) / 60000, dueNow: !isNaN(t) && d.startReminder !== false && now >= t - leadMsOf(d) && now < t, alreadyNotified: d._notifiedFor || null }; }),
      activities: activities.map(it => { const d = it.data || {}; const t = naiveToUTC(d.date + 'T' + d.start, userOff); return { title: d.title, date: d.date, start: d.start, leadMin: leadMsOf(d) / 60000, cancelled: !!d.cancelled, dueNow: !isNaN(t) && d.startReminder !== false && now >= t - leadMsOf(d) && now < t, alreadyNotified: d._notifiedFor || null }; })
    };
  }
  if (!token || !chat) return { skipped: 'no Telegram configured in Settings' };
  const loc = (items.find(i => i.cat === '_lastloc') || {}).data; // last-known location from the app
  let sent = 0;

  // events & appointments — each card carries its own reminder lead times
  for (const it of items.filter(i => i.cat === 'events' || i.cat === 'appointments')) {
    const d = it.data || {};
    if (!d.when || d.done) continue; // user turned reminders off (they're at the place)
    const t = naiveToUTC(d.when, userOff);
    if (isNaN(t) || now >= t) continue;
    const lead1 = leadMsOf(d);
    const lead2 = (parseInt(d.startRemind2Min, 10) > 0 ? parseInt(d.startRemind2Min, 10) : 15) * 60000;
    const mainDue = d.startReminder !== false && now >= t - lead1 && d._notifiedFor !== d.when;
    const secondDue = d.startReminder2 === true && now >= t - lead2 && d._notifiedHalf !== d.when;
    if (!mainDue && !secondDue) continue;
    const mins = Math.round((t - now) / 60000);
    const at = fmtTime(t, userOff);
    const title = d.title || 'your event';
    const travel = (typeof d.lat === 'number') ? await travelLine(loc, d.lat, d.lng, now, userOff) : '';
    if (mainDue) {
      const msg = mins > 0
        ? (`Hey, ${title} is coming up in ${mins} minute${mins === 1 ? '' : 's'}. ` + (d.location ? `Don't forget to be at ${d.location} by ${at}.` : `It starts at ${at}.`))
        : (`Hey, ${title} is starting now${d.location ? ` at ${d.location}` : ''}.`);
      await tg(token, chat, msg + travel);
      d._notifiedFor = d.when;
    }
    if (secondDue) {
      await tg(token, chat, `Hey, are you on your way to ${title}? It's at ${at}.` + travel);
      d._notifiedHalf = d.when;
    }
    if (it._shared) await putShared(project, idToken, it.id, { data: d });
    else await patchData(project, uid, idToken, it.id, d);
    sent++;
  }

  // My Schedule — one-time or recurring (daily/weekly/monthly/yearly).
  // remWhen picks which reminders fire: 'start' (default) | 'end' | 'both'; each side has a 1st + optional 2nd.
  for (const it of items.filter(i => i.cat === 'mysched')) {
    const d = it.data || {};
    if (d.done) continue; // 🔕 turned off
    const wantStart = d.remWhen !== 'end';
    const wantEnd = (d.remWhen === 'end' || d.remWhen === 'both') && d.end;
    const title = d.title || 'your schedule';
    const travel = (typeof d.lat === 'number') ? await travelLine(loc, d.lat, d.lng, now, userOff) : '';
    let changed = false;
    // "before the event ends" (1st + optional 2nd) — uses TODAY's occurrence so it still fires mid-session
    if (wantEnd) {
      const endDate = d.schedType === 'recur'
        ? myschedTodayOccur(d, now, userOff)
        : (d.endDate || (d.when ? d.when.slice(0, 10) : null));
      const endT = endDate ? naiveToUTC(endDate + 'T' + d.end, userOff) : NaN;
      if (!isNaN(endT)) {
        const sendEnd = async () => {
          const em = Math.max(1, Math.round((endT - now) / 60000));
          let endMsg = `${title} will end at ${fmtHM12(d.end)} — about ${em} minute${em === 1 ? '' : 's'} from now.`;
          const tm = (typeof d.lat === 'number') ? await travelMins(loc, d.lat, d.lng, now, userOff) : null;
          if (tm != null) endMsg += `\n\nYou're around ${tm} minute${tm === 1 ? '' : 's'} away, so you still have some time. Maybe start wrapping up and head over soon.`;
          await tg(token, chat, endMsg);
        };
        const endLead1 = (parseInt(d.endRemindMin, 10) > 0 ? parseInt(d.endRemindMin, 10) : 20) * 60000;
        const endLead2 = (parseInt(d.endRemind2Min, 10) > 0 ? parseInt(d.endRemind2Min, 10) : 10) * 60000;
        if (d.endReminder !== false && now >= endT - endLead1 && now < endT && d._notifiedEnd !== endDate) {
          await sendEnd(); d._notifiedEnd = endDate; changed = true; sent++;
        }
        if (d.endReminder2 === true && now >= endT - endLead2 && now < endT && d._notifiedEnd2 !== endDate) {
          await sendEnd(); d._notifiedEnd2 = endDate; changed = true; sent++;
        }
      }
    }
    // "before the event starts" (1st + optional 2nd) for the next occurrence
    const occ = wantStart ? myschedOccur(d, now, userOff) : null;
    if (occ) {
      const t = naiveToUTC(occ.when, userOff);
      if (!isNaN(t) && now < t) {
        const lead1 = leadMsOf(d);
        const lead2 = (parseInt(d.startRemind2Min, 10) > 0 ? parseInt(d.startRemind2Min, 10) : 15) * 60000;
        const mainDue = d.startReminder !== false && now >= t - lead1 && d._notifiedFor !== occ.key;
        const secondDue = d.startReminder2 === true && now >= t - lead2 && d._notifiedHalf !== occ.key;
        if (mainDue || secondDue) {
          const mins = Math.round((t - now) / 60000);
          const at = fmtTime(t, userOff);
          if (mainDue) {
            const msg = mins > 0
              ? (`Hey, ${title} is coming up in ${mins} minute${mins === 1 ? '' : 's'}. ` + (d.location ? `Don't forget to be at ${d.location} by ${at}.` : `It starts at ${at}.`))
              : (`Hey, ${title} is starting now${d.location ? ` at ${d.location}` : ''}.`);
            await tg(token, chat, msg + travel);
            d._notifiedFor = occ.key;
          }
          if (secondDue) {
            await tg(token, chat, `Hey, are you on your way to ${title}? It's at ${at}.` + travel);
            d._notifiedHalf = occ.key;
          }
          changed = true; sent++;
        }
      }
    }
    if (changed) await patchData(project, uid, idToken, it.id, d);
  }

  // to-dos (per-item due dates)
  const todayStr = dateStrInTz(now, userOff);
  const localNow = new Date(now + userOff * 60000);
  const nowHM = String(localNow.getUTCHours()).padStart(2, '0') + ':' + String(localNow.getUTCMinutes()).padStart(2, '0');
  for (const it of items.filter(i => i.cat === 'todo')) {
    const d = it.data || {};
    const arr = d.items || [];
    const remindTime = d.remindTime || ''; // HH:MM in user's tz; empty = any time
    if (remindTime && nowHM < remindTime) continue; // not yet the chosen time today
    const toSend = [];
    arr.forEach(task => {
      if (!task.eta || task.checked) return;
      if (todayStr === task.eta && task._notified !== todayStr) { // remind on the due date only
        toSend.push({ task, due: 'due today' });
      }
    });
    for (const s of toSend) {
      await tg(token, chat, `Hey, don't forget: ${s.task.name || 'your to-do'} is ${s.due} (${fmtDateOnly(s.task.eta)}).`);
      s.task._notified = todayStr;
      sent++;
    }
    if (toSend.length) {
      if (it._shared) await putShared(project, idToken, it.id, { data: d });
      else await patchData(project, uid, idToken, it.id, d);
    }
  }

  // weekly schedule → reminders from the Upcoming activities (a cancelled day stays silent)
  for (const it of activities) {
    const d = it.data || {};
    if (d.cancelled || d.done || !d.date || !d.start) continue; // done = user turned reminders off
    const title = d.title || 'your activity';
    const loc2 = (typeof d.lat === 'number') ? await travelLine(loc, d.lat, d.lng, now, userOff) : '';
    let changed = false;
    // "ending soon" reminder — user-set minutes before the end time (e.g. for pick-up)
    if (d.endReminder && d.end) {
      const endLead = (parseInt(d.endRemindMin, 10) > 0 ? parseInt(d.endRemindMin, 10) : 20);
      const endT = naiveToUTC(d.date + 'T' + d.end, userOff);
      if (!isNaN(endT) && now >= endT - endLead * 60000 && now < endT && d._notifiedEnd !== d.date) {
        const em = Math.max(1, Math.round((endT - now) / 60000));
        let endMsg = `${title} will end at ${fmtHM12(d.end)} — about ${em} minute${em === 1 ? '' : 's'} from now.`;
        const tm = (typeof d.lat === 'number') ? await travelMins(loc, d.lat, d.lng, now, userOff) : null;
        if (tm != null) endMsg += `\n\nYou're around ${tm} minute${tm === 1 ? '' : 's'} away, so you still have some time. Maybe start wrapping up and head over soon.`;
        await tg(token, chat, endMsg);
        d._notifiedEnd = d.date; changed = true; sent++;
      }
    }
    // start-based reminders (main + optional 2nd) — each session carries its own lead times
    const t = naiveToUTC(d.date + 'T' + d.start, userOff);
    if (!isNaN(t) && now < t) {
      const lead1 = leadMsOf(d);
      const lead2 = (parseInt(d.startRemind2Min, 10) > 0 ? parseInt(d.startRemind2Min, 10) : 15) * 60000;
      const mainDue = d.startReminder !== false && now >= t - lead1 && d._notifiedFor !== d.date;
      const secondDue = d.startReminder2 === true && now >= t - lead2 && d._notifiedHalf !== d.date;
      if (mainDue || secondDue) {
        const mins = Math.round((t - now) / 60000);
        const at = fmtHM12(d.start);
        if (mainDue) {
          const msg = mins > 0
            ? (`Hey, ${title} is coming up in ${mins} minute${mins === 1 ? '' : 's'}. ` + (d.location ? `Don't forget to be at ${d.location} by ${at}.` : `It starts at ${at}.`))
            : (`Hey, ${title} is starting now${d.location ? ` at ${d.location}` : ''}.`);
          await tg(token, chat, msg + loc2);
          d._notifiedFor = d.date;
        }
        if (secondDue) {
          await tg(token, chat, `Hey, are you on your way to ${title}? It's at ${at}.` + loc2);
          d._notifiedHalf = d.date;
        }
        changed = true; sent++;
      }
    }
    if (changed) {
      if (it._shared) await putShared(project, idToken, it.id, { data: d });
      else await patchData(project, uid, idToken, it.id, d);
    }
  }

  // trip planner: warm departure / return-flight / hotel reminders.
  // which reminders are ON is a GLOBAL choice (Settings → Trip Reminders); timing is per-trip.
  const tripRem = settings.tripReminders || {};
  const GRACE = 6 * 3600000; // fire if the target passed within the last 6h (covers cron gaps / late setup)
  if (token && chat && Object.keys(tripRem).some(k => tripRem[k])) for (const it of items.filter(i => i.cat === 'trips')) {
    const d = it.data || {};
    const c = tripCtx(d);
    if (!d._tripNotif || typeof d._tripNotif !== 'object') d._tripNotif = {};
    let changed = false;
    const runSet = async (defs, base) => {
      if (!base) return;
      const baseMs = naiveToUTC(base, userOff);
      if (isNaN(baseMs)) return;
      for (const def of defs) {
        if (!tripRem[def.id]) continue;
        const target = baseMs - def.off * 60000;
        if (now >= target && now < baseMs && now <= target + GRACE && d._tripNotif[def.id] !== base) {
          const msg = tripReminderMsg(def.id, c);
          if (msg) { try { await tg(token, chat, msg); } catch (e) {} }
          d._tripNotif[def.id] = base; changed = true; sent++;
        }
      }
    };
    await runSet(TRIP_DEP, c.depBase);
    await runSet(TRIP_RET, c.retBase);
    await runSet([{ id: 'hotel_checkin', off: 60 }], c.ciBase);
    await runSet([{ id: 'hotel_checkout', off: 60 }], c.coBase);
    if (changed) {
      if (it._shared) await putShared(project, idToken, it.id, { data: d });
      else await patchData(project, uid, idToken, it.id, d);
    }
  }

  // Reminder category: one-time / recurring, nagging every 30m/1h until the user turns it off
  if (token && chat) for (const it of items.filter(i => i.cat === 'reminder')) {
    const d = it.data || {};
    if (d.active === false) continue;
    const cur = remCurrent(d, now, userOff);
    if (!cur) continue;
    if (remAcked(d, cur.key)) continue;              // user turned this occurrence off
    const interval = { '30m': 1800000, '1h': 3600000, '2h': 7200000, '4h': 14400000 }[d.freq] || 0;
    let fireNow = false, first = false;
    if (!interval) { if (d._firedKey !== cur.key) { fireNow = true; first = true; } }
    else if (d._lastNagKey !== cur.key) { fireNow = true; first = true; }          // first nag this occurrence
    else if (now - (d._lastNag || 0) >= interval) { fireNow = true; first = false; } // repeated nag
    if (!fireNow) continue;
    try { await tg(token, chat, remMessage(d, first)); sent++; } catch (e) {}
    if (!interval) { d._firedKey = cur.key; if (d.type === 'once') d.active = false; }
    else { d._lastNag = now; d._lastNagKey = cur.key; }
    await patchData(project, uid, idToken, it.id, d);
  }

  // ---- Expenses: money reminders ----
  // Kept apart from the Reminder category and sent to their own chat when one is
  // set, so a bill going out never lands in among the rest — but the schedule and
  // the nagging are the Reminder category's exactly, run through the same
  // remCurrent, on the same settings under d.rem. Money owed keeps one extra of
  // its own: a weekly nudge while it is past the date, which is about the debt
  // rather than the reminder.
  if (token && moneyChat) for (const it of items.filter(i => i.cat === 'expenses')) {
    const d = it.data || {};
    const amt = expMoney(d.amount);
    const iou = d.kind === 'iou';
    const left = iou ? expOutstanding(d) : amt;
    const who = iou ? ((d.person || 'someone').trim() || 'someone') : '';
    const owed = iou && d.dir === 'owed';
    const hasAmt = d.amount != null && d.amount !== '' && !isNaN(parseFloat(d.amount));
    const amtTxt = d.varies ? (hasAmt ? 'around ' + expFmt(amt) : 'the amount varies, so check it') : expFmt(amt);
    let changed = false;

    // the scheduled reminder, exactly as a Reminder card behaves
    if (d.remind && !(iou ? d.settled : d.stopped)) {
      const r = expRemOf(d);
      const cur = remCurrent(r, now, userOff);
      if (cur && !remAcked(r, cur.key)) {
        const interval = EXP_NAG[r.freq] || 0;
        let fire = false;
        if (!interval) { if (r._firedKey !== cur.key) fire = true; }
        else if (r._lastNagKey !== cur.key) fire = true;
        else if (now - (r._lastNag || 0) >= interval) fire = true;
        if (fire && (!iou || left > 0)) {
          // "first" means the opening nudge of this occurrence, exactly as a
          // Reminder card means it: later ones take the still-not-done wording
          const first = interval ? (r._lastNagKey !== cur.key) : true;
          const msg = expMessage(d, first, left);
          let ok = true;
          try { await tg(token, moneyChat, msg); sent++; } catch (e) { ok = false; }
          if (ok) {
            if (!interval) r._firedKey = cur.key;
            else { r._lastNag = now; r._lastNagKey = cur.key; }
            changed = true;
          }
        }
      }
    }

    // money owed, still owing after the date: one nudge a week, on its own
    if (iou && !d.settled && left > 0 && d.remindNag !== false
        && /^\d{4}-\d{2}-\d{2}$/.test(d.due || '')) {
      const late = daysBetween(d.due, todayStr);
      if (late >= 7 && nowHM >= '09:00'
          && (!d._notifiedLate || daysBetween(d._notifiedLate, todayStr) >= 7)) {
        const msg = expLateMessage(d, left, late);
        try { await tg(token, moneyChat, msg); sent++; d._notifiedLate = todayStr; changed = true; } catch (e) {}
      }
    }

    if (changed) await patchData(project, uid, idToken, it.id, d);
  }

  // Football live-score push (only if a key is configured and the user hasn't opted out).
  // With a club selected in the app, alerts narrow to that club's matches (PL + Champions League);
  // otherwise every Premier League match alerts.
  if (wcMatches && settings.worldcupAlerts !== false && token && chat) {
    const cid = parseInt(settings.plClubId, 10);
    const ms = cid
      ? (wcMatches.pl || []).concat(wcMatches.cl || []).filter(m => (m.homeTeam && m.homeTeam.id === cid) || (m.awayTeam && m.awayTeam.id === cid))
      : (wcMatches.pl || []);
    if (ms.length) {
      const stateItem = items.find(i => i.id === '_wcstate');
      sent += await pushWorldCup(ms, stateItem, project, uid, idToken, token, chat);
    }
  }

  return { uid, sent };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const secret = process.env.CRON_SECRET;
  const key = (req.query && req.query.key) || '';
  if (secret && key !== secret) { res.status(401).json({ error: 'unauthorized' }); return; }
  const apiKey = process.env.FB_API_KEY || DEFAULT_API_KEY;
  const project = process.env.FB_PROJECT || DEFAULT_PROJECT;
  const offMin = parseInt(process.env.TZ_OFFSET_MIN || '480', 10);
  let users = [];
  try { users = JSON.parse(process.env.MLN_USERS || '[]'); }
  catch (e) { res.status(500).json({ error: 'MLN_USERS is not valid JSON' }); return; }
  const now = Date.now();
  const debug = (req.query && req.query.debug) === '1';
  const tgtest = (req.query && req.query.tgtest) === '1';
  const wctest = (req.query && req.query.wctest) === '1';
  const triptest = (req.query && req.query.triptest) === '1';
  // fetch Premier League matches ONCE per tick (shared across all users) if a key is configured
  let wcMatches = null;
  const footballKey = process.env.FOOTBALL_API_KEY;
  if (footballKey && !tgtest && !triptest) { try { wcMatches = await fetchWcMatches(footballKey); } catch (e) {} }
  const results = [];
  for (const u of users) {
    try { results.push({ email: u.email, ...(await processUser(u, apiKey, project, offMin, now, debug, tgtest, wcMatches, wctest, triptest)) }); }
    catch (e) { results.push({ email: u.email, error: String((e && e.message) || e) }); }
  }
  res.status(200).json({ ok: true, ranAt: new Date(now).toISOString(), wcMatches: wcMatches ? ((wcMatches.pl || []).length + (wcMatches.cl || []).length) : 0, results });
};
