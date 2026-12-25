// ============================================================
//  MyLife Hub — app.js  (vanilla JS, no build step)
// ============================================================
import { FIREBASE } from './firebase-config.js';

/* ---------------- tiny DOM helper ---------------- */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v);
    else e.setAttribute(k, v);
  }
  add(e, kids);
  return e;
}
function add(parent, kids) {
  for (const k of kids.flat()) {
    if (k == null || k === false) continue;
    parent.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
  }
}
const $app = () => document.getElementById('app');
function mount(node) { const a = $app(); a.innerHTML = ''; a.appendChild(node); if (!_suppressScroll) window.scrollTo(0, 0); }

function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 250); }, 2200);
}

// Celebratory pop-up shown when a workout day is completed.
function celebrateWorkout(dayName) {
  const lines = [
    "You showed up and put in the work. That's how strength is built.",
    "Another one in the bank. Your future self is grateful.",
    "Consistency beats motivation — and you just proved it.",
    "Stronger than yesterday. Keep the streak alive.",
    "That's discipline in action. Rest up, you earned it.",
    "No excuses, just reps. Respect.",
    "Small days stack into big change. That's another one down.",
    "The work nobody sees is the work that pays off. Well done."
  ];
  const msg = lines[Math.floor(Math.random() * lines.length)];
  const overlay = h('div', { style: { position: 'fixed', inset: '0', background: 'rgba(0,0,0,.6)', backdropFilter: 'blur(2px)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: '10000', padding: '24px' },
    onclick: (e) => { if (e.target === overlay) overlay.remove(); } });
  const card = h('div', { style: { background: 'var(--card)', border: '1px solid var(--line)', color: 'var(--text)',
    borderRadius: '20px', padding: '30px 24px', maxWidth: '340px', width: '100%', textAlign: 'center',
    boxShadow: '0 24px 70px rgba(0,0,0,.5)' } },
    h('div', { style: { fontSize: '52px', lineHeight: '1' } }, '🎉'),
    h('div', { style: { fontSize: '19px', fontWeight: '800', margin: '12px 0 2px' } }, 'Training complete!'),
    dayName ? h('div', { style: { color: 'var(--muted)', fontSize: '13px' } }, dayName) : null,
    h('div', { style: { margin: '16px 0 20px', lineHeight: '1.55', fontSize: '15px' } }, msg),
    h('button', { class: 'btn', type: 'button', style: { width: '100%' }, onclick: () => overlay.remove() }, "Let's go 💪"));
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

/* ---------------- image compression ---------------- */
function compressImage(file, maxDim = 1000, quality = 0.5) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) { height = Math.round(height * maxDim / width); width = maxDim; }
        else if (height > maxDim) { width = Math.round(width * maxDim / height); height = maxDim; }
        const c = document.createElement('canvas');
        c.width = width; c.height = height;
        c.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* ============================================================
   STORAGE ADAPTER  —  Firebase mode OR Local mode
   ============================================================ */
let MODE = 'local';
let fb = null;            // firebase handles
let CURRENT = null;       // {uid, email}
let _lastLocalWrite = 0;  // timestamp of my last save — used to skip live re-render on my own changes
let _suppressScroll = false; // when true, mount() won't reset scroll to top (used during live re-renders)
const imgCache = new Map();
let vaultUnlocked = false;   // Access Vault re-auth gate; reset on sign-out and whenever you return to the home menu
let FRIENDS = [];            // [{name,email}] from Settings → Friends; used to offer a dropdown in share boxes
async function loadFriends() { try { const s = await DB.getSettings(); FRIENDS = Array.isArray(s.friends) ? s.friends : []; } catch (e) { FRIENDS = []; } }

async function initStorage() {
  // On localhost we always use local mode (with auto-login) for easy testing —
  // so firebase-config.js can stay ENABLED:true and the deployed site still syncs.
  const isLocalhost = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (!isLocalhost && FIREBASE.ENABLED && FIREBASE.config && !String(FIREBASE.config.apiKey).startsWith('PASTE')) {
    try {
      const appMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js');
      const authMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js');
      const fsMod = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js');
      const app = appMod.initializeApp(FIREBASE.config);
      // Persistent (IndexedDB) cache so writes are durable across app close/reopen — without it, a
      // quick burst of edits could be lost if the tab closed before syncing. Falls back to memory cache.
      let db;
      try {
        db = fsMod.initializeFirestore(app, { localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }) });
      } catch (e) {
        try { db = fsMod.getFirestore(app); } catch (e2) { db = fsMod.getFirestore(app); }
      }
      fb = { auth: authMod.getAuth(app), db, a: authMod, f: fsMod };
      MODE = 'firebase';
      return;
    } catch (e) {
      console.error('Firebase init failed, falling back to local mode', e);
    }
  }
  MODE = 'local';
}

/* ---- local helpers ---- */
const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
};
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

/* ---------------- AUTH ---------------- */
const Auth = {
  onChange(cb) {
    if (MODE === 'firebase') {
      fb.a.onAuthStateChanged(fb.auth, u => {
        CURRENT = u ? { uid: u.uid, email: u.email } : null;
        cb(CURRENT);
      });
    } else {
      const s = LS.get('mln_session', null);
      CURRENT = s;
      cb(CURRENT);
    }
  },
  async signUp(email, pass) {
    email = email.trim().toLowerCase();
    if (MODE === 'firebase') {
      await fb.a.createUserWithEmailAndPassword(fb.auth, email, pass);
      return;
    }
    const users = LS.get('mln_users', {});
    if (users[email]) throw new Error('An account with this email already exists.');
    users[email] = { hash: await sha256(email + '::' + pass) };
    LS.set('mln_users', users);
    CURRENT = { uid: 'local_' + (await sha256(email)).slice(0, 16), email };
    LS.set('mln_session', CURRENT);
    routeChanged();
  },
  async signIn(email, pass) {
    email = email.trim().toLowerCase();
    if (MODE === 'firebase') {
      await fb.a.signInWithEmailAndPassword(fb.auth, email, pass);
      return;
    }
    const users = LS.get('mln_users', {});
    const u = users[email];
    if (!u || u.hash !== await sha256(email + '::' + pass)) throw new Error('Wrong email or password.');
    CURRENT = { uid: 'local_' + (await sha256(email)).slice(0, 16), email };
    LS.set('mln_session', CURRENT);
    routeChanged();
  },
  async reset(email, newPass) {
    email = email.trim().toLowerCase();
    if (MODE === 'firebase') {
      await fb.a.sendPasswordResetEmail(fb.auth, email);
      return { emailed: true };
    }
    const users = LS.get('mln_users', {});
    if (!users[email]) throw new Error('No account found with this email on this device.');
    if (!newPass || newPass.length < 6) throw new Error('New password must be at least 6 characters.');
    users[email] = { hash: await sha256(email + '::' + newPass) };
    LS.set('mln_users', users);
    return { emailed: false };
  },
  async signOut() {
    if (MODE === 'firebase') { await fb.a.signOut(fb.auth); }
    else { localStorage.removeItem('mln_session'); CURRENT = null; routeChanged(); }
    imgCache.clear();
    vaultUnlocked = false;
  },
  // Re-verify the signed-in user's own password — used to unlock the Access Vault.
  async verifyPassword(pass) {
    const email = ((CURRENT && CURRENT.email) || '').trim().toLowerCase();
    if (!email || !pass) return false;
    if (MODE === 'firebase') {
      try { await fb.a.signInWithEmailAndPassword(fb.auth, email, pass); return true; } catch (e) { return false; }
    }
    const u = LS.get('mln_users', {})[email];
    return !!(u && u.hash === await sha256(email + '::' + pass));
  }
};

/* ---------------- DATA ---------------- */
/* categories that can be shared live across accounts (via the top-level `shared` collection) */
const SHARE_CATS = ['party', 'trips', 'shopping', 'events', 'appointments', 'todo'];
function myEmail() { return ((CURRENT && CURRENT.email) || '').trim().toLowerCase(); }
function cleanEmails(arr) { return Array.from(new Set((arr || []).map(e => String(e).trim().toLowerCase()).filter(Boolean))); }

const DB = {
  async listItems(cat) {
    if (MODE === 'firebase') {
      const { collection, getDocs, query, where } = fb.f;
      const snap = await getDocs(query(collection(fb.db, 'users', CURRENT.uid, 'items'), where('cat', '==', cat)));
      const byId = {};
      snap.forEach(d => byId[d.id] = { id: d.id, ...d.data() });
      // merge in shared items of this category (mine-and-shared, or shared with me)
      if (SHARE_CATS.includes(cat)) {
        try {
          const ss = await getDocs(query(collection(fb.db, 'shared'), where('participants', 'array-contains', myEmail())));
          ss.forEach(d => {
            const v = d.data();
            if (v.cat !== cat) return;
            byId[d.id] = { id: d.id, cat: v.cat, data: v.data, updatedAt: v.updatedAt, _shared: true, _ownerUid: v.ownerUid, _ownerEmail: v.ownerEmail, _amOwner: v.ownerUid === CURRENT.uid };
          });
        } catch (e) { /* shared collection may need its rule/index — fall back to private only */ }
      }
      return Object.values(byId).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    const all = LS.get('mln_items_' + CURRENT.uid, []);
    return all.filter(i => i.cat === cat).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },
  async getItem(cat, id) {
    if (MODE === 'firebase') {
      const { doc, getDoc } = fb.f;
      const d = await getDoc(doc(fb.db, 'users', CURRENT.uid, 'items', id));
      if (d.exists()) return { id: d.id, ...d.data() };
      if (SHARE_CATS.includes(cat)) {
        // the grocery singleton uses a per-owner shared id to avoid collisions
        const sharedId = (cat === 'shopping' && id === '_shoplist') ? (CURRENT.uid + '_shoplist') : id;
        try {
          const s = await getDoc(doc(fb.db, 'shared', sharedId));
          if (s.exists()) { const v = s.data(); return { id: s.id, cat: v.cat, data: v.data, updatedAt: v.updatedAt, _shared: true, _ownerUid: v.ownerUid, _ownerEmail: v.ownerEmail, _amOwner: v.ownerUid === CURRENT.uid }; }
        } catch (e) {}
      }
      return null;
    }
    return LS.get('mln_items_' + CURRENT.uid, []).find(i => i.id === id) || null;
  },
  async saveItem(item) {
    item.updatedAt = Date.now();
    _lastLocalWrite = Date.now();
    if (!item.id) item.id = uid();
    const sharedWith = (item.data && cleanEmails(item.data.sharedWith)) || [];
    const isShareable = SHARE_CATS.includes(item.cat);
    if (MODE === 'firebase') {
      const { doc, setDoc, deleteDoc } = fb.f;
      if (isShareable && sharedWith.length) {
        // live-shared: store in the top-level `shared` collection
        const ownerUid = item._ownerUid || CURRENT.uid;
        const ownerEmail = item._ownerEmail || myEmail();
        if (item.data) item.data.sharedWith = sharedWith;
        const participants = cleanEmails([ownerEmail, ...sharedWith]);
        // grocery is a singleton; give it a per-owner shared id so two people's lists don't collide
        const sid = (item.cat === 'shopping') ? (ownerUid + '_shoplist') : item.id;
        await setDoc(doc(fb.db, 'shared', sid), JSON.parse(JSON.stringify({ cat: item.cat, data: item.data, ownerUid, ownerEmail, participants, updatedAt: item.updatedAt })), { merge: true });
        // if I own it and a private copy lingers, remove it
        if (ownerUid === CURRENT.uid) {
          const privId = (item.cat === 'shopping') ? '_shoplist' : item.id;
          try { await deleteDoc(doc(fb.db, 'users', CURRENT.uid, 'items', privId)); } catch (e) {}
        }
        item.id = sid;
      } else {
        // private
        const privId = (item.cat === 'shopping') ? '_shoplist' : item.id;
        const { id, _shared, _ownerUid, _ownerEmail, _amOwner, ...rest } = item;
        // Firestore REJECTS undefined values and sparse-array holes — one bad field silently killed
        // the whole write. JSON round-trip strips undefined and fills holes with null, so saves never throw on shape.
        const clean = JSON.parse(JSON.stringify(rest));
        await setDoc(doc(fb.db, 'users', CURRENT.uid, 'items', privId), clean, { merge: true });
        // if it used to be shared (now un-shared), remove the shared copy
        if (isShareable) { try { await deleteDoc(doc(fb.db, 'shared', (item.cat === 'shopping') ? (CURRENT.uid + '_shoplist') : id)); } catch (e) {} }
        item.id = privId;
      }
    } else {
      const key = 'mln_items_' + CURRENT.uid;
      const all = LS.get(key, []);
      const idx = all.findIndex(i => i.id === item.id);
      if (idx >= 0) all[idx] = item; else all.push(item);
      LS.set(key, all);
    }
    return item;
  },
  async deleteItem(cat, id) {
    _lastLocalWrite = Date.now();
    if (MODE === 'firebase') {
      const { doc, deleteDoc } = fb.f;
      try { await deleteDoc(doc(fb.db, 'users', CURRENT.uid, 'items', id)); } catch (e) {}
      if (SHARE_CATS.includes(cat)) { try { await deleteDoc(doc(fb.db, 'shared', id)); } catch (e) {} }
    } else {
      const key = 'mln_items_' + CURRENT.uid;
      LS.set(key, LS.get(key, []).filter(i => i.id !== id));
    }
  },
  /* live listener on shared items I'm part of — fires cb whenever any of them change */
  watchShared(cb) {
    if (MODE !== 'firebase') return () => {};
    try {
      const { collection, query, where, onSnapshot } = fb.f;
      return onSnapshot(query(collection(fb.db, 'shared'), where('participants', 'array-contains', myEmail())), () => cb(), () => {});
    } catch (e) { return () => {}; }
  },
  /* images stored separately to dodge document-size limits */
  async saveImage(dataUrl) {
    const id = uid();
    if (MODE === 'firebase') {
      const { doc, setDoc } = fb.f;
      await setDoc(doc(fb.db, 'users', CURRENT.uid, 'images', id), { d: dataUrl });
    } else {
      const imgs = LS.get('mln_images_' + CURRENT.uid, {});
      imgs[id] = dataUrl;
      LS.set('mln_images_' + CURRENT.uid, imgs);
    }
    imgCache.set(id, dataUrl);
    return id;
  },
  async getImage(id) {
    if (!id) return null;
    if (imgCache.has(id)) return imgCache.get(id);
    let d = null;
    if (MODE === 'firebase') {
      const { doc, getDoc } = fb.f;
      const s = await getDoc(doc(fb.db, 'users', CURRENT.uid, 'images', id));
      d = s.exists() ? s.data().d : null;
    } else {
      d = LS.get('mln_images_' + CURRENT.uid, {})[id] || null;
    }
    if (d) imgCache.set(id, d);
    return d;
  },
  /* shopping saved-items library (simple string list) */
  async getLibrary() {
    const it = await this.getItem('_library', '_shopping_lib');
    return it ? it.data.items : [];
  },
  async setLibrary(items) {
    await this.saveItem({ id: '_shopping_lib', cat: '_library', data: { items } });
  },
  /* app settings */
  async getSettings() {
    const it = await this.getItem('_settings', '_settings');
    return Object.assign({ leadMinutes: 60, notify: false, telegramChatId: '', telegramMoneyChatId: '', telegramToken: '', todoLeadDays: 0, scheduleLeadMinutes: 60 }, it ? it.data : {});
  },
  async saveSettings(data) {
    await this.saveItem({ id: '_settings', cat: '_settings', data });
  },
  /* shopping categories (e.g. hotpot, bbq) */
  async getShopCats() {
    const it = await this.getItem('_shopcats', '_shopcats');
    return it ? (it.data.items || []) : [];
  },
  async setShopCats(items) {
    await this.saveItem({ id: '_shopcats', cat: '_shopcats', data: { items } });
  },
  /* shared cards: a public top-level "shares" collection anyone with the code can read */
  async createShare(payload) {
    const code = uid() + uid();
    if (MODE === 'firebase') {
      const { doc, setDoc } = fb.f;
      await setDoc(doc(fb.db, 'shares', code), Object.assign({ at: Date.now() }, payload));
    } else {
      const all = LS.get('mln_shares', {});
      all[code] = Object.assign({ at: Date.now() }, payload);
      LS.set('mln_shares', all);
    }
    return code;
  },
  async getShare(code) {
    if (MODE === 'firebase') {
      const { doc, getDoc } = fb.f;
      const s = await getDoc(doc(fb.db, 'shares', code));
      return s.exists() ? s.data() : null;
    }
    return LS.get('mln_shares', {})[code] || null;
  }
};

/* ============================================================
   CATEGORIES
   ============================================================ */
const CATS = [
  { key: 'quick', name: 'Quick Note', emoji: '📝' },
  { key: 'todo', name: 'To-Do List', emoji: '✅' },
  { key: 'mysched', name: 'My Schedule', singular: 'Schedule', emoji: '📅' },
  { key: 'events', name: 'Events', singular: 'Event', emoji: '📅', hidden: true },
  { key: 'appointments', name: 'Appointments', singular: 'Appointment', emoji: '🗓️', hidden: true },
  { key: 'reminder', name: 'Reminder', singular: 'Reminder', emoji: '⏰' },
  { key: 'schedule', name: 'Weekly Schedule', emoji: '🕒', hidden: true },
  { key: 'workout', name: 'Workout', singular: 'Workout Day', emoji: '💪' },
  { key: 'running', name: 'Running', singular: 'Activity', emoji: '🏃' },
  { key: 'carpark', name: 'Car Park', singular: 'Parking Spot', emoji: '🅿️' },
  { key: 'records', name: 'Personal Records', emoji: '🔐' },
  { key: 'memberships', name: 'Memberships', emoji: '💳' },
  { key: 'vault', name: 'Access Vault', singular: 'Login', emoji: '🔑' },
  { key: 'tax', name: 'Tax Receipts', emoji: '💵' },
  { key: 'expenses', name: 'Expenses', singular: 'Expense', emoji: '💸' },
  { key: 'party', name: 'Party Planner', emoji: '🎉' },
  { key: 'trips', name: 'Trip Planner', emoji: '🧳', hidden: true }, // retired — trips now live in My Schedule (Type: Trip)
  { key: 'shopping', name: 'Grocery Planner', emoji: '🛒' },
  { key: 'buy', name: 'Shopping', singular: 'Item', emoji: '🛍️' },
  { key: 'exercise', name: 'Exercise', singular: 'Exercise', emoji: '🏋️', hidden: true },
  { key: 'shopitem', name: 'Saved Item', emoji: '🏷️', hidden: true },
  { key: 'tripcat', name: 'Trip Area', emoji: '🏷️', hidden: true },
  { key: 'activity', name: 'Activity', emoji: '📌', hidden: true },
  { key: 'recipes', name: 'Recipes', emoji: '🍳' },
  { key: 'warranty', name: 'Warranty Tracker', emoji: '🧾' },
  { key: 'worldcup', name: 'Premier League', emoji: '⚽' }
];
const catName = k => (CATS.find(c => c.key === k) || {}).name || k;
/* singular label for editor/detail titles — uses an explicit `singular` if set, else drops a trailing "s" */
const catSingular = k => { const c = CATS.find(c => c.key === k) || {}; return c.singular || (c.name || k).replace(/s$/, ''); };

/* plain-English guide shown in Settings → Categories: what each notebook is for and how its
   reminders (if any) work. `reminders: null` = this category never sends anything. */
const CAT_GUIDE = {
  quick: { what: 'Freeform notes with rich text and a sketch pad — for quick jots, lists or a doodle.', unique: 'The only category with a built-in drawing pad — you can sketch, not just type.', reminders: null },
  todo: { what: 'Checklists where each item can carry its own due date; tick things off as you go.', unique: 'Every item can have its own due date and reminder — not one deadline for the whole list.', reminders: 'You set one time per list ("Remind me at"). On each item\'s due date, a nudge is sent to your Telegram at that time.' },
  mysched: { what: 'All your events, appointments and recurring activities in one place. Each card is one-time or recurring (daily, weekly, monthly or yearly), with a date/time, location and map link. One-time cards move to the Past tab the day after.', unique: 'One category for everything scheduled — a dentist visit, a birthday every year, piano class every Tuesday — with reminders that repeat automatically for recurring cards.', reminders: 'Up to two Telegram reminders before it starts (per occurrence for recurring cards), plus an optional before-it-ends reminder for pick-ups. Location-aware: includes distance and drive time. Tap 🔕 to cancel one: it leaves Upcoming and waits under the Cancelled tab until you tap 🔔 to put it back.' },
  events: { what: 'One-off events with a date, time and location (with a map link). An event moves to the Past tab the day after it happens.', unique: 'Reminders are location-aware — they tell you how far away you are and the drive time so you leave on time.', reminders: 'Up to two Telegram reminders before it starts. If you added a location, the reminder also tells you how far away you are and the drive time. In the list, tap "I\'m here" once you arrive to stop them.' },
  appointments: { what: 'Same as Events, worded for appointments — date, time, location and map link, with a Past tab.', unique: 'Re-book in seconds: duplicate a past appointment to make the same one again.', reminders: 'Up to two Telegram reminders before it starts, including distance and drive time when a location is set. Tap "I\'m here" in the list to stop them once you arrive.' },
  reminder: { what: 'Standalone recurring reminders. Choose Once, Weekly, Every 2 weeks or Monthly, and how often it should repeat once it goes off.', unique: 'It nags — keeps pinging every couple of hours until you actually turn it off, so nothing slips.', reminders: 'This is the whole point of the category: it fires to Telegram on the due date/time and keeps nudging (e.g. every 2 or 4 hours) until you tap "Turn off" — it does not give up at the end of the day, so an ignored reminder is still there, and still asking, the next morning. A card only shows under the Due tab while it\'s actually going off.' },
  schedule: { what: 'Recurring weekly sessions (e.g. Piano every Tue 4–5pm). The app auto-creates the upcoming dates for you.', unique: 'Set the weekly pattern once and it rolls out the actual dates itself — plus a "before it ends" reminder for pick-ups.', reminders: 'Up to two Telegram reminders before each session starts, plus an optional reminder before it ends — handy for pick-ups.' },
  workout: { what: 'Plan workout days by weekday, each with exercises (sets × reps or seconds) and an optional video link. The Upcoming tab shows the next 7 days; tick exercises and tap Complete to log the day, tracked in Progress.', unique: 'A full training tracker: attach a demo video to each exercise and keep a completion history of every day you trained.', reminders: 'No Telegram reminders — it\'s an in-app tracker you open when you train.' },
  running: { what: 'Your watch\'s workouts, pulled in from Strava — runs, walks and rides with distance, pace, duration and heart rate. Connect once, then tap Sync now whenever you want the latest.', unique: 'The only category fed by your watch rather than typed in: heart rate comes from the wrist, which no phone can measure.', reminders: null },
  carpark: { what: 'Remember where you parked. Snap the pillar or level sign and the card saves the photo, reads the lot number, and records the time and your GPS position.', unique: 'One tap captures everything — photo, lot, time, location — and later walks you back to your car with Google Maps.', reminders: null },
  records: { what: 'Store bank account details and addresses so they\'re easy to copy and share when needed.', unique: 'One tap copies the full bank/address details, ready to paste or WhatsApp — no retyping.', reminders: null },
  vault: { what: 'A password store — platform, username, password — kept behind your account password, which it asks for every time you open it.', unique: 'The only category locked behind your password on every open, with passwords masked until you reveal them.', reminders: null },
  memberships: { what: 'Keep membership cards and numbers with a photo of the card, and reorder them by priority.', unique: 'Snap the physical card and drag your most-used ones to the top.', reminders: null },
  tax: { what: 'File receipts by year and category with a photo, ready for tax time.', unique: 'Auto-organises receipts by tax year and category, so filing season is just a scroll.', reminders: null },
  expenses: { what: 'Two things that both cost you money: what goes out every month — Netflix, rent, insurance, an allowance you send home — and money owed between you and other people, either way round. The Monthly tab is your categories: make the ones you actually use, Entertainment or Bills or Allowance to family, then go into one to add what you pay. Nothing comes built in. Money owed takes a payment at a time, so a card carries what is LEFT, not what it started at.', unique: 'The Due tab is the one to open first: money owed that is late or close to its date, and monthly costs whose reminder is about to go off, soonest first, with the buttons to deal with them on the row. The Summary tab answers the other questions: what do I pay every month and for what, and who do I owe what, netted off person by person, so someone who owes you on one thing and is owed on another shows up once, for the difference. A cost whose amount changes — electricity, water — can be tagged so it is never counted as a firm figure: every total built from one carries a ≈.', reminders: 'A money reminder lives on the card itself, not in Reminders, so bills and debts never get mixed in with the rest. It is a Reminder card in every respect — the same When (once, weekly, every 2 weeks, monthly), the same day and time, and the same choice of going once or nudging every 30 minutes to 4 hours until you tap "Turn off" — run by the same code, so the two can never behave differently. Money owed also gets a weekly nudge while it stays past its date. Settings → Telegram can take a second chat ID just for these, so money has its own thread.' },
  party: { what: 'Plan a party — guests, budget, things to buy and games — and share it live with family by email.', unique: 'Live co-planning — everyone you invite edits the same party in real time.', reminders: null },
  trips: { what: 'Plan local or overseas trips: flights, travellers and their tickets, hotel check-in/out and a packing list. Can be shared live with your group.', unique: 'Keeps each traveller\'s ticket / boarding-pass QR in one place so it\'s ready at the airport.', reminders: 'Switched on in Settings → Trip Reminders and applied to every trip — Telegram alerts timed off departure, the return flight, and hotel check-in/out.' },
  buy: { what: 'One running list of things you need to buy — type the item, tap Add. Tick it off once you\'ve bought it, and add the shop, price or a note by tapping the item.', unique: 'Not groceries: the bigger one-off things you keep meaning to buy. Marks items Urgent or Soon and totals up roughly what the list will cost you.', reminders: null },
  shopping: { what: 'A shared grocery list for the household — whoever adds an item, everyone sees it. You can also save regular items with prices by shop.', unique: 'One list the whole household updates live, plus price-per-shop so you know where it\'s cheaper.', reminders: 'No timed reminders. It\'s a live shared list; set who it\'s shared with in Settings.' },
  recipes: { what: 'Save recipes with ingredients, step-by-step method and photos; share any recipe to WhatsApp neatly formatted.', unique: 'Shares to WhatsApp as a clean, formatted recipe — not a wall of plain text.', reminders: null },
  warranty: { what: 'Track what you bought, where, and when the warranty expires, with the receipt photo. Cards flag Active / Expiring soon / Expired.', unique: 'Works out the warranty status for you and flags anything expiring soon.', reminders: 'No Telegram push — it shows the expiry status visually in the app.' },
  worldcup: { what: 'Live Premier League scores, fixtures and the league table. Read-only.', unique: 'The only category that fills itself in — live match data pulled in automatically, nothing to enter.', reminders: 'Turn on "Premier League score alerts" in Settings for live goal and full-time updates pushed to Telegram.' }
};

/* ---------------- generic form widgets ---------------- */
function field(label, obj, key, opts = {}) {
  const input = opts.type === 'textarea'
    ? h('textarea', { placeholder: opts.placeholder || '', oninput: e => obj[key] = e.target.value }, obj[key] || '')
    : h('input', {
        type: opts.type || 'text', placeholder: opts.placeholder || '',
        inputmode: opts.inputmode, step: opts.step,
        class: key === 'title' ? 'title-input' : null,
        autocapitalize: /^(email|url|tel|password)$/.test(opts.type || '') ? 'none' : (key === 'title' ? 'words' : null),
        value: obj[key] != null ? obj[key] : '',
        oninput: e => obj[key] = opts.type === 'number' ? e.target.value : e.target.value
      });
  return h('div', { class: 'field' },
    label && h('label', null, label),
    input,
    opts.hint && h('div', { class: 'hint' }, opts.hint));
}
/* password entry with a show/hide toggle (used by the Access Vault editor) */
function passwordField(label, obj, key) {
  const input = h('input', { type: 'password', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false',
    placeholder: 'Password', value: obj[key] != null ? obj[key] : '', style: { flex: '1', minWidth: '0' },
    oninput: e => obj[key] = e.target.value });
  const toggle = h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
    onclick: () => { const show = input.type === 'password'; input.type = show ? 'text' : 'password'; toggle.textContent = show ? 'Hide' : 'Show'; } }, 'Show');
  return h('div', { class: 'field' }, label && h('label', null, label),
    h('div', { style: { display: 'flex', gap: '6px' } }, input, toggle));
}
function selectField(label, obj, key, options, onchange) {
  const sel = h('select', {
    onchange: e => { obj[key] = e.target.value; onchange && onchange(e.target.value); }
  }, options.map(o => h('option', { value: o.value, selected: obj[key] === o.value ? 'selected' : null }, o.label)));
  if (obj[key] == null) obj[key] = options[0].value;
  return h('div', { class: 'field' }, label && h('label', null, label), sel);
}
function toggleField(label, obj, key) {
  const btn = h('button', { class: 'btn small ' + (obj[key] ? '' : 'secondary'), type: 'button' },
    obj[key] ? '★ Favourite' : '☆ Mark favourite');
  btn.onclick = () => { obj[key] = !obj[key]; btn.className = 'btn small ' + (obj[key] ? '' : 'secondary'); btn.textContent = obj[key] ? '★ Favourite' : '☆ Mark favourite'; };
  return h('div', { class: 'field' }, btn);
}
/* a per-card reminder control: on/off toggle that reveals a "minutes before" number input.
   defOn = whether the toggle starts ON for a brand-new card. */
function remindRow(data, onKey, minKey, label, hint, defMin, defOn) {
  if (data[onKey] == null) data[onKey] = !!defOn;
  if (data[minKey] == null) data[minKey] = defMin;
  const on = () => data[onKey] !== false;
  const minRow = h('div', { class: 'field', style: { marginTop: '6px', display: on() ? '' : 'none' } },
    h('label', null, 'Minutes before'),
    h('input', { type: 'number', inputmode: 'numeric', min: '1', step: '1', value: data[minKey],
      oninput: e => { const v = parseInt(e.target.value, 10); data[minKey] = (isNaN(v) || v < 1) ? '' : v; } }),
    hint ? h('div', { class: 'hint' }, hint) : null);
  const lbl = () => (on() ? '✓ ' : '') + label;
  const b = h('button', { class: 'btn small ' + (on() ? '' : 'secondary'), type: 'button' }, lbl());
  b.onclick = () => { data[onKey] = !on(); b.className = 'btn small ' + (on() ? '' : 'secondary'); b.textContent = lbl(); minRow.style.display = on() ? '' : 'none'; };
  return h('div', null, h('div', { class: 'field', style: { marginTop: '8px' } }, b), minRow);
}
/* reminder row with a value + unit (minutes/hours/days). Canonical total-minutes is kept in minKey
   so the reminder engine stays unchanged; valKey/unitKey remember what the user typed. */
function remindUnitRow(data, onKey, valKey, unitKey, minKey, label, suffix, defVal, defUnit, defOn, units) {
  units = units || ['minutes', 'hours', 'days'];
  const FACTOR = { minutes: 1, hours: 60, days: 1440 };
  if (data[onKey] == null) data[onKey] = !!defOn;
  if (data[valKey] == null || data[valKey] === '') {
    // adopt a legacy minutes-only value if one exists, else the default
    const legacy = parseInt(data[minKey], 10);
    if (legacy > 0) {
      if (legacy % 1440 === 0 && units.includes('days')) { data[valKey] = legacy / 1440; data[unitKey] = 'days'; }
      else if (legacy % 60 === 0 && legacy >= 60) { data[valKey] = legacy / 60; data[unitKey] = 'hours'; }
      else { data[valKey] = legacy; data[unitKey] = 'minutes'; }
    } else { data[valKey] = defVal; data[unitKey] = data[unitKey] || defUnit; }
  }
  if (!units.includes(data[unitKey])) data[unitKey] = units[0];
  const sync = () => { const v = parseInt(data[valKey], 10); data[minKey] = (v > 0) ? v * (FACTOR[data[unitKey]] || 1) : ''; };
  sync();
  const on = () => data[onKey] !== false;
  const row = h('div', { class: 'field', style: { marginTop: '6px', display: on() ? '' : 'none' } },
    h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
      h('input', { type: 'number', inputmode: 'numeric', min: '1', step: '1', style: { flex: '1', minWidth: '0' }, value: data[valKey],
        oninput: e => { const v = parseInt(e.target.value, 10); data[valKey] = (isNaN(v) || v < 1) ? '' : v; sync(); } }),
      h('select', { style: { width: '110px', flex: 'none' }, onchange: e => { data[unitKey] = e.target.value; sync(); } },
        ...units.map(u => h('option', { value: u, selected: data[unitKey] === u ? 'selected' : null }, u))),
      h('span', { style: { fontSize: '12.5px', color: 'var(--muted)', flex: 'none' } }, suffix)));
  const lbl = () => (on() ? '✓ ' : '') + label;
  const b = h('button', { class: 'btn small ' + (on() ? '' : 'secondary'), type: 'button' }, lbl());
  b.onclick = () => { data[onKey] = !on(); b.className = 'btn small ' + (on() ? '' : 'secondary'); b.textContent = lbl(); row.style.display = on() ? '' : 'none'; };
  return h('div', null, h('div', { class: 'field', style: { marginTop: '8px' } }, b), row);
}

/* editable list of simple strings */
function stringList(obj, key, placeholder) {
  if (!Array.isArray(obj[key])) obj[key] = [];
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    obj[key].forEach((val, i) => {
      const inp = h('input', { value: val, placeholder, oninput: e => obj[key][i] = e.target.value });
      const row = h('div', { class: 'field', style: { marginBottom: '8px' } },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          inp,
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this item?')) return; obj[key].splice(i, 1); draw(); } }, '✕')));
      wrap.appendChild(row);
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { obj[key].push(''); draw(); } }, '+ Add'));
  }
  draw();
  return wrap;
}

/* "Share with" editor: people's login emails. Offers a dropdown of saved Friends (Settings →
   Friends) so you don't have to type; still allows typing an email manually. onChange optional. */
function shareWithEditor(obj, onChange) {
  if (!Array.isArray(obj.sharedWith)) obj.sharedWith = [];
  const wrap = h('div');
  const changed = () => { if (onChange) onChange(); };
  const friendName = (em) => { const f = FRIENDS.find(x => (x.email || '').toLowerCase() === (em || '').toLowerCase()); return f ? f.name : ''; };
  function draw() {
    wrap.innerHTML = '';
    obj.sharedWith.forEach((em, i) => {
      const nm = friendName(em);
      wrap.appendChild(h('div', { class: 'field', style: { marginBottom: '8px' } },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('input', { class: 'grow', type: 'email', autocapitalize: 'none', inputmode: 'email', placeholder: 'their login email (e.g. name@gmail.com)',
            value: em, oninput: e => { obj.sharedWith[i] = e.target.value.trim().toLowerCase(); changed(); } }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { obj.sharedWith.splice(i, 1); draw(); changed(); } }, '✕')),
        nm ? h('div', { class: 'hint', style: { marginTop: '2px' } }, '👤 ' + nm) : null));
    });
    const taken = obj.sharedWith.map(e => (e || '').toLowerCase());
    const avail = FRIENDS.filter(f => f.email && !taken.includes(f.email.toLowerCase()));
    if (avail.length) {
      const sel = h('select', { onchange: e => { if (e.target.value) { obj.sharedWith.push(e.target.value); draw(); changed(); } } },
        h('option', { value: '' }, '+ Add from your friends…'),
        ...avail.map(f => h('option', { value: f.email }, (f.name || f.email) + ' — ' + f.email)));
      wrap.appendChild(h('div', { class: 'field' }, sel));
    }
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { obj.sharedWith.push(''); draw(); changed(); } }, FRIENDS.length ? '+ Add someone else' : '+ Add person'));
    if (!FRIENDS.length) wrap.appendChild(h('div', { class: 'hint', style: { marginTop: '4px' } }, 'Tip: save people in ⚙ Settings → Friends to pick them from a dropdown here.'));
  }
  draw();
  return wrap;
}

/* single image picker -> stores image id in obj[key] */
function imagePicker(obj, key, opts) {
  if (!Array.isArray(obj[key])) obj[key] = obj[key] ? [obj[key]] : [];
  return imageMulti(obj, key, false, opts || {});
}
function imageMulti(obj, key, multiple = true, opts = {}) {
  if (!Array.isArray(obj[key])) obj[key] = [];
  const box = h('div', { class: 'imgbox' + (opts.compact ? ' compact' : '') });
  function uploadTile(icon, capture) {
    const props = { type: 'file', accept: 'image/*',
      onchange: async e => {
        const f = e.target.files[0]; if (!f) return;
        const lbl = e.target.closest('.upload'); if (lbl) lbl.textContent = '…';
        const data = await compressImage(f);
        const imgId = await DB.saveImage(data);
        obj[key].push(imgId); draw();
        // let the caller react to a freshly added photo (Tax Receipts reads it and fills the form)
        if (opts.onAdd) { try { await opts.onAdd(data, imgId); } catch (err) {} }
      } };
    if (capture) props.capture = 'environment';
    return h('label', { class: 'upload' }, icon, h('input', props));
  }
  async function draw() {
    box.innerHTML = '';
    for (const id of obj[key]) {
      const src = await DB.getImage(id);
      box.appendChild(h('div', { class: 'img-wrap' },
        h('img', { src: src || '', onclick: () => src && openLightbox(src) }),
        h('button', { class: 'rm', type: 'button', onclick: () => { if (!confirmDel('Remove this photo?')) return; obj[key] = obj[key].filter(x => x !== id); draw(); } }, '✕')));
    }
    if (multiple || obj[key].length === 0) {
      box.appendChild(uploadTile('📷', true));  // take a photo (camera)
      box.appendChild(uploadTile('+', false));   // choose existing
    }
  }
  draw();
  return box;
}

/* convert a Quick Note's rich-text HTML into WhatsApp's own formatting so it looks the same
   when pasted/sent: *bold*, _italic_, ~strike~, "• " bullets. (WhatsApp has no underline/highlight.) */
function htmlToWhatsApp(html) {
  if (!html) return '';
  let s = html;
  s = s.replace(/<\s*br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|h[1-6])\s*>/gi, '\n');
  s = s.replace(/<\s*(p|div|h[1-6])[^>]*>/gi, '');
  s = s.replace(/<\s*li[^>]*>/gi, '• ').replace(/<\/li\s*>/gi, '\n');
  s = s.replace(/<\/?(ul|ol)[^>]*>/gi, '');
  s = s.replace(/<\s*(b|strong)[^>]*>/gi, '*').replace(/<\/(b|strong)\s*>/gi, '*');
  s = s.replace(/<\s*(i|em)[^>]*>/gi, '_').replace(/<\/(i|em)\s*>/gi, '_');
  s = s.replace(/<\s*(s|strike|del)[^>]*>/gi, '~').replace(/<\/(s|strike|del)\s*>/gi, '~');
  s = s.replace(/<\/?(u|mark|span)[^>]*>/gi, ''); // no WhatsApp equivalent — keep the text only
  s = s.replace(/<[^>]+>/g, '');                  // strip anything else
  const ta = document.createElement('textarea'); ta.innerHTML = s; s = ta.value; // decode entities
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function shareNoteToWhatsApp(data) {
  const title = (data.title || '').trim();
  const body = htmlToWhatsApp(data.bodyHtml || data.body || '');
  if (!body && data.strokes && data.strokes.length) { toast('Handwritten notes can’t be shared as text.'); return; }
  const text = [title ? '*' + title + '*' : '', body].filter(Boolean).join('\n\n');
  if (!text) { toast('Nothing to share yet.'); return; }
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
}
/* format a recipe as WhatsApp text (bold headings, bullets, numbered steps) close to how it was entered */
function shareRecipeToWhatsApp(data) {
  const lines = ['🍳 *' + ((data.title || 'Recipe').trim()) + '*'];
  const ings = (data.ingredients || []).map(x => typeof x === 'string' ? x : ((x && x.name) || '')).filter(s => s && s.trim());
  if (ings.length) { lines.push('', '*Ingredients*'); ings.forEach(i => lines.push('• ' + i.trim())); }
  const steps = data.steps || [];
  if (steps.length) {
    lines.push('', '*Steps*');
    steps.forEach((st, i) => {
      const header = (st.header || '').trim();
      lines.push((i + 1) + '.' + (header ? ' *' + header + '*' : ''));
      (Array.isArray(st.points) ? st.points : (st.text ? [st.text] : [])).filter(p => p && p.trim())
        .forEach(p => lines.push('   – ' + p.trim()));
    });
  }
  const buys = (data.buy || []).filter(b => b && (b.item || b.shop || b.contact || b.phone));
  if (buys.length) {
    lines.push('', '*Where to buy*');
    buys.forEach(b => { const info = [b.shop, b.contact, b.phone].filter(Boolean).join(' · '); lines.push('• ' + [b.item, info].filter(Boolean).join(': ')); });
  }
  if (data.notes && data.notes.trim()) lines.push('', '*Notes*', data.notes.trim());
  if (data.videoUrl) lines.push('', '🎥 Video: ' + data.videoUrl);
  if (data.refUrl) lines.push('🔗 Reference: ' + data.refUrl);
  const text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank');
}

/* ---------------- per-category EDITORS ----------------
   each returns a DOM fragment; inputs mutate `data` directly */
function buildEditor(cat, data, amOwner) {
  if (amOwner === undefined) amOwner = true;
  const F = h('div');
  const a = (...n) => add(F, n);
  switch (cat) {
    case 'recipes': {
      a(field('Recipe title', data, 'title', { placeholder: 'e.g. Chicken Rice' }));
      a(h('div', { class: 'section-title' }, 'Finished dish photo'));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Snap or add the ready dish — this is the photo shown on the Recipes page.'));
      a(imagePicker(data, 'images'));
      a(h('div', { class: 'section-title' }, 'Ingredients'));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 10px' } }, 'Add a photo to each ingredient if you like — or leave it empty.'));
      a(ingredientsEditor(data));
      a(h('div', { class: 'section-title' }, 'Cooking steps'));
      a(stepsEditor(data));
      a(h('div', { class: 'section-title' }, 'Links'));
      a(field('Video URL', data, 'videoUrl', { type: 'url', placeholder: 'https://youtube.com/…' }));
      a(field('Reference URL', data, 'refUrl', { type: 'url', placeholder: 'https://…' }));
      a(h('div', { class: 'section-title' }, 'Where to buy'));
      a(whereToBuyEditor(data));
      a(h('div', { class: 'section-title' }, 'Notes'));
      a(field('My notes', data, 'notes', { type: 'textarea', placeholder: 'Anything you want to remember…' }));
      break;
    }
    case 'carpark': {
      // one tap: photo + read the lot sign + timestamp of the picture + GPS position
      const snapInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' }, onchange: async e => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        toast('🅿 Saving your spot…');
        try {
          const res = await readParkingSnap(f, data);
          rerenderEditor('carpark', data);
          toast(res.pos ? ('🅿 Spot saved' + (data.lot ? ' — ' + data.lot : '') + ' 📍') : '🅿 Saved — GPS unavailable, allow location access');
        } catch (err) { toast('⚠ Could not process that photo.'); }
        e.target.value = '';
      } });
      a(h('div', { class: 'field' }, snapInput,
        h('button', { class: 'btn', type: 'button', style: { width: '100%' }, onclick: () => snapInput.click() }, '📷 Snap my parking spot'),
        h('div', { class: 'hint', style: { marginTop: '6px' } }, 'One tap saves the photo, reads the lot sign, and records the time and your GPS position.')));
      a(field('Lot / spot', data, 'lot', { placeholder: 'e.g. Level B2 · Zone C · Pillar 34' }));
      a(field('Parked at', data, 'when', { type: 'datetime-local' }));
      a(field('Building / place', data, 'location', { placeholder: 'e.g. 1 Utama Shopping Centre',
        hint: 'Filled in from your GPS position — correct it here if it named the wrong place.' }));
      a(h('div', { class: 'field' }, h('label', null, 'GPS position'),
        h('div', { class: 'hint', style: { margin: '2px 0 6px' } },
          (typeof data.lat === 'number')
            ? ('📍 ' + data.lat.toFixed(5) + ', ' + data.lng.toFixed(5) + (data.address ? ' — ' + data.address : ''))
            : 'No GPS position yet.'),
        h('button', { class: 'btn small secondary', type: 'button', onclick: async e => {
          const b = e.target; b.disabled = true; b.textContent = 'Locating…';
          const pos = await currentPosition();
          if (pos) {
            data.lat = pos.lat; data.lng = pos.lon;
            data.map = pos.lat.toFixed(6) + ',' + pos.lon.toFixed(6); data._coordSrc = data.map;
            const w = await whereAmI(pos.lat, pos.lon);
            if (w.name) { data.location = w.name; data.address = w.address; }
            rerenderEditor('carpark', data); toast('📍 Location updated');
          } else { b.disabled = false; b.textContent = '📍 Use my current location'; toast('⚠ GPS unavailable — allow location access'); }
        } }, '📍 Use my current location')));
      a(h('div', { class: 'section-title' }, 'Photo'));
      a(imagePicker(data, 'images'));
      a(field('Notes', data, 'notes', { type: 'textarea', placeholder: 'e.g. near lift lobby A' }));
      break;
    }
    case 'records': {
      a(selectField('Record type', data, 'recType',
        [{ value: 'bank', label: 'Bank account' }, { value: 'address', label: 'Address' }],
        () => rerenderEditor(cat, data)));
      a(field('Label', data, 'title', { placeholder: data.recType === 'address' ? 'e.g. Home address' : 'e.g. Maybank savings' }));
      if (data.recType === 'address') {
        a(field('Recipient name', data, 'recipient', {}));
        a(field('Full address', data, 'address', { type: 'textarea', placeholder: 'Street, city, postcode, country' }));
        a(field('Phone', data, 'phone', { type: 'tel' }));
      } else {
        a(field('Bank name', data, 'bank', {}));
        a(field('Account name', data, 'accName', {}));
        a(field('Account number', data, 'accNo', { inputmode: 'numeric' }));
        a(field('SWIFT / extra', data, 'swift', {}));
      }
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      break;
    }
    case 'vault': {
      a(field('Platform name', data, 'platform', { placeholder: 'e.g. Gmail, Maybank2u, Netflix' }));
      a(field('Username', data, 'username', { placeholder: 'e.g. email / login ID' }));
      a(passwordField('Password', data, 'password'));
      a(field('Notes (optional)', data, 'notes', { type: 'textarea' }));
      break;
    }
    case 'memberships': {
      a(field('Title', data, 'title', { placeholder: 'e.g. Golf Club / AIA' }));
      a(field('Member name', data, 'member', {}));
      a(field('Membership number', data, 'number', {}));
      a(h('div', { class: 'section-title' }, 'Card / screenshot'));
      a(imagePicker(data, 'images'));
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      break;
    }
    case 'party': {
      a(field('Party event name', data, 'title', { placeholder: "e.g. Preston's birthday" }));
      if (amOwner) {
        a(h('div', { class: 'section-title' }, 'Share this party with (live)'));
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Add the login email of anyone you want to see & edit this party in real time. Leave empty to keep it private.'));
        a(shareWithEditor(data));
      } else {
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, '👥 Shared with you — you can edit the details; only the owner can change who it\'s shared with.'));
      }
      a(h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', null, 'Event date'), h('input', { type: 'date', value: data.eventDate || '', oninput: e => data.eventDate = e.target.value })),
        h('div', { class: 'field' }, h('label', null, 'Start time'), h('input', { type: 'time', value: data.startTime || '', oninput: e => data.startTime = e.target.value }))));
      a(selectField('Location', data, 'locType',
        [{ value: 'My house', label: 'My house' }, { value: 'Other', label: 'Other location' }],
        () => rerenderEditor(cat, data)));
      if (data.locType === 'Other') a(field('Where', data, 'location', { placeholder: 'Venue / address' }));
      const totalSpan = h('span');
      const updTotal = () => {
        const ad = parseInt(data.adults) || 0, kd = parseInt(data.kids) || 0;
        totalSpan.textContent = (ad + kd) + ' pax — ' + ad + ' adults; ' + kd + ' kids';
      };
      const numInput = (key) => h('input', { type: 'number', inputmode: 'numeric', placeholder: '0',
        value: data[key] != null ? data[key] : '', oninput: e => { data[key] = e.target.value; updTotal(); } });
      a(h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', null, 'Adults'), numInput('adults')),
        h('div', { class: 'field' }, h('label', null, 'Kids'), numInput('kids'))));
      updTotal();
      a(h('div', { class: 'field' }, h('label', null, 'Total guests'), h('div', { class: 'total-box' }, totalSpan)));
      a(field('Budget', data, 'budget', { placeholder: 'RM' }));
      a(field('Theme', data, 'theme', {}));
      a(h('div', { class: 'section-title' }, 'Guest list'));
      a(stringList(data, 'guestList', 'Guest name'));
      a(h('div', { class: 'section-title' }, 'Food menu'));
      const planHost = h('div');
      const drawPlan = () => {
        planHost.innerHTML = '';
        const c = foodPlanCard(data);
        if (c) planHost.appendChild(c);
      };
      a(planHost);
      /* Renaming or adding a dish changes what a step can be tied to, so the
         step list is redrawn alongside the timeline. */
      const prepEd = prepStepEditor(data, () => drawPlan());
      a(foodMenuEditor(data, () => { drawPlan(); prepEd.redraw(); }));
      a(h('div', { class: 'section-title' }, 'Items to prepare'));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } },
        'Give each one a time to finish by, and tie it to a dish if it is part of one — the sauce in the morning, the bread in the oven at six. They all show on the timeline above.'));
      a(prepEd);
      drawPlan();
      a(h('div', { class: 'section-title' }, 'Drinks'));
      a(stringList(data, 'drinks', 'e.g. Orange juice'));
      a(h('div', { class: 'section-title' }, 'Items to buy'));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } },
        'Everything here is added to your household grocery list when you save, so whoever is at the shop sees it. Tick it off there and it shows as bought here.'));
      PARTY_BUY.forEach(g => {
        a(h('div', { class: 'sub-title' }, g.emoji + ' ' + g.label));
        a(partyBuyEditor(data, g.key, g.ph));
      });
      a(h('div', { class: 'section-title' }, '📝 Notes'));
      a(field(null, data, 'notes', { type: 'textarea', placeholder: PARTY_NOTES_PH }));
      a(h('div', { class: 'section-title' }, '🔎 Post-mortem'));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } },
        'For afterwards: what to do again and what to change next time. Everyone the party is shared with sees it.'));
      a(field(null, data, 'postmortem', { type: 'textarea', placeholder: PARTY_PM_PH }));
      a(h('div', { class: 'section-title' }, 'Activities'));
      a(stringList(data, 'games', 'e.g. Musical chairs'));
      break;
    }
    case 'warranty': {
      a(field('Item name', data, 'title', { placeholder: 'e.g. Samsung TV' }));
      a(field('Shop', data, 'shop', { placeholder: 'Where you bought it' }));
      a(h('div', { class: 'row2' },
        field('Purchased on', data, 'boughtDate', { type: 'date' }),
        field('Warranty expiry', data, 'expiry', { type: 'date' })));
      a(h('div', { class: 'section-title' }, 'Receipt / photo'));
      a(imagePicker(data, 'images'));
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      break;
    }
    case 'tax': {
      // snapping / uploading the receipt reads it and fills the form in (see the photo picker below)
      const readReceipt = async (dataUrl) => {
        toast('🧾 Reading the receipt…');
        try {
          const r = await fetch('/api/scan-schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: dataUrl, kind: 'receipt' }) });
          const j = await r.json();
          const f = (j && j.fields) || {};
          if (!f.title && !f.amount && !f.date) { toast('⚠ Could not read that receipt — fill it in by hand'); return; }
          if (f.title) data.title = f.title;
          if (f.category) data.taxCat = f.category;
          if (f.date) data.invoiceDate = f.date;
          if (f.year) data.year = f.year;
          if (f.amount) data.amount = f.amount;
          if (f.notes && !data.notes) data.notes = f.notes;
          rerenderEditor('tax', data);
          toast('✓ Details filled in — check them before saving');
        } catch (e) { toast('⚠ Could not read that receipt — fill it in by hand'); }
      };
      a(field('Title', data, 'title', { placeholder: 'e.g. Dental — scaling' }));
      a(selectField('Category', data, 'taxCat',
        [{ value: '', label: '— Select —' }, { value: 'Dental', label: 'Dental' }, { value: 'Lifestyle', label: 'Lifestyle' }, { value: 'Other', label: 'Other' }]));
      a(field('Invoice date', data, 'invoiceDate', { type: 'date' }));
      a(h('div', { class: 'row2' },
        field('Year', data, 'year', { type: 'number', inputmode: 'numeric', placeholder: '2026' }),
        field('Amount (RM)', data, 'amount', { type: 'number', inputmode: 'decimal', placeholder: '0.00' })));
      a(h('div', { class: 'section-title' }, 'Receipt photo'));
      a(imagePicker(data, 'images', { onAdd: readReceipt }));
      a(h('div', { class: 'hint', style: { margin: '6px 2px 0' } }, 'Snap 📷 or upload ➕ the receipt and the title, category, date and amount fill themselves in.'));
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      break;
    }
    case 'todo': {
      a(field('List title', data, 'title', { placeholder: 'e.g. Today' }));
      a(h('div', { class: 'section-title' }, 'Reminder'));
      if (data.remindTime == null) data.remindTime = '09:00';
      a(h('div', { class: 'field' }, h('label', null, 'Remind me at'),
        h('input', { type: 'time', value: data.remindTime || '09:00', oninput: e => data.remindTime = e.target.value }),
        h('div', { class: 'hint' }, 'Sent to your Telegram on each item\'s due date, at this time.')));
      a(h('div', { class: 'section-title' }, 'To-do items (each can have its own due date)'));
      a(todoItemsEditor(data));
      break;
    }
    case 'trips': {
      a(field('Trip name', data, 'title', { placeholder: 'e.g. Japan' }));
      if (data.tripType == null) data.tripType = 'local';
      a(selectField('Trip type', data, 'tripType',
        [{ value: 'local', label: 'Local Trip' }, { value: 'international', label: 'International Trip' }],
        () => rerenderEditor('trips', data)));
      a(tripDates(data));
      if (data.tripType === 'international') {
        a(h('div', { class: 'section-title' }, 'Flights'));
        a(flightLeg(data, 'out', '✈️ Outbound'));
        a(flightLeg(data, 'ret', '🛬 Return'));
        a(h('div', { class: 'section-title' }, "Who's going"));
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Add each traveller and attach their ticket / boarding pass so the QR is handy at the airport.'));
        a(travellersEditor(data));
      }
      a(h('div', { class: 'section-title' }, '🏨 Hotel'));
      a(hotelSection(data));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, '🔔 Trip & hotel reminders are set in ⚙ Settings → Trip Reminders (they apply to every trip).'));
      a(field('Notes', data, 'notes', { placeholder: 'e.g. flight & hotel details' }));
      if (amOwner) {
        a(h('div', { class: 'section-title' }, 'Share this trip with (live)'));
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Add the login email of anyone you want to see & edit this trip in real time. Leave empty to keep it private.'));
        a(shareWithEditor(data));
      } else {
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, '👥 Shared with you — you can edit the details; only the owner can change who it\'s shared with.'));
      }
      a(h('div', { class: 'section-title' }, 'Which areas? (beach, city, camping…)'));
      a(tripCategoryPicker(data));
      a(h('div', { class: 'section-title' }, 'Packing list (tick when packed in the trip view)'));
      a(checklistEditor(data, 'items', 'Item to bring', true));
      break;
    }
    case 'tripcat': {
      a(field('Area / type', data, 'title', { placeholder: 'e.g. Beach' }));
      a(h('div', { class: 'section-title' }, 'Items to bring for this area'));
      a(stringList(data, 'items', 'e.g. Sunscreen'));
      break;
    }
    case 'shopping': {
      a(field('List name', data, 'title', { placeholder: 'e.g. Weekly groceries' }));
      a(h('div', { class: 'section-title' }, 'Items'));
      a(shoppingEditor(data));
      break;
    }
    case 'buy': {
      a(field('What do I need to buy?', data, 'title', { placeholder: 'e.g. Running shoes' }));
      a(h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', null, 'How many'),
          h('input', { type: 'number', inputmode: 'numeric', min: '1', placeholder: '1', value: data.qty || '',
            oninput: e => data.qty = e.target.value })),
        h('div', { class: 'field' }, h('label', null, 'Price each (RM)'),
          h('input', { type: 'number', inputmode: 'decimal', step: '0.01', placeholder: 'e.g. 250', value: data.price || '',
            oninput: e => data.price = e.target.value }))));
      a(field('Where to buy', data, 'shop', { placeholder: 'e.g. Decathlon, Shopee' }));
      a(selectField('How urgent', data, 'urgency',
        [{ value: '', label: 'Normal' }, { value: 'soon', label: 'Need it soon' }, { value: 'urgent', label: 'Urgent' }]));
      a(field('Notes', data, 'notes', { type: 'textarea', placeholder: 'e.g. size 9, the grey pair' }));
      break;
    }
    case 'shopitem': {
      a(field('Item name', data, 'title', { placeholder: 'e.g. Olive oil' }));
      a(field('Brand', data, 'brand', { placeholder: 'e.g. Bertolli' }));
      a(field('Sold per (unit)', data, 'unit', { placeholder: 'e.g. bottle, kg, 500g', hint: 'Prices below are compared per this unit.' }));
      a(shopCategoryField(data));
      a(field('Notes', data, 'notes', { type: 'textarea', placeholder: 'Any notes…' }));
      a(h('div', { class: 'section-title' }, 'Picture of item'));
      a(imagePicker(data, 'images'));
      a(h('div', { class: 'section-title' }, 'Price per unit, by shop (add as many as you like to compare)'));
      a(pricesEditor(data));
      break;
    }
    case 'quick': {
      // title lives inside the sticky header (below) so it stays visible while scrolling
      const titleInput = h('input', { class: 'title-input qn-title', placeholder: 'Title',
        value: data.title || '', oninput: e => data.title = e.target.value });
      // rich-text editor: lift its formatting toolbars out so they can live in the sticky bar
      const rte = richTextEditor(data, 'bodyHtml', data.body);
      const fmtBar = rte._toolbar, hiBar = rte._hiBar, ed = rte._ed;
      const textWrap = h('div', null, ed);
      const drawWrap = h('div');
      let drawBuilt = false;
      // mode buttons: Type vs Write/draw, shown as tappable icon chips
      const tType = h('button', { class: 'qn-modebtn on', type: 'button', title: 'Type' }, '⌨️', h('span', null, 'Type'));
      const tDraw = h('button', { class: 'qn-modebtn', type: 'button', title: 'Write / draw' }, '✍️', h('span', null, 'Draw'));
      const setMode = (m) => {
        if (m === 'draw' && !drawBuilt) { drawWrap.appendChild(drawingCanvas(data)); drawBuilt = true; }
        textWrap.style.display = m === 'text' ? '' : 'none';
        drawWrap.style.display = m === 'draw' ? '' : 'none';
        // formatting tools only make sense while typing
        fmtBar.style.display = m === 'text' ? '' : 'none';
        hiBar.style.display = m === 'text' ? '' : 'none';
        tType.className = 'qn-modebtn' + (m === 'text' ? ' on' : '');
        tDraw.className = 'qn-modebtn' + (m === 'draw' ? ' on' : '');
      };
      tType.onclick = () => setMode('text');
      tDraw.onclick = () => setMode('draw');
      const waBtn = h('button', { class: 'qn-share', type: 'button', title: 'Share to WhatsApp' }, '📲', h('span', null, 'WhatsApp'));
      waBtn.onclick = () => shareNoteToWhatsApp(data);
      // sticky header — title + every tool stay on screen while the note scrolls
      const bar = h('div', { class: 'qn-bar' },
        titleInput,
        h('div', { class: 'qn-tools' },
          tType, tDraw,
          h('span', { class: 'qn-sep' }),
          fmtBar, hiBar,
          h('span', { class: 'qn-sep' }),
          waBtn));
      // The bar is FIXED, not sticky: a sticky bar can only stay pinned inside its own block,
      // so it slid out of view once you typed to the end of a long note. A spacer holds its
      // place in the flow, and we follow visualViewport so the phone keyboard can't push it off.
      const spacer = h('div', { class: 'qn-bar-spacer' });
      const vv = window.visualViewport;
      const place = () => {
        if (!bar.isConnected) return; // navigated away — nothing to position
        const ab = document.querySelector('.appbar');
        const abH = ab ? ab.offsetHeight : 60;
        const off = vv ? vv.offsetTop : 0;
        // keyboard open (viewport shifted) → sit at the top of what's visible; otherwise under the app bar
        bar.style.top = (off > 1 ? off : abH) + 'px';
        spacer.style.height = bar.offsetHeight + 'px';
      };
      let queued = false;
      const placeSoon = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; place(); }); };
      setTimeout(place, 0);
      if (window.ResizeObserver) new ResizeObserver(placeSoon).observe(bar);
      if (vv) { vv.addEventListener('resize', placeSoon); vv.addEventListener('scroll', placeSoon); }
      window.addEventListener('resize', placeSoon);
      window.addEventListener('scroll', placeSoon, { passive: true });
      ed.addEventListener('focus', placeSoon);
      a(bar, spacer);
      a(textWrap);
      a(drawWrap);
      // open in whichever mode the note already uses
      setMode((data.strokes && data.strokes.length && !((data.bodyHtml || '').replace(/<[^>]+>/g, '').trim())) ? 'draw' : 'text');
      break;
    }
    case 'reminder': {
      if (data.active == null) data.active = true;
      a(field('What to remind me', data, 'title', { placeholder: 'e.g. Take medicine' }));
      a(field('Description (optional)', data, 'description', { type: 'textarea', placeholder: 'e.g. the blue pills after breakfast' }));
      if (data.schedule == null) data.schedule = remSched(data); // back-compat for old type/recurMode
      a(selectField('When', data, 'schedule',
        [{ value: 'once', label: 'Once — a specific date' },
         { value: 'weekly', label: 'Weekly — a day of the week' },
         { value: 'fortnightly', label: 'Once every 2 weeks' },
         { value: 'monthly', label: 'Monthly — a date each month' }],
        () => rerenderEditor('reminder', data)));
      if (data.schedule === 'once') {
        // calendar date + time, kept in sync in `when` (YYYY-MM-DDTHH:MM)
        const curDate = () => (data.when && data.when.split('T')[0]) || '';
        const curTime = () => (data.when && data.when.split('T')[1]) || '09:00';
        a(h('div', { class: 'row2' },
          h('div', { class: 'field' }, h('label', null, 'Date'),
            h('input', { type: 'date', value: curDate(), oninput: e => { data.when = (e.target.value || '') + 'T' + curTime(); } })),
          h('div', { class: 'field' }, h('label', null, 'Time'),
            h('input', { type: 'time', value: curTime(), oninput: e => { data.when = (curDate() || localDateStr(new Date())) + 'T' + (e.target.value || '09:00'); } }))));
      } else if (data.schedule === 'weekly' || data.schedule === 'fortnightly') {
        if (data.weekday == null) data.weekday = '1'; // Monday
        const wdOpts = [1, 2, 3, 4, 5, 6, 0].map(i => ({ value: String(i), label: DOW[i] })); // Monday → Sunday
        if (data.schedule === 'fortnightly') {
          // keep a hidden anchor date in sync with the chosen weekday (the next such weekday)
          const wd = Number(data.weekday);
          if (!data.startDate || new Date(data.startDate + 'T00:00').getDay() !== wd) {
            const t = new Date(); t.setHours(0, 0, 0, 0);
            t.setDate(t.getDate() + ((((wd - t.getDay()) + 7) % 7) || 7)); // next such weekday (not today)
            data.startDate = localDateStr(t);
          }
          a(selectField('Day of the week', data, 'weekday', wdOpts, () => { data.startDate = ''; rerenderEditor('reminder', data); }));
          a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Repeats every 2 weeks on this day, starting the next one.'));
        } else {
          a(selectField('Day of the week', data, 'weekday', wdOpts));
        }
        a(field('At', data, 'time', { type: 'time' }));
      } else {
        if (data.monthDay == null) data.monthDay = 1;
        a(field('Day of the month', data, 'monthDay', { type: 'number', inputmode: 'numeric',
          hint: '1–31. If the month is shorter, it uses the last day (e.g. 31 → 30 or 28).' }));
        a(field('At', data, 'time', { type: 'time' }));
      }
      if (data.freq == null) data.freq = 'once';
      a(selectField('How often to remind', data, 'freq',
        [{ value: 'once', label: 'Just once' },
         { value: '30m', label: 'Every 30 min until I turn it off' },
         { value: '1h', label: 'Every 1 hour until I turn it off' },
         { value: '2h', label: 'Every 2 hours until I turn it off' },
         { value: '4h', label: 'Every 4 hours until I turn it off' }]));
      a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Sent to your Telegram. When it\'s repeating, tap “Turn off” on the card to stop it.'));
      break;
    }
    case 'expenses': {
      if (data.kind == null) data.kind = 'monthly';
      a(selectField('What is this?', data, 'kind',
        [{ value: 'monthly', label: 'Monthly expense — something you pay every month' },
         { value: 'iou', label: 'Money owed — between you and someone else' }],
        () => rerenderEditor('expenses', data)));
      if (data.kind === 'iou') {
        delete data.expCat;        // money owed isn't filed under a category
        if (data.dir == null) data.dir = 'owe';
        a(selectField('Which way round?', data, 'dir',
          [{ value: 'owe', label: 'I owe them' }, { value: 'owed', label: 'They owe me' }]));
        a(field('Who', data, 'person', { placeholder: 'e.g. Mum' }));
        a(field('Amount (MYR)', data, 'amount', { type: 'number', inputmode: 'decimal', step: '0.01', placeholder: 'e.g. 250' }));
        a(field('What for', data, 'what', { placeholder: 'e.g. Concert tickets' }));
        // the date sits right against the Reminder block, which counts down to it
        const dueF = field('Pay back by (optional)', data, 'due', { type: 'date' });
        a(dueF);
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'It stays on the IOU list, counted either way, until you tap ✓ to settle it.'));
        a(expRemindSection(data));
        a(field('Notes', data, 'notes', { type: 'textarea' }));
      } else {
        a(field('What for', data, 'title', { placeholder: 'e.g. Netflix' }));
        const amtF = field(data.varies ? 'Typical amount a month (MYR, optional)' : 'Amount a month (MYR)',
          data, 'amount', { type: 'number', inputmode: 'decimal', step: '0.01', placeholder: 'e.g. 54.90' });
        a(amtF);
        const varyHint = h('div', { class: 'hint', style: { margin: '2px 2px 10px' } });
        const varyLbl = () => (data.varies ? '✓ ' : '') + '↕ Amount varies each month';
        const varyBtn = h('button', { class: 'btn small ' + (data.varies ? '' : 'secondary'), type: 'button' }, varyLbl());
        const paintVary = () => {
          varyBtn.className = 'btn small ' + (data.varies ? '' : 'secondary');
          varyBtn.textContent = varyLbl();
          const lab = amtF.querySelector('label');
          if (lab) lab.textContent = data.varies ? 'Typical amount a month (MYR, optional)' : 'Amount a month (MYR)';
          varyHint.textContent = data.varies
            ? 'For electricity, water, a phone bill — anything you cannot put a figure on. Leave the amount blank if you have no idea, or put a typical one in and it will be treated as a guess: totals built from it show a ≈ and say how many have no figure.'
            : 'Tick this for a bill that is different every month.';
        };
        varyBtn.onclick = () => { data.varies = !data.varies; paintVary(); };
        paintVary();
        a(h('div', { class: 'field' }, varyBtn));
        a(varyHint);
        a(expCatField(data));
        a(expRemindSection(data));
        a(field('Notes', data, 'notes', { type: 'textarea' }));
      }
      break;
    }
    case 'workout': {
      if (data.weekday == null) data.weekday = '1';
      a(selectField('Day of the week', data, 'weekday', [1, 2, 3, 4, 5, 6, 0].map(i => ({ value: String(i), label: DOW[i] }))));
      a(h('div', { class: 'section-title' }, 'Exercises'));
      a(workoutExercisesEditor(data));
      break;
    }
    case 'exercise': { // a library exercise (Setup tab): name auto-detects category + muscles, editable
      if (data.category == null) data.category = '';
      const hint = h('div', { class: 'hint', style: { margin: '2px 2px 10px' } });
      const musInput = h('input', { value: data.muscles || '', oninput: e => data.muscles = e.target.value });
      const paint = () => {
        const g = lookupExercise(data.name);
        hint.textContent = data.name ? ('Auto-detected: ' + (g.category || 'Other') + (g.muscles ? ' · ' + g.muscles : '') + '  —  edit below to change.') : 'Type a name and I\'ll guess the category & muscles.';
        musInput.placeholder = g.muscles || 'e.g. Chest, Triceps';
      };
      a(h('div', { class: 'field' }, h('label', null, 'Exercise name'),
        h('input', { class: 'title-input', placeholder: 'e.g. Push-ups', value: data.name || '', oninput: e => { data.name = e.target.value; paint(); } })));
      a(hint); paint();
      a(selectField('Category', data, 'category', [{ value: '', label: 'Auto-detect' }, ...WORKOUT_CATS.map(ct => ({ value: ct, label: ct }))]));
      a(h('div', { class: 'field' }, h('label', null, 'Primary muscles'), musInput));
      a(field('YouTube video link (optional)', data, 'video', { type: 'url', placeholder: 'e.g. https://youtube.com/…' }));
      break;
    }
    case 'mysched': {
      if (data.schedType == null) data.schedType = 'once';
      normMySched(data);
      // 📷 photograph OR upload a flyer / ticket / appointment card → AI reads it → form fills itself
      const onSchedPhoto = async e => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        toast('📷 Reading the photo…');
        try {
          const dataUrl = await compressImage(f, 1200, 0.6);
          const r = await fetch('/api/scan-schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: dataUrl }) });
          const j = await r.json();
          const fl = j && j.fields;
          if (fl && (fl.title || fl.date || fl.location)) {
            if (fl.title) data.title = fl.title;
            if (fl.date) data.startDate = fl.date;
            if (fl.time) data.time = fl.time;
            if (fl.endDate) data.endDate = fl.endDate;
            if (fl.endTime) data.end = fl.endTime;
            if (fl.location) { data.location = titleCaseWords(fl.location); if (!data.map) data.map = fl.location; }
            if (fl.notes && !data.notes) data.notes = fl.notes;
            // pin the scanned location on the map (Google Places) so distance + drive-time reminders work
            let pinned = false;
            if (fl.location) {
              try {
                const g = await fetch('/api/places?q=' + encodeURIComponent(fl.location)).then(x => x.json());
                const p = g && Array.isArray(g.places) && g.places[0];
                if (p && typeof p.lat === 'number') {
                  data.lat = p.lat; data.lng = p.lng;
                  data.map = [p.name, p.address].filter(Boolean).join(', ');
                  data._coordSrc = data.map;
                  if (p.name) data.location = titleCaseWords(p.name);
                  pinned = true;
                }
              } catch (e) {}
            }
            normMySched(data);
            rerenderEditor('mysched', data);
            toast(pinned ? 'Filled in from your photo — location pinned 📍 Give it a quick check ✏'
              : 'Filled in from your photo — give it a quick check ✏');
          } else toast('⚠ ' + ((j && j.message) || 'Couldn\'t read details from that photo.'));
        } catch (err) { toast('⚠ Photo reading works on the live site only.'); }
        e.target.value = '';
      };
      const camInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' }, onchange: onSchedPhoto });
      const upInput = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onchange: onSchedPhoto });
      a(h('div', { class: 'field' }, camInput, upInput,
        h('div', { style: { display: 'flex', gap: '8px' } },
          h('button', { class: 'btn secondary', type: 'button', style: { flex: '1' }, onclick: () => camInput.click() }, '📷 Take a photo'),
          h('button', { class: 'btn secondary', type: 'button', style: { flex: '1' }, onclick: () => upInput.click() }, '🖼 Upload a photo')),
        h('div', { class: 'hint', style: { marginTop: '6px' } }, 'Photograph or upload a flyer, ticket, invite or appointment card and the details fill themselves in.')));
      if (data.cardType == null) data.cardType = 'event';
      a(selectField('Type', data, 'cardType',
        [{ value: 'event', label: 'Event' }, { value: 'trip', label: 'Trip' }],
        () => { if (data.cardType === 'trip') data.schedType = 'once'; normMySched(data); rerenderEditor('mysched', data); }));
      const isTrip = data.cardType === 'trip';
      a(h('div', { class: 'section-title' }, 'Basic information'));
      a(field('Title', data, 'title', { placeholder: 'e.g. School concert / Dentist / Piano class' }));
      a(h('div', { class: 'field' }, h('label', null, 'Location name'),
        h('input', { placeholder: 'e.g. Sunway Lagoon', autocapitalize: 'words', value: data.location || '',
          oninput: e => data.location = e.target.value,
          onblur: e => { const v = titleCaseWords(e.target.value); data.location = v; e.target.value = v; } })));
      a(mapFieldBlock(data));
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      a(h('div', { class: 'section-title' }, isTrip ? 'Check-in and check-out' : 'Date and time'));
      const dtInput = (key, type, sync) => h('input', { type, value: data[key] || '', oninput: e => { data[key] = e.target.value; if (sync) normMySched(data); } });
      a(h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', null, isTrip ? 'Check-in date' : (data.schedType === 'recur' ? 'Start date (first occurrence)' : 'Start date')), dtInput('startDate', 'date', true)),
        h('div', { class: 'field' }, h('label', null, isTrip ? 'Check-in time' : 'Start time'), dtInput('time', 'time', true))));
      a(h('div', { class: 'row2' },
        data.schedType === 'once'
          ? h('div', { class: 'field' }, h('label', null, isTrip ? 'Check-out date' : 'End date (optional)'), dtInput('endDate', 'date'))
          : h('div', { class: 'field' }, h('label', null, ' '), h('div', { class: 'hint', style: { marginTop: '10px' } }, 'Ends the same day each time.')),
        h('div', { class: 'field' }, h('label', null, isTrip ? 'Check-out time' : 'End time (optional)'), dtInput('end', 'time'))));
      if (!isTrip) {
        a(h('div', { class: 'section-title' }, 'Schedule type'));
        a(selectField('Schedule type', data, 'schedType',
          [{ value: 'once', label: 'One-time' }, { value: 'recur', label: 'Recurring' }],
          () => { normMySched(data); rerenderEditor('mysched', data); }));
      }
      if (data.schedType === 'recur') {
        a(h('div', { class: 'section-title' }, 'Recurring schedule'));
        a(selectField('Repeat', data, 'repeatSel',
          [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }, { value: 'custom', label: 'Custom' }],
          () => { if (data.repeatSel !== 'custom') data.interval = 1; rerenderEditor('mysched', data); }));
        if (data.repeatSel === 'custom') {
          a(h('div', { class: 'row2' },
            h('div', { class: 'field' }, h('label', null, 'Repeat every'),
              h('input', { type: 'number', inputmode: 'numeric', min: '1', value: data.interval || 1, oninput: e => { const v = parseInt(e.target.value, 10); data.interval = (v > 0) ? v : 1; } })),
            h('div', { class: 'field' }, h('label', null, ' '),
              h('select', { onchange: e => { data.customUnit = e.target.value; rerenderEditor('mysched', data); } },
                ...['days', 'weeks', 'months', 'years'].map(u => h('option', { value: u, selected: data.customUnit === u ? 'selected' : null }, u))))));
        }
        if (myschedFreq(data) === 'weekly') {
          const chips = h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } });
          [1, 2, 3, 4, 5, 6, 0].forEach(w => {
            const onW = () => (data.weekdays || []).includes(String(w));
            const c = h('button', { class: 'btn small ' + (onW() ? '' : 'secondary'), type: 'button' }, DOW_SHORT[w]);
            c.onclick = () => {
              data.weekdays = Array.isArray(data.weekdays) ? data.weekdays : [];
              if (onW()) { if (data.weekdays.length > 1) data.weekdays = data.weekdays.filter(x => x !== String(w)); }
              else data.weekdays.push(String(w));
              c.className = 'btn small ' + (onW() ? '' : 'secondary');
            };
            chips.appendChild(c);
          });
          a(h('div', { class: 'field' }, h('label', null, 'Repeat on'), chips));
        } else if (myschedFreq(data) === 'monthly') {
          a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Repeats on day ' + (data.startDate ? new Date(data.startDate + 'T00:00').getDate() : '…') + ' of the month (from the start date; shorter months clamp to their last day).'));
        } else if (myschedFreq(data) === 'yearly') {
          a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Repeats every year on the start date\'s day and month.'));
        }
        if (data.repeatMode == null) data.repeatMode = 'forever';
        a(selectField('When does this schedule end?', data, 'repeatMode',
          [{ value: 'forever', label: 'No end date' }, { value: 'until', label: 'End on a specific date' }, { value: 'count', label: 'End after a number of occurrences' }],
          () => rerenderEditor('mysched', data)));
        if (data.repeatMode === 'until') a(field('End date', data, 'until', { type: 'date', hint: 'The schedule (and its reminders) stop after this date.' }));
        if (data.repeatMode === 'count') a(field('Number of occurrences', data, 'count', { type: 'number', inputmode: 'numeric', placeholder: 'e.g. 10' }));
        a(h('div', { class: 'section-title' }, 'Breaks'));
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'School holidays, a teacher away, anything that stops it for a while. Nothing happens between these dates — no card, no calendar entry, no reminders — and it picks up again by itself the day after.'));
        a(breaksEditor(data));
      }
      a(h('div', { class: 'section-title' }, 'Reminder settings'));
      if (data.remWhen == null) data.remWhen = 'start';
      a(selectField('When should reminders be sent?', data, 'remWhen',
        isTrip
          ? [{ value: 'start', label: 'Before check-in' }, { value: 'end', label: 'Before check-out' }, { value: 'both', label: 'Both' }]
          : [{ value: 'start', label: 'Before the event starts' }, { value: 'end', label: 'Before the event ends' }, { value: 'both', label: 'Both' }],
        () => rerenderEditor('mysched', data)));
      a(h('div', { class: 'hint', style: { margin: '-4px 2px 6px' } }, 'Sent to your Telegram' + (data.schedType === 'recur' ? ', for every occurrence.' : '.')));
      if (data.remWhen !== 'end') {
        a(h('div', { class: 'section-title' }, isTrip ? 'Before check-in' : 'Before the event starts'));
        a(remindUnitRow(data, 'startReminder', 'startRemindVal', 'startRemindUnit', 'startRemindMin', 'First reminder', isTrip ? 'before check-in' : 'before start', 60, 'minutes', true, ['minutes', 'hours', 'days']));
        a(remindUnitRow(data, 'startReminder2', 'startRemind2Val', 'startRemind2Unit', 'startRemind2Min', 'Second reminder (optional)', isTrip ? 'before check-in' : 'before start', 15, 'minutes', false, ['minutes', 'hours', 'days']));
      }
      if (data.remWhen !== 'start') {
        a(h('div', { class: 'section-title' }, isTrip ? 'Before check-out' : 'Before the event ends'));
        if (!data.end) a(h('div', { class: 'hint', style: { margin: '-2px 2px 6px' } }, '⚠ Set ' + (isTrip ? 'a check-out time' : 'an End time') + ' above or these can\'t fire.'));
        a(remindUnitRow(data, 'endReminder', 'endRemindVal', 'endRemindUnit', 'endRemindMin', 'First reminder', isTrip ? 'before check-out' : 'before end', 20, 'minutes', true, ['minutes', 'hours']));
        a(remindUnitRow(data, 'endReminder2', 'endRemind2Val', 'endRemind2Unit', 'endRemind2Min', 'Second reminder (optional)', isTrip ? 'before check-out' : 'before end', 10, 'minutes', false, ['minutes', 'hours']));
      }
      break;
    }
    case 'events':
    case 'appointments': {
      a(field('Title', data, 'title', { placeholder: cat === 'appointments' ? 'e.g. Dentist — scaling' : 'e.g. School concert' }));
      a(field('Date & time', data, 'when', { type: 'datetime-local', hint: 'Moves to the Past tab the day after.' }));
      a(field('Location name', data, 'location', { placeholder: 'e.g. Sunway Lagoon' }));
      a(mapFieldBlock(data));
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      a(h('div', { class: 'section-title' }, 'Reminders'));
      a(h('div', { class: 'hint', style: { margin: '-4px 2px 6px' } }, 'Sent to your Telegram.'));
      a(remindRow(data, 'startReminder', 'startRemindMin', 'Reminder before it starts', null, 60, true));
      a(remindRow(data, 'startReminder2', 'startRemind2Min', '2nd reminder before it starts', null, 15, false));
      break;
    }
    case 'schedule': {
      a(field('Title', data, 'title', { placeholder: 'e.g. Piano class' }));
      a(field('Location name', data, 'location', { placeholder: 'e.g. Armanee Terrace' }));
      a(mapFieldBlock(data));
      a(h('div', { class: 'section-title' }, 'Weekly sessions'));
      a(slotsEditor(data));
      a(h('div', { class: 'section-title' }, 'Reminders'));
      a(h('div', { class: 'hint', style: { margin: '-4px 2px 6px' } }, 'Sent to your Telegram, per session.'));
      a(remindRow(data, 'startReminder', 'startRemindMin', 'Reminder before each session starts', null, 60, true));
      a(remindRow(data, 'startReminder2', 'startRemind2Min', '2nd reminder before each session starts', null, 15, false));
      a(remindRow(data, 'endReminder', 'endRemindMin', 'Reminder before each session ends', 'Handy for pick-ups.', 20, false));
      a(h('div', { class: 'section-title' }, 'How long does this run?'));
      a(selectField('Repeat', data, 'repeatMode',
        [{ value: 'forever', label: 'Every week — no end date' }, { value: 'until', label: 'Until a specific date' }],
        () => rerenderEditor('schedule', data)));
      if (data.repeatMode === 'until') a(field('End date', data, 'until', { type: 'date', hint: 'Reminders stop after this date.' }));
      a(field('Notes', data, 'notes', { type: 'textarea' }));
      break;
    }
  }
  return F;
}

/* Google Maps field with live coordinate lookup (shared by Events + Weekly Schedule) */
/* Location search: type a place name → live suggestions → pick one → coordinates auto-filled.
   Uses a free OpenStreetMap-based geocoder (Photon). Also accepts pasted coordinates / a Maps link. */
/* "sunway lagoon" → "Sunway Lagoon" (leaves the rest of each word as typed, so "KLCC" stays) */
function titleCaseWords(s) { return String(s || '').replace(/\S+/g, w => w.charAt(0).toUpperCase() + w.slice(1)); }

function mapFieldBlock(data) {
  const frag = h('div');
  const status = h('div', { class: 'hint', style: { margin: '4px 2px 12px' } },
    (typeof data.lat === 'number') ? ('📍 ' + (data.location || data.map || 'Pinned') + ' — ' + data.lat.toFixed(5) + ', ' + data.lng.toFixed(5)) : '');
  const input = h('input', { type: 'text', autocapitalize: 'words', autocomplete: 'off',
    placeholder: 'Search a place — e.g. KLCC, Sunway Pyramid', value: data.map || data.location || '' });
  const sug = h('div', { class: 'sug-box', style: { display: 'none' } });
  let timer = null;
  const setStatus = (label, lat, lng) => { status.innerHTML = '📍 ' + (label ? label + ' — ' : '') + '<b>' + lat.toFixed(5) + ', ' + lng.toFixed(5) + '</b>'; };
  const pick = (label, lat, lng) => {
    data.map = label; data.location = label; data.lat = lat; data.lng = lng; data._coordSrc = label;
    input.value = label; setStatus(label, lat, lng);
    sug.style.display = 'none'; sug.innerHTML = '';
  };
  async function search(q) {
    sug.innerHTML = '<div class="sug-load">Searching…</div>'; sug.style.display = '';
    // Google Places first (via our /api/places proxy — real Google Maps data)…
    try {
      const g = await fetch('/api/places?q=' + encodeURIComponent(q)).then(x => x.json());
      if (g && Array.isArray(g.places) && g.places.length) {
        sug.innerHTML = '';
        g.places.forEach(p => {
          sug.appendChild(h('div', { class: 'sug', onclick: () => pick([p.name, p.address].filter(Boolean).join(', '), p.lat, p.lng) },
            h('div', { class: 'sug-name' }, p.name || p.address),
            h('div', { class: 'sug-sub' }, p.address)));
        });
        return;
      }
    } catch (e) {} // offline preview / key missing → fall through to the free search
    // …falling back to the free OSM search
    try {
      const r = await fetch('https://photon.komoot.io/api/?limit=6&lang=en&q=' + encodeURIComponent(q)).then(x => x.json());
      const feats = (r && r.features) || [];
      sug.innerHTML = '';
      if (!feats.length) { sug.innerHTML = '<div class="sug-load">No matches — try a different name, or paste a Google Maps link.</div>'; return; }
      feats.forEach(f => {
        const p = f.properties || {}, c = (f.geometry || {}).coordinates || [];
        if (typeof c[1] !== 'number') return;
        const label = [p.name, p.street, p.city || p.county || p.district, p.state, p.country].filter(Boolean).join(', ');
        sug.appendChild(h('div', { class: 'sug', onclick: () => pick(label, c[1], c[0]) },
          h('div', { class: 'sug-name' }, p.name || label),
          h('div', { class: 'sug-sub' }, [p.city || p.county, p.state, p.country].filter(Boolean).join(', '))));
      });
    } catch (e) { sug.innerHTML = '<div class="sug-load">Search unavailable — check your connection.</div>'; }
  }
  input.addEventListener('input', () => {
    data.map = input.value; const q = input.value.trim();
    clearTimeout(timer);
    const coords = parseLatLng(q); // still accept pasted "lat,lng"
    if (coords) { data.lat = coords[0]; data.lng = coords[1]; data._coordSrc = q; setStatus('', coords[0], coords[1]); sug.style.display = 'none'; return; }
    // pasted Google Maps link — incl. shared routes / short links (maps.app.goo.gl)
    if (/^https?:\/\/|^maps\.app\.goo\.gl|goo\.gl\/maps|google\.[^\s]+\/maps/i.test(q)) {
      sug.style.display = 'none';
      const m = q.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) || q.match(/[?&]q=(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) || q.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);
      if (m) { data.lat = parseFloat(m[1]); data.lng = parseFloat(m[2]); data._coordSrc = q; setStatus(data.location || 'From your link', data.lat, data.lng); return; }
      // short/share links hide the pin — let the server unshorten it and read the coordinates
      delete data.lat; delete data.lng; data._coordSrc = '';
      status.textContent = '🔗 Reading your Google Maps link…';
      fetch('/api/resolve?url=' + encodeURIComponent(q)).then(r => r.json()).then(j => {
        if (data.map !== q) return; // the box changed while we were resolving
        if (j && typeof j.lat === 'number') { data.lat = j.lat; data.lng = j.lng; data._coordSrc = q; setStatus(data.location || 'From your link', j.lat, j.lng); }
        else status.textContent = '🔗 Google Maps link saved — directions will open from it. (Couldn\'t read a pin from it, so distance can\'t be shown.)';
      }).catch(() => { if (data.map === q) status.textContent = '🔗 Google Maps link saved — directions will open from it.'; });
      return;
    }
    if (q.length < 2) { sug.style.display = 'none'; return; }
    timer = setTimeout(() => search(q), 350);
  });
  add(frag, [h('div', { class: 'field' }, h('label', null, 'Location'), input, sug), status]);
  return frag;
}

/* trip planner: pick categories (multi-select); ticking one auto-adds its items */
/* trip date range with live "X days, Y nights" */
function tripDates(data) {
  const dur = h('div', { class: 'hint', style: { marginTop: '2px', marginBottom: '14px' } });
  function calc() {
    if (data.startDate && data.endDate) {
      const nights = Math.round((new Date(data.endDate) - new Date(data.startDate)) / 86400000);
      dur.textContent = nights < 0 ? '⚠ End date is before the start date'
        : (nights === 0 ? 'Same-day trip' : ((nights + 1) + ' days, ' + nights + ' night' + (nights === 1 ? '' : 's')));
    } else dur.textContent = '';
  }
  const start = h('input', { type: 'date', value: data.startDate || '', oninput: e => { data.startDate = e.target.value; calc(); } });
  const end = h('input', { type: 'date', value: data.endDate || '', oninput: e => { data.endDate = e.target.value; calc(); } });
  calc();
  return h('div', null,
    h('div', { class: 'row2' },
      h('div', { class: 'field' }, h('label', null, 'From'), start),
      h('div', { class: 'field' }, h('label', null, 'To'), end)),
    dur);
}

/* one flight leg (outbound or return): date/time + departing-from + arriving-at. prefix = 'out' | 'ret' */
function flightLeg(data, p, label) {
  return h('div', { class: 'sub-item' },
    h('div', { class: 'section-title', style: { marginTop: 0 } }, label),
    h('div', { class: 'field' }, h('label', null, 'Date & time'),
      h('input', { type: 'datetime-local', value: data[p + 'When'] || '', oninput: e => data[p + 'When'] = e.target.value })),
    h('div', { class: 'row2' },
      h('div', { class: 'field' }, h('label', null, 'Departing from'),
        h('input', { value: data[p + 'From'] || '', placeholder: 'e.g. Kuala Lumpur (KUL)', oninput: e => data[p + 'From'] = e.target.value })),
      h('div', { class: 'field' }, h('label', null, 'Arriving at'),
        h('input', { value: data[p + 'To'] || '', placeholder: 'e.g. Tokyo (NRT)', oninput: e => data[p + 'To'] = e.target.value }))));
}

/* travellers list: name + details + an attached ticket/boarding-pass image (so the QR is to hand) */
function travellersEditor(data) {
  if (!Array.isArray(data.travellers)) data.travellers = [];
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.travellers.forEach((t, i) => {
      if (!Array.isArray(t.ticket)) t.ticket = [];
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' } },
          h('input', { value: t.name || '', placeholder: 'Traveller name', style: { flex: 1 }, oninput: e => t.name = e.target.value }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this traveller?')) return; data.travellers.splice(i, 1); draw(); } }, '✕')),
        h('div', { class: 'field' }, h('label', null, 'Details (passport no., seat, notes…)'),
          h('textarea', { placeholder: 'e.g. Passport A1234567 · seat 32A', oninput: e => t.details = e.target.value }, t.details || '')),
        h('div', { class: 'section-title', style: { fontSize: '13px', marginTop: '4px' } }, '🎫 Ticket / boarding pass (tap to enlarge & scan)'),
        imageMulti(t, 'ticket', true)));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.travellers.push({ name: '', details: '', ticket: [] }); draw(); } }, '+ Add traveller'));
  }
  draw();
  return wrap;
}

/* hotel block: name + GPS map field (resolves coordinates) + check-in / check-out date & time */
function hotelSection(data) {
  if (!data.hotel || typeof data.hotel !== 'object') data.hotel = {};
  const ho = data.hotel;
  const dateTime = (dateKey, timeKey, dateLabel) => h('div', { class: 'row2' },
    h('div', { class: 'field' }, h('label', null, dateLabel),
      h('input', { type: 'date', value: ho[dateKey] || '', oninput: e => ho[dateKey] = e.target.value })),
    h('div', { class: 'field' }, h('label', null, 'Time'),
      h('input', { type: 'time', value: ho[timeKey] || '', oninput: e => ho[timeKey] = e.target.value })));
  return h('div', null,
    field('Hotel name', ho, 'name', { placeholder: 'e.g. Hilton Tokyo' }),
    mapFieldBlock(ho),
    dateTime('checkInDate', 'checkInTime', 'Check-in date'),
    dateTime('checkOutDate', 'checkOutTime', 'Check-out date'));
}

/* trip reminder toggles (live in Settings → Trip Reminders). They apply to every trip and are
   timed off each trip's departure, return flight, and hotel check-in/out. `rem` = settings.tripReminders. */
function tripRemindersEditor(rem) {
  const toggle = (id, label) => {
    const txt = () => (rem[id] ? '✓ ' : '') + label;
    const b = h('button', { class: 'btn small ' + (rem[id] ? '' : 'secondary'), type: 'button',
      style: { display: 'block', width: '100%', textAlign: 'left', marginBottom: '6px' } }, txt());
    b.onclick = () => { rem[id] = !rem[id]; b.className = 'btn small ' + (rem[id] ? '' : 'secondary'); b.textContent = txt(); };
    return b;
  };
  return h('div', null,
    h('div', { class: 'section-title' }, 'Departure Reminder'),
    h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Timed off each trip\'s departure (outbound flight time, or trip start date).'),
    toggle('dep_1w', '1 week before trip'),
    toggle('dep_3d', '3 days before trip'),
    toggle('dep_1d', '1 day before trip'),
    toggle('dep_10h', '10 hours before departure'),
    toggle('dep_1h', '1 hour before departure'),
    h('div', { class: 'section-title' }, 'Return Flight Reminder'),
    h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Timed off the return flight departure time (international trips).'),
    toggle('ret_1d', '1 day before return flight'),
    toggle('ret_10h', '10 hours before departure'),
    toggle('ret_1h', '1 hour before departure'),
    h('div', { class: 'section-title' }, 'Hotel Reminder'),
    h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Timed off the hotel check-in / check-out time you set on the trip.'),
    toggle('hotel_checkin', '1 hour before check-in'),
    toggle('hotel_checkout', '1 hour before check-out'));
}

function tripCategoryPicker(data) {
  if (!Array.isArray(data.categories)) data.categories = [];
  if (!Array.isArray(data.items)) data.items = [];
  const wrap = h('div');
  DB.listItems('tripcat').then(cats => {
    wrap.innerHTML = '';
    if (!cats.length) { wrap.appendChild(h('div', { class: 'hint' }, 'No areas yet — create them in the Areas tab of Trip Planner.')); return; }
    cats.forEach(c => {
      const cd = c.data || {};
      const on = data.categories.includes(c.id);
      const row = h('div', { class: 'check-row' },
        h('div', { class: 'cb' + (on ? ' on' : '') }),
        h('span', { class: 'ttl' }, cd.title || 'Area'));
      row.querySelector('.cb').onclick = () => {
        const i = data.categories.indexOf(c.id);
        const names = (cd.items || []).filter(Boolean);
        if (i >= 0) { data.categories.splice(i, 1); data.items = data.items.filter(it => !names.includes(it.name)); }
        else { data.categories.push(c.id); names.forEach(n => { if (!data.items.some(it => it.name === n)) data.items.push({ name: n, checked: false }); }); }
        rerenderEditor('trips', data);
      };
      wrap.appendChild(row);
    });
  });
  return wrap;
}

/* weekly schedule: list of day + start/end (24h) sessions */
function slotsEditor(data) {
  if (!Array.isArray(data.slots)) data.slots = [];
  // migrate old { date, time } -> { day, start, end }
  data.slots = data.slots.map(s => {
    if (s && s.day !== undefined) return s;
    const day = (s && s.date) ? new Date(s.date).getDay() : 1;
    return { day, start: (s && s.time) || '', end: '' };
  });
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.slots.forEach((s, i) => {
      const daySel = h('select', { onchange: e => s.day = parseInt(e.target.value, 10) },
        ...DOW_ORDER.map(idx => h('option', { value: idx, selected: Number(s.day) === idx ? 'selected' : null }, DOW[idx])));
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('span', { class: 'num' }, 'SESSION ' + (i + 1)),
          h('span', { class: 'grow' }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this session?')) return; data.slots.splice(i, 1); draw(); } }, '✕')),
        h('div', { class: 'field', style: { margin: '0 0 8px' } }, h('label', { style: { fontSize: '12px' } }, 'Day'), daySel),
        h('div', { class: 'row2' },
          h('div', { class: 'field', style: { margin: 0 } }, h('label', { style: { fontSize: '12px' } }, 'Start (24h)'), h('input', { type: 'time', value: s.start || '', oninput: e => s.start = e.target.value })),
          h('div', { class: 'field', style: { margin: 0 } }, h('label', { style: { fontSize: '12px' } }, 'End (24h)'), h('input', { type: 'time', value: s.end || '', oninput: e => s.end = e.target.value })))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.slots.push({ day: 1, start: '', end: '' }); draw(); } }, '+ Add a day & time'));
  }
  draw();
  return wrap;
}

/* recipe ingredients: name + optional photo each */
function ingredientsEditor(data) {
  if (!Array.isArray(data.ingredients)) data.ingredients = [];
  // migrate old string ingredients -> { name, imgs }
  data.ingredients = data.ingredients.map(x => typeof x === 'string' ? { name: x, imgs: [] } : (x || { name: '', imgs: [] }));
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.ingredients.forEach((ing, i) => {
      if (!Array.isArray(ing.imgs)) ing.imgs = [];
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('input', { class: 'grow', placeholder: 'e.g. 2 cups rice', value: ing.name || '', oninput: e => ing.name = e.target.value }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this ingredient?')) return; data.ingredients.splice(i, 1); draw(); } }, '✕')),
        imageMulti(ing, 'imgs', true, { compact: true })));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.ingredients.push({ name: '', imgs: [] }); draw(); } }, '+ Add ingredient'));
  }
  draw();
  return wrap;
}

/* recipe steps: text + optional photo each */
function stepsEditor(data) {
  if (!Array.isArray(data.steps)) data.steps = [];
  // each step = { header, points:[string], imgs:[] }  (migrate old { text })
  data.steps = data.steps.map(s => {
    if (s && (s.header !== undefined || s.points !== undefined)) {
      if (!Array.isArray(s.points)) s.points = []; if (!Array.isArray(s.imgs)) s.imgs = []; return s;
    }
    return { header: '', points: (s && s.text) ? [s.text] : [], imgs: Array.isArray(s && s.imgs) ? s.imgs : [] };
  });
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.steps.forEach((st, i) => {
      const ptWrap = h('div');
      function drawPts() {
        ptWrap.innerHTML = '';
        st.points.forEach((p, j) => {
          ptWrap.appendChild(h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '6px' } },
            h('span', { style: { color: 'var(--muted)' } }, '•'),
            h('input', { value: p, placeholder: 'Add a point', oninput: e => st.points[j] = e.target.value }),
            h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this point?')) return; st.points.splice(j, 1); drawPts(); } }, '✕')));
        });
        ptWrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { st.points.push(''); drawPts(); } }, '+ Add point'));
      }
      drawPts();
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('span', { class: 'num' }, 'Step ' + (i + 1)),
          h('span', { class: 'grow' }),
          h('button', { class: 'iconbtn small', type: 'button', title: 'Move up', style: { opacity: i === 0 ? '.3' : '1' },
            onclick: () => { if (i === 0) return; const t = data.steps[i]; data.steps[i] = data.steps[i - 1]; data.steps[i - 1] = t; draw(); } }, '↑'),
          h('button', { class: 'iconbtn small', type: 'button', title: 'Move down', style: { opacity: i === data.steps.length - 1 ? '.3' : '1' },
            onclick: () => { if (i === data.steps.length - 1) return; const t = data.steps[i]; data.steps[i] = data.steps[i + 1]; data.steps[i + 1] = t; draw(); } }, '↓'),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this step?')) return; data.steps.splice(i, 1); draw(); } }, '✕')),
        h('input', { class: 'step-header', placeholder: 'Step title (e.g. Make the broth)', value: st.header || '', oninput: e => st.header = e.target.value }),
        h('div', { style: { marginTop: '8px' } }, ptWrap),
        h('div', { style: { marginTop: '4px' } }, imageMulti(st, 'imgs', true, { compact: true }))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.steps.push({ header: '', points: [''], imgs: [] }); draw(); } }, '+ Add step'));
  }
  draw();
  return wrap;
}

/* party food menu: name + cook/buy toggle + prep each */
/* When a dish is dealt with. Something cooked runs from when you start to when
   it is done; something bought happens the moment it lands, whether you fetch
   it or it comes to you. For "is it ready", what counts is the END of cooking,
   or the moment a bought dish arrives. */
function dishReadyAt(f) {
  const t = f && (f.mode === 'buy' ? f.getAt : (f.prepTo || f.prepFrom));
  return /^\d{2}:\d{2}$/.test(t || '') ? t : '';
}
function dishWhenTxt(f) {
  const hm = t => (/^\d{2}:\d{2}$/.test(t || '') ? fmtHM(t) : '');
  if (f.mode === 'buy') {
    const how = f.get === 'deliver' ? 'Delivered' : 'Collect';
    const at = hm(f.getAt);
    return at ? how + ' at ' + at : how + ' — no time yet';
  }
  const a = hm(f.prepFrom), b = hm(f.prepTo);
  if (a && b) return 'Prep ' + a + ' – ' + b;
  if (a) return 'Prep from ' + a;
  if (b) return 'Ready by ' + b;
  return 'No prep time yet';
}
/* Dishes get an id the first time they are read, so a prep step stays tied to
   its dish when you rename the dish. */
function partyFoodList(data) {
  if (!Array.isArray(data.food)) data.food = [];
  for (const f of data.food) if (f && !f.id) f.id = uid();
  return data.food;
}
/* "Items to prepare" was a plain list of names. Each one becomes a step with
   no time and no dish, which is exactly what it already was. */
function prepStepList(data) {
  const raw = Array.isArray(data.toPrepare) ? data.toPrepare : [];
  const out = [];
  for (const x of raw) {
    if (typeof x === 'string') { if (x.trim()) out.push({ id: uid(), name: x }); }
    else if (x && typeof x === 'object') { if (!x.id) x.id = uid(); out.push(x); }
  }
  data.toPrepare = out;
  return out;
}
function prepDishName(data, s) {
  if (!s || !s.dish) return '';
  const f = (data.food || []).find(x => x && x.id === s.dish);
  return f ? (f.name || '').trim() : '';
}
function stepWhenTxt(data, s) {
  const by = /^\d{2}:\d{2}$/.test(s.by || '') ? 'by ' + fmtHM(s.by) : 'no time yet';
  const d = prepDishName(data, s);
  return d ? 'for ' + d + ' · ' + by : by.charAt(0).toUpperCase() + by.slice(1);
}
/* One chronological list of everything that has to happen before people eat:
   the dishes, and the steps that get them there. Sorted by when each is due,
   with anything still untimed listed after rather than quietly dropped — it
   has to happen too. */
function foodPlan(data) {
  const out = [];
  for (const f of partyFoodList(data))
    if ((f.name || '').trim())
      out.push({ kind: 'dish', f: f, at: dishReadyAt(f), name: f.name,
        icon: f.mode === 'buy' ? '🛍️ ' : '👨‍🍳 ', when: dishWhenTxt(f) });
  for (const s of prepStepList(data))
    if ((s.name || '').trim())
      out.push({ kind: 'step', f: s, at: /^\d{2}:\d{2}$/.test(s.by || '') ? s.by : '',
        name: s.name, icon: '↳ ', when: stepWhenTxt(data, s) });
  const timed = out.filter(e => e.at).sort((a, b) => a.at.localeCompare(b.at));
  const open = out.filter(e => !e.at);
  return { timed: timed, open: open, all: timed.concat(open),
    readyBy: timed.length ? timed[timed.length - 1].at : '' };
}
/* The timeline doubles as the checklist: tick a step or a dish off here as it
   is finished. Ticking is always on — the caller only passes onTick when it has
   to write the party back itself. */
function foodPlanCard(data, onTick) {
  const p = foodPlan(data);
  if (!p.all.length) return null;
  const hint = h('div', { class: 'hint', style: { marginBottom: '8px' } });
  const card = h('div', { class: 'detail-card' },
    h('div', { class: 'section-title' }, '🍽 Food & prep timeline'), hint);
  const rows = [];
  /* Repaints in place rather than rebuilding, so a tap cannot pull the row out
     from under the tap that made it. */
  const paint = () => {
    const done = p.all.filter(e => e.f.done).length;
    hint.textContent = (p.readyBy ? 'Everything ready by ' + fmtHM(p.readyBy)
                                  : 'No times yet — add them below')
      + ' · ' + done + ' of ' + p.all.length + ' done'
      + (!done && p.open.length ? ' · ' + p.open.length + ' still without a time' : '');
    rows.forEach(r => {
      r.el.className = 'plan-row' + (r.e.f.done ? ' plan-done' : '');
      r.cb.className = 'cb' + (r.e.f.done ? ' on' : '');
    });
  };
  p.all.forEach(e => {
    const cb = h('div', { class: 'cb' });
    const el = h('div', { class: 'plan-row' }, cb,
      h('div', { class: 'plan-t' }, e.at ? fmtHM(e.at) : '—'),
      h('div', { class: 'plan-m' },
        h('div', { class: 'plan-n' }, e.icon + e.name),
        h('div', { class: 'px' }, e.when)));
    cb.onclick = () => {
      e.f.done = !e.f.done;
      if (e.f.done) e.f.doneAt = Date.now(); else delete e.f.doneAt;
      paint();
      if (onTick) onTick(e);
    };
    rows.push({ e: e, el: el, cb: cb });
    card.appendChild(el);
  });
  paint();
  return card;
}

/* Each thing to get ready, with when it must be done and which dish it belongs
   to. Two steps can point at the same dish — the sauce in the morning, the
   bread in the oven at six. */
function prepStepEditor(data, onChange) {
  const wrap = h('div');
  const bump = () => { if (onChange) onChange(); };
  function draw() {
    wrap.innerHTML = '';
    const list = prepStepList(data);
    const dishes = partyFoodList(data).filter(f => (f.name || '').trim());
    list.forEach((s, i) => {
      const sel = h('select', { onchange: e => { s.dish = e.target.value; bump(); } },
        h('option', { value: '' }, '— Not part of a dish —'),
        ...dishes.map(f => h('option', { value: f.id, selected: s.dish === f.id ? 'selected' : null }, f.name)));
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('input', { class: 'grow', placeholder: 'e.g. Garlic bread sauce', value: s.name || '',
            oninput: e => { s.name = e.target.value; bump(); } }),
          h('button', { class: 'del-x', type: 'button', onclick: () => {
            if (!confirmDel('Remove this step?')) return; list.splice(i, 1); draw(); bump(); } }, '✕')),
        h('div', { class: 'row2' },
          h('div', { class: 'field' }, h('label', null, 'Finish by'),
            h('input', { type: 'time', value: s.by || '',
              oninput: e => { s.by = e.target.value; bump(); } })),
          h('div', { class: 'field' }, h('label', null, 'Part of'), sel))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => {
      list.push({ id: uid(), name: '', by: '', dish: '' }); draw(); bump(); } }, '+ Add step'));
  }
  wrap.redraw = draw;   // the dish dropdowns follow the menu as you change it
  draw();
  return wrap;
}

/* The dishes themselves, with the prep notes folded away: a long menu is a
   list of dishes, not a wall of method. Only a dish that HAS notes opens. */
function foodMenuCard(data) {
  const food = ((data && data.food) || []).filter(f => (f.name || '').trim());
  if (!food.length) return null;
  const c = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Food menu'));
  food.forEach(f => {
    const prep = (f.prep || '').trim();
    const body = h('div', { class: 'dish-prep', style: { display: 'none' } }, prep);
    const chev = h('span', { class: 'chev' }, prep ? '▸' : '');
    const row = h('div', { class: 'dish-row' + (f.done ? ' plan-done' : '') },
      h('div', { class: 'plan-m' },
        h('div', { class: 'plan-n' }, (f.mode === 'buy' ? '🛍️ ' : '👨‍🍳 ') + (f.name || '')),
        h('div', { class: 'px' }, dishWhenTxt(f))), chev);
    if (prep) row.onclick = () => {
      const open = body.style.display === 'none';
      body.style.display = open ? '' : 'none';
      chev.textContent = open ? '▾' : '▸';
    };
    else row.style.cursor = 'default';
    c.appendChild(row);
    c.appendChild(body);
  });
  return c;
}

function foodMenuEditor(data, onChange) {
  if (!Array.isArray(data.food)) data.food = [];
  const bump = () => { if (onChange) onChange(); };
  const wrap = h('div');
  /* Which dishes are open is a thing about this screen, not about the party,
     so it is kept here and never saved. Keyed on the dish itself, so adding or
     removing one does not shuffle what is open. */
  const open = new Set();
  const prepBox = (f) => {
    const label = f.mode === 'buy' ? 'Notes' : 'Cooking prep / notes';
    const ta = h('textarea', { placeholder: label, oninput: e => f.prep = e.target.value }, f.prep || '');
    const box = h('div', { style: { display: open.has(f) ? '' : 'none' } }, ta);
    const btn = h('button', { class: 'btn small secondary', type: 'button', style: { marginBottom: '8px' } });
    const paint = () => {
      const on = open.has(f);
      const first = (f.prep || '').trim().split('\n')[0];
      btn.textContent = (on ? '▾ ' : '▸ ') + label +
        (!on && first ? ' · ' + (first.length > 26 ? first.slice(0, 26) + '…' : first) : '');
    };
    btn.onclick = () => {
      if (open.has(f)) open.delete(f); else open.add(f);
      box.style.display = open.has(f) ? '' : 'none';
      paint();
    };
    paint();
    return h('div', null, btn, box);
  };
  function draw() {
    wrap.innerHTML = '';
    data.food.forEach((f, i) => {
      if (!f.mode) f.mode = 'cook';
      const cook = f.mode === 'cook';
      const modeBtn = h('button', { class: 'btn small ' + (cook ? '' : 'secondary'), type: 'button' },
        cook ? '👨‍🍳 Cook' : '🛍️ Buy out');
      // the fields below differ by mode, so switching redraws rather than repaints
      modeBtn.onclick = () => { f.mode = cook ? 'buy' : 'cook'; draw(); bump(); };
      let when;
      if (cook) {
        when = h('div', { class: 'row2' },
          h('div', { class: 'field' }, h('label', null, 'Prep from'),
            h('input', { type: 'time', value: f.prepFrom || '', oninput: e => { f.prepFrom = e.target.value; bump(); } })),
          h('div', { class: 'field' }, h('label', null, 'Ready by'),
            h('input', { type: 'time', value: f.prepTo || '', oninput: e => { f.prepTo = e.target.value; bump(); } })));
      } else {
        if (!f.get) f.get = 'collect';
        const deliver = f.get === 'deliver';
        const getBtn = h('button', { class: 'btn small ' + (deliver ? '' : 'secondary'), type: 'button' },
          deliver ? '🚚 Delivered to me' : '🚗 I collect it');
        getBtn.onclick = () => { f.get = deliver ? 'collect' : 'deliver'; draw(); bump(); };
        when = h('div', null,
          h('div', { style: { marginBottom: '8px' } }, getBtn),
          h('div', { class: 'field' }, h('label', null, deliver ? 'Delivered by' : 'Collect at'),
            h('input', { type: 'time', value: f.getAt || '', oninput: e => { f.getAt = e.target.value; bump(); } })));
      }
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('input', { class: 'grow', placeholder: 'Dish name', value: f.name || '',
            oninput: e => { f.name = e.target.value; bump(); } }),
          h('button', { class: 'del-x', type: 'button', onclick: () => {
            if (!confirmDel('Remove this dish?')) return; data.food.splice(i, 1); draw(); bump(); } }, '✕')),
        h('div', { style: { marginBottom: '8px' } }, modeBtn),
        when,
        prepBox(f)));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => {
      data.food.push({ name: '', prep: '', mode: 'cook' }); draw(); bump(); } }, '+ Add dish'));
  }
  draw();
  return wrap;
}

/* One half of "items to buy". Shows what the shop has already ticked off, and
   leaves it editable: you can still rename or remove something you have bought. */
function partyBuyEditor(data, key, placeholder) {
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    const list = partyBuyList(data, key);
    list.forEach((t, i) => {
      const inp = h('input', { value: t.name || '', placeholder: placeholder,
        oninput: e => t.name = e.target.value });
      wrap.appendChild(h('div', { class: 'field', style: { marginBottom: '8px' } },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          inp,
          t.bought ? h('span', { class: 'buy-done', title: 'Bought' }, '✓') : null,
          h('button', { class: 'del-x', type: 'button', onclick: () => {
            if (!confirmDel('Remove this item?')) return; list.splice(i, 1); draw(); } }, '✕'))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => {
      list.push({ id: uid(), name: '' }); draw(); } }, '+ Add'));
  }
  draw();
  return wrap;
}

/* recipe "where to buy": item + shop + phone each */
function whereToBuyEditor(data) {
  if (!Array.isArray(data.buy)) data.buy = [];
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.buy.forEach((b, i) => {
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('input', { class: 'grow', placeholder: 'Item', value: b.item || '', oninput: e => b.item = e.target.value }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this place?')) return; data.buy.splice(i, 1); draw(); } }, '✕')),
        h('div', { class: 'row2', style: { marginTop: '8px' } },
          h('input', { placeholder: 'Shop', value: b.shop || '', oninput: e => b.shop = e.target.value }),
          h('input', { placeholder: 'Contact name', value: b.contact || '', oninput: e => b.contact = e.target.value })),
        h('input', { type: 'tel', inputmode: 'tel', placeholder: 'Phone', value: b.phone || '', oninput: e => b.phone = e.target.value, style: { marginTop: '8px' } })));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.buy.push({ item: '', shop: '', contact: '', phone: '' }); draw(); } }, '+ Add place'));
  }
  draw();
  return wrap;
}

/* to-do items: name + optional due date each (checked toggled in detail view) */
function todoItemsEditor(data) {
  if (!Array.isArray(data.items)) data.items = [];
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.items.forEach((it, i) => {
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('input', { class: 'grow', placeholder: 'To-do item', value: it.name || '', oninput: e => it.name = e.target.value }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this item?')) return; data.items.splice(i, 1); draw(); } }, '✕')),
        h('div', { class: 'field', style: { margin: '8px 0 0' } },
          h('label', { style: { fontSize: '12px' } }, 'Due date (optional)'),
          h('input', { type: 'date', value: it.eta || '', oninput: e => it.eta = e.target.value }))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.items.push({ name: '', checked: false, eta: '' }); draw(); } }, '+ Add item'));
  }
  draw();
  return wrap;
}

/* Breaks for a recurring card: the stretches when it is not happening. */
function breaksEditor(data) {
  if (!Array.isArray(data.breaks)) data.breaks = [];
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.breaks.forEach((b, i) => {
      const bad = b.from && b.to && b.to < b.from;
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('div', { class: 'grow', style: { fontWeight: '600', fontSize: '14px' } }, 'Break ' + (i + 1)),
          h('button', { class: 'del-x', type: 'button', onclick: () => { data.breaks.splice(i, 1); draw(); } }, '✕')),
        h('div', { class: 'row2', style: { marginTop: '8px' } },
          h('div', { class: 'field' }, h('label', { style: { fontSize: '12px' } }, 'From'),
            h('input', { type: 'date', value: b.from || '', oninput: e => { b.from = e.target.value; draw(); } })),
          h('div', { class: 'field' }, h('label', { style: { fontSize: '12px' } }, 'To (last day off — leave empty for no end)'),
            h('input', { type: 'date', value: b.to || '', oninput: e => { b.to = e.target.value; draw(); } }))),
        bad ? h('div', { class: 'hint', style: { color: 'var(--danger, #ff8a8a)', margin: '0 0 6px' } }, '⚠ The last day off is before the first — this break is ignored until you fix it.') : null,
        (b.from && !b.to) ? h('div', { class: 'hint', style: { margin: '0 0 6px' } },
          '⏸ No end date: paused from ' + fmtDate(b.from) + ' until you put an end date here, or remove the break with ✕.') : null,
        h('div', { class: 'field', style: { margin: 0 } },
          h('label', { style: { fontSize: '12px' } }, 'Why (optional)'),
          h('input', { placeholder: 'e.g. School holidays', value: b.why || '', oninput: e => b.why = e.target.value }))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button',
      onclick: () => { data.breaks.push({ from: '', to: '', why: '' }); draw(); } }, '+ Add a break'));
    wrap.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } },
      'Nothing happens during a break — no day on Upcoming, nothing on the calendar, no reminders — and it picks up again by itself the day after. Leave the end date empty to pause it for as long as you like.'));
  }
  draw();
  return wrap;
}

/* generic checklist editor (name only; checked toggled in detail view) */
function checklistEditor(data, key, placeholder, withQty) {
  if (!Array.isArray(data[key])) data[key] = [];
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data[key].forEach((it, i) => {
      wrap.appendChild(h('div', { class: 'field', style: { marginBottom: '8px' } },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('input', { value: it.name || '', placeholder, style: { flex: 1 }, oninput: e => it.name = e.target.value }),
          withQty ? h('input', { type: 'number', inputmode: 'numeric', min: '1', placeholder: 'Qty', title: 'Quantity',
            value: it.qty != null ? it.qty : '', style: { width: '62px', flex: 'none' },
            oninput: e => { const v = parseInt(e.target.value, 10); it.qty = (isNaN(v) || v < 1) ? '' : v; } }) : null,
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this item?')) return; data[key].splice(i, 1); draw(); } }, '✕'))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data[key].push({ name: '', checked: false }); draw(); } }, '+ Add item'));
  }
  draw();
  return wrap;
}

/* Built-in library to auto-detect an exercise's category + primary muscles from its name.
   Ordered most-specific first; first keyword substring match wins. User values always override. */
const WORKOUT_CATS = ['Cardio', 'Strength', 'Core', 'Mobility', 'Other'];
const WORKOUT_LIB = [
  { kw: ['mountain climber'], category: 'Core', muscles: 'Abs, Hip flexors' },
  { kw: ['russian twist'], category: 'Core', muscles: 'Obliques' },
  { kw: ['bicycle crunch'], category: 'Core', muscles: 'Abs, Obliques' },
  { kw: ['leg raise', 'knee raise', 'toes to bar'], category: 'Core', muscles: 'Lower abs, Hip flexors' },
  { kw: ['ab roller', 'ab wheel', 'ab roll'], category: 'Core', muscles: 'Abs, Obliques' },
  { kw: ['sit-up', 'situp', 'sit up', 'crunch'], category: 'Core', muscles: 'Abs' },
  { kw: ['hollow hold', 'dead bug', 'bird dog', 'flutter kick'], category: 'Core', muscles: 'Abs, Core' },
  { kw: ['plank'], category: 'Core', muscles: 'Abs, Core' },
  { kw: ['kettlebell swing'], category: 'Cardio', muscles: 'Glutes, Hamstrings, Core' },
  { kw: ['burpee'], category: 'Cardio', muscles: 'Full body' },
  { kw: ['jumping jack', 'star jump'], category: 'Cardio', muscles: 'Full body' },
  { kw: ['high knee'], category: 'Cardio', muscles: 'Legs, Core' },
  { kw: ['jump rope', 'skipping', 'skip rope', 'jump squat'], category: 'Cardio', muscles: 'Legs' },
  { kw: ['running', 'run', 'jog', 'treadmill', 'sprint'], category: 'Cardio', muscles: 'Legs' },
  { kw: ['cycling', 'spin bike', 'spinning', 'stationary bike', 'bike'], category: 'Cardio', muscles: 'Legs' },
  { kw: ['swim'], category: 'Cardio', muscles: 'Full body' },
  { kw: ['rowing', 'row machine', 'erg', 'elliptical', 'stair', 'battle rope'], category: 'Cardio', muscles: 'Full body' },
  { kw: ['push-up', 'pushup', 'push up'], category: 'Strength', muscles: 'Chest, Triceps, Shoulders' },
  { kw: ['pull-up', 'pullup', 'pull up', 'chin-up', 'chin up'], category: 'Strength', muscles: 'Back, Biceps' },
  { kw: ['bench press', 'chest press'], category: 'Strength', muscles: 'Chest, Triceps' },
  { kw: ['shoulder press', 'overhead press', 'military press'], category: 'Strength', muscles: 'Shoulders, Triceps' },
  { kw: ['deadlift'], category: 'Strength', muscles: 'Back, Glutes, Hamstrings' },
  { kw: ['goblet squat', 'kettlebell squat', 'front squat', 'back squat', 'squat'], category: 'Strength', muscles: 'Quads, Glutes' },
  { kw: ['lunge', 'split squat', 'step-up', 'step up'], category: 'Strength', muscles: 'Quads, Glutes' },
  { kw: ['glute bridge', 'hip thrust'], category: 'Strength', muscles: 'Glutes, Hamstrings' },
  { kw: ['calf raise'], category: 'Strength', muscles: 'Calves' },
  { kw: ['wall sit'], category: 'Strength', muscles: 'Quads' },
  { kw: ['leg curl', 'hamstring curl'], category: 'Strength', muscles: 'Hamstrings' },
  { kw: ['leg press', 'leg extension'], category: 'Strength', muscles: 'Quads' },
  { kw: ['bicep curl', 'hammer curl', 'curl'], category: 'Strength', muscles: 'Biceps' },
  { kw: ['tricep', 'dip', 'skull crusher'], category: 'Strength', muscles: 'Triceps' },
  { kw: ['lat pulldown', 'pulldown'], category: 'Strength', muscles: 'Back, Biceps' },
  { kw: ['bent-over row', 'barbell row', 'dumbbell row', 'row'], category: 'Strength', muscles: 'Back, Biceps' },
  { kw: ['lateral raise', 'lat raise', 'front raise', 'shrug'], category: 'Strength', muscles: 'Shoulders' },
  { kw: ['chest fly', 'pec deck', 'fly'], category: 'Strength', muscles: 'Chest' },
  { kw: ['stretch', 'yoga', 'foam roll', 'mobility', 'pigeon', 'cobra', 'downward dog'], category: 'Mobility', muscles: 'Full body' }
];
function lookupExercise(name) {
  const s = String(name || '').toLowerCase().trim();
  if (!s) return { category: '', muscles: '' };
  for (const e of WORKOUT_LIB) if (e.kw.some(k => s.includes(k))) return { category: e.category, muscles: e.muscles };
  return { category: '', muscles: '' };
}
// User-defined exercise library (Setup tab) — cached items of the hidden `exercise` category.
let EX_LIBRARY = [];
async function loadExLibrary() { try { EX_LIBRARY = await DB.listItems('exercise'); } catch (e) { EX_LIBRARY = []; } }
function libFind(name) {
  const s = String(name || '').trim().toLowerCase();
  if (!s) return null;
  const it = EX_LIBRARY.find(x => ((x.data && x.data.name) || '').trim().toLowerCase() === s);
  return it ? it.data : null;
}
// Category / muscles / video resolve in order: the exercise's own value → the library entry → auto-detect.
function exerciseCategory(ex) { const lib = libFind(ex && ex.name) || {}; return (ex && ex.category) || lib.category || lookupExercise(ex && ex.name).category || 'Other'; }
function exerciseMuscles(ex) { const lib = libFind(ex && ex.name) || {}; return (ex && ex.muscles) || lib.muscles || lookupExercise(ex && ex.name).muscles || ''; }
function exerciseVideo(ex) { const lib = libFind(ex && ex.name) || {}; return (ex && ex.video && String(ex.video).trim()) ? ex.video : (lib.video || ''); }
// Canonical muscle name so the Progress breakdown merges duplicates (case/synonyms): "core"→"Core", "Quadriceps"→"Quads".
const MUSCLE_SYNONYMS = {
  quadriceps: 'Quads', quad: 'Quads', quads: 'Quads',
  hamstring: 'Hamstrings', hamstrings: 'Hamstrings', hams: 'Hamstrings',
  glute: 'Glutes', glutes: 'Glutes', gluteus: 'Glutes',
  ab: 'Abs', abs: 'Abs', abdominal: 'Abs', abdominals: 'Abs',
  oblique: 'Obliques', obliques: 'Obliques',
  pec: 'Chest', pecs: 'Chest', pectorals: 'Chest', chest: 'Chest',
  delt: 'Shoulders', delts: 'Shoulders', deltoid: 'Shoulders', deltoids: 'Shoulders', shoulder: 'Shoulders', shoulders: 'Shoulders',
  tricep: 'Triceps', triceps: 'Triceps',
  bicep: 'Biceps', biceps: 'Biceps',
  lat: 'Back', lats: 'Back', back: 'Back',
  calf: 'Calves', calves: 'Calves'
};
function canonMuscle(m) {
  const s = String(m || '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  return MUSCLE_SYNONYMS[low] || (s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
}

/* Normalise an exercise to { name, sets, reps, unit, video }. Handles the brief per-set
   `setList` shape by collapsing it back to a single count + reps + unit. */
function normalizeWorkoutExercise(ex) {
  if (!ex || typeof ex !== 'object') return ex;
  if (Array.isArray(ex.setList)) {
    const list = ex.setList;
    ex.sets = list.length ? String(list.length) : '';
    ex.reps = (list[0] && list[0].reps != null) ? String(list[0].reps) : '';
    ex.unit = (list[0] && list[0].unit === 'secs') ? 'secs' : 'reps';
    delete ex.setList;
  }
  if (ex.unit !== 'secs') ex.unit = 'reps';
  return ex;
}

/* workout-day exercises: pick from the Setup exercise library + sets/reps(or secs)/weight.
   Only names in the library can be chosen (plus any legacy name already on this day, to avoid losing it). */
function workoutExercisesEditor(data) {
  if (!Array.isArray(data.exercises)) data.exercises = [];
  data.exercises.forEach(normalizeWorkoutExercise);
  const libNames = EX_LIBRARY.map(x => (x.data && x.data.name || '').trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    if (!libNames.length) wrap.appendChild(h('div', { class: 'hint', style: { margin: '0 2px 10px' } },
      'No exercises in your library yet. Add them in the Setup tab first, then pick them here.'));
    data.exercises.forEach((ex, i) => {
      normalizeWorkoutExercise(ex);
      const inLib = libNames.some(n => n.toLowerCase() === (ex.name || '').trim().toLowerCase());
      const metaHint = h('div', { class: 'hint', style: { marginTop: '6px' } }, ex.name ? ('→ ' + exerciseCategory(ex) + (exerciseMuscles(ex) ? ' · ' + exerciseMuscles(ex) : '')) : '');
      const sel = h('select', { class: 'grow', onchange: e => { ex.name = e.target.value; metaHint.textContent = ex.name ? ('→ ' + exerciseCategory(ex) + (exerciseMuscles(ex) ? ' · ' + exerciseMuscles(ex) : '')) : ''; } },
        h('option', { value: '', selected: !ex.name ? 'selected' : null }, '— Select exercise —'),
        ...libNames.map(n => h('option', { value: n, selected: (ex.name || '').trim().toLowerCase() === n.toLowerCase() ? 'selected' : null }, n)),
        ...(ex.name && !inLib ? [h('option', { value: ex.name, selected: 'selected' }, ex.name + ' (not in library)')] : []));
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' } },
          sel,
          h('button', { class: 'del-x', type: 'button', onclick: () => { data.exercises.splice(i, 1); draw(); } }, '✕')),
        h('div', { class: 'row2' },
          h('div', { class: 'field' }, h('label', null, 'Number of sets'),
            h('input', { type: 'number', inputmode: 'numeric', min: '0', placeholder: 'e.g. 3', value: ex.sets != null ? ex.sets : '', oninput: e => ex.sets = e.target.value })),
          h('div', { class: 'field' }, h('label', null, 'Reps / time each set'),
            h('div', { style: { display: 'flex', gap: '6px' } },
              h('input', { type: 'number', inputmode: 'numeric', min: '0', placeholder: 'e.g. 12', style: { flex: '1', minWidth: '0' }, value: ex.reps != null ? ex.reps : '', oninput: e => ex.reps = e.target.value }),
              h('select', { style: { width: '80px', flex: 'none' }, onchange: e => ex.unit = e.target.value },
                h('option', { value: 'reps', selected: ex.unit !== 'secs' ? 'selected' : null }, 'reps'),
                h('option', { value: 'secs', selected: ex.unit === 'secs' ? 'selected' : null }, 'secs'))))),
        h('div', { class: 'field', style: { marginTop: '8px' } }, h('label', null, 'Weight (optional)'),
          h('input', { placeholder: 'e.g. 20kg', value: ex.weight || '', oninput: e => ex.weight = e.target.value })),
        metaHint));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.exercises.push({ name: '', sets: '', reps: '', unit: 'reps', weight: '', done: false }); draw(); } }, '+ Add exercise'));
  }
  draw();
  return wrap;
}

/* saved-item: category tag select (populated from shopping categories) */
function shopCategoryField(data) {
  const sel = h('select', { onchange: e => data.category = e.target.value });
  sel.appendChild(h('option', { value: '' }, '— No category —'));
  DB.getShopCats().then(cats => {
    cats.forEach(c => sel.appendChild(h('option', { value: c }, c)));
    if (data.category && !cats.includes(data.category)) sel.appendChild(h('option', { value: data.category }, data.category));
    sel.value = data.category || '';
  });
  return h('div', { class: 'field' }, h('label', null, 'Category tag'), sel);
}

/* saved-item: repeatable price-by-shop rows */
function pricesEditor(data) {
  if (!Array.isArray(data.prices)) data.prices = [];
  if (!data.prices.length && data.shop) data.prices.push({ shop: data.shop, price: '' }); // migrate old single shop
  const wrap = h('div');
  function draw() {
    wrap.innerHTML = '';
    data.prices.forEach((p, i) => {
      wrap.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('input', { placeholder: 'RM', inputmode: 'decimal', value: p.price || '', oninput: e => p.price = e.target.value, style: { maxWidth: '110px' } }),
          h('input', { class: 'grow', placeholder: 'Shop name', value: p.shop || '', oninput: e => p.shop = e.target.value }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this shop price?')) return; data.prices.splice(i, 1); draw(); } }, '✕'))));
    });
    wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { data.prices.push({ price: '', shop: '' }); draw(); } }, '+ Add shop'));
  }
  draw();
  return wrap;
}

/* shopping cart editor: every add = pick a saved item OR create new, enter only quantity */
function shoppingEditor(data) {
  if (!Array.isArray(data.items)) data.items = [];
  const cart = h('div');
  const addPanel = h('div', null, h('div', { class: 'hint' }, 'Loading…'));

  function drawCart() {
    cart.innerHTML = '';
    if (!data.items.length) { cart.appendChild(h('div', { class: 'hint' }, 'No items yet — add one above.')); return; }
    data.items.forEach((it, i) => {
      cart.appendChild(h('div', { class: 'sub-item' },
        h('div', { class: 'sub-head' },
          h('div', { class: 'grow', style: { fontWeight: '600' } }, it.name || 'Item'),
          h('input', { placeholder: 'Qty', value: it.qty || '', style: { maxWidth: '92px' }, oninput: e => it.qty = e.target.value }),
          h('button', { class: 'del-x', type: 'button', onclick: () => { if (!confirmDel('Remove this item?')) return; data.items.splice(i, 1); drawCart(); } }, '✕')),
        it.remarks ? h('div', { class: 'hint', style: { marginTop: '4px' } }, '💡 ' + it.remarks) : null));
    });
  }

  drawCart();
  buildShoppingAddPanel(async obj => { data.items.push(obj); drawCart(); })
    .then(p => { addPanel.innerHTML = ''; addPanel.appendChild(p); });
  return h('div', null,
    h('div', { class: 'section-title', style: { marginTop: '4px' } }, 'Add item'),
    addPanel,
    h('div', { class: 'section-title' }, 'Your list'),
    cart);
}

/* shared "add item" panel. First choose how to add: "New item" (type the name) or a category
   (then Item becomes a dropdown of that category's saved items). Enter quantity. onAdd(itemObj). */
async function buildShoppingAddPanel(onAdd) {
  const panel = h('div');
  async function draw(selectedCat) {
    panel.innerHTML = '';
    panel.appendChild(h('div', { class: 'hint' }, 'Loading…'));
    const [cats, saved] = await Promise.all([DB.getShopCats(), DB.listItems('shopitem')]);
    panel.innerHTML = '';
    // mode selector: New item, or one of your categories
    const catSel = h('select', { onchange: e => draw(e.target.value) },
      h('option', { value: '', selected: !selectedCat ? 'selected' : null }, '➕ New item'),
      ...cats.map(c => h('option', { value: c, selected: selectedCat === c ? 'selected' : null }, c)));
    panel.appendChild(h('div', { class: 'field' }, h('label', null, 'Add from'), catSel));

    const qtyInput = h('input', { placeholder: 'e.g. 2, 1kg, 500ml' });
    const info = h('div', { class: 'hint', style: { marginTop: '6px' } }, '');
    let nameInput = null, itemSel = null, getObj;

    if (!selectedCat) {
      // NEW ITEM → free-text placeholder to key in
      nameInput = h('input', { placeholder: 'Type the item name', autocapitalize: 'words' });
      panel.appendChild(h('div', { class: 'field' }, h('label', null, 'Item'), nameInput));
      getObj = () => { const nm = (nameInput.value || '').trim(); if (!nm) { toast('Type the item name'); return null; }
        toast('Added'); return { name: nm, qty: (qtyInput.value || '').trim(), category: '', remarks: '', checked: false }; };
    } else {
      // CATEGORY → dropdown of that category's saved items
      const filtered = saved.filter(s => (s.data || {}).category === selectedCat);
      if (!filtered.length) {
        panel.appendChild(h('div', { class: 'field' }, h('label', null, 'Item'),
          h('div', { class: 'hint' }, 'No saved items in “' + selectedCat + '” yet. Add them in the Saved items tab, or choose “➕ New item” above.')));
        getObj = () => { toast('No saved items in this category yet'); return null; };
      } else {
        itemSel = h('select', { class: 'grow', style: { minWidth: '0' }, onchange: () => {
          const s = filtered.find(x => x.id === itemSel.value); const c = s ? cheapestPrice(s.data.prices) : null;
          info.textContent = c ? ('Cheapest: ' + fmtMYR(c.price) + ' / ' + unitOf(s.data) + ' @ ' + c.shop) : (s ? 'No saved price yet' : '');
        } },
          h('option', { value: '' }, '— Choose an item —'),
          ...filtered.map(s => { const d = s.data || {}; const c = cheapestPrice(d.prices); return h('option', { value: s.id }, (d.title || 'Item') + (c ? ('  —  ' + fmtMYR(c.price) + ' / ' + unitOf(d) + ' @ ' + c.shop) : '')); }));
        panel.appendChild(h('div', { class: 'field' }, h('label', null, 'Item'), itemSel));
        getObj = () => { const s = filtered.find(x => x.id === itemSel.value); if (!s) { toast('Choose an item'); return null; }
          const d = s.data || {}; const c = cheapestPrice(d.prices); const cheapTxt = c ? ('Cheapest at ' + c.shop + ' — ' + fmtMYR(c.price) + ' / ' + unitOf(d)) : '';
          toast(c ? ('💡 ' + cheapTxt) : 'Added');
          return { name: d.title || '', qty: (qtyInput.value || '').trim(), category: d.category || '', remarks: cheapTxt, savedId: s.id, savedImg: (d.images || [])[0] || '', checked: false }; };
      }
    }
    panel.appendChild(h('div', { class: 'field' }, h('label', null, 'Quantity'), qtyInput));
    const addBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const obj = getObj(); if (!obj) return;
      await onAdd(obj);
      qtyInput.value = ''; info.textContent = '';
      if (nameInput) { nameInput.value = ''; nameInput.focus(); }
      if (itemSel) itemSel.value = '';
    } }, '+ Add');
    panel.appendChild(h('div', null, addBtn, info));
  }
  await draw('');
  return panel;
}

/* render the grocery list as one card (add + tick). Sharing is configured in Settings, not here. */
/* Two of you adding milk is two rows of milk, and a party's shopping can land
   on something you had already written down. Nothing ever stopped that, so the
   list grew copies. These fold them back into one.
   Names are compared loosely — case and stray spaces do not make a new item. */
function groceryKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}
/* A row can be wanted by more than one party once rows are merged, so the link
   back to a party is a list. Older rows carry a single `src`; both are read. */
function rowSrcs(r) {
  const out = [];
  if (r && r.src) out.push(r.src);
  if (r && Array.isArray(r.srcs)) for (const s of r.srcs) if (s) out.push(s);
  return out;
}
function setSrcs(r, list) {
  delete r.src;
  if (list.length) r.srcs = list; else delete r.srcs;
}
/* Folds copies into the first one, which keeps its place in the list — that is
   where you expect to find it. Nothing is thrown away: quantities and notes
   that differ are carried over rather than silently dropped.
   If any copy is still unticked the survivor is unticked, because somebody
   still wants it. Going the other way could make an item vanish two hours
   later when it had only just been asked for. */
function groceryDedupe(items) {
  const out = [], seen = new Map();
  let merged = 0;
  for (const r of (items || [])) {
    if (!r) continue;
    const k = groceryKey(r.name);
    if (!k) { out.push(r); continue; }          // a half-typed blank row is left alone
    const first = seen.get(k);
    if (!first) {
      setSrcs(r, rowSrcs(r));
      // nobody linked it, so a person wrote it: it must survive a party dropping it
      if (!rowSrcs(r).length) r.hand = true;
      seen.set(k, r);
      out.push(r);
      continue;
    }
    merged++;
    if (!r.checked && first.checked) { first.checked = false; delete first.boughtAt; }
    if (!rowSrcs(r).length) first.hand = true;
    const have = rowSrcs(first);
    for (const s of rowSrcs(r))
      if (!have.some(x => x.cat === s.cat && x.id === s.id && x.uid === s.uid)) have.push(s);
    setSrcs(first, have);
    for (const f of ['category', 'savedId', 'savedImg'])
      if (!first[f] && r[f]) first[f] = r[f];
    if (r.qty && !first.qty) first.qty = r.qty;
    else if (r.qty && first.qty && r.qty !== first.qty) first.qty = first.qty + ' + ' + r.qty;
    if (r.remarks && (first.remarks || '').indexOf(r.remarks) < 0)
      first.remarks = first.remarks ? first.remarks + ' · ' + r.remarks : r.remarks;
  }
  return { items: out, merged: merged };
}

function renderGroceryCard(doc) {
  if (!doc.data) doc.data = {};
  if (!Array.isArray(doc.data.items)) doc.data.items = [];
  const save = () => DB.saveItem(doc);
  const TWO_H = 2 * 3600 * 1000;
  const purge = () => {
    const before = doc.data.items.length;
    doc.data.items = doc.data.items.filter(t => !(t.checked && t.boughtAt && (Date.now() - t.boughtAt > TWO_H)));
    return doc.data.items.length !== before;
  };
  /* Copies are folded away every time the list is drawn, so it cannot drift
     back into duplicates while two of you are adding to it. */
  const tidy = () => {
    const d = groceryDedupe(doc.data.items);
    doc.data.items = d.items;
    return d.merged > 0;
  };
  const clean = () => { const a = purge(); const b = tidy(); return a || b; };
  if (clean()) save();

  const card = h('div', { class: 'detail-card' });
  const listWrap = h('div');
  function drawList() {
    if (clean()) save();
    listWrap.innerHTML = '';
    const its = doc.data.items;
    listWrap.appendChild(h('div', { class: 'hint', style: { marginBottom: '8px' } }, its.filter(i => i.checked).length + '/' + its.length + ' bought · bought items clear after 2h'));
    if (!its.length) { listWrap.appendChild(h('div', { class: 'hint' }, 'No items yet — tap “+ Add item”.')); return; }
    its.forEach((t, i) => {
      const parties = [...new Set(rowSrcs(t).map(s => s.party).filter(Boolean))];
      const ttl = h('div', { class: 'ttl' },
        (t.name || '') + (t.qty ? ('  × ' + t.qty) : ''),
        t.savedImg ? h('span', { class: 'pic-tap', title: 'View photo' }, ' 📷') : null,
        t.remarks ? h('div', { class: 'px' }, '💡 ' + t.remarks) : null,
        parties.length ? h('div', { class: 'px' }, '🎉 ' + parties.join(', ')) : null);
      if (t.savedImg) {
        ttl.style.cursor = 'pointer';
        ttl.onclick = async () => { const src = await DB.getImage(t.savedImg); if (src) openLightbox(src); else toast('No photo saved for this item'); };
      }
      const row = h('div', { class: 'check-row' + (t.checked ? ' done' : '') },
        h('div', { class: 'cb' + (t.checked ? ' on' : '') }),
        ttl,
        h('button', { class: 'row-del', type: 'button', title: 'Remove', onclick: async (e) => { e.stopPropagation(); doc.data.items.splice(i, 1); await save(); drawList(); } }, '🗑'));
      row.querySelector('.cb').onclick = async () => {
        t.checked = !t.checked;
        t.boughtAt = t.checked ? Date.now() : null;
        await save();
        // came from a party's "items to buy": mark it bought there too, because
        // this row clears itself two hours from now and the tick must outlive it
        for (const s of rowSrcs(t)) await partyBought(s, t.checked);
        drawList();
      };
      listWrap.appendChild(row);
    });
  }

  // add form (collapsible, built lazily)
  let addPanelEl = null;
  const addWrap = h('div', { style: { display: 'none', marginBottom: '8px' } });
  const addBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    if (!addPanelEl) { addPanelEl = await buildShoppingAddPanel(async (obj) => { doc.data.items.push(obj); await save(); drawList(); }); addWrap.appendChild(addPanelEl); }
    const showing = addWrap.style.display !== 'none';
    addWrap.style.display = showing ? 'none' : '';
    addBtn.textContent = showing ? '+ Add item' : '✕ Close';
  } }, '+ Add item');
  card.appendChild(addBtn);
  card.appendChild(addWrap);
  card.appendChild(listWrap);
  drawList();
  return card;
}

let _groceryRenderToken = 0;
/* grocery screen: ONE household list. Sharing is set in Settings → whoever's added shares this one list. */
async function renderShoppingItems(body) {
  const tok = ++_groceryRenderToken;
  const settings = await DB.getSettings();
  const shareEmails = cleanEmails(settings.groceryShare || []);
  const all = await DB.listItems('shopping');
  if (tok !== _groceryRenderToken) return; // a newer render superseded this one

  // pick THE one grocery list: a shared one if it exists, else my private list
  const sharedDocs = all.filter(it => it._shared).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  let doc, amOwner;
  if (sharedDocs.length) {
    doc = sharedDocs[0];
    amOwner = !!doc._amOwner;
    // delete any stale duplicate shared lists I own (leftovers from earlier versions)
    for (let i = 1; i < sharedDocs.length; i++) { if (sharedDocs[i]._amOwner) { try { await DB.deleteItem('shopping', sharedDocs[i].id); } catch (e) {} } }
  } else {
    doc = all.find(it => !it._shared);
    if (!doc) {
      doc = { id: '_shoplist', cat: 'shopping', data: { title: 'Grocery list', items: [] } };
      const old = all.filter(x => !x._shared && x.id !== '_shoplist');
      for (const o of old) for (const t of ((o.data && o.data.items) || [])) doc.data.items.push(t);
    }
    amOwner = true;
  }
  if (!doc.data) doc.data = {};

  // owner: keep this list's share list in sync with the Settings setting
  if (amOwner) {
    const cur = cleanEmails(doc.data.sharedWith);
    if (!settings.groceryShareSet && cur.length) {
      // first load after upgrade: adopt any existing per-list sharing INTO Settings (don't wipe it)
      try { await DB.saveSettings(Object.assign({}, settings, { groceryShare: cur, groceryShareSet: true })); } catch (e) {}
    } else if (settings.groceryShareSet && JSON.stringify(cur) !== JSON.stringify(shareEmails)) {
      // Settings is authoritative once configured — apply it (shares, re-shares, or un-shares)
      doc.data.sharedWith = shareEmails;
      await DB.saveItem(doc); // moves between private/shared as needed
      if (tok !== _groceryRenderToken) return;
    }
  }

  body.innerHTML = '';
  const heading = doc._shared
    ? (amOwner ? 'Grocery list · 👥 shared' : 'Grocery list · 👥 shared by ' + (doc._ownerEmail || 'someone'))
    : 'Your grocery list';
  body.appendChild(h('div', { class: 'section-title', style: { marginTop: '4px' } }, heading));
  body.appendChild(renderGroceryCard(doc));
}

let _rerender = null;
function rerenderEditor(cat, data) { if (_rerender) _rerender(); }

/* ---------------- DETAIL renderers ---------------- */
async function renderDetail(cat, item) {
  const data = item.data || {};
  const F = h('div');
  const a = (...n) => add(F, n);
  const kv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)) : null;
  const linkKv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('a', { class: 'v link-a', href: v, target: '_blank' }, 'Open ↗')) : null;
  async function imgs(ids) {
    const out = [];
    for (const id of (ids || [])) { const s = await DB.getImage(id); if (s) out.push(h('img', { class: 'detail-img', src: s, onclick: () => openLightbox(s) })); }
    return out;
  }
  /* small thumbnail strip — tap any to enlarge (used where big inline images aren't wanted, e.g. recipes) */
  async function thumbs(ids) {
    const box = h('div', { class: 'imgbox', style: { marginTop: '6px' } });
    let any = false;
    for (const id of (ids || [])) { const s = await DB.getImage(id); if (s) { any = true; box.appendChild(h('img', { src: s, onclick: () => openLightbox(s) })); } }
    return any ? box : null;
  }

  switch (cat) {
    case 'recipes': {
      const favBtn = h('button', { class: 'fav-toggle' + (data.fav ? ' on' : ''),
        onclick: async () => { data.fav = !data.fav; await DB.saveItem(item); navigate('#/view/recipes/' + item.id); } }, data.fav ? '★' : '☆');
      const rcard = h('div', { class: 'detail-card' },
        h('div', { class: 'fav-head' }, favBtn, h('h3', { style: { margin: 0 } }, data.title || 'Recipe')));
      { const dish = await thumbs(data.images); if (dish) rcard.appendChild(dish); }
      const ingList = (data.ingredients || []).map(x => typeof x === 'string' ? { name: x, imgs: [] } : (x || {}))
        .filter(x => (x.name && x.name.trim()) || (x.imgs && x.imgs.length));
      if (ingList.length || (data.ingredientImgs || []).length) {
        rcard.appendChild(h('div', { class: 'section-title' }, 'Ingredients'));
        for (const ing of ingList) {
          const row = h('div', { style: { marginBottom: '10px' } }, h('div', null, '• ' + (ing.name || '')));
          if (ing.imgs && ing.imgs.length) {
            const strip = h('div', { class: 'imgbox', style: { marginTop: '6px' } });
            for (const id of ing.imgs) { const s = await DB.getImage(id); if (s) strip.appendChild(h('img', { src: s, onclick: () => openLightbox(s) })); }
            row.appendChild(strip);
          }
          rcard.appendChild(row);
        }
        if ((data.ingredientImgs || []).length) {
          const strip = h('div', { class: 'imgbox', style: { marginTop: '8px' } });
          for (const id of data.ingredientImgs) { const s = await DB.getImage(id); if (s) strip.appendChild(h('img', { src: s, onclick: () => openLightbox(s) })); }
          rcard.appendChild(strip);
        }
      }
      a(rcard);
      if ((data.steps || []).length) {
        const card = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Steps'));
        for (let si = 0; si < data.steps.length; si++) {
          const st = data.steps[si];
          const pts = Array.isArray(st.points) ? st.points.filter(Boolean) : (st.text ? [st.text] : []);
          const block = h('div', { style: { marginBottom: '12px' } });
          block.appendChild(h('div', { class: 'step-h' },
            h('span', { class: 'step-num' }, String(si + 1)),
            h('span', { class: 'step-t' }, st.header || ('Step ' + (si + 1)))));
          if (pts.length) block.appendChild(h('ul', { class: 'bullets' }, pts.map(p => h('li', null, p))));
          { const sim = await thumbs(st.imgs); if (sim) block.appendChild(sim); }
          card.appendChild(block);
        }
        a(card);
      }
      const links = h('div', { class: 'detail-card' }, linkKv('Video', data.videoUrl), linkKv('Reference', data.refUrl));
      if (links.children.length) a(links);
      const buys = (data.buy || []).filter(b => b.item || b.shop || b.phone);
      if (buys.length) {
        const c = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Where to buy'));
        buys.forEach(b => {
          const info = [b.shop, b.contact].filter(Boolean).join(' · ');
          c.appendChild(h('div', { class: 'kv' },
            h('span', { class: 'k' }, b.item || ''),
            h('span', { class: 'v' },
              info ? h('span', null, info) : null,
              b.phone ? h('a', { class: 'call-icon', href: 'tel:' + b.phone.replace(/[^\d+]/g, ''), title: 'Call ' + b.phone, style: { marginLeft: info ? '10px' : '0' } }, '📞') : null)));
        });
        a(c);
      }
      if (data.notes) a(h('div', { class: 'detail-card' },
        h('div', { class: 'section-title' }, 'Notes'),
        h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: '1.5' } }, data.notes)));
      a(h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' } },
        h('button', { class: 'btn secondary', onclick: () => shareRecipeToWhatsApp(data) }, '📲 Share to WhatsApp'),
        h('button', { class: 'btn secondary', onclick: async () => {
          await duplicateItem('recipes', item); toast('Recipe duplicated'); navigate('#/cat/recipes');
        } }, '⧉ Duplicate this recipe')));
      break;
    }
    case 'carpark': {
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.lot || 'My parking spot'),
        kv('Parked at', data.when ? fmtDT(data.when) : null),
        kv('Location', data.location),
        kv('Notes', data.notes));
      for (const im of await imgs(data.images)) card.appendChild(im);
      a(card);
      if (typeof data.lat === 'number') {
        a(h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Find my car'),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('a', { class: 'btn small', href: 'https://www.google.com/maps/dir/?api=1&destination=' + data.lat + ',' + data.lng + '&travelmode=walking', target: '_blank' }, '🧭 Walk me to my car'),
            h('a', { class: 'btn small secondary', href: 'https://www.google.com/maps/search/?api=1&query=' + data.lat + ',' + data.lng, target: '_blank' }, '📍 Open in Google Maps'))));
      }
      break;
    }
    case 'records': {
      const lines = data.recType === 'address'
        ? [['Name', data.recipient], ['Address', data.address], ['Phone', data.phone]]
        : [['Bank', data.bank], ['Account name', data.accName], ['Account no.', data.accNo], ['SWIFT/extra', data.swift]];
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Record'),
        ...lines.map(([k, v]) => kv(k, v)).filter(Boolean), kv('Notes', data.notes));
      a(card);
      const text = recordToText(data);
      a(h('div', { class: 'detail-card' },
        h('div', { class: 'section-title' }, 'Share'),
        h('div', { class: 'copy-block' }, text),
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
          h('button', { class: 'btn small', onclick: () => copyText(text) }, '📋 Copy'),
          h('a', { class: 'btn small secondary', href: 'https://wa.me/?text=' + encodeURIComponent(text), target: '_blank' }, 'WhatsApp'))));
      break;
    }
    case 'memberships': {
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Membership'),
        kv('Member', data.member),
        data.number ? h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Number'),
          h('span', { class: 'v' }, data.number, ' ',
            h('button', { class: 'btn small secondary', style: { marginLeft: '8px' }, onclick: () => copyText(data.number) }, 'Copy'))) : null,
        kv('Notes', data.notes));
      for (const im of await imgs(data.images)) card.appendChild(im);
      a(card);
      break;
    }
    case 'party': {
      const loc = data.locType === 'Other' ? data.location : (data.locType || data.location);
      const ad = parseInt(data.adults) || 0, kd = parseInt(data.kids) || 0;
      const totalStr = (ad + kd) + ' (' + ad + ' adults; ' + kd + ' kids)';
      a(h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Party'),
        kv('Event date', data.eventDate ? fmtDate(data.eventDate) : null),
        kv('Start time', data.startTime ? fmtHM(data.startTime) : null),
        kv('Location', loc), kv('Theme', data.theme), kv('Budget', data.budget ? fmtMoneyMaybe(data.budget) : null),
        kv('Total guests', totalStr)));
      const sec = (title, arr) => (arr || []).filter(Boolean).length ? h('div', { class: 'detail-card' },
        h('div', { class: 'section-title' }, title), h('ul', { class: 'bullets' }, arr.filter(Boolean).map(x => h('li', null, x)))) : null;
      a(sec('Guest list', data.guestList));
      /* Tick dishes off on the card, so you are not editing the party while
         you cook. The menu below is redrawn too, to stay in step. */
      const menuHost = h('div');
      const drawMenu = () => {
        menuHost.innerHTML = '';
        const m = foodMenuCard(data);
        if (m) menuHost.appendChild(m);
      };
      a(foodPlanCard(data, async (e) => {
        drawMenu();
        /* Write just this tick, onto the party as it stands now — the other
           phone may have ticked something else a moment ago. */
        const on = !!e.f.done, tid = e.f.id, nm = e.f.name, kind = e.kind;
        try {
          await partyPatch(item, cat, (d) => {
            const list = kind === 'dish' ? partyFoodList(d) : prepStepList(d);
            // by id; by name for a party written before these carried one
            const t = list.find(x => x && x.id === tid) || list.find(x => x && (x.name || '') === nm);
            if (!t) return false;
            if (on) { t.done = true; t.doneAt = Date.now(); } else { delete t.done; delete t.doneAt; }
          });
        } catch (err) { toast('Could not save that'); }
      }));
      drawMenu();
      a(menuHost);
      a(sec('Drinks', data.drinks));
      PARTY_BUY.forEach(g => {
        const list = partyBuyList(data, g.key).filter(t => (t.name || '').trim());
        if (!list.length) return;
        const got = list.filter(t => t.bought).length;
        /* Tap the title to minimise the list (the count stays on the title line).
           It stays minimised on this device, for this party and this half. */
        const FOLD = 'partyBuyFolded', key = item.id + '|' + g.key;
        const body = h('div', null,
          h('div', { class: 'hint', style: { marginBottom: '8px' } },
            got + '/' + list.length + ' bought · tick them off on the grocery list'),
          list.map(t => h('div', { class: 'check-row' + (t.bought ? ' done' : '') },
            h('div', { class: 'cb' + (t.bought ? ' on' : '') }),
            h('div', { class: 'ttl' }, t.name))));
        const count = h('span', { class: 'fold-count' }, got + '/' + list.length + ' bought');
        const chev = h('span', { class: 'fold-chev' });
        const head = h('button', { type: 'button', class: 'section-title fold-head' },
          h('span', null, g.emoji + ' To buy · ' + g.label), count, chev);
        const paint = (folded) => {
          body.style.display = folded ? 'none' : '';
          count.style.display = folded ? '' : 'none';
          chev.textContent = folded ? '▸' : '▾';
          head.setAttribute('aria-expanded', String(!folded));
          head.title = folded ? 'Show the list' : 'Minimise';
        };
        head.onclick = () => {
          const f = LS.get(FOLD, {});
          if (f[key]) delete f[key]; else f[key] = 1;
          LS.set(FOLD, f);
          paint(!!f[key]);
        };
        paint(!!LS.get(FOLD, {})[key]);
        a(h('div', { class: 'detail-card' }, head, body));
      });
      a(partyTextCard(item, cat, 'notes', '📝 Notes', PARTY_NOTES_PH));
      a(partyTextCard(item, cat, 'postmortem', '🔎 Post-mortem', PARTY_PM_PH));
      a(sec('Activities', data.games));
      break;
    }
    case 'warranty': {
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Item'),
        kv('Shop', data.shop),
        kv('Purchased', data.boughtDate ? fmtDate(data.boughtDate) : null),
        kv('Warranty expiry', data.expiry ? fmtDate(data.expiry) : null),
        warrantyStatus(data.expiry),
        kv('Notes', data.notes));
      for (const im of await imgs(data.images)) card.appendChild(im);
      a(card);
      break;
    }
    case 'tax': {
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Receipt'),
        kv('Category', data.taxCat),
        kv('Invoice date', data.invoiceDate ? fmtDate(data.invoiceDate) : null),
        kv('Year', data.year),
        (data.amount != null && data.amount !== '') ? kv('Amount', fmtMYR(data.amount)) : null,
        kv('Notes', data.notes));
      for (const im of await imgs(data.images)) card.appendChild(im);
      a(card);
      break;
    }
    case 'todo': {
      a(h('div', { class: 'detail-card' }, h('h3', null, data.title || 'To-Do')));
      a(checklistView(item, 'items', cat, 'To-do'));
      break;
    }
    case 'trips': {
      let dates = '';
      if (data.startDate && data.endDate) {
        const nights = Math.round((new Date(data.endDate) - new Date(data.startDate)) / 86400000);
        dates = fmtDate(data.startDate) + ' → ' + fmtDate(data.endDate) + (nights >= 0 ? ('  (' + (nights + 1) + ' days, ' + nights + ' night' + (nights === 1 ? '' : 's') + ')') : '');
      }
      const intl = data.tripType === 'international';
      a(h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Trip'),
        kv('Type', intl ? '✈️ International' : 'Local'),
        dates ? kv('Dates', dates) : null, kv('Notes', data.notes)));
      if (intl) {
        const leg = (p, label) => {
          if (!data[p + 'When'] && !data[p + 'From'] && !data[p + 'To']) return null;
          const route = [data[p + 'From'], data[p + 'To']].filter(Boolean).join('  →  ');
          return h('div', { class: 'detail-card' }, h('div', { class: 'section-title', style: { marginTop: 0 } }, label),
            kv('When', data[p + 'When'] ? fmtDT(data[p + 'When']) : null), kv('Route', route || null));
        };
        const ob = leg('out', '✈️ Outbound'), rb = leg('ret', '🛬 Return');
        if (ob) a(ob);
        if (rb) a(rb);
        for (const t of (data.travellers || [])) {
          const card = h('div', { class: 'detail-card' }, h('h3', null, '👤 ' + (t.name || 'Traveller')),
            t.details ? kv('Details', t.details) : null);
          const tix = await imgs(t.ticket);
          if (tix.length) { card.appendChild(h('div', { class: 'section-title', style: { fontSize: '13px' } }, '🎫 Ticket (tap to scan QR)')); for (const im of tix) card.appendChild(im); }
          a(card);
        }
      }
      const ho = data.hotel;
      if (ho && (ho.name || ho.map || ho.location || ho.checkInDate)) {
        const stamp = (dk, tk) => ho[dk] ? (fmtDate(ho[dk]) + (ho[tk] ? ' · ' + fmtHM(ho[tk]) : '')) : null;
        a(h('div', { class: 'detail-card' }, h('h3', null, '🏨 ' + (ho.name || 'Hotel')),
          kv('Check-in', stamp('checkInDate', 'checkInTime')),
          kv('Check-out', stamp('checkOutDate', 'checkOutTime'))));
        if (ho.map || ho.location || typeof ho.lat === 'number') a(hotelMapCard(ho));
      }
      a(checklistView(item, 'items', cat, 'Packing list'));
      break;
    }
    case 'tripcat': {
      const its = (data.items || []).filter(Boolean);
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Area'));
      if (its.length) card.appendChild(h('ul', { class: 'bullets' }, its.map(x => h('li', null, x))));
      a(card);
      break;
    }
    case 'shopping': {
      a(shoppingView(item, cat));
      break;
    }
    case 'shopitem': {
      const cheap = cheapestPrice(data.prices);
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Item'),
        kv('Brand', data.brand),
        kv('Category', data.category),
        kv('Sold per', data.unit),
        cheap ? h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Cheapest'), h('span', { class: 'v', style: { color: 'var(--green)' } }, fmtMYR(cheap.price) + ' / ' + unitOf(data) + ' @ ' + cheap.shop)) : null,
        kv('Notes', data.notes));
      for (const im of await imgs(data.images)) card.appendChild(im);
      a(card);
      const priced = (data.prices || []).filter(p => p.shop || p.price);
      if (priced.length) {
        const pc = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Price per ' + unitOf(data) + ', by shop'));
        priced.forEach(p => pc.appendChild(h('div', { class: 'kv' },
          h('span', { class: 'k' }, p.shop || '—'),
          h('span', { class: 'v' }, (p.price !== '' && p.price != null) ? (fmtMYR(p.price) + ' / ' + unitOf(data)) : '—'))));
        a(pc);
      }
      break;
    }
    case 'quick': {
      const html = data.bodyHtml != null ? data.bodyHtml : escapeHtml(data.body || '').replace(/\n/g, '<br>');
      const card = h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Note'));
      if ((html || '').replace(/<[^>]+>/g, '').trim()) card.appendChild(h('div', { class: 'rte-view', style: { marginTop: '6px' }, html: html }));
      if (data.strokes && data.strokes.length) card.appendChild(inkView(data.strokes));
      a(card);
      break;
    }
    case 'mysched': {
      const n = data.schedType === 'recur' ? myschedNextOccur(data) : null;
      const isTrip = data.cardType === 'trip';
      a(h('div', { class: 'detail-card' },
        h('div', { class: 'card-head' },
          h('h3', null, data.title || (isTrip ? 'Trip' : 'Schedule')),
          h('button', { class: 'iconbtn small', type: 'button', title: 'Duplicate', 'aria-label': 'Duplicate this ' + (isTrip ? 'trip' : 'card'),
            onclick: () => duplicateMySched(item) }, '⧉')),
        data.schedType === 'recur'
          ? kv('Repeats', myschedFreqLabel(data) + (data.time ? ' · ' + fmtHM(data.time) : '') + (data.end ? '–' + fmtHM(data.end) : ''))
          : kv(isTrip ? 'Check-in' : 'When', fmtDT(data.when)),
        isTrip && data.endDate ? kv('Check-out', fmtDate(data.endDate) + (data.end ? ', ' + fmtHM(data.end) : '')) : null,
        n ? kv('Next', fmtDate(localDateStr(n))) : null,
        kv('Location', data.location), kv('Notes', data.notes)));
      const brs = data.schedType === 'recur' ? myschedBreaks(data) : [];
      if (brs.length) {
        const now = myschedBreakNow(data);
        a(h('div', { class: 'detail-card' },
          h('div', { class: 'section-title' }, 'Breaks — not happening'),
          ...brs.slice().sort((x, y) => x.from.localeCompare(y.from)).map(b =>
            kv((b.why || 'Break') + (b === now ? ' · on now' : ''),
               b.to ? (fmtDate(b.from) + ' – ' + fmtDate(b.to))
                    : (fmtDate(b.from) + ' – no end date, until you clear it')))));
      }
      if (data.map || data.location) a(mapCard(item));
      break;
    }
    case 'expenses': {
      if (data.kind === 'iou') {
        a(iouView(item));
      } else {
        a(h('div', { class: 'detail-card' },
          h('h3', null, data.title || 'Expense'),
          h('div', { class: 'big-total' }, data.varies
            ? (expHasAmt({ data: data }) ? '≈ ' + fmtMYR(data.amount) : 'Varies')
            : fmtMYR(data.amount)),
          h('div', { class: 'big-total-sub' }, data.varies
            ? (expHasAmt({ data: data })
                ? 'every month, give or take · a typical month is ≈ ' + fmtMYR((parseFloat(data.amount) || 0) * 12) + ' a year'
                : 'every month · the amount changes, and no typical figure is set')
            : 'every month · ' + fmtMYR((parseFloat(data.amount) || 0) * 12) + ' a year'),
          kv('Category', data.expCat),
          kv('Status', data.stopped ? '⏸ Paused — left out of the total' : 'Being paid'),
          kv('Reminder', expRemindLabel(data)),
          kv('Next', expNextTxt(data)),
          kv('Notes', data.notes)));
        const off = expTurnOff(item, () => renderDetail(cat, item));
        if (off) a(off);
      }
      break;
    }
    case 'events':
    case 'appointments': {
      a(h('div', { class: 'detail-card' }, h('h3', null, data.title || (cat === 'appointments' ? 'Appointment' : 'Event')),
        kv('When', fmtDT(data.when)), kv('Location', data.location), kv('Notes', data.notes)));
      if (data.map || data.location) a(mapCard(item));
      break;
    }
    case 'schedule': {
      a(h('div', { class: 'detail-card' }, h('h3', null, data.title || 'Schedule'),
        kv('Location', data.location),
        kv('Repeat', (data.repeatMode === 'until' && data.until) ? ('Until ' + fmtDate(data.until)) : 'Every week'),
        kv('Notes', data.notes)));
      const slots = (data.slots || []).filter(s => s.day !== undefined && s.start).slice()
        .sort((a, b) => (DOW_ORDER.indexOf(Number(a.day)) - DOW_ORDER.indexOf(Number(b.day))) || (a.start || '').localeCompare(b.start || ''));
      if (slots.length) {
        const c = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Weekly sessions'));
        slots.forEach(s => c.appendChild(h('div', { class: 'kv' },
          h('span', { class: 'k' }, DOW[Number(s.day)] || ''),
          h('span', { class: 'v' }, s.start + (s.end ? ' – ' + s.end : '')))));
        a(c);
      }
      if (data.map || data.location) a(mapCard(item));
      break;
    }
  }
  return F;
}

/* interactive checklist in detail view (saves on toggle) */
function checklistView(item, key, cat, title) {
  const data = item.data || {};
  const items = data[key] || [];
  const titleEl = h('div', { class: 'section-title' }, title + ' (' + items.filter(i => i.checked).length + '/' + items.length + ')');
  const card = h('div', { class: 'detail-card' }, titleEl);
  const doneTxt = (it) => {
    if (!it.checkedAt) return '';
    const day = localDateStr(new Date(it.checkedAt));
    return 'Done ' + fmtDate(day) + (it.eta && it.eta !== day ? ' · ' + calLateTxt(it.eta, day).replace(' late', ' after it was due') : '');
  };
  items.forEach(it => {
    const cb = h('div', { class: 'cb' + (it.checked ? ' on' : '') });
    const doneEl = h('div', { class: 'px done-at' }, it.checked ? doneTxt(it) : '');
    doneEl.style.display = doneEl.textContent ? '' : 'none';
    const row = h('div', { class: 'check-row' + (it.checked ? ' done' : '') },
      cb,
      h('div', { class: 'ttl' }, it.name || '', (it.qty ? h('span', { class: 'qtytag' }, ' ×' + it.qty) : null),
        it.eta ? h('div', { class: 'px' }, 'Due ' + fmtDate(it.eta)) : null,
        doneEl));
    cb.onclick = async () => {
      it.checked = !it.checked;
      // when, not just whether — a thing ticked days after it was due says so
      if (it.checked) it.checkedAt = Date.now(); else delete it.checkedAt;
      row.classList.toggle('done', it.checked);
      cb.classList.toggle('on', it.checked);
      doneEl.textContent = it.checked ? doneTxt(it) : '';
      doneEl.style.display = doneEl.textContent ? '' : 'none';
      titleEl.textContent = title + ' (' + items.filter(i => i.checked).length + '/' + items.length + ')';
      try { await DB.saveItem(item); } catch (e) {}
    };
    card.appendChild(row);
  });
  return card;
}

function shoppingView(item, cat) {
  const data = item.data || {};
  const items = data.items || [];
  const card = h('div', { class: 'detail-card' },
    h('h3', null, data.title || 'Shopping list'),
    h('div', { class: 'hint', style: { marginBottom: '10px' } }, items.filter(i => i.checked).length + '/' + items.length + ' picked'));
  items.forEach(it => {
    const meta = [it.qty && ('×' + it.qty), it.category, it.remarks].filter(Boolean).join(' · ');
    const row = h('div', { class: 'check-row' + (it.checked ? ' done' : '') },
      h('div', { class: 'cb' + (it.checked ? ' on' : '') }),
      h('div', { class: 'ttl' }, it.name || '', meta ? h('div', { class: 'px' }, meta) : null));
    row.querySelector('.cb').onclick = async () => {
      it.checked = !it.checked;
      await DB.saveItem(item);
      navigate('#/view/' + cat + '/' + item.id);
    };
    card.appendChild(row);
  });
  return card;
}

/* ---------------- list-row summaries ---------------- */
function summary(cat, data, opts = {}) {
  switch (cat) {
    case 'recipes': {
      const ingArr = (data.ingredients || []).map(x => typeof x === 'string' ? { name: x } : (x || {}));
      const ingCount = ingArr.filter(x => x.name && x.name.trim()).length;
      const thumb = (data.images || [])[0]; // only the finished-dish photo, never ingredient/step photos
      return { title: data.title || 'Recipe', meta: ingCount + ' ingredients · ' + (data.steps || []).length + ' steps', thumb, fav: data.fav };
    }
    case 'carpark': return { title: data.lot || 'Parking spot', meta: [data.when ? fmtDT(data.when) : '', data.location].filter(Boolean).join(' · '), thumb: (data.images || [])[0] };
    case 'buy': return { title: data.title || 'Item', meta: [data.qty && Number(data.qty) > 1 ? '×' + data.qty : '', data.shop, data.price ? fmtMoneyMaybe(data.price) : ''].filter(Boolean).join(' · ') };
    case 'records': return { title: data.title || 'Record', meta: data.recType === 'address' ? (data.recipient || 'Address') : (data.bank || 'Bank account') };
    case 'vault': return { title: data.platform || 'Login', meta: data.username || '' };
    case 'memberships': return { title: data.title || 'Membership', meta: data.member || data.number || '', thumb: (data.images || [])[0] };
    case 'warranty': return { title: data.title || 'Item', meta: [data.shop, data.expiry && ('exp ' + fmtDate(data.expiry))].filter(Boolean).join(' · '), thumb: (data.images || [])[0] };
    case 'tax': return { title: data.title || 'Receipt', meta: [data.taxCat, data.year, (data.amount != null && data.amount !== '') && fmtMYR(data.amount)].filter(Boolean).join(' · '), thumb: (data.images || [])[0] };
    case 'todo': {
      const its = data.items || [];
      const next = its.filter(i => !i.checked && i.eta).map(i => i.eta).sort()[0];
      return { title: data.title || 'To-Do', meta: [(next && ('next due ' + fmtDate(next))), its.filter(i => i.checked).length + '/' + its.length + ' done'].filter(Boolean).join(' · ') };
    }
    case 'party': return { title: data.title || 'Party', meta: [data.eventDate && fmtDate(data.eventDate), data.theme].filter(Boolean).join(' · ') };
    case 'trips': {
      const its = data.items || [];
      let range = '';
      if (data.startDate && data.endDate) {
        const nights = Math.round((new Date(data.endDate) - new Date(data.startDate)) / 86400000);
        range = fmtDate(data.startDate) + ' → ' + fmtDate(data.endDate) + (nights >= 0 ? (' · ' + (nights + 1) + 'D' + nights + 'N') : '');
      }
      return { title: data.title || 'Trip', meta: [range, its.filter(i => i.checked).length + '/' + its.length + ' packed'].filter(Boolean).join(' · ') };
    }
    case 'tripcat': return { title: data.title || 'Area', meta: (data.items || []).filter(Boolean).length + ' items' };
    case 'shopping': return { title: data.title || 'Shopping list', meta: (data.items || []).filter(i => i.checked).length + '/' + (data.items || []).length + ' picked' };
    case 'shopitem': {
      const c = cheapestPrice(data.prices);
      return { title: data.title || 'Item', meta: [data.category, data.brand, c && (fmtMYR(c.price) + ' / ' + unitOf(data) + ' @ ' + c.shop)].filter(Boolean).join(' · '), thumb: (data.images || [])[0] };
    }
    case 'quick': {
      const txt = ((data.bodyHtml || '').replace(/<[^>]+>/g, ' ').trim() || data.body || '').slice(0, 60);
      return { title: data.title || 'Note', meta: txt || ((data.strokes && data.strokes.length) ? '✍️ Handwritten note' : '') };
    }
    case 'mysched': {
      if (data.schedType === 'recur' && opts.occOn) {
        // an Upcoming row stands for one particular day, so say that day
        return { title: data.title || 'Schedule', tag: { text: 'Repeats', cls: 'rep' },
          meta: [fmtDate(opts.occOn) + (data.time ? ', ' + fmtHM(data.time) : '') + (data.end ? '–' + fmtHM(data.end) : ''),
                 myschedFreqLabel(data), data.location].filter(Boolean).join(' · ') };
      }
      if (data.schedType === 'recur') {
        const n = myschedNextOccur(data);
        const br = myschedBreakNow(data);
        const openBr = myschedBreakOpenNow(data);
        const tag = openBr ? { text: 'Paused', cls: 'pause' }
                  : br ? { text: 'On break', cls: 'brk' }
                       : { text: 'Repeats', cls: 'rep' };
        return { title: data.title || 'Schedule', tag: tag,
          meta: [myschedFreqLabel(data) + (data.time ? ' · ' + fmtHM(data.time) : ''),
          // the chip has said paused already; a dated break still needs its date
          (br && br.to) ? 'until ' + fmtDate(br.to) : '',
          myschedSkipNext(data) ? '⏭ ' + fmtDate(myschedSkipNext(data)) + ' called off' : '',
          (n && !openBr) ? 'next ' + fmtDate(localDateStr(n)) : '', data.location].filter(Boolean).join(' · ') };
      }
      if (data.cardType === 'trip') {
        return { title: data.title || 'Trip', tag: { text: 'One-time', cls: 'one' },
          meta: ['🧳 In ' + fmtDT(data.when), data.endDate ? 'Out ' + fmtDate(data.endDate) + (data.end ? ', ' + fmtHM(data.end) : '') : '', data.location].filter(Boolean).join(' · ') };
      }
      return { title: data.title || 'Schedule', tag: { text: 'One-time', cls: 'one' },
        meta: [fmtDT(data.when), data.location].filter(Boolean).join(' · ') };
    }
    case 'expenses': {
      if (data.kind === 'iou') {
        const owed = data.dir === 'owed';
        const total = parseFloat(data.amount) || 0, left = expLeft(data), paid = total - left;
        return { title: (expNagging(data, Date.now()) ? '🔔 ' : '') + (data.person || 'Someone'),
          meta2: expNextTxt(data, true),
          meta: [(owed ? 'owes you ' : 'you owe ') + fmtMYR(left),
                 (paid > 0 && left > 0) ? ('paid ' + fmtMYR(paid) + ' of ' + fmtMYR(total)) : '',
                 data.what, (opts.hideDue || !data.due) ? '' : ('by ' + fmtDate(data.due)),
                 data.settled ? '✓ settled' : ''].filter(Boolean).join(' · ') };
      }
      return { title: (expNagging(data, Date.now()) ? '🔔 ' : '') + (data.title || 'Expense'),
        meta2: expNextTxt(data, true),
        meta: [data.varies
                 ? (expHasAmt({ data: data }) ? '↕ around ' + fmtMYR(data.amount) + ' a month' : '↕ varies — no figure yet')
                 : fmtMYR(data.amount) + ' a month',
               opts.hideCat ? '' : data.expCat,
               data.stopped ? '⏸ paused' : ''].filter(Boolean).join(' · ') };
    }
    case 'events': return { title: data.title || 'Event', meta: [fmtDT(data.when), data.location].filter(Boolean).join(' · ') };
    case 'appointments': return { title: data.title || 'Appointment', meta: [fmtDT(data.when), data.location].filter(Boolean).join(' · ') };
    case 'schedule': {
      const slots = (data.slots || []).filter(s => s.day !== undefined);
      const days = [...new Set(slots.slice().sort((a, b) => DOW_ORDER.indexOf(Number(a.day)) - DOW_ORDER.indexOf(Number(b.day))).map(s => DOW_SHORT[Number(s.day)]))].join(', ');
      return { title: data.title || 'Schedule', meta: [data.location, days].filter(Boolean).join(' · ') };
    }
    default: return { title: data.title || 'Item', meta: '' };
  }
}

/* ---------------- text/format utils ---------------- */
function recordToText(d) {
  if (d.recType === 'address') {
    return [d.title, d.recipient, d.address, d.phone && ('Tel: ' + d.phone), d.notes].filter(Boolean).join('\n');
  }
  return [d.title, d.bank && ('Bank: ' + d.bank), d.accName && ('Name: ' + d.accName),
    d.accNo && ('Acc No: ' + d.accNo), d.swift && ('SWIFT: ' + d.swift)].filter(Boolean).join('\n');
}
function fmtDT(s) {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d)) return s;
  return d.toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d)) return s;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}
function fmtTimeOnly(s) {
  const d = new Date(s);
  if (isNaN(d)) return s;
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function fmtHM(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const ap = h < 12 ? 'AM' : 'PM';
  return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ' ' + ap;
}
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon … Sun for menus/sorting
/* next future Date that falls on weekday dayIdx (0=Sun..6=Sat) at "HH:MM" local time */
function nextWeekdayOccurrence(dayIdx, startHM) {
  const now = new Date();
  const [h, m] = startHM.split(':').map(Number);
  const occ = new Date(now);
  occ.setHours(h, m, 0, 0);
  occ.setDate(occ.getDate() + ((dayIdx - now.getDay() + 7) % 7));
  if (occ.getTime() <= now.getTime()) occ.setDate(occ.getDate() + 7);
  return occ;
}
/* materialise the next 7 days of activities from the weekly schedule definitions (idempotent; drops past days) */
async function generateActivities() {
  let schedules, existing;
  try { schedules = await DB.listItems('schedule'); existing = await DB.listItems('activity'); }
  catch (e) { return; }
  const today = localDateStr(new Date());
  const have = new Set(existing.map(a => a.id));
  const valid = new Set();
  const jobs = [];
  for (let off = 0; off < 7; off++) {
    const dt = new Date(); dt.setHours(0, 0, 0, 0); dt.setDate(dt.getDate() + off);
    const dateStr = localDateStr(dt), dow = dt.getDay();
    for (const sc of schedules) {
      const d = sc.data || {};
      (d.slots || []).forEach((slot, idx) => {
        if (Number(slot.day) !== dow) return;
        if (d.repeatMode === 'until' && d.until && dateStr > d.until) return; // schedule has ended
        const id = sc.id + '__' + dateStr + '__' + idx;
        valid.add(id);
        if (have.has(id)) return; // already exists — leave its cancel state alone
        have.add(id);
        jobs.push(DB.saveItem({ id, cat: 'activity', data: { scheduleId: sc.id, title: d.title || 'Activity', location: d.location || '', lat: d.lat, lng: d.lng, date: dateStr, start: slot.start || '', end: slot.end || '', startReminder: d.startReminder !== false, startRemindMin: (parseInt(d.startRemindMin, 10) > 0 ? parseInt(d.startRemindMin, 10) : 60), startReminder2: !!d.startReminder2, startRemind2Min: (parseInt(d.startRemind2Min, 10) > 0 ? parseInt(d.startRemind2Min, 10) : 15), endReminder: !!d.endReminder, endRemindMin: (parseInt(d.endRemindMin, 10) > 0 ? parseInt(d.endRemindMin, 10) : 20), cancelled: false } }));
      });
    }
  }
  // drop activities that no longer belong: past days, or future days now orphaned
  // (schedule expired, schedule deleted, or that time slot removed).
  for (const a of existing) {
    const date = (a.data && a.data.date) || '';
    if (date < today || !valid.has(a.id)) { try { await DB.deleteItem('activity', a.id); } catch (e) {} }
  }
  await Promise.all(jobs);
}

/* an activity stays on the Upcoming list until 1 hour after its end time (then it drops off) */
function activityActive(d) {
  const end = new Date((d.date || '') + 'T' + (d.end || d.start || '00:00')).getTime();
  return isNaN(end) ? true : (Date.now() < end + 3600000);
}

/* ============================================================
   REMINDER category — one-time / recurring, with nag-until-off.
   Firing itself happens server-side (api/send-reminders); the app
   just shows Upcoming + the setup list and lets you turn one off.
   ============================================================ */
/* There is deliberately no cap on how long a reminder goes on nagging. The whole
   point of this notebook is that nothing slips: it keeps showing, and keeps
   pinging, the next day and the day after, until you tap "Turn off". A nag that
   gives up on its own is one you can sleep through. For a recurring card the
   next occurrence takes over by itself, so an unanswered one never piles up on
   top of the one after it. */
const REM_LONG = 20 * 3600000;   // past this, a card starts saying how long it has been asking
/* schedule kind, with back-compat for the old type/recurMode model */
function remSched(d) {
  if (d.schedule) return d.schedule;
  if (d.type === 'recurring') return d.recurMode || 'weekly';
  return 'once';
}
/* current occurrence (latest start <= now) + next occurrence (> now), relative to `now` */
function remOccur(d, now) {
  const keyOf = ms => localDateStr(new Date(ms));
  const sched = remSched(d);
  const time = d.time || '00:00';
  const [hh, mm] = time.split(':').map(Number);
  if (sched === 'once') {
    const w = new Date(d.when || '').getTime(); if (isNaN(w)) return { cur: null, next: null };
    return { cur: now >= w ? { startMs: w, key: 'once' } : null, next: now < w ? w : null };
  }
  if (sched === 'weekly') {
    let wd = d.weekday != null ? Number(d.weekday) : (d.startDate ? new Date(d.startDate + 'T00:00').getDay() : NaN);
    if (isNaN(wd)) return { cur: null, next: null };
    const nd = new Date(now); const back = (nd.getDay() - wd + 7) % 7;
    const cand = new Date(nd.getFullYear(), nd.getMonth(), nd.getDate() - back, hh, mm).getTime();
    const cur = cand <= now ? cand : cand - 7 * 86400000;
    return { cur: { startMs: cur, key: keyOf(cur) }, next: cur + 7 * 86400000 };
  }
  if (sched === 'fortnightly') {
    const base = d.startDate ? new Date(d.startDate + 'T' + time).getTime() : NaN;
    if (isNaN(base)) return { cur: null, next: null };
    if (now < base) return { cur: null, next: base };
    const cur = base + Math.floor((now - base) / (14 * 86400000)) * 14 * 86400000;
    return { cur: { startMs: cur, key: keyOf(cur) }, next: cur + 14 * 86400000 };
  }
  // monthly — a fixed day-of-month
  let md = d.monthDay != null ? parseInt(d.monthDay, 10) : (d.startDate ? new Date(d.startDate + 'T00:00').getDate() : NaN);
  if (isNaN(md)) return { cur: null, next: null };
  const occ = (y, m) => { const dim = new Date(y, m + 1, 0).getDate(); return new Date(y, m, Math.min(md, dim), hh, mm).getTime(); };
  const nd = new Date(now); const y = nd.getFullYear(), m = nd.getMonth();
  const thisM = occ(y, m);
  if (now >= thisM) return { cur: { startMs: thisM, key: keyOf(thisM) }, next: occ(m === 11 ? y + 1 : y, (m + 1) % 12) };
  const prevM = occ(m === 0 ? y - 1 : y, m === 0 ? 11 : m - 1);
  return { cur: { startMs: prevM, key: keyOf(prevM) }, next: thisM };
}
/* Which occurrences you have already dealt with.
   There used to be one _ackKey, which was enough while you could only turn off
   the one that was going off right now. You can now turn off a month you can
   see coming, and with a single field, turning off January would have quietly
   lifted December's and set it nagging again. _acks holds them all; _ackKey is
   still written and still read, so cards saved before this, and the sender
   until it is deployed, go on working unchanged. */
function remAcked(d, key) {
  if (!key) return false;
  if (d._ackKey === key) return true;
  return Array.isArray(d._acks) && d._acks.indexOf(key) >= 0;
}
function remAckAt(d, key) {
  const at = d && d._ackAt;
  return (at && typeof at === 'object' && at[key]) || 0;
}
function remAck(d, key, on) {
  if (!key) return;
  let list = Array.isArray(d._acks) ? d._acks.slice() : [];
  if (d._ackKey && list.indexOf(d._ackKey) < 0) list.push(d._ackKey);   // fold in the old single field
  list = list.filter(k => k !== key);
  if (on) list.push(key);
  if (list.length > 24) list = list.slice(-24);   // two years of months is far more than anyone needs
  if (list.length) d._acks = list; else delete d._acks;
  /* and when each was turned off, so a card can say so afterwards. Pruned to
     the same keys as the list above, so it cannot quietly grow for ever. */
  const at = (d._ackAt && typeof d._ackAt === 'object') ? Object.assign({}, d._ackAt) : {};
  if (on) at[key] = Date.now(); else delete at[key];
  for (const k of Object.keys(at)) if (list.indexOf(k) < 0) delete at[k];
  if (Object.keys(at).length) d._ackAt = at; else delete d._ackAt;
  if (on) d._ackKey = key;
  else if (d._ackKey === key) {
    if (list.length) d._ackKey = list[list.length - 1]; else delete d._ackKey;
  }
}
function remNagging(d, now) {
  if (d.active === false) return false;
  const { cur } = remOccur(d, now);
  return !!(cur && !remAcked(d, cur.key));
}
/* "since Tue 16 Dec" — only once it has been asking a while, so a reminder that
   has been ignored overnight says so rather than looking like it just went off. */
function remSince(d, now) {
  const { cur } = remOccur(d, now);
  if (!cur || now - cur.startMs < REM_LONG) return '';
  try { return ' · since ' + new Date(cur.startMs).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }); }
  catch (e) { return ''; }
}
function fmtMs(ms) {
  try { return new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  catch (e) { return ''; }
}
const remFreqTxt = f => ({ '30m': 'every 30 min until off', '1h': 'every hour until off', '2h': 'every 2 hours until off', '4h': 'every 4 hours until off' }[f] || 'once');
function remSummary(d) {
  const sched = remSched(d);
  if (sched === 'once') return 'Once' + (d.when ? ' · ' + fmtDT(d.when) : '');
  if (sched === 'weekly') { const wd = d.weekday != null ? Number(d.weekday) : null; return 'Weekly' + (wd != null && !isNaN(wd) ? ' · ' + DOW[wd] : '') + (d.time ? ' · ' + fmtHM(d.time) : ''); }
  if (sched === 'fortnightly') { const wd = d.weekday != null ? Number(d.weekday) : (d.startDate ? new Date(d.startDate + 'T00:00').getDay() : NaN); return 'Every 2 weeks' + (!isNaN(wd) ? ' · ' + DOW[wd] : '') + (d.time ? ' · ' + fmtHM(d.time) : ''); }
  return 'Monthly' + (d.monthDay != null ? ' · day ' + d.monthDay : '') + (d.time ? ' · ' + fmtHM(d.time) : '');
}

async function renderReminderScreen(listEl, items, sub) {
  let tab = sub === 'setup' ? 'setup' : 'upcoming';
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', { class: 'list' });
  listEl.innerHTML = '';
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);
  const REM_KEEP = 86400000; // a turned-off one-off reminder lingers 24h, then auto-deletes
  // housekeeping: remove one-off reminders that were turned off over 24h ago
  const stale = items.filter(it => { const d = it.data || {}; return remSched(d) === 'once' && d.active === false && d.offAt && (Date.now() - d.offAt > REM_KEEP); });
  for (const s of stale) { try { await DB.deleteItem('reminder', s.id); } catch (e) {} }
  if (stale.length) items = items.filter(it => !stale.includes(it));
  const refresh = async () => { try { items = await DB.listItems('reminder'); } catch (e) {} draw(); };

  function reminderCard(it, inSetup) {
    const d = it.data || {};
    const now = Date.now();
    const nagging = remNagging(d, now);
    const { next } = remOccur(d, now);
    const offMeta = () => { // one-off reminders show a countdown to auto-removal
      if (remSched(d) === 'once' && d.offAt) { const left = Math.max(0, Math.ceil((d.offAt + 86400000 - Date.now()) / 3600000)); return '🔕 Off · clears in ' + left + 'h'; }
      return '🔕 Off';
    };
    const meta = h('div', { class: 'meta' },
      nagging ? '🔔 Reminding now — ' + remFreqTxt(d.freq) + remSince(d, now)
        : (d.active === false ? offMeta()
          : (next ? ('Next: ' + fmtMs(next) + (d.freq !== 'once' ? ' · ' + remFreqTxt(d.freq) : '')) : remSummary(d))));
    const actions = h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' } });
    if (nagging) {
      const off = h('button', { class: 'btn small danger', type: 'button', onclick: async (e) => {
        e.stopPropagation();
        const cur = remOccur(d, Date.now()).cur;
        if (cur) remAck(d, cur.key, true);
        if (remSched(d) === 'once') { d.active = false; d.offAt = Date.now(); } // one-time: done — clears in 24h
        try { await DB.saveItem(it); } catch (x) {}
        toast(remSched(d) === 'once' ? 'Turned off — clears in 24h' : 'Turned off until next time'); refresh();
      } }, '⏹ Turn off');
      actions.appendChild(off);
    }
    if (inSetup) {
      const toggle = h('button', { class: 'btn small ' + (d.active === false ? 'secondary' : ''), type: 'button', onclick: async (e) => {
        e.stopPropagation();
        d.active = d.active === false ? true : false;
        if (d.active) { delete d._ackKey; delete d._acks; delete d._ackAt; delete d.offAt; } // re-enabling clears every stop
        else if (remSched(d) === 'once') d.offAt = Date.now(); // turned off → start the 24h auto-clear
        try { await DB.saveItem(it); } catch (x) {}
        refresh();
      } }, d.active === false ? '🔕 Off — tap to enable' : '🔔 On');
      const edit = h('button', { class: 'btn small secondary', type: 'button', onclick: (e) => { e.stopPropagation(); navigate('#/edit/reminder/' + it.id); } }, '✎ Edit');
      const del = h('button', { class: 'btn small secondary', type: 'button', onclick: async (e) => {
        e.stopPropagation();
        if (!confirmDel('Delete this reminder?')) return;
        try { await DB.deleteItem('reminder', it.id); } catch (x) {} toast('Deleted'); refresh();
      } }, '🗑');
      actions.appendChild(toggle); actions.appendChild(edit); actions.appendChild(del);
    }
    const row = h('div', { class: 'row' + (nagging ? ' is-live' : ''), onclick: () => navigate('#/edit/reminder/' + it.id) },
      h('div', { class: 'main' }, h('div', { class: 'title' }, d.title || 'Reminder'), meta, actions));
    return row;
  }

  function draw() {
    tabsEl.innerHTML = '';
    [['upcoming', 'Due'], ['setup', 'Reminder setup']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => {
        tab = k;
        // keep the URL in sync so Back/Save from an editor returns to this tab
        try { history.replaceState(null, '', k === 'setup' ? '#/cat/reminder/setup' : '#/cat/reminder'); } catch (e) {}
        draw();
      } }, label)));
    body.innerHTML = '';
    if (tab === 'setup') {
      if (!items.length) { body.appendChild(emptyState('reminder', 'No reminders yet.')); return; }
      items.slice().sort((a, b) => (a.data.title || '').localeCompare(b.data.title || '')).forEach(it => body.appendChild(reminderCard(it, true)));
    } else {
      const now = Date.now();
      // a reminder only appears here once it's due (going off); turn it off to stop until next round
      const live = items.filter(it => remNagging(it.data, now));
      if (!live.length) { body.appendChild(emptyState('reminder', 'Nothing going off right now.')); return; }
      live.sort((a, b) => (remOccur(a.data, now).cur.startMs) - (remOccur(b.data, now).cur.startMs))
        .forEach(it => body.appendChild(reminderCard(it, false)));
    }
  }
  draw();
}

async function renderScheduleScreen(listEl, definitions, fab, initialTab) {
  await generateActivities();
  const today = localDateStr(new Date());
  const acts = (await DB.listItems('activity')).filter(a => (a.data.date || '') >= today && activityActive(a.data))
    .sort((a, b) => ((a.data.date || '') + (a.data.start || '')).localeCompare((b.data.date || '') + (b.data.start || '')));
  let tab = initialTab || 'upcoming';
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', { class: 'list' });
  const activeDefs = definitions.filter(it => !scheduleIsCompleted(it));
  const doneDefs = definitions.filter(it => scheduleIsCompleted(it));
  function render() {
    tabsEl.innerHTML = '';
    [['upcoming', 'Upcoming (' + acts.filter(a => !a.data.cancelled).length + ')'], ['schedule', 'Schedule (' + activeDefs.length + ')'], ['completed', 'Completed (' + doneDefs.length + ')']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; render(); } }, label)));
    body.innerHTML = '';
    if (tab === 'schedule') {
      if (fab) { fab.style.display = ''; fab.onclick = () => navigate('#/edit/schedule'); }
      if (!activeDefs.length) { body.appendChild(emptyState('schedule', 'No active schedules yet. Tap + to add one.')); return; }
      for (const it of activeDefs) body.appendChild(buildRow('schedule', it));
      return;
    }
    if (tab === 'completed') {
      if (fab) fab.style.display = 'none';
      if (!doneDefs.length) { body.appendChild(h('div', { class: 'hint' }, 'No completed schedules — ones whose end date has passed appear here.')); return; }
      for (const it of doneDefs) body.appendChild(buildRow('schedule', it));
      return;
    }
    if (fab) fab.style.display = 'none';
    if (!acts.length) { body.appendChild(h('div', { class: 'hint' }, 'No activities in the next 7 days — they appear here automatically from your schedule.')); return; }
    const sorted = acts.slice().sort((a, b) => {
      const ac = a.data.cancelled ? 1 : 0, bc = b.data.cancelled ? 1 : 0;
      if (ac !== bc) return ac - bc; // active first, cancelled to the bottom
      return ((a.data.date || '') + (a.data.start || '')).localeCompare((b.data.date || '') + (b.data.start || ''));
    });
    for (const a of sorted) body.appendChild(buildActivityRow(a, render));
  }
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);
  render();
}

function buildActivityRow(act, rerender) {
  const d = act.data || {};
  const dt = new Date(d.date + 'T00:00:00');
  const dayLabel = (isNaN(dt) ? d.date : (DOW_SHORT[dt.getDay()] + ', ' + fmtDate(d.date)));
  const timeLabel = d.start ? (fmtHM(d.start) + (d.end ? '–' + fmtHM(d.end) : '')) : '';
  const offBtn = h('button', { class: 'iconbtn small', type: 'button', title: d.done ? 'Turn reminders on' : 'Turn reminders off', onclick: async (e) => {
    e.stopPropagation();
    d.done = !d.done;
    await DB.saveItem(act);
    rerender();
  } }, d.done ? '🔔' : '🔕');
  const cancelBtn = h('button', { class: 'btn small ' + (d.cancelled ? '' : 'secondary'), type: 'button', onclick: async (e) => {
    e.stopPropagation();
    d.cancelled = !d.cancelled;
    await DB.saveItem(act);
    rerender();
  } }, d.cancelled ? 'Restore' : 'Cancel');
  return h('div', { class: 'row' + (d.cancelled || d.done ? ' cancelled-row' : ''),
    onclick: () => { if (d.scheduleId) navigate('#/view/schedule/' + d.scheduleId); } },
    h('div', { class: 'main' },
      h('div', { class: 'title' }, d.title || 'Activity'),
      h('div', { class: 'meta' }, [dayLabel, timeLabel, d.location].filter(Boolean).join(' · ')),
      d.cancelled ? h('div', { class: 'meta', style: { color: 'var(--amber)' } }, 'Cancelled for this day')
        : (d.done ? h('div', { class: 'meta', style: { color: 'var(--muted)' } }, 'Reminders off') : null)),
    h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, offBtn, cancelBtn));
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function fmtMYR(n) {
  const num = Number(n) || 0;
  const parts = Math.abs(num).toFixed(2).split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); // thousands separators
  return (num < 0 ? '-RM ' : 'RM ') + parts[0] + '.' + parts[1];
}
/* format as MYR only if the value is purely numeric, else leave the text as-is */
function fmtMoneyMaybe(v) {
  if (v == null || v === '') return '';
  const cleaned = String(v).replace(/[,\s]/g, '').replace(/^RM/i, '');
  return /^\d*\.?\d+$/.test(cleaned) ? fmtMYR(cleaned) : String(v);
}
/* the unit a saved item is priced per (e.g. bottle, kg); defaults to "unit" */
function unitOf(d) { return (d && d.unit && String(d.unit).trim()) || 'unit'; }
/* cheapest {shop, price} from a prices array (migrates an old single `shop`) */
function cheapestPrice(prices) {
  const valid = (prices || []).filter(p => p && p.price !== '' && p.price != null && !isNaN(parseFloat(p.price)));
  if (!valid.length) return null;
  return valid.reduce((m, p) => parseFloat(p.price) < parseFloat(m.price) ? p : m);
}
function mapCard(item) {
  const d = item.data || {};
  const q = (d.map || d.location || '').trim();
  const enc = encodeURIComponent(q);
  const isUrl = /^https?:\/\//i.test(q);
  const openHref = isUrl ? q : 'https://www.google.com/maps/search/?api=1&query=' + enc;
  // a pasted Google link IS the directions target; coords beat text when we have them
  const dirHref = isUrl ? q : ('https://www.google.com/maps/dir/?api=1&destination=' + ((typeof d.lat === 'number') ? (d.lat + ',' + d.lng) : enc));
  const card = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Getting there'));
  if (d.location) card.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Location'), h('span', { class: 'v' }, d.location)));
  const info = h('div');
  card.appendChild(info);
  card.appendChild(h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' } },
    h('a', { class: 'btn small secondary', href: openHref, target: '_blank' }, '📍 Open in Google Maps'),
    h('a', { class: 'btn small', href: dirHref, target: '_blank' }, '🧭 Directions')));
  computeDistance(item, info);
  return card;
}

/* map card for the hotel sub-object — like mapCard but never writes back to the trip */
function hotelMapCard(ho) {
  const q = (ho.map || ho.location || '').trim();
  const enc = encodeURIComponent(q);
  const isUrl = /^https?:\/\//i.test(q);
  const openHref = isUrl ? q : 'https://www.google.com/maps/search/?api=1&query=' + enc;
  const dirHref = 'https://www.google.com/maps/dir/?api=1&destination=' + enc;
  const card = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Getting to the hotel'));
  if (typeof ho.lat === 'number') card.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Coordinates'), h('span', { class: 'v' }, ho.lat.toFixed(5) + ', ' + ho.lng.toFixed(5))));
  const info = h('div');
  card.appendChild(info);
  card.appendChild(h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' } },
    h('a', { class: 'btn small secondary', href: openHref, target: '_blank' }, '📍 Open in Google Maps'),
    h('a', { class: 'btn small', href: dirHref, target: '_blank' }, '🧭 Directions')));
  const calc = async () => {
    info.innerHTML = '';
    info.appendChild(h('div', { class: 'hint' }, 'Calculating distance from you…'));
    try {
      const pos = await currentPosition();
      if (!pos) throw new Error('geo');
      const dest = (typeof ho.lat === 'number') ? [ho.lat, ho.lng] : await resolveCoords(q);
      if (!dest) throw new Error('place');
      const { km, mins } = await drivingMetrics(pos, dest);
      info.innerHTML = '';
      info.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Distance'), h('span', { class: 'v' }, km.toFixed(1) + ' km')));
      info.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Drive time'), h('span', { class: 'v' }, '~' + mins + ' min')));
    } catch (e) {
      info.innerHTML = '';
      info.appendChild(h('button', { class: 'btn small secondary', type: 'button', onclick: calc }, '📏 Show distance & time from me'));
      info.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } }, 'Allow location access, then tap to retry.'));
    }
  };
  calc();
  return card;
}

/* pull lat,lng out of a coordinate string or a full Google Maps URL */
function parseLatLng(q) {
  q = (q || '').trim();
  let m = q.match(/^(-?\d{1,3}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)$/);          // "3.07,101.6"
  if (m) return [parseFloat(m[1]), parseFloat(m[2])];
  m = q.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);                      // .../@3.07,101.6,17z
  if (m) return [parseFloat(m[1]), parseFloat(m[2])];
  m = q.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/);                  // !3d..!4d..
  if (m) return [parseFloat(m[1]), parseFloat(m[2])];
  m = q.match(/[?&](?:q|query|destination)=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/); // ?q=lat,lng
  if (m) return [parseFloat(m[1]), parseFloat(m[2])];
  return null;
}

/* resolve free text / coords / google link -> [lat,lng] (uses /api/resolve for share links) */
async function resolveCoords(q) {
  q = (q || '').trim();
  if (!q) return null;
  const direct = parseLatLng(q);
  if (direct) return direct;
  if (/^https?:\/\//i.test(q)) {
    try {
      const r = await fetch('/api/resolve?url=' + encodeURIComponent(q)).then(x => x.ok ? x.json() : null);
      if (r && typeof r.lat === 'number') return [r.lat, r.lng];
    } catch (e) { /* /api not available (e.g. localhost) — fall through */ }
  }
  try {
    const g = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q)).then(x => x.json());
    if (g && g.length) return [parseFloat(g[0].lat), parseFloat(g[0].lon)];
  } catch (e) {}
  return null;
}

/* resolve once and cache coords onto the event so the list can show distance fast */
async function placeCoords(item) {
  const d = item.data || {};
  const src = (d.map || d.location || '').trim();
  if (typeof d.lat === 'number' && typeof d.lng === 'number' && d._coordSrc === src) return [d.lat, d.lng];
  const c = await resolveCoords(src);
  if (c) { d.lat = c[0]; d.lng = c[1]; d._coordSrc = src; try { await DB.saveItem(item); } catch (e) {} }
  return c;
}

function haversineKm(la1, lo1, la2, lo2) {
  const R = 6371, toR = x => x * Math.PI / 180;
  const dLa = toR(la2 - la1), dLo = toR(lo2 - lo1);
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(toR(la1)) * Math.cos(toR(la2)) * Math.sin(dLo / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function currentPosition() {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => res(null), { timeout: 10000, enableHighAccuracy: true });
  });
}
/* human-readable "where am I" from coordinates (free OSM reverse geocode; best-effort) */
async function reverseGeo(lat, lng) {
  try {
    const r = await fetch('https://photon.komoot.io/reverse?lon=' + lng + '&lat=' + lat).then(x => x.json());
    const p = (((r || {}).features || [])[0] || {}).properties || {};
    return [p.name, p.street, p.city || p.district || p.county].filter(Boolean).slice(0, 3).join(', ');
  } catch (e) { return ''; }
}
/* The building you're standing in, e.g. "1 Utama Shopping Centre" — Google Places knows venue
   names; OSM only knows the road outside, which is useless when you're parked inside a mall. */
async function whereAmI(lat, lng) {
  try {
    const j = await fetch('/api/places?type=nearby&lat=' + lat + '&lng=' + lng).then(r => r.json());
    const p = ((j || {}).places || [])[0];
    if (p && p.name) return { name: p.name, address: p.address || '' };
  } catch (e) {}
  return { name: (await reverseGeo(lat, lng)) || '', address: '' }; // free fallback
}
/* Car Park one-tap capture: from a photo File, fill `data` with the saved photo, the picture's
   own timestamp, the user's GPS position (+ readable place name) and the lot read off the sign. */
async function readParkingSnap(file, data) {
  const p2 = n => String(n).padStart(2, '0');
  const dataUrl = await compressImage(file, 1200, 0.6);
  const imgId = await DB.saveImage(dataUrl);
  data.images = [imgId];
  const ts = new Date(file.lastModified || Date.now());
  data.when = localDateStr(ts) + 'T' + p2(ts.getHours()) + ':' + p2(ts.getMinutes());
  const pos = await currentPosition();
  if (pos) {
    data.lat = pos.lat; data.lng = pos.lon;
    data.map = pos.lat.toFixed(6) + ',' + pos.lon.toFixed(6); data._coordSrc = data.map;
    const w = await whereAmI(pos.lat, pos.lon);
    if (w.name) { data.location = w.name; data.address = w.address; }
  }
  try {
    const r = await fetch('/api/scan-schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: dataUrl, kind: 'carpark' }) });
    const j = await r.json();
    const f = (j && j.fields) || {};
    if (f.lot) data.lot = f.lot;
    if (f.notes) data.notes = f.notes;
    // basements kill GPS — if we couldn't place you, use the venue name printed on the sign
    if (f.place && !data.location) data.location = f.place;
  } catch (e) {}
  return { pos: !!pos };
}
/* save last-known location (throttled) so the closed-app scheduler can estimate distance */
let _lastLocSavedAt = 0;
async function saveLastLocation(pos) {
  if (!pos || !CURRENT) return;
  if (Date.now() - _lastLocSavedAt < 10 * 60000) return;
  _lastLocSavedAt = Date.now();
  try { await DB.saveItem({ id: '_lastloc', cat: '_lastloc', data: { lat: pos.lat, lon: pos.lon, at: Date.now() } }); } catch (e) {}
}

/* Free, no-API rush-hour approximation. OSRM gives an ideal no-traffic time;
   we scale it by time of day so it changes like real traffic (heavier at peak
   hours). It's an estimate, not live data — the Directions button has the real one. */
function trafficFactor() {
  const d = new Date();
  const weekday = d.getDay() >= 1 && d.getDay() <= 5;
  const h = d.getHours() + d.getMinutes() / 60;
  if (weekday && h >= 7 && h < 9.5) return 1.6;   // morning rush
  if (weekday && h >= 17 && h < 20) return 1.7;   // evening rush
  if (h >= 22 || h < 6) return 1.1;               // late night / early — light
  return 1.3;                                     // normal daytime
}
async function drivingMetrics(pos, dest) {
  const f = trafficFactor();
  try {
    const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + pos.lon + ',' + pos.lat + ';' + dest[1] + ',' + dest[0] + '?overview=false').then(x => x.json());
    const route = r.routes && r.routes[0];
    if (route) return { km: route.distance / 1000, mins: Math.max(1, Math.round(route.duration / 60 * f)) };
  } catch (e) {}
  const km = haversineKm(pos.lat, pos.lon, dest[0], dest[1]);
  return { km, mins: Math.max(1, Math.round(km / 35 * 60 * (f / 1.3))) };
}

/* accurate driving distance/time for the event detail card */
async function computeDistance(item, info) {
  info.innerHTML = '';
  info.appendChild(h('div', { class: 'hint' }, 'Calculating distance from you…'));
  try {
    const pos = await currentPosition();
    if (!pos) throw new Error('geo');
    const dest = await placeCoords(item);
    if (!dest) throw new Error('place-not-found');
    const { km, mins } = await drivingMetrics(pos, dest);
    info.innerHTML = '';
    info.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Distance'), h('span', { class: 'v' }, km.toFixed(1) + ' km')));
    info.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Drive time'), h('span', { class: 'v' }, '~' + mins + ' min')));
  } catch (e) {
    info.innerHTML = '';
    info.appendChild(h('button', { class: 'btn small secondary', type: 'button', onclick: () => computeDistance(item, info) }, '📏 Show distance & time from me'));
    info.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } },
      e.message === 'place-not-found'
        ? "Couldn't read the location. Paste a Google Maps link, a plain address, or coordinates in the event."
        : 'Allow location access, then tap to retry.'));
  }
}
function warrantyStatus(expiry) {
  if (!expiry) return null;
  const e = new Date(expiry); e.setHours(0, 0, 0, 0);
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const days = Math.round((e - now) / 86400000);
  const txt = days < 0 ? 'Expired' : days === 0 ? 'Expires today' : days + ' days left';
  const color = days < 0 ? 'var(--red)' : days <= 30 ? 'var(--amber)' : 'var(--green)';
  return h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Status'), h('span', { class: 'v', style: { color } }, txt));
}
/* rich-text editor for Quick Notes (bold / italic / underline / bullets) */
function richTextEditor(data, key, legacyPlain) {
  if ((data[key] == null || data[key] === '') && legacyPlain) data[key] = escapeHtml(legacyPlain).replace(/\n/g, '<br>');
  const ed = h('div', { class: 'rte', contenteditable: 'true', autocapitalize: 'sentences' });
  ed.innerHTML = data[key] || '';
  const sync = () => { data[key] = ed.innerHTML; ed.dispatchEvent(new Event('input', { bubbles: true })); };
  ed.addEventListener('input', () => data[key] = ed.innerHTML);
  const exec = (c, val) => { document.execCommand(c, false, val == null ? null : val); ed.focus(); data[key] = ed.innerHTML; };
  const btn = (content, c) => h('button', { class: 'rte-btn', type: 'button', onmousedown: e => { e.preventDefault(); exec(c); } }, content);
  // checkbox line: insert a ☐ you can tap to tick. The box is contenteditable=false so tapping toggles it.
  const CB_INNER = '<span class="cb" contenteditable="false" style="cursor:pointer;user-select:none;margin-right:2px">☐</span>&nbsp;';
  const newCheckLine = () => { const d = document.createElement('div'); d.className = 'chk'; d.innerHTML = CB_INNER; return d; };
  const caretToEnd = node => { const r = document.createRange(); r.selectNodeContents(node); r.collapse(false); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); };
  const insertCheck = () => {
    ed.focus();
    document.execCommand('insertHTML', false, '<div class="chk">' + CB_INNER + '</div>');
    sync();
  };
  const checkBtn = h('button', { class: 'rte-btn', type: 'button', title: 'Checkbox',
    onmousedown: e => { e.preventDefault(); insertCheck(); } }, '☑', h('span', { class: 'btn-label' }, ' Checkbox'));
  ed.addEventListener('click', e => {
    const cb = e.target.closest && e.target.closest('.cb');
    if (!cb || !ed.contains(cb)) return;
    const ticked = cb.textContent.trim() === '☑';
    cb.textContent = ticked ? '☐' : '☑';
    const line = cb.parentElement;
    if (line) { line.style.textDecoration = ticked ? '' : 'line-through'; line.style.opacity = ticked ? '' : '.55'; }
    sync(); // marks the note dirty → auto-save
  });
  // Enter inside a checkbox line → start a fresh checkbox on the next line; Enter on an EMPTY
  // checkbox line ends the checklist (turns it back into a plain line).
  ed.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const n = sel.anchorNode;
    const chk = (n.nodeType === 1 ? n : n.parentElement) && (n.nodeType === 1 ? n : n.parentElement).closest('.chk');
    if (!chk || !ed.contains(chk)) return;
    e.preventDefault();
    const text = (chk.textContent || '').replace(/[☐☑ ]/g, '').trim();
    if (!text) {
      const plain = document.createElement('div'); plain.innerHTML = '<br>';
      chk.replaceWith(plain);
      const r = document.createRange(); r.setStart(plain, 0); r.collapse(true); sel.removeAllRanges(); sel.addRange(r);
    } else {
      const nl = newCheckLine(); chk.after(nl); caretToEnd(nl);
    }
    sync();
  });
  // highlight swatches (and a "clear highlight")
  const hilite = (color) => h('button', { class: 'rte-btn hl' + (color ? '' : ' none'), type: 'button',
    style: color ? { background: color } : {}, title: color ? 'Highlight' : 'No highlight',
    onmousedown: e => {
      e.preventDefault();
      document.execCommand('styleWithCSS', false, true);
      if (!document.execCommand('hiliteColor', false, color || 'transparent')) document.execCommand('backColor', false, color || 'transparent');
      ed.focus(); data[key] = ed.innerHTML;
    } }, color ? '' : '⌫');
  const toolbar = h('div', { class: 'rte-toolbar' },
    btn(h('b', null, 'B'), 'bold'),
    btn(h('i', null, 'I'), 'italic'),
    btn(h('u', null, 'U'), 'underline'),
    btn(h('span', null, '•', h('span', { class: 'btn-label' }, ' List')), 'insertUnorderedList'),
    checkBtn);
  const hiBar = h('div', { class: 'rte-toolbar hilites' },
    h('span', { class: 'hl-label' }, 'Highlight:'),
    hilite('#fff59d'), hilite('#a5d6a7'), hilite('#f48fb1'), hilite('#90caf9'), hilite(''));
  const root = h('div', null, toolbar, hiBar, ed);
  // expose the pieces so the Quick Note screen can lift the toolbars into a sticky header
  root._toolbar = toolbar; root._hiBar = hiBar; root._ed = ed;
  return root;
}

/* paint a list of vector strokes onto a 2d context (shared by editor + read-only view) */
function paintStrokes(ctx, strokes, dpr) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const s of (strokes || [])) {
    if (!s.pts || !s.pts.length) continue;
    ctx.save();
    ctx.globalCompositeOperation = (s.tool === 'eraser') ? 'destination-out' : 'source-over';
    ctx.globalAlpha = (s.tool === 'hl') ? 0.3 : 1;
    ctx.lineWidth = s.width;
    ctx.strokeStyle = (s.tool === 'eraser') ? 'rgba(0,0,0,1)' : s.color;
    ctx.beginPath(); ctx.moveTo(s.pts[0][0], s.pts[0][1]);
    for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
    ctx.stroke();
    ctx.restore();
  }
}

/* full-page handwriting/drawing canvas. Strokes saved as vectors in data.strokes (so undo + redraw work). */
function drawingCanvas(data) {
  if (!Array.isArray(data.strokes)) data.strokes = [];
  const PEN_COLORS = ['#ffffff', '#5b9cff', '#ff6b6b', '#ffd93d', '#69db7c'];
  const state = { tool: 'pen', penColor: '#5b9cff' };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const HEIGHT = 1600;
  const canvas = h('canvas', { class: 'note-canvas' });
  const ctx = canvas.getContext('2d');
  const redraw = () => paintStrokes(ctx, data.strokes, dpr);
  function size() {
    const w = canvas.clientWidth || 360;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(HEIGHT * dpr);
    canvas.style.height = HEIGHT + 'px';
    redraw();
  }
  setTimeout(size, 0);

  let cur = null;
  const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const drawSeg = (s, pts) => {
    ctx.save();
    ctx.globalCompositeOperation = (s.tool === 'eraser') ? 'destination-out' : 'source-over';
    ctx.globalAlpha = (s.tool === 'hl') ? 0.3 : 1;
    ctx.lineWidth = s.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = (s.tool === 'eraser') ? 'rgba(0,0,0,1)' : s.color;
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke(); ctx.restore();
  };
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch') return; // finger scrolls the page; pen/mouse draws
    e.preventDefault();
    const width = state.tool === 'hl' ? 18 : state.tool === 'eraser' ? 24 : (e.pressure > 0 ? 1 + e.pressure * 4 : 2.6);
    cur = { tool: state.tool, color: state.tool === 'hl' ? '#ffe066' : state.penColor, width, pts: [pos(e)] };
    try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
  });
  canvas.addEventListener('pointermove', e => {
    if (!cur || e.pointerType === 'touch') return;
    e.preventDefault(); cur.pts.push(pos(e)); drawSeg(cur, cur.pts.slice(-2));
  });
  const end = () => { if (!cur) return; if (cur.pts.length > 1 || cur.pts.length === 1) { data.strokes.push(cur); canvas.dispatchEvent(new Event('input', { bubbles: true })); } cur = null; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  const tools = h('div', { class: 'pad-toolbar' });
  const refresh = () => [...tools.querySelectorAll('.pad-tool')].forEach(b => b.classList.toggle('on', b.dataset.t === state.tool));
  const toolBtn = (label, t, title) => h('button', { class: 'pad-tool', type: 'button', title, 'data-t': t, onclick: () => { state.tool = t; refresh(); } }, label);
  const fireInput = () => canvas.dispatchEvent(new Event('input', { bubbles: true }));
  tools.appendChild(toolBtn('✏️', 'pen', 'Pen'));
  tools.appendChild(toolBtn('🖍️', 'hl', 'Highlighter'));
  tools.appendChild(toolBtn('🧹', 'eraser', 'Eraser'));
  PEN_COLORS.forEach(c => tools.appendChild(h('button', { class: 'pad-color', type: 'button', style: { background: c }, title: 'Pen colour', onclick: () => { state.penColor = c; state.tool = 'pen'; refresh(); } })));
  tools.appendChild(h('button', { class: 'pad-tool', type: 'button', title: 'Undo', onclick: () => { data.strokes.pop(); redraw(); fireInput(); } }, '↩︎'));
  tools.appendChild(h('button', { class: 'pad-tool', type: 'button', title: 'Clear all', onclick: () => { if (!confirmDel('Clear the whole drawing?')) return; data.strokes = []; redraw(); fireInput(); } }, '🗑'));
  refresh();
  return h('div', { class: 'note-pad' }, h('div', { class: 'hint', style: { margin: '0 0 6px' } }, 'Write or draw with your stylus. Use your finger to scroll.'), tools, canvas);
}

/* read-only render of saved ink strokes (for the note detail view) */
function inkView(strokes) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const HEIGHT = (strokes || []).reduce((m, s) => Math.max(m, ...(s.pts || []).map(p => p[1])), 0) + 40 || 200;
  const canvas = h('canvas', { class: 'note-canvas', style: { height: HEIGHT + 'px' } });
  setTimeout(() => {
    const w = canvas.clientWidth || 360;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(HEIGHT * dpr);
    paintStrokes(canvas.getContext('2d'), strokes, dpr);
  }, 0);
  return canvas;
}

/* full-screen pad: draw with a stylus (pressure-aware) or finger, then insert into the note */
function openDrawingPad(onInsert) {
  const canvas = h('canvas', { class: 'draw-canvas' });
  const bar = h('div', { class: 'draw-bar' });
  const overlay = h('div', { class: 'draw-overlay' }, bar, canvas);
  let open = true;
  const cleanup = () => { if (!open) return; open = false; overlay.remove(); window.removeEventListener('popstate', onPop); };
  const onPop = () => cleanup();
  const closeAndPop = () => { if (!open) return; cleanup(); history.back(); };
  window.addEventListener('popstate', onPop);
  history.pushState({ overlay: 'draw' }, '');
  document.body.appendChild(overlay);
  // size the canvas to the available area (retina-aware)
  const ctx = canvas.getContext('2d');
  function sizeCanvas() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#15151c';
  }
  setTimeout(sizeCanvas, 0);
  let drawing = false, lx = 0, ly = 0;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', e => { drawing = true;[lx, ly] = pos(e); try { canvas.setPointerCapture(e.pointerId); } catch (x) {} });
  canvas.addEventListener('pointermove', e => {
    if (!drawing) return; e.preventDefault();
    const [x, y] = pos(e);
    ctx.lineWidth = e.pressure && e.pressure > 0 ? (0.5 + e.pressure * 4) : 2.4;
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(x, y); ctx.stroke();
    [lx, ly] = [x, y];
  });
  const stop = () => { drawing = false; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  bar.appendChild(h('button', { class: 'btn secondary small', type: 'button', onclick: closeAndPop }, 'Cancel'));
  bar.appendChild(h('button', { class: 'btn secondary small', type: 'button', onclick: () => sizeCanvas() }, 'Clear'));
  bar.appendChild(h('button', { class: 'btn small', type: 'button', onclick: () => { const url = canvas.toDataURL('image/jpeg', 0.6); cleanup(); history.back(); onInsert(url); } }, 'Insert'));
}
/* The picture, big — and zoomable, because a membership card or a receipt is
   worth nothing if you cannot read the number printed on it. Pinch to zoom,
   drag to move around, tap the picture to zoom in and out again, tap the dark
   around it to close. The page behind it cannot scroll or pinch meanwhile. */
function openLightbox(src) {
  const img = h('img', { src: src, draggable: false });
  const closeBtn = h('div', { class: 'lightbox-close' }, '✕');
  const hint = h('div', { class: 'lightbox-hint' }, 'Pinch or tap the picture to zoom · tap outside to close');
  const ov = h('div', { class: 'lightbox' }, img, closeBtn, hint);
  const MAX = 6;
  let open = true, scale = 1, tx = 0, ty = 0;
  const pts = new Map();
  let st = null;            // what the pinch started from
  let pan = null;           // what the drag started from
  let moved = 0, onImg = false, onClose = false;

  const cleanup = () => { if (!open) return; open = false; ov.remove(); window.removeEventListener('popstate', onPop); };
  const onPop = () => cleanup();                                // phone/browser Back closes it
  const shut = () => { if (!open) return; cleanup(); history.back(); };  // drop the state we pushed

  /* Keep the picture from being thrown off into the dark: you may move it by
     however much of it is hanging over the edge of the screen, and no further.
     At natural size there is no overhang, so it simply sits in the middle. */
  function clamp() {
    const w = img.offsetWidth * scale, ht = img.offsetHeight * scale;
    const mx = Math.max(0, (w - window.innerWidth) / 2);
    const my = Math.max(0, (ht - window.innerHeight) / 2);
    tx = Math.max(-mx, Math.min(mx, tx));
    ty = Math.max(-my, Math.min(my, ty));
  }
  function apply(smooth) {
    img.style.transition = smooth ? 'transform .18s ease' : '';
    img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
    ov.classList.toggle('zoomed', scale > 1.01);
  }
  function reset(smooth) { scale = 1; tx = 0; ty = 0; apply(smooth); }
  /* Zoom about a point on the screen, keeping whatever is under that point
     under it — so the thing you are aiming at is what you get a closer look at,
     rather than the middle of the picture. */
  function zoomAt(px, py, want, baseScale, baseTx, baseTy) {
    const next = Math.max(1, Math.min(MAX, want));
    const k = next / baseScale;
    const cx = window.innerWidth / 2 + baseTx, cy = window.innerHeight / 2 + baseTy;
    tx = baseTx + (px - cx) * (1 - k);
    ty = baseTy + (py - cy) * (1 - k);
    scale = next;
    if (next === 1) { tx = 0; ty = 0; }
    clamp();
  }

  ov.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      moved = 0; onImg = (e.target === img); onClose = (e.target === closeBtn);
      pan = { x: e.clientX, y: e.clientY, tx: tx, ty: ty };
    } else if (pts.size === 2) {
      const v = [...pts.values()];
      st = { dist: Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) || 1,
             mx: (v[0].x + v[1].x) / 2, my: (v[0].y + v[1].y) / 2,
             scale: scale, tx: tx, ty: ty };
      pan = null;
    }
  });
  ov.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const was = pts.get(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved += Math.abs(e.clientX - was.x) + Math.abs(e.clientY - was.y);
    if (pts.size >= 2 && st) {
      const v = [...pts.values()];
      const dist = Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) || 1;
      const mx = (v[0].x + v[1].x) / 2, my = (v[0].y + v[1].y) / 2;
      // measured from where the pinch began, so it never drifts as it goes
      zoomAt(st.mx, st.my, st.scale * (dist / st.dist), st.scale, st.tx, st.ty);
      tx += mx - st.mx; ty += my - st.my;   // two fingers travelling together also carry it
      clamp(); apply(false);
    } else if (pts.size === 1 && pan && scale > 1.01) {
      tx = pan.tx + (e.clientX - pan.x);
      ty = pan.ty + (e.clientY - pan.y);
      clamp(); apply(false);
    }
  });
  const lift = (e) => {
    const before = pts.size;
    pts.delete(e.pointerId);
    if (pts.size < 2) st = null;
    if (before === 1) {
      pan = null;
      if (moved < 12) {                       // a tap, not a drag
        if (onClose) { shut(); return; }
        if (!onImg) { shut(); return; }       // the dark around the picture
        if (scale > 1.01) reset(true);
        else { zoomAt(e.clientX, e.clientY, 2.6, 1, 0, 0); apply(true); }
      }
    } else if (pts.size === 1) {
      const p = [...pts.values()][0];
      pan = { x: p.x, y: p.y, tx: tx, ty: ty };   // one finger left: carry on panning with it
      moved = 99;                                  // ...but that lift is not a tap
    }
  };
  ov.addEventListener('pointerup', lift);
  ov.addEventListener('pointercancel', lift);
  ov.addEventListener('wheel', (e) => {           // a mouse, on a desktop
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, scale * (e.deltaY < 0 ? 1.18 : 1 / 1.18), scale, tx, ty);
    apply(false);
  }, { passive: false });
  ov.addEventListener('dblclick', (e) => e.preventDefault());
  ov.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('popstate', onPop);
  history.pushState({ overlay: 'lightbox' }, '');
  document.body.appendChild(ov);
  setTimeout(() => hint.classList.add('gone'), 2800);
}
function confirmDel(msg) { return window.confirm(msg || 'Delete this?'); }
/* send a message via the Telegram Bot API (works from the browser — Telegram allows CORS) */
async function sendTelegram(token, chatId, text) {
  const r = await fetch('https://api.telegram.org/bot' + token.trim() + '/sendMessage', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId.trim(), text })
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'Telegram error');
  return j;
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('Copied'); }
}

/* ============================================================
   SCREENS
   ============================================================ */
function appbar(title, sub, { back, action, home } = {}) {
  return h('div', { class: 'appbar' },
    back ? h('button', { class: 'iconbtn back', onclick: back }, '‹') : null,
    back ? h('button', { class: 'iconbtn', title: 'Menu', onclick: home || (() => navigate('#/')) }, '⌂') : null,
    h('div', { style: { flex: 1 } }, h('h1', null, title), sub ? h('div', { class: 'sub' }, sub) : null),
    action || null);
}
function screen(bar, body) {
  return h('div', null, bar, h('div', { class: 'content' }, body));
}

/* ----- AUTH screen ----- */
function authScreen(view = 'login') {
  const state = { email: '', pass: '', pass2: '', newpass: '' };
  const msgBox = h('div');
  const showMsg = (text, kind = 'err') => { msgBox.innerHTML = ''; msgBox.appendChild(h('div', { class: 'msg ' + kind }, text)); };

  function go(v) { mount(authScreen(v)); }

  let card;
  if (view === 'login' || view === 'signup') {
    const isSignup = view === 'signup';
    card = h('div', { class: 'auth-card' },
      h('h2', null, isSignup ? 'Create your account' : 'Welcome back'),
      msgBox,
      field('Email', state, 'email', { type: 'email', placeholder: 'you@email.com' }),
      field('Password', state, 'pass', { type: 'password', placeholder: '••••••••' }),
      isSignup ? field('Confirm password', state, 'pass2', { type: 'password', placeholder: '••••••••' }) : null,
      h('button', { class: 'btn', onclick: async () => {
        try {
          if (!state.email) return showMsg('Enter your email.');
          if (isSignup) {
            if (state.pass.length < 6) return showMsg('Password must be at least 6 characters.');
            if (state.pass !== state.pass2) return showMsg('Passwords do not match.');
            await Auth.signUp(state.email, state.pass);
          } else {
            await Auth.signIn(state.email, state.pass);
          }
        } catch (e) { showMsg(friendlyErr(e)); }
      } }, isSignup ? 'Create account' : 'Log in'),
      !isSignup ? h('div', { class: 'auth-switch' }, h('a', { onclick: () => go('forgot') }, 'Forgot password?')) : null,
      h('div', { class: 'auth-switch' },
        isSignup ? 'Already have an account? ' : "Don't have an account? ",
        h('a', { onclick: () => go(isSignup ? 'login' : 'signup') }, isSignup ? 'Log in' : 'Sign up')));
  } else { // forgot
    card = h('div', { class: 'auth-card' },
      h('h2', null, 'Reset password'),
      msgBox,
      field('Email', state, 'email', { type: 'email', placeholder: 'you@email.com' }),
      MODE === 'firebase'
        ? h('div', { class: 'hint', style: { marginBottom: '14px' } }, "We'll email you a reset link.")
        : field('New password', state, 'newpass', { type: 'password', placeholder: 'New password (min 6 chars)', hint: 'Local mode: reset happens on this device.' }),
      h('button', { class: 'btn', onclick: async () => {
        try {
          if (!state.email) return showMsg('Enter your email.');
          const r = await Auth.reset(state.email, state.newpass);
          showMsg(r.emailed ? 'Reset link sent — check your inbox.' : 'Password updated. You can log in now.', 'ok');
        } catch (e) { showMsg(friendlyErr(e)); }
      } }, MODE === 'firebase' ? 'Send reset link' : 'Reset password'),
      h('div', { class: 'auth-switch' }, h('a', { onclick: () => go('login') }, '‹ Back to log in')));
  }

  return h('div', { class: 'auth-wrap' },
    h('div', { class: 'brand' },
      h('img', { src: 'icons/icon.svg' }),
      h('h1', null, 'MyLife Hub'),
      h('p', null, 'Everything that matters, in one place.')),
    card,
    h('div', { class: 'mode-badge' }, MODE === 'firebase' ? '☁︎ Synced account' : '⛁ Local mode — data stays on this device'));
}
function friendlyErr(e) {
  const m = (e && (e.code || e.message)) || '';
  if (m.includes('email-already-in-use')) return 'That email is already registered.';
  if (m.includes('invalid-email')) return 'That email looks invalid.';
  if (m.includes('weak-password')) return 'Password must be at least 6 characters.';
  if (m.includes('user-not-found') || m.includes('wrong-password') || m.includes('invalid-credential')) return 'Wrong email or password.';
  if (m.includes('too-many-requests')) return 'Too many attempts. Try again later.';
  return (e && e.message) || 'Something went wrong.';
}

/* ----- HOME ----- */
/* category-specific home-card count, correctly singular/plural */
function homeCount(cat, items) {
  const plural = (n, s, p) => n + ' ' + (n === 1 ? s : (p || s + 's'));
  const d = it => it.data || {};
  switch (cat) {
    case 'todo': return plural(items.filter(it => (d(it).items || []).some(t => !t.checked)).length, 'list');
    case 'mysched': return plural(items.filter(it => !myschedIsArchived(it) && !d(it).done).length, 'upcoming schedule');
    case 'events': return plural(items.filter(it => !eventIsArchived(it)).length, 'upcoming event');
    case 'appointments': return plural(items.filter(it => !eventIsArchived(it)).length, 'upcoming appointment');
    case 'reminder': return plural(items.filter(it => (it.data || {}).active !== false).length, 'active reminder');
    case 'schedule': return plural(items.filter(it => !scheduleIsCompleted(it)).length, 'activity', 'activities');
    case 'workout': return plural(items.length, 'workout day');
    case 'running': {
      // Last 7 days rather than "this week", so a Sunday-evening glance doesn't
      // read as an empty week when Monday's run is three days behind you.
      const since = Date.now() - 7 * 864e5;
      const n = items.filter(it => {
        const raw = d(it).startLocal || d(it).start;
        const t = raw ? Date.parse(String(raw).replace(/Z$/, '')) : NaN;
        return !isNaN(t) && t >= since;
      }).length;
      return plural(n, 'activity', 'activities') + ' this week';
    }
    case 'records': return plural(items.length, 'record');
    case 'carpark': { const l = items[0]; return (l && l.data) ? ('Last: ' + (l.data.lot || 'photo saved')) : 'No spot saved'; }
    case 'vault': return plural(items.length, 'saved login');
    case 'memberships': return plural(items.length, 'membership');
    case 'tax': { const y = String(new Date().getFullYear()); return plural(items.filter(it => String(d(it).year || '') === y).length, 'receipt') + ' (' + y + ')'; }
    case 'expenses': {
      const n = v => { const x = parseFloat(v); return isNaN(x) ? 0 : x; };
      const month = items.filter(it => d(it).kind !== 'iou' && !d(it).stopped).reduce((t, it) => t + n(d(it).amount), 0);
      const owe = items.filter(it => d(it).kind === 'iou' && !d(it).settled && d(it).dir !== 'owed').reduce((t, it) => t + expLeft(d(it)), 0);
      return fmtMYR(month) + ' a month' + (owe ? ' · you owe ' + fmtMYR(owe) : '');
    }
    case 'party': return plural(items.filter(it => !partyIsArchived(it)).length, 'upcoming party', 'upcoming parties');
    case 'trips': return plural(items.filter(it => !(d(it).endDate && dayPassed(d(it).endDate))).length, 'upcoming trip');
    case 'shopping': return plural(items.reduce((n, it) => n + (d(it).items || []).filter(t => !t.checked).length, 0), 'item to buy', 'items to buy');
    case 'buy': return plural(items.filter(it => !d(it).bought).length, 'item to buy', 'items to buy');
    case 'recipes': return plural(items.length, 'recipe');
    case 'warranty': return plural(items.filter(it => !(d(it).expiry && dayPassed(d(it).expiry))).length, 'active warranty', 'active warranties');
    case 'quick': return plural(items.length, 'note');
    default: return plural(items.length, 'item');
  }
}

/* Where a dragged tile wants to land: the slot whose middle is nearest the finger.
   Slots are the grid positions captured when the drag began, in page coordinates,
   so they stay right even while the page scrolls along under the finger. */
function nearestSlot(slots, x, y) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const dx = x - (s.left + s.w / 2), dy = y - (s.top + s.h / 2);
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/* Dragging lifts a tile OUT of where it was and puts it back in somewhere else,
   pushing everything between along by one. Swapping the two ends instead would
   leave the tiles in between sitting where they were, which is not what a drag
   looks like — so this splices rather than swaps. */
function listMove(arr, from, to) {
  const out = arr.slice();
  if (from === to || from < 0 || to < 0 || from >= out.length || to >= out.length) return out;
  out.splice(to, 0, out.splice(from, 1)[0]);
  return out;
}

async function homeScreen() {
  const grid = h('div', { class: 'grid' });
  const uid = (CURRENT && CURRENT.uid) || 'anon';
  const hiddenKey = 'mln_hidden_' + uid, countKey = 'mln_homecounts_' + uid, orderKey = 'mln_order_' + uid;
  const countCache = LS.get(countKey, {});
  let drawnHidden = null;
  let arranging = false;
  let order = LS.get(orderKey, []);
  let hidden = LS.get(hiddenKey, []);
  let cards = [];     // the tile elements, in the order they are drawn
  let keys = [];      // their category keys, same order
  let drag = null;    // live drag, null when no tile is in the air
  let swallow = false; // a drag ends with a click; that click must not open anything

  const IDLE_HOLD = 420;  // a deliberate press, for when you are just looking at the home screen
  const BUSY_HOLD = 140;  // you already said you want to rearrange, so barely any wait
  const TIDY = 'Pick a notebook to open. Hold one to move it.';
  const BUSY = 'Drag a tile where you want it, or use ← →. Tap ✓ when you are done.';

  const hint = h('p', null, TIDY);
  const arrangeBtn = h('button', { class: 'iconbtn', title: 'Arrange tiles',
    onclick: () => setArranging(!arranging) }, '⇅');

  const bar = appbar('MyLife Hub', CURRENT && CURRENT.email, {
    action: h('div', { style: { display: 'flex', gap: '8px' } },
      arrangeBtn,
      h('button', { class: 'iconbtn', title: 'Settings', onclick: () => navigate('#/settings') }, '⚙'),
      h('button', { class: 'iconbtn', title: 'Log out', onclick: () => Auth.signOut() }, '⎋'))
  });
  const body = h('div', null,
    h('div', { class: 'hello' }, h('h2', null, 'Hello 👋'), hint),
    grid);
  mount(screen(bar, body));

  /* Tiles you have arranged come first, in your order. Anything the app gains
     later has no place in that list, so it falls in after them rather than
     jumping to the front of a layout you chose. */
  function ordered(list) {
    const at = k => { const i = order.indexOf(k); return i < 0 ? 1e9 : i; };
    return list.slice().sort((a, b) => at(a.key) - at(b.key));
  }

  async function apply(newKeys) {
    if (newKeys.join(',') === keys.join(',')) return;
    order = newKeys;
    LS.set(orderKey, order);   // paint from this immediately; the save can take its time
    buildTiles(hidden);
    try {
      /* Settings is ONE document and saveSettings replaces it whole, so write
         the order into a copy of what is already there. Saving { catOrder }
         on its own would take the Telegram token and the rest down with it. */
      const s = await DB.getSettings();
      await DB.saveSettings(Object.assign({}, s, { catOrder: order }));
    } catch (e) { toast('⚠ Order not saved — check your connection'); }
  }

  function arrowRow(i) {
    return h('div', { class: 'arrange-btns' },
      h('button', { class: 'iconbtn small', type: 'button', title: 'Move earlier',
        style: { opacity: i === 0 ? '.3' : '1' },
        onclick: (e) => { e.stopPropagation(); apply(listMove(keys, i, i - 1)); } }, '←'),
      h('button', { class: 'iconbtn small', type: 'button', title: 'Move later',
        style: { opacity: i === keys.length - 1 ? '.3' : '1' },
        onclick: (e) => { e.stopPropagation(); apply(listMove(keys, i, i + 1)); } }, '→'));
  }

  function setArranging(on) {
    if (arranging === on) return;
    arranging = on;
    arrangeBtn.textContent = on ? '✓' : '⇅';
    arrangeBtn.title = on ? 'Done arranging' : 'Arrange tiles';
    hint.textContent = on ? BUSY : TIDY;
    /* Change the tiles in place rather than redrawing them. A redraw here would
       throw away the very element the finger is resting on, and the drag with it. */
    cards.forEach((card, i) => {
      card.classList.toggle('arranging', on);
      const row = card.querySelector('.arrange-btns');
      if (on && !row) card.appendChild(arrowRow(i));
      if (!on && row) row.remove();
    });
  }

  /* ---- picking a tile up and carrying it ---------------------------------- */

  const blockScroll = (e) => { if (drag) e.preventDefault(); };

  function slotRects() {
    const sx = window.scrollX || 0, sy = window.scrollY || 0;
    return cards.map(c => {
      const r = c.getBoundingClientRect();
      return { left: r.left + sx, top: r.top + sy, w: r.width, h: r.height };
    });
  }

  function startDrag(i, cx, cy) {
    const card = cards[i];
    if (!card) return;
    const r = card.getBoundingClientRect();
    const slots = slotRects();
    /* What you see move is a copy riding above the page. The real tile stays put
       and only turns invisible, so the grid never reflows and the slots captured
       a moment ago stay true for the whole drag. */
    const ghost = card.cloneNode(true);
    ghost.classList.add('tile-ghost');
    ghost.classList.remove('arranging');
    const gb = ghost.querySelector('.arrange-btns');
    if (gb) gb.remove();
    ghost.style.width = r.width + 'px';
    ghost.style.height = r.height + 'px';
    document.body.appendChild(ghost);
    drag = { i: i, card: card, ghost: ghost, slots: slots, keys: keys.slice(),
             offX: cx - r.left, offY: cy - r.top, cx: cx, cy: cy, edge: 0 };
    setArranging(true);
    card.style.visibility = 'hidden';
    cards.forEach(c => { c.style.transition = 'transform .18s ease'; });
    document.body.classList.add('dragging-tile');
    document.addEventListener('touchmove', blockScroll, { passive: false });
    if (navigator.vibrate) { try { navigator.vibrate(12); } catch (x) {} }
    dragTo(cx, cy);
    /* The finger can sit still at the top or bottom of the screen and expect the
       page to come to it — a pointermove will not fire then, so this ticks along. */
    drag.edge = setInterval(() => {
      if (!drag) return;
      const zone = 92, vh = window.innerHeight;
      let dy = 0;
      if (drag.cy < zone) dy = -Math.ceil((zone - drag.cy) / 5);
      else if (drag.cy > vh - zone) dy = Math.ceil((drag.cy - (vh - zone)) / 5);
      if (!dy) return;
      const was = window.scrollY;
      window.scrollBy(0, dy);
      if (window.scrollY !== was) dragTo(drag.cx, drag.cy);
    }, 16);
  }

  function dragTo(cx, cy) {
    if (!drag) return;
    drag.cx = cx; drag.cy = cy;
    drag.ghost.style.left = (cx - drag.offX) + 'px';
    drag.ghost.style.top = (cy - drag.offY) + 'px';
    const want = nearestSlot(drag.slots, cx + (window.scrollX || 0), cy + (window.scrollY || 0));
    if (want === drag.i) return;
    drag.keys = listMove(drag.keys, drag.i, want);
    drag.i = want;
    // slide every other tile to the slot it would hold if you let go now
    drag.keys.forEach((k, p) => {
      const home = keys.indexOf(k);
      const el = cards[home];
      if (!el) return;
      const a = drag.slots[home], b = drag.slots[p];
      el.style.transform = (p === home) ? '' : 'translate(' + (b.left - a.left) + 'px,' + (b.top - a.top) + 'px)';
    });
  }

  function endDrag(commit) {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.edge) clearInterval(d.edge);
    d.ghost.remove();
    d.card.style.visibility = '';
    cards.forEach(c => { c.style.transition = ''; c.style.transform = ''; });
    document.body.classList.remove('dragging-tile');
    document.removeEventListener('touchmove', blockScroll);
    swallow = true;
    setTimeout(() => { swallow = false; }, 350);
    if (commit) apply(d.keys);
  }

  function armCard(card, i) {
    let hold = null, sx = 0, sy = 0, pid = null;
    const clear = () => { if (hold) { clearTimeout(hold); hold = null; } };
    card.addEventListener('pointerdown', (e) => {
      if (drag || e.button) return;
      pid = e.pointerId; sx = e.clientX; sy = e.clientY;
      const atX = e.clientX, atY = e.clientY;
      hold = setTimeout(() => {
        hold = null;
        try { card.setPointerCapture(pid); } catch (x) {}
        startDrag(i, atX, atY);
      }, arranging ? BUSY_HOLD : IDLE_HOLD);
    });
    card.addEventListener('pointermove', (e) => {
      if (drag) { dragTo(e.clientX, e.clientY); return; }
      // a finger that travels before the hold is up is scrolling the page, not lifting a tile
      if (hold && (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10)) clear();
    });
    card.addEventListener('pointerup', () => { clear(); endDrag(true); });
    card.addEventListener('pointercancel', () => { clear(); endDrag(false); });
    card.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // INSTANT paint: draw the tiles from a local snapshot (hidden set + order + last-known counts)
  // with zero network waits, then refresh in the background.
  function buildTiles(hiddenArr) {
    drawnHidden = (hiddenArr || []).slice().sort().join(',');
    grid.innerHTML = '';
    cards = [];
    // Calendar isn't a notebook — it reads across them, so it sits on top and can't be hidden or moved
    grid.appendChild(h('div', { class: 'cat-card cal-card', onclick: () => { if (!arranging) navigate('#/calendar'); } },
      h('div', { class: 'emoji' }, '📆'),
      h('div', null, h('div', { class: 'name' }, 'Calendar'),
        h('div', { class: 'count' }, 'Your schedule, to-do ETAs & reminders by date'))));
    const list = ordered(CATS.filter(x => !x.hidden && !(hiddenArr || []).includes(x.key)));
    keys = list.map(c => c.key);
    list.forEach((c, i) => {
      const card = h('div', { class: 'cat-card' + (arranging ? ' arranging' : ''),
        onclick: () => { if (!arranging && !swallow) navigate('#/cat/' + c.key); } },
        h('div', { class: 'emoji' }, c.emoji),
        h('div', null, h('div', { class: 'name' }, c.name), h('div', { class: 'count' }, countCache[c.key] || '…')));
      if (arranging) card.appendChild(arrowRow(i));
      grid.appendChild(card);
      cards.push(card);
      armCard(card, i);
      if (c.key === 'worldcup') { card.querySelector('.count').textContent = 'Live scores & tables'; return; }
      DB.listItems(c.key).then(items => {
        const txt = homeCount(c.key, items);
        const el = card.querySelector('.count');
        if (el) el.textContent = txt;
        countCache[c.key] = txt; LS.set(countKey, countCache);
      }).catch(() => {});
    });
  }
  buildTiles(hidden);
  // background: reconcile hidden set and order with real Settings (rebuild only if either moved)
  DB.getSettings().then(s => {
    if (drag) return;   // never redraw the grid out from under a tile in the air
    const hs = Array.isArray(s.hiddenCats) ? s.hiddenCats : [];
    const od = Array.isArray(s.catOrder) ? s.catOrder : [];
    LS.set(hiddenKey, hs);
    hidden = hs;
    let orderMoved = false;
    // An empty list from the server means "never arranged", which must not wipe
    // an order made on this device while it was offline.
    if (od.length && od.join(',') !== order.join(',')) { order = od; LS.set(orderKey, od); orderMoved = true; }
    if (hs.slice().sort().join(',') !== drawnHidden || orderMoved) buildTiles(hs);
  }).catch(() => {});
}
/* ============================================================
   CALENDAR — one month view that lays out everything with a date:
   My Schedule cards (one-time, multi-day and every recurrence),
   to-do items on their ETA, and Reminder occurrences.
   Read-only: tapping an entry opens the card it came from.
   ============================================================ */
const CAL_KIND = {
  sched:  { emoji: '📅', label: 'Schedule' },
  todo:   { emoji: '✅', label: 'To-do ETA' },
  remind: { emoji: '⏰', label: 'Reminder' },
  money:  { emoji: '💰', label: 'Money' }
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December'];
const MON_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* does this My Schedule card land on this local date? */
function calSchedOn(c, dateStr, dt) {
  if (c.d.schedType === 'recur') {
    if (!myschedOccursOn(c.d, dt)) return false;
    return !(c.endsOn && dateStr > c.endsOn);        // series already finished
  }
  if (!c.startOn) return false;
  return dateStr >= c.startOn && dateStr <= (c.d.endDate || c.startOn); // a trip covers the whole stay
}
/* does this Reminder fire on this local date? */
function calRemindOn(d, dateStr, dt) {
  const sched = remSched(d);
  if (sched === 'once') return String(d.when || '').slice(0, 10) === dateStr;
  if (sched === 'weekly') {
    const wd = d.weekday != null ? Number(d.weekday) : (d.startDate ? new Date(d.startDate + 'T00:00').getDay() : NaN);
    return !isNaN(wd) && dt.getDay() === wd;
  }
  if (sched === 'fortnightly') {
    if (!d.startDate) return false;
    const a = new Date(d.startDate + 'T00:00');
    if (dt < a) return false;
    return Math.round((dt - a) / 86400000) % 14 === 0;
  }
  const md = d.monthDay != null ? parseInt(d.monthDay, 10) : (d.startDate ? new Date(d.startDate + 'T00:00').getDate() : NaN);
  if (isNaN(md)) return false;
  const dim = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate(); // short months clamp to the last day
  return dt.getDate() === Math.min(md, dim);
}
/* one-off prep so the month grid doesn't re-derive the same series 42 times */
function calPrep(store) {
  return {
    sched: (store.sched || []).map(it => {
      const d = normMySched(it.data || {});
      return { it, d, startOn: d.startDate || String(d.when || '').slice(0, 10),
               endsOn: d.schedType === 'recur' ? myschedEndedOn(d) : null };
    }),
    todo: store.todo || [],
    remind: store.remind || [],
    money: store.money || []
  };
}
/* Has this entry been and gone? A whole day that has passed counts, and on
   today, an entry counts once its finishing time is behind us — its end if it
   has one, otherwise its start. Something with no time at all ("All day")
   only counts once the day itself is over. */
function calPast(e, dateStr, nowMs) {
  const dayStart = new Date(dateStr + 'T00:00').getTime();
  if (isNaN(dayStart)) return false;
  if (dayStart + 86400000 <= nowMs) return true;   // the day is wholly behind us
  if (dayStart > nowMs) return false;              // still to come
  const t = e.endHm || e.hm;                       // today: go by the clock
  if (!/^\d{2}:\d{2}$/.test(t || '')) return false;
  const at = new Date(dateStr + 'T00:00');
  at.setHours(Number(t.slice(0, 2)), Number(t.slice(3, 5)), 0, 0);
  return at.getTime() <= nowMs;
}
/* Something you never dealt with does not stay behind on the day it was for.
   An unticked to-do, a reminder still asking, money still owed: they follow you
   onto today, saying which day they were for and how late they have got, so
   today's list is what is actually outstanding rather than a tidy blank while
   three things sit stranded on a date you have to go back and find.
   They keep the key of the day they belong to, so turning one off from here
   turns off THAT day — exactly as if you had gone back to it. */
const CAL_CARRY_BACK = 400;   // how far back to look for strays, so a long-dead card cannot haunt today forever
function calLateTxt(from, today) {
  const n = Math.round((new Date(today + 'T00:00') - new Date(from + 'T00:00')) / 86400000);
  return n <= 0 ? '' : (n === 1 ? '1 day late' : n + ' days late');
}
function calCarried(P, todayStr) {
  const out = [];
  const now = Date.now();
  const floor = localDateStr(new Date(now - CAL_CARRY_BACK * 86400000));
  const usable = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && s < todayStr && s >= floor;
  const tag = on => ['was ' + fmtDate(on), calLateTxt(on, todayStr)].filter(Boolean).join(' · ');

  for (const it of P.todo) {
    const d = it.data || {};
    for (const t of (d.items || [])) {
      if (t.checked || !usable(t.eta)) continue;
      const hm = d.remindTime || '';
      out.push({ it, item: t, kind: 'todo', carried: true, on: t.eta, key: t.eta, hm,
        when: hm ? fmtHM(hm) : 'ETA', title: t.name || 'To-do',
        sub: 'ETA · ' + (d.title || 'To-Do List') + ' · ' + tag(t.eta),
        off: false, link: '#/edit/todo/' + it.id });
    }
  }
  for (const it of P.remind) {
    const d = it.data || {};
    // remNagging is already "going off and not turned off", and no longer gives up after a day
    if (d.active === false || !remNagging(d, now)) continue;
    const cur = remOccur(d, now).cur;
    if (!cur) continue;
    const on = remSched(d) === 'once' ? String(d.when || '').slice(0, 10) : localDateStr(new Date(cur.startMs));
    if (!usable(on)) continue;
    const hm = remSched(d) === 'once' ? String(d.when || '').slice(11, 16) : (d.time || '');
    out.push({ it, kind: 'remind', carried: true, on, key: cur.key, hm,
      when: hm ? fmtHM(hm) : 'Any time', title: d.title || 'Reminder',
      sub: remSummary(d) + ' · ' + tag(on),
      off: false, link: '#/edit/reminder/' + it.id });
  }
  for (const it of P.money) {
    const d = it.data || {};
    const iou = d.kind === 'iou';
    if (iou ? d.settled : d.stopped) continue;
    const left = iou ? expLeft(d) : (parseFloat(d.amount) || 0);
    if (iou && left <= 0) continue;
    const r = expRem(d);
    const cur = (d.remind && remNagging(r, now)) ? remOccur(r, now).cur : null;
    const remAt = cur ? (remSched(r) === 'once' ? String(r.when || '').slice(0, 10) : localDateStr(new Date(cur.startMs))) : '';
    const remLate = usable(remAt);
    const dueLate = iou && usable(d.due);
    if (!remLate && !dueLate) continue;
    // one row per card: whichever of the two went by first is the day it is late from
    const on = (remLate && dueLate) ? (d.due < remAt ? d.due : remAt) : (remLate ? remAt : d.due);
    const amt = fmtMYR(left);
    const money = (!iou && d.varies) ? '≈ ' + amt : amt;
    const hm = remLate ? (remSched(r) === 'once' ? String(r.when || '').slice(11, 16) : (r.time || '')) : '';
    out.push({ it, kind: 'money', carried: true, iou, remOn: remLate, dueOn: dueLate, on,
      key: remLate ? cur.key : '', hm,
      when: hm ? fmtHM(hm) : 'Due', title: iou ? (d.person || 'Someone') : (d.title || 'Expense'),
      sub: (iou ? [(d.dir === 'owed' ? 'owes you ' : 'you owe ') + money, d.what]
                : [money + ' a month', d.expCat]).concat([tag(on)]).filter(Boolean).join(' · '),
      off: false, link: '#/view/expenses/' + it.id });
  }
  // oldest first: the thing you have been putting off longest is the thing to see first
  out.sort((a, b) => a.on.localeCompare(b.on) || (a.hm || '').localeCompare(b.hm || '') || a.title.localeCompare(b.title));
  return out;
}

/* When something was dealt with, worded for what is worth knowing: the clock
   time if it happened on the day it was for, otherwise the DAY — because what
   you want to see on a 17 Dec row you ticked on the 18th is "18 Dec". */
function calDoneAt(ms, on) {
  if (!ms) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const day = localDateStr(d);
  if (day !== on) return fmtDate(day);
  const p = n => String(n).padStart(2, '0');
  return fmtHM(p(d.getHours()) + ':' + p(d.getMinutes()));
}

/* everything happening on one date, earliest first (untimed entries lead) */
function calEntries(P, dateStr) {
  const [y, m, dd] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, dd);
  const out = [];
  for (const c of P.sched) {
    let on = false;
    try { on = calSchedOn(c, dateStr, dt); } catch (e) {}
    if (!on) continue;
    const d = c.d, trip = d.cardType === 'trip';
    if (d.done) continue;              // cancelled: it isn't happening, so it isn't on the calendar
    const spans = d.schedType !== 'recur' && d.endDate && d.endDate !== c.startOn;
    let hm = d.time || '', when;
    if (spans) {
      if (dateStr === c.startOn) when = (trip ? 'Check-in' : 'Starts') + (d.time ? ' ' + fmtHM(d.time) : '');
      else if (dateStr === d.endDate) { hm = d.end || ''; when = (trip ? 'Check-out' : 'Ends') + (d.end ? ' ' + fmtHM(d.end) : ''); }
      else { hm = ''; when = 'All day'; }
    } else {
      when = d.time ? fmtHM(d.time) + (d.end ? '–' + fmtHM(d.end) : '') : 'All day';
    }
    out.push({ it: c.it, kind: 'sched', on: dateStr, hm, when, endHm: spans ? '' : (d.end || ''),
      title: d.title || (trip ? 'Trip' : 'Schedule'),
      sub: [d.schedType === 'recur' ? '🔁 ' + myschedFreqLabel(d) : null, d.location].filter(Boolean).join(' · '),
      off: !!d.done, link: '#/view/mysched/' + c.it.id });
  }
  for (const it of P.todo) {
    const d = it.data || {};
    for (const t of (d.items || [])) {
      if (t.eta !== dateStr) continue;
      const hm = d.remindTime || '';
      out.push({ it, item: t, kind: 'todo', on: dateStr, key: dateStr, hm, when: hm ? fmtHM(hm) : 'ETA',
        title: t.name || 'To-do',
        sub: ['ETA · ' + (d.title || 'To-Do List') + (hm ? ' · reminds ' + fmtHM(hm) : ' · no reminder time set'),
              t.checked && calDoneAt(t.checkedAt, dateStr) ? 'done ' + calDoneAt(t.checkedAt, dateStr) : ''
             ].filter(Boolean).join(' · '),
        off: !!t.checked, link: '#/edit/todo/' + it.id });
    }
  }
  for (const it of P.remind) {
    const d = it.data || {};
    if (d.active === false) continue;                 // turned off — nothing will fire
    let on = false;
    try { on = calRemindOn(d, dateStr, dt); } catch (e) {}
    if (!on) continue;
    const hm = remSched(d) === 'once' ? String(d.when || '').slice(11, 16) : (d.time || '');
    /* Turned off for this one occurrence: it was on the day, and you dealt
       with it, so it reads as done rather than as still waiting. */
    const handled = remAcked(d, remSched(d) === 'once' ? 'once' : dateStr);
    out.push({ it, kind: 'remind', on: dateStr, key: remSched(d) === 'once' ? 'once' : dateStr, hm, when: hm ? fmtHM(hm) : 'Any time',
      title: d.title || 'Reminder',
      sub: [remSummary(d), handled && calDoneAt(remAckAt(d, remSched(d) === 'once' ? 'once' : dateStr), dateStr)
              ? 'turned off ' + calDoneAt(remAckAt(d, remSched(d) === 'once' ? 'once' : dateStr), dateStr) : ''
           ].filter(Boolean).join(' · '),
      off: handled, link: '#/edit/reminder/' + it.id });
  }
  /* Money has dates of its own and they were missing here: the day a bill's
     reminder goes off, and the day money owed is meant to come back. Settled
     debts and paused costs are left out — nothing is coming for those. A debt
     whose reminder falls on its own due date is ONE row, not two. */
  for (const it of P.money) {
    const d = it.data || {};
    const iou = d.kind === 'iou';
    if (iou ? d.settled : d.stopped) continue;
    const left = iou ? expLeft(d) : (parseFloat(d.amount) || 0);
    if (iou && left <= 0) continue;
    const r = expRem(d);
    let remOn = false;
    if (d.remind) { try { remOn = calRemindOn(r, dateStr, dt); } catch (e) {} }
    const dueOn = iou && d.due === dateStr;
    if (!remOn && !dueOn) continue;
    const hm = remOn ? (remSched(r) === 'once' ? String(r.when || '').slice(11, 16) : (r.time || '')) : '';
    const amt = fmtMYR(left);
    const money = (!iou && d.varies) ? '≈ ' + amt : amt;
    const remKey = remSched(r) === 'once' ? 'once' : dateStr;
    const offTxt = remOn && remAcked(r, remKey) && calDoneAt(remAckAt(r, remKey), dateStr)
      ? 'turned off ' + calDoneAt(remAckAt(r, remKey), dateStr) : '';
    const sub = iou
      ? [(d.dir === 'owed' ? 'owes you ' : 'you owe ') + money, d.what,
         dueOn ? 'pay back by this date' : 'reminder', offTxt].filter(Boolean).join(' · ')
      : [money + ' a month', d.expCat, 'reminder', offTxt].filter(Boolean).join(' · ');
    out.push({ it, kind: 'money', iou, remOn, dueOn, on: dateStr,
      key: remSched(r) === 'once' ? 'once' : dateStr, hm,
      when: hm ? fmtHM(hm) : (dueOn ? 'Due' : 'Any time'),
      title: iou ? (d.person || 'Someone') : (d.title || 'Expense'),
      sub: sub,
      off: remOn && remAcked(r, remSched(r) === 'once' ? 'once' : dateStr),
      link: '#/view/expenses/' + it.id });
  }
  out.sort((a, b) => (a.hm || '').localeCompare(b.hm || '') || a.title.localeCompare(b.title));
  return out;
}

async function calendarScreen(sub) {
  const bar = appbar('Calendar', 'Schedule · To-do ETAs · Reminders · Money', { back: () => goBack() });
  const host = h('div', null, h('div', { class: 'spinner' }));
  mount(screen(bar, host));
  const store = { sched: [], todo: [], remind: [], money: [] };
  const got = await Promise.all([
    DB.listItems('mysched').catch(() => []),
    DB.listItems('todo').catch(() => []),
    DB.listItems('reminder').catch(() => []),
    DB.listItems('expenses').catch(() => [])
  ]);
  store.sched = got[0]; store.todo = got[1]; store.remind = got[2]; store.money = got[3];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const todayStr = localDateStr(today);
  let P = calPrep(store);
  let cache = new Map();                              // date → entries, built once per visit
  const entriesFor = ds => {
    if (!cache.has(ds)) cache.set(ds, ds === todayStr
      ? calCarried(P, ds).concat(calEntries(P, ds))   // strays first: they have waited longest
      : calEntries(P, ds));
    return cache.get(ds);
  };
  /* Ticking something off here has to change the dots on the month as well as
     the row you tapped, so the day cache is thrown away and both are redrawn. */
  async function saveAndRedraw(it, cat, msg) {
    try { await DB.saveItem(it); } catch (e) { toast('Could not save that'); return; }
    try {
      if (cat === 'todo') store.todo = await DB.listItems('todo');
      else if (cat === 'reminder') store.remind = await DB.listItems('reminder');
      else if (cat === 'expenses') store.money = await DB.listItems('expenses');
    } catch (e) {}
    P = calPrep(store);
    cache = new Map();
    if (msg) toast(msg);
    drawMonth(); drawDay();
  }

  let sel = /^\d{4}-\d{2}-\d{2}$/.test(sub || '') ? sub : todayStr;
  let cy = Number(sel.slice(0, 4)), cm = Number(sel.slice(5, 7)) - 1;

  const headEl = h('div', { class: 'cal-head' });
  const gridEl = h('div', { class: 'cal-grid' });
  const legend = h('div', { class: 'cal-legend' },
    ...Object.keys(CAL_KIND).map(k => h('span', { class: 'lg' }, h('span', { class: 'dot k-' + k }), CAL_KIND[k].label)));
  const dayEl = h('div');
  host.innerHTML = '';
  host.appendChild(h('div', { class: 'cal-wrap' }, headEl, gridEl, legend));
  host.appendChild(dayEl);

  const shiftMonth = n => { const t = new Date(cy, cm + n, 1); cy = t.getFullYear(); cm = t.getMonth(); drawMonth(); };

  function drawMonth() {
    headEl.innerHTML = '';
    headEl.appendChild(h('button', { class: 'iconbtn small', type: 'button', title: 'Previous month', onclick: () => shiftMonth(-1) }, '‹'));
    headEl.appendChild(h('div', { class: 'cal-title' }, MONTHS[cm] + ' ' + cy));
    headEl.appendChild(h('button', { class: 'iconbtn small', type: 'button', title: 'Next month', onclick: () => shiftMonth(1) }, '›'));
    headEl.appendChild(h('button', { class: 'btn small secondary cal-today', type: 'button',
      onclick: () => { pick(todayStr); cy = today.getFullYear(); cm = today.getMonth(); drawMonth(); } }, 'Today'));

    gridEl.innerHTML = '';
    for (const w of DOW_ORDER) gridEl.appendChild(h('div', { class: 'cal-dow' }, DOW_SHORT[w]));
    const lead = (new Date(cy, cm, 1).getDay() + 6) % 7;   // Monday-first grid
    for (let i = 0; i < 42; i++) {
      const dt = new Date(cy, cm, 1 - lead + i);
      const ds = localDateStr(dt);
      const kinds = [...new Set(entriesFor(ds).map(e => e.kind))];
      const cls = ['cal-cell'];
      if (dt.getMonth() !== cm) cls.push('out');
      if (ds === todayStr) cls.push('today');
      if (ds === sel) cls.push('sel');
      gridEl.appendChild(h('div', { class: cls.join(' '), onclick: () => {
        pick(ds);
        if (dt.getMonth() !== cm) { cy = dt.getFullYear(); cm = dt.getMonth(); }
        drawMonth();
      } },
        h('div', { class: 'n' }, dt.getDate()),
        h('div', { class: 'cal-dots' }, ...kinds.slice(0, 4).map(k => h('span', { class: 'dot k-' + k })))));
    }
  }
  function pick(ds) {
    sel = ds;
    try { history.replaceState(null, '', ds === todayStr ? '#/calendar' : '#/calendar/' + ds); } catch (e) {}
    drawDay();
  }
  /* Deal with something without leaving the calendar: tick a to-do off, turn a
     reminder off, settle money owed — on a day ahead as readily as on today,
     since knowing now that January's allowance is handled is the whole use of
     seeing it there. Turning off a day ahead silences only that day; every
     other one it is set for stays set. A schedule has no button, because a
     class is over when its time is over, not when you say so. */
  function confirmCalendarUndo(title, onConfirm) {
    const message = 'Are you sure you want to mark “' + title + '” as incomplete?';
    const dialog = h('dialog', { class: 'cal-undo-dialog',
      'aria-labelledby': 'cal-undo-title', 'aria-describedby': 'cal-undo-message' });
    if (typeof dialog.showModal !== 'function') {
      if (window.confirm(message)) onConfirm();
      return;
    }
    dialog.appendChild(h('h2', { id: 'cal-undo-title' }, 'Undo Completion?'));
    dialog.appendChild(h('p', { id: 'cal-undo-message' }, message));
    dialog.appendChild(h('div', { class: 'cal-undo-actions' },
      h('button', { class: 'btn secondary', type: 'button', autofocus: true,
        onclick: () => dialog.close() }, 'Cancel'),
      h('button', { class: 'btn', type: 'button', onclick: () => {
        if (!dialog.open) return;
        dialog.close();
        onConfirm();
      } }, 'Confirm Undo')));
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
  }
  function calAction(e) {
    if (e.kind === 'sched') return null;
    const on = e.on || sel;
    const ahead = on > todayStr;
    const d = (e.it && e.it.data) || {};
    const btn = (glyph, title, run) => h('button', { class: 'iconbtn small', type: 'button', title: title,
      onclick: (ev) => { ev.stopPropagation(); run(); } }, glyph);
    const offTitle = ahead ? 'Turn it off for that day, before it goes off' : 'Turn it off';
    const offSaid = ahead ? 'Off for that day' : 'Turned off';
    if (e.kind === 'todo' && e.item) {
      return e.off
        ? btn('↺', 'Put it back on the list', () => confirmCalendarUndo(e.title, () => {
            e.item.checked = false;
            delete e.item.checkedAt;
            saveAndRedraw(e.it, 'todo', 'Back on the list');
          }))
        : btn('✓', ahead ? 'Done already — tick it off' : 'Mark it done',
              () => { e.item.checked = true; e.item.checkedAt = Date.now(); saveAndRedraw(e.it, 'todo', 'Done'); });
    }
    if (e.kind === 'remind') {
      const key = e.key || (remSched(d) === 'once' ? 'once' : on);
      return e.off
        ? btn('🔔', 'Turn it back on', () => { remAck(d, key, false); saveAndRedraw(e.it, 'reminder', 'Back on'); })
        : btn('⏹', offTitle, () => { remAck(d, key, true); saveAndRedraw(e.it, 'reminder', offSaid); });
    }
    if (e.kind === 'money') {
      const r = expRem(d);
      const key = e.key || (remSched(r) === 'once' ? 'once' : on);
      if (e.remOn) {
        return e.off
          ? btn('🔔', 'Turn it back on', () => { remAck(r, key, false); saveAndRedraw(e.it, 'expenses', 'Back on'); })
          : btn('⏹', offTitle, () => { remAck(r, key, true); saveAndRedraw(e.it, 'expenses', offSaid); });
      }
      if (e.iou) return btn('✓', ahead ? 'Paid up early — mark it settled' : 'Mark it settled', () => {
        d.settled = true; d.settledAt = Date.now(); d.settledBy = 'hand';
        saveAndRedraw(e.it, 'expenses', 'Settled');
      });
    }
    return null;
  }
  function drawDay() {
    dayEl.innerHTML = '';
    const dt = new Date(Number(sel.slice(0, 4)), Number(sel.slice(5, 7)) - 1, Number(sel.slice(8, 10)));
    const list = entriesFor(sel);
    dayEl.appendChild(h('div', { class: 'cal-day-head' },
      h('h3', null, DOW[dt.getDay()] + ', ' + dt.getDate() + ' ' + MON_SHORT[dt.getMonth()] + ' ' + dt.getFullYear()),
      sel === todayStr ? h('span', { class: 'cal-count' }, 'Today') : null,
      h('button', { class: 'iconbtn small', type: 'button', title: 'Add a schedule on this day', onclick: () => {
        _prefill = { cat: 'mysched', data: { cardType: 'event', schedType: 'once', startDate: sel, time: '09:00' },
          note: '📆 New schedule on ' + fmtDate(sel) + ' — fill in the details, then Save. Nothing is saved until you do.' };
        navigate('#/edit/mysched');
      } }, '+')));
    if (!list.length) {
      dayEl.appendChild(h('div', { class: 'cal-empty' }, 'Nothing on this day.'));
      return;
    }
    const wrap = h('div', { class: 'list' });
    for (const e of list) {
      /* Only a scheduled thing is over merely because the clock went past it —
         the class happened whether or not you did anything. A to-do you have
         not ticked and a reminder you have not turned off are still outstanding
         however late it is, so striking those out would tell you they had been
         dealt with when they have not. Those get flagged as still due instead. */
      const late = !e.off && calPast(e, sel, Date.now());
      const gone = late && e.kind === 'sched';
      const overdue = e.carried || (late && !gone);
      wrap.appendChild(h('div', { class: 'row cal-row' + (e.off ? ' cancelled-row' : gone ? ' past-row' : overdue ? ' overdue-row' : ''), onclick: () => navigate(e.link) },
        h('div', { class: 'cal-when' },
          h('div', { class: 'cal-t' }, e.when),
          h('div', { class: 'cal-k' }, CAL_KIND[e.kind].emoji)),
        h('div', { class: 'main' },
          h('div', { class: 'title' }, e.title),
          e.sub ? h('div', { class: 'meta' }, e.sub) : null),
        calAction(e) || h('div', { class: 'chev' }, '›')));
    }
    dayEl.appendChild(wrap);
  }
  drawMonth();
  drawDay();
}

/* ============================================================
   EXPENSES — what goes out every month, and what is owed between
   you and other people. Two kinds of card in one notebook:
     kind 'monthly'  a standing cost: Netflix, rent, insurance
     kind 'iou'      money owed, either way round, until it is settled
   ============================================================ */
/* ---- Expense categories: yours, not a fixed list ----
   The defaults are only a starting point. Anything you add is kept in its own
   _expcats item (not in settings, which is replaced wholesale on every save),
   and any category already in use is folded back in, so a category can never
   go missing from under the items filed in it. */
const EXP_CATS_SEED = [];        // none to begin with: you make the ones you actually use
// what the app used to ship with. Kept only to clean them out of lists saved
// before categories became yours — one that something is filed under stays.
const EXP_CATS_LEGACY = ['Subscription', 'Utilities', 'Rent / Mortgage', 'Insurance', 'Loan',
                         'Phone / Internet', 'Transport', 'Childcare / Education', 'Groceries', 'Other'];
const UNCAT = 'Uncategorised';   // where a cost filed under nothing shows up, so it is never hidden
const catHash = name => '#/cat/expenses/in/' + encodeURIComponent(name);
let EXP_CATS = EXP_CATS_SEED.slice();
let _expCatsLoaded = false;
const expFiled = it => ((it.data || {}).kind !== 'iou' ? ((it.data || {}).expCat || '').trim() : '');
/* mayPrune: the one-time clearing out of the ten categories the app used to
   ship with. It decides what to keep by what is filed under it, so it is only
   safe when handed EVERY expense. Called from anywhere else — the editor, which
   has no list — it would read "nothing is filed under Utilities" and delete a
   category you made yourself. Only the expenses screen passes true. */
async function expCatsLoad(items, mayPrune) {
  if (!_expCatsLoaded) {
    try {
      const it = await DB.getItem('_expcats', '_expcats');
      const list = it && it.data && it.data.list;
      if (Array.isArray(list) && list.length) EXP_CATS = list.filter(c => typeof c === 'string' && c.trim()).slice(0, 60);
      if (mayPrune && Array.isArray(items) && it && it.data && !it.data.pruned) {
        const used = new Set((items || []).map(x => expFiled(x).toLowerCase()).filter(Boolean));
        const keep = EXP_CATS.filter(c => !EXP_CATS_LEGACY.includes(c) || used.has(c.toLowerCase()));
        EXP_CATS = keep;
        _expCatsLoaded = true;
        try { await DB.saveItem({ id: '_expcats', cat: '_expcats', data: { list: EXP_CATS, pruned: true } }); } catch (e) {}
      }
    } catch (e) {}
    _expCatsLoaded = true;
  }
  // a category something is actually filed under is kept, whatever the saved
  // list says — but only a monthly cost counts as filing something
  (items || []).forEach(it => {
    const c = expFiled(it);
    if (c && !EXP_CATS.some(x => x.toLowerCase() === c.toLowerCase())) EXP_CATS.push(c);
  });
  // and clear the stray category off any IOU carrying one, so it cannot come back
  (items || []).forEach(it => {
    if ((it.data || {}).kind === 'iou' && it.data.expCat != null) {
      delete it.data.expCat;
      DB.saveItem(it).catch(() => {});
    }
  });
  return EXP_CATS;
}
async function expCatsSave(list) {
  EXP_CATS = list.slice(0, 60);
  _expCatsLoaded = true;
  try { await DB.saveItem({ id: '_expcats', cat: '_expcats', data: { list: EXP_CATS, pruned: true } }); return true; }
  catch (e) { toast('Could not save the category'); return false; }
}
/* Returns the category as stored — the existing one if it is only a case away,
   so "netflix" and "Netflix" never become two columns in the summary. */
async function expCatAdd(name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n) return null;
  const hit = EXP_CATS.find(c => c.toLowerCase() === n.toLowerCase());
  if (hit) return hit;
  await expCatsSave(EXP_CATS.concat([n]));
  return n;
}

/* The category picker, with a way to add one without leaving the card. */
function expCatField(data) {
  const wrap = h('div', { class: 'field' });
  function draw(focusBox) {
    wrap.innerHTML = '';
    // The list lives on the expenses screen, so reaching the editor straight from
    // a link leaves it empty — which used to make you invent a category you
    // already had. Fetch it once, then redraw with the real options.
    if (!_expCatsLoaded) {
      expCatsLoad([]).then(() => { if (!adding || !data.expCat) draw(); }).catch(() => {});   // no list here, so never prunes
      wrap.appendChild(h('label', null, 'Category'));
      wrap.appendChild(h('div', { class: 'hint' }, 'Loading your categories…'));
      return;
    }
    const opts = EXP_CATS.slice();
    if (data.expCat && !opts.includes(data.expCat)) opts.unshift(data.expCat);
    if (!data.expCat) data.expCat = opts[0] || '';
    if (!opts.length) adding = true;              // nothing to pick from yet, so go straight to naming one
    const sel = h('select', { style: { flex: '1', minWidth: '0' }, onchange: e => data.expCat = e.target.value },
      opts.map(c => h('option', { value: c, selected: data.expCat === c ? 'selected' : null }, c)));
    const newIn = h('input', { placeholder: 'e.g. Entertainment', maxlength: '40', style: { flex: '1', minWidth: '0' } });
    const addBtn = h('button', { class: 'btn small', type: 'button', style: { flex: 'none' }, onclick: async () => {
      const made = await expCatAdd(newIn.value);
      if (!made) { toast('Type a name for it first'); newIn.focus(); return; }
      data.expCat = made; adding = false; draw(); toast('Category added: ' + made);
    } }, 'Add');
    newIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addBtn.click(); } });
    const row = adding
      ? h('div', { style: { display: 'flex', gap: '6px' } }, newIn, addBtn,
          h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
            onclick: () => { adding = false; draw(); } }, 'Cancel'))
      : h('div', { style: { display: 'flex', gap: '6px' } }, sel,
          h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
            // draw() replaces the whole field, so the box to focus is the one it
            // is about to build — not this closure's, which by then is detached
            title: 'Add a new category', onclick: () => { adding = true; draw(true); } }, '＋ New'));
    wrap.appendChild(h('label', null, 'Category'));
    wrap.appendChild(row);
    if (adding) wrap.appendChild(h('div', { class: 'hint' }, 'Type a name and tap Add — or Enter. Entertainment, Allowance to family, Pets — whatever you actually want totalled up separately.'));
    if (focusBox && adding) { const box = wrap.querySelector('input'); if (box) setTimeout(() => box.focus(), 0); }
  }
  let adding = false;
  draw();
  return wrap;
}

/* whole days from one 'YYYY-MM-DD' to another; positive means `to` is still ahead */
function expDaysTo(fromStr, toStr) {
  const a = Date.parse(fromStr + 'T00:00:00Z'), b = Date.parse(toStr + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b)) return NaN;
  return Math.round((b - a) / 86400000);
}
/* What needs your attention now: anything late, anything landing today, and
   anything landing in the next few days. The reminder you set is a separate
   thing — it goes to Telegram on its own schedule; this is the tab you open. */
const EXP_DUE_WIN = 3;   // days of "coming up" on the Due tab
function expDueList(items, now) {
  const today = localDateStr(new Date(now));
  const out = [];
  (items || []).forEach(it => {
    const d = it.data || {};
    const win = EXP_DUE_WIN;
    if (d.kind === 'iou') {
      if (d.settled || expLeft(d) <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(d.due || '')) return;
      const n = expDaysTo(today, d.due);
      if (isNaN(n)) return;
      if (n < 0) out.push({ it, n, bucket: 'overdue', on: d.due });
      else if (n <= win) out.push({ it, n, bucket: n === 0 ? 'today' : 'soon', on: d.due });
    } else {
      if (d.stopped || !d.remind) return;
      const o = remOccur(expRem(d), now);
      // the one running now, else the next one due
      const at = (o.cur && remNagging(expRem(d), now)) ? o.cur.startMs : o.next;
      if (!at) return;
      const on = localDateStr(new Date(at));
      const n = expDaysTo(today, on);
      if (!isNaN(n) && n >= 0 && n <= win) out.push({ it, n, bucket: n === 0 ? 'today' : 'soon', on });
    }
  });
  return out.sort((a, b) => a.n - b.n);
}
function expDueWhen(e) {
  const d = e.it.data || {};
  const verb = d.kind === 'iou'
    ? (d.dir === 'owed' ? 'due back to you' : 'to pay back')
    : 'reminder';
  if (e.n < 0) return (-e.n) + (e.n === -1 ? ' day' : ' days') + ' late · was ' + fmtDate(e.on);
  if (e.n === 0) return verb + ' today';
  if (e.n === 1) return verb + ' tomorrow · ' + fmtDate(e.on);
  return verb + ' in ' + e.n + ' days · ' + fmtDate(e.on);
}

/* ---- A money reminder nags like a Reminder card does ----
   One message is easy to swipe away and forget, so an expense reminder can keep
   going at an interval until you turn it off, exactly as the Reminder category
   does. The stretch it nags over runs from the lead day up to the end of the day
   it is actually due, and turning it off is remembered against that one stretch,
   so next month (or the next debt) starts fresh. */
const EXP_NAG = { '30m': 1800000, '1h': 3600000, '2h': 7200000, '4h': 14400000 };
const expNagTxt = f => ({ '30m': 'every 30 min until off', '1h': 'every hour until off',
                          '2h': 'every 2 hours until off', '4h': 'every 4 hours until off' }[f] || 'once');
/* Exactly the Reminder category's reckoning, on exactly its settings — there is
   no second copy of the rules here to drift out of step. */
function expOccur(d, now) { return remOccur(expRem(d), now); }
function expNagging(d, now) { return !!(d.remind && remNagging(expRem(d), now)); }
/* "Next: Fri 1 Jan, 09:00 · every 4 hours until off" — worded by the very
   helpers the Reminder category's cards use, so the two always read alike. */
function expNextTxt(d, withLabel) {
  if (!d.remind) return '';
  const now = Date.now();
  const f = expRem(d).freq;
  if (expNagging(d, now)) return '🔔 Reminding now — ' + remFreqTxt(f) + remSince(expRem(d), now);
  const { next } = expOccur(d, now);
  if (!next) return '';
  return (withLabel ? 'Next: ' : '') + fmtMs(next) + (f !== 'once' ? ' · ' + remFreqTxt(f) : '');
}
/* the ⏹ Turn off control, shown on a card only while it is actually going off */
function expTurnOff(item, after) {
  const d = item.data || {};
  if (!expNagging(d, Date.now())) return null;
  return h('div', { class: 'detail-card' },
    h('div', { class: 'section-title' }, '🔔 Reminding you now'),
    h('div', { class: 'hint', style: { margin: '2px 2px 10px' } },
      'Going off ' + expNagTxt(expRem(d).freq) + '. Turning it off stops this one — it comes back for the next.'),
    h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
      const o = expOccur(d, Date.now());
      if (o.cur) remAck(expRem(d), o.cur.key, true);
      try { await DB.saveItem(item); } catch (e) { toast('Could not save that'); return; }
      toast('Turned off until next time');
      if (after) after();
    } }, '⏹ Turn off'));
}

/* ---- Money reminders ----
   Kept on the money card itself rather than in the Reminder notebook, so the
   two never get mixed up. They go out on Telegram like every other reminder,
   to their own chat if one is set in Settings. */
/* An expense reminder is the Reminder category's, field for field: you set the
   schedule yourself rather than a lead tied to the charge date, and the very
   same remOccur / remNagging decide when it goes off. Settings live under
   data.rem so the names cannot collide with the expense's own.
   Cards written before this carried remindLead / remindTime / remindFreq; they
   are folded into the same shape once, on the day they were actually firing. */
function expRem(data) {
  if (!data.rem || typeof data.rem !== 'object') {
    const time = /^\d{2}:\d{2}$/.test(data.remindTime || '') ? data.remindTime : '09:00';
    const r = { active: true, freq: data.remindFreq || 'once', time: time };
    const lead = Math.max(0, parseInt(data.remindLead, 10) || 0);
    if (data.kind === 'iou') {
      r.schedule = 'once';
      if (/^\d{4}-\d{2}-\d{2}$/.test(data.due || '')) {
        const t = new Date(data.due + 'T00:00');
        t.setDate(t.getDate() - lead);
        r.when = localDateStr(t) + 'T' + time;
      } else r.when = '';
    } else {
      r.schedule = 'monthly';
      const day = parseInt(data.day, 10);
      r.monthDay = String(day >= 1 && day <= 31 ? Math.max(1, day - lead) : 1);
    }
    data.rem = r;
  }
  if (data.rem.active == null) data.rem.active = true;
  return data.rem;
}
function expRemWhen(data) {
  const r = expRem(data);
  const at = /^\d{2}:\d{2}$/.test(r.time || '') ? fmtHM(r.time) : '12:00 AM';
  if (r.schedule === 'once') return r.when ? ('once, on ' + fmtDT(r.when)) : 'once — but no date is set';
  if (r.schedule === 'weekly') return 'every ' + DOW[Number(r.weekday) || 0] + ', at ' + at;
  if (r.schedule === 'fortnightly') return 'every 2 weeks on ' + DOW[Number(r.weekday) || 0] + ', at ' + at;
  return 'the ' + ordinal(r.monthDay) + ' of each month, at ' + at;
}
function expRemindSection(data) {
  const iou = data.kind === 'iou';
  const box = h('div');
  if (data.remind == null) data.remind = false;
  if (iou && data.remindNag == null) data.remindNag = true;
  const r = expRem(data);

  const inner = h('div', { style: { display: data.remind ? '' : 'none' } });
  const rebuild = () => {
    inner.innerHTML = '';
    const a = n => inner.appendChild(n);
    a(selectField('When', r, 'schedule',
      [{ value: 'once', label: 'Once — a specific date' },
       { value: 'weekly', label: 'Weekly — a day of the week' },
       { value: 'fortnightly', label: 'Once every 2 weeks' },
       { value: 'monthly', label: 'Monthly — a date each month' }],
      () => rebuild()));
    if (r.schedule === 'once') {
      const curDate = () => (r.when && r.when.split('T')[0]) || '';
      const curTime = () => (r.when && r.when.split('T')[1]) || '09:00';
      a(h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', null, 'Date'),
          h('input', { type: 'date', value: curDate(), oninput: e => { r.when = (e.target.value || '') + 'T' + curTime(); } })),
        h('div', { class: 'field' }, h('label', null, 'Time'),
          h('input', { type: 'time', value: curTime(), oninput: e => { r.when = (curDate() || localDateStr(new Date())) + 'T' + (e.target.value || '09:00'); } }))));
      if (!curDate()) a(h('div', { class: 'warn-line' }, '⚠ No date set, so this reminder will never go off.'));
    } else if (r.schedule === 'weekly' || r.schedule === 'fortnightly') {
      if (r.weekday == null) r.weekday = '1';
      const wdOpts = [1, 2, 3, 4, 5, 6, 0].map(i => ({ value: String(i), label: DOW[i] }));
      if (r.schedule === 'fortnightly') {
        const wd = Number(r.weekday);
        if (!r.startDate || new Date(r.startDate + 'T00:00').getDay() !== wd) {
          const t = new Date(); t.setHours(0, 0, 0, 0);
          t.setDate(t.getDate() + ((((wd - t.getDay()) + 7) % 7) || 7));
          r.startDate = localDateStr(t);
        }
        a(selectField('Day of the week', r, 'weekday', wdOpts, () => { r.startDate = ''; rebuild(); }));
        a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Repeats every 2 weeks on this day, starting the next one.'));
      } else {
        a(selectField('Day of the week', r, 'weekday', wdOpts));
      }
      a(field('At', r, 'time', { type: 'time' }));
    } else {
      if (r.monthDay == null) r.monthDay = '1';
      a(field('Day of the month', r, 'monthDay', { type: 'number', inputmode: 'numeric',
        hint: '1–31. If the month is shorter, it uses the last day (e.g. 31 → 30 or 28).' }));
      a(field('At', r, 'time', { type: 'time' }));
    }
    if (r.freq == null) r.freq = 'once';
    a(selectField('How often to remind', r, 'freq',
      [{ value: 'once', label: 'Just once' },
       { value: '30m', label: 'Every 30 min until I turn it off' },
       { value: '1h', label: 'Every 1 hour until I turn it off' },
       { value: '2h', label: 'Every 2 hours until I turn it off' },
       { value: '4h', label: 'Every 4 hours until I turn it off' }]));
    a(h('div', { class: 'hint', style: { margin: '2px 2px 8px' } },
      'Sent to your Telegram, to the money chat if you have set one. When it\u2019s repeating, tap \u201CTurn off\u201D on the card to stop it.'));
    if (iou) {
      const nagBtn = h('button', { class: 'btn small ' + (data.remindNag ? '' : 'secondary'), type: 'button' },
        (data.remindNag ? '✓ ' : '') + 'Also nudge me weekly while it is past the date');
      nagBtn.onclick = () => { data.remindNag = !data.remindNag; nagBtn.className = 'btn small ' + (data.remindNag ? '' : 'secondary');
        nagBtn.textContent = (data.remindNag ? '✓ ' : '') + 'Also nudge me weekly while it is past the date'; };
      a(h('div', { class: 'field' }, nagBtn));
      a(h('div', { class: 'hint' }, 'Needs a "Pay back by" date above — that is what counts as past.'));
    }
  };
  rebuild();

  const lbl = () => (data.remind ? '✓ ' : '') + 'Remind me on Telegram';
  const btn = h('button', { class: 'btn small ' + (data.remind ? '' : 'secondary'), type: 'button' }, lbl());
  btn.onclick = () => {
    data.remind = !data.remind;
    // start it on the date the card already knows about, rather than a bare 1st
    if (data.remind) {
      if (!iou) {
        if (r.monthDay == null || r.monthDay === '1') r.monthDay = String(new Date().getDate());
      } else if (r.schedule === 'once' && !r.when && /^\d{4}-\d{2}-\d{2}$/.test(data.due || '')) {
        r.when = data.due + 'T' + (r.time || '09:00');
      }
      rebuild();
    }
    btn.className = 'btn small ' + (data.remind ? '' : 'secondary');
    btn.textContent = lbl();
    inner.style.display = data.remind ? '' : 'none';
  };
  box.appendChild(h('div', { class: 'section-title' }, 'Reminder'));
  box.appendChild(h('div', { class: 'field' }, btn));
  box.appendChild(inner);
  return box;
}
const expKind = it => ((it.data || {}).kind === 'iou' ? 'iou' : 'monthly');
const expAmt = it => { const n = parseFloat((it.data || {}).amount); return isNaN(n) ? 0 : n; };
/* Electricity, water, the phone bill — you know it lands every month, not what
   it will say. Such a cost is tagged "varies": its amount, if you give one, is
   a typical figure and is treated as a guess, and with no figure at all it is
   counted as a cost but adds nothing to the money. Every total built from one
   is shown with a ≈ so it is never mistaken for a real sum. */
const expVaries = it => !!(it.data || {}).varies;
const expHasAmt = it => { const d = it.data || {}; return d.amount != null && d.amount !== '' && !isNaN(parseFloat(d.amount)); };
const expUnknown = it => expVaries(it) && !expHasAmt(it);
function expTotals(list) {
  const live = (list || []).filter(expLive);
  return { total: live.reduce((n, it) => n + expAmt(it), 0),
           count: live.length,
           unknown: live.filter(expUnknown).length,
           approx: live.some(expVaries),
           paused: (list || []).length - live.length };
}
const expSum = t => (t.approx ? '≈ ' : '') + fmtMYR(t.total);
const expVaryNote = t => (t.unknown ? t.unknown + ' with no figure yet' : '');
const expLive = it => !(it.data || {}).stopped;          // a paused cost is not being paid
const expOpen = it => !(it.data || {}).settled;          // an IOU still outstanding

/* ---- Part payments on an IOU ----
   An amount owed is rarely settled in one go, so each payment is recorded with
   its date and what it was for, and the card carries the balance rather than
   the original figure. The totals, the list rows and the home tile all count
   what is LEFT, so "you owe" means what you still owe. */
const expPayments = d => (Array.isArray(d.payments) ? d.payments : [])
  .filter(p => p && p.amount !== '' && p.amount != null && !isNaN(parseFloat(p.amount)));
const expPaid = d => expPayments(d).reduce((n, p) => n + (parseFloat(p.amount) || 0), 0);
const expLeft = d => Math.max(0, (parseFloat(d.amount) || 0) - expPaid(d));
/* Paid off in full settles itself; taking a payment back re-opens it. Anything
   settled by hand (written off, squared up another way) is left alone. */
function expSyncSettled(d) {
  const total = parseFloat(d.amount) || 0;
  if (total > 0 && expPaid(d) >= total) { if (!d.settled) { d.settled = true; d.settledAt = Date.now(); } return; }
  if (d.settled && d.settledBy === 'payments') { d.settled = false; d.settledAt = 0; d.settledBy = ''; }
}

function expRemindLabel(d) {
  if (!d.remind) return '';
  const r = expRem(d);
  const nag = EXP_NAG[r.freq] ? ' · ' + expNagTxt(r.freq) : '';
  if (r.schedule === 'once' && !r.when) return 'On — but no date is set for it';
  const tail = (d.kind === 'iou' && d.remindNag !== false && d.due) ? ' · then weekly if it goes past' : '';
  return 'Telegram ' + expRemWhen(d) + nag + tail;
}
function ordinal(n) {
  const v = parseInt(n, 10); if (isNaN(v)) return String(n);
  const s = ['th', 'st', 'nd', 'rd'], k = v % 100;
  return v + (s[(k - 20) % 10] || s[k] || s[0]);
}

/* The IOU card: what is left, what has been paid, and a place to add the next payment. */
function iouView(item) {
  const host = h('div');
  const d = item.data || {};
  if (!Array.isArray(d.payments)) d.payments = [];
  const kv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)) : null;

  async function save(msg) {
    const before = !!d.settled;
    const total = parseFloat(d.amount) || 0;
    if (total > 0 && expPaid(d) >= total && !before) d.settledBy = 'payments';
    expSyncSettled(d);
    try { await DB.saveItem(item); } catch (e) { toast('Could not save that'); return; }
    if (!before && d.settled) toast('Paid off in full — settled ✓');
    else if (before && !d.settled) toast('Back on the IOU list');
    else if (msg) toast(msg);
    draw();
  }

  function draw() {
    host.innerHTML = '';
    const owed = d.dir === 'owed';
    const total = parseFloat(d.amount) || 0;
    const paid = expPaid(d);
    const left = Math.max(0, total - paid);
    const done = left === 0 && total > 0;
    const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;

    const head = h('div', { class: 'detail-card' },
      h('h3', null, d.person || 'Someone'),
      h('div', { class: 'big-total', style: { color: done ? 'var(--green, #3ec98a)' : (owed ? 'var(--green, #3ec98a)' : '#ff8a8a') } }, fmtMYR(left)),
      h('div', { class: 'big-total-sub' }, done ? 'nothing left — paid in full'
        : (owed ? 'still to come back to you' : 'still for you to pay')),
      paid > 0 ? h('div', { class: 'iou-bar' }, h('span', { style: { width: pct + '%' } })) : null,
      paid > 0 ? h('div', { class: 'iou-bar-note' }, fmtMYR(paid) + ' of ' + fmtMYR(total) + ' paid · ' + pct + '%') : null,
      kv('Agreed', fmtMYR(total)),
      kv('What for', d.what),
      kv('Pay back by', d.due && fmtDate(d.due)),
      kv('Status', d.settled ? '✓ Settled' : 'Outstanding'),
      kv('Reminder', expRemindLabel(d)),
      kv('Next', expNextTxt(d)),
      kv('Notes', d.notes));
    host.appendChild(head);
    const off = expTurnOff(item, draw);
    if (off) host.appendChild(off);

    // ---- record the next payment ----
    const dateIn = h('input', { type: 'date', value: localDateStr(new Date()) });
    const amtIn = h('input', { type: 'number', inputmode: 'decimal', step: '0.01',
      placeholder: left > 0 ? fmtMYR(left).replace('RM ', '') : '0.00' });
    const noteIn = h('input', { placeholder: 'e.g. bank transfer' });
    const addBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
      const amt = parseFloat(amtIn.value !== '' ? amtIn.value : left);
      if (isNaN(amt) || amt <= 0) { toast('Enter how much was paid'); amtIn.focus(); return; }
      d.payments.push({ date: dateIn.value || localDateStr(new Date()), amount: String(amt), note: noteIn.value.trim() });
      await save('Payment recorded');
    } }, '+ Record a payment');
    host.appendChild(h('div', { class: 'detail-card' },
      h('div', { class: 'section-title' }, owed ? 'They paid me' : 'I paid them'),
      h('div', { class: 'hint', style: { margin: '2px 2px 10px' } },
        left > 0 ? 'Leave the amount blank to pay off the whole ' + fmtMYR(left) + ' left.' : 'Already paid in full — any more is recorded all the same.'),
      h('div', { class: 'row2' },
        h('div', { class: 'field' }, h('label', { style: { fontSize: '12px' } }, 'When'), dateIn),
        h('div', { class: 'field' }, h('label', { style: { fontSize: '12px' } }, 'How much (MYR)'), amtIn)),
      h('div', { class: 'field' }, h('label', { style: { fontSize: '12px' } }, 'Note (optional)'), noteIn),
      addBtn));

    // ---- what has been paid so far ----
    const pays = expPayments(d).map((p, i) => ({ p, i }))
      .sort((x, y) => String(y.p.date || '').localeCompare(String(x.p.date || '')));
    const hist = h('div', { class: 'detail-card' },
      h('div', { class: 'section-title' }, 'Payment history' + (pays.length ? ' (' + pays.length + ')' : '')));
    if (!pays.length) {
      hist.appendChild(h('div', { class: 'hint', style: { margin: '2px' } }, 'Nothing paid yet. The first payment you record shows up here.'));
    } else {
      pays.forEach(({ p, i }) => {
        hist.appendChild(h('div', { class: 'iou-pay' },
          h('div', { class: 'main' },
            h('div', { class: 'amt' }, fmtMYR(p.amount)),
            h('div', { class: 'meta' }, [p.date ? fmtDate(p.date) : 'No date', p.note].filter(Boolean).join(' · '))),
          h('button', { class: 'del-x', type: 'button', title: 'Remove this payment', onclick: async () => {
            if (!confirmDel('Remove this ' + fmtMYR(p.amount) + ' payment? The balance goes back up.')) return;
            d.payments.splice(d.payments.indexOf(p), 1);
            await save('Payment removed');
          } }, '✕')));
      });
      hist.appendChild(h('div', { class: 'kv', style: { borderTop: '1px solid var(--line)', marginTop: '4px' } },
        h('span', { class: 'k' }, 'Still owing'), h('span', { class: 'v' }, fmtMYR(left))));
    }
    host.appendChild(hist);
  }
  draw();
  return host;
}

async function renderExpensesScreen(listEl, items, sub, sub2) {
  let tab = (sub === 'iou' || sub === 'settled' || sub === 'summary' || sub === 'due') ? sub : 'monthly';
  let catFilter = null;        // the category you have gone into, '#/cat/expenses/in/<name>'
  let adding = false;          // the "new category" box is open
  let renaming = false;        // the rename box inside a category is open
  await expCatsLoad(items, true);   // the only caller holding every expense
  if (sub === 'in' && sub2) {
    try { catFilter = decodeURIComponent(sub2); } catch (e) { catFilter = sub2; }
    tab = 'monthly';
  }
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div');
  listEl.appendChild(tabsEl); listEl.appendChild(body);

  const lists = () => {
    const ious = items.filter(it => expKind(it) === 'iou');
    return {
      monthly: items.filter(it => expKind(it) === 'monthly')
        .sort((a, b) => String((a.data || {}).title || '').localeCompare(String((b.data || {}).title || ''))),
      iou: ious.filter(expOpen).sort((a, b) => String((a.data || {}).due || '9999').localeCompare(String((b.data || {}).due || '9999'))),
      settled: ious.filter(it => !expOpen(it))
    };
  };

  function monthlyTotals(list) {
    const live = list.filter(expLive);
    const byCat = {};
    live.forEach(it => { const c = ((it.data || {}).expCat || '').trim() || UNCAT; byCat[c] = (byCat[c] || 0) + expAmt(it); });
    return Object.assign(expTotals(list), { byCat });
  }

  function summaryCard(L) {
    if (tab === 'monthly') {
      const t = monthlyTotals(L.monthly);
      if (!L.monthly.length) return null;
      // just the headline: the categories underneath already break it down
      return h('div', { class: 'detail-card' },
        h('div', { class: 'big-total' }, expSum(t)),
        h('div', { class: 'big-total-sub' }, 'every month · ' + (t.count + (t.count === 1 ? ' cost' : ' costs'))
          + (t.paused ? ' · ' + t.paused + ' paused' : '')
          + (t.total ? ' · ' + (t.approx ? '≈ ' : '') + fmtMYR(t.total * 12) + ' a year' : '')),
        t.unknown ? h('div', { class: 'big-total-sub' }, '↕ ' + expVaryNote(t) + ', so the real figure runs higher') : null);
    }
    const open = L.iou;
    if (!open.length && tab === 'iou') return null;
    const owe = open.filter(it => (it.data || {}).dir !== 'owed').reduce((n, it) => n + expLeft(it.data || {}), 0);
    const owed = open.filter(it => (it.data || {}).dir === 'owed').reduce((n, it) => n + expLeft(it.data || {}), 0);
    if (tab === 'settled') return null;
    return h('div', { class: 'detail-card' },
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'You owe'), h('span', { class: 'v', style: { color: '#ff8a8a' } }, fmtMYR(owe))),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Owed to you'), h('span', { class: 'v', style: { color: 'var(--green, #3ec98a)' } }, fmtMYR(owed))),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, owe > owed ? 'Down overall' : 'Up overall'),
        h('span', { class: 'v' }, fmtMYR(Math.abs(owed - owe)))));
  }

  /* The Summary tab: the questions you actually ask — what do I pay every month
     and for what, and who do I owe what. Monthly is grouped by category, money
     owed is grouped by person, because a person can owe you on one thing and be
     owed on another and only the net is worth knowing. */
  function catRow(name, amount, count, share, onclick) {
    return h('div', { class: 'sum-row', onclick: onclick },
      h('div', { class: 'sum-top' },
        h('span', { class: 'sum-name' }, name),
        h('span', { class: 'sum-amt' }, fmtMYR(amount))),
      h('div', { class: 'sum-bar' }, h('span', { style: { width: Math.max(2, Math.round(share * 100)) + '%' } })),
      h('div', { class: 'sum-sub' }, count + (count === 1 ? ' item' : ' items') + ' · ' + Math.round(share * 100) + '% of the month'));
  }

  function byPerson(list) {
    const m = new Map();
    list.forEach(it => {
      const d = it.data || {};
      const who = (d.person || 'Someone').trim() || 'Someone';
      const k = who.toLowerCase();
      const e = m.get(k) || { who, owe: 0, owed: 0, n: 0 };
      e.who = who;
      if (d.dir === 'owed') e.owed += expLeft(d); else e.owe += expLeft(d);
      e.n++;
      m.set(k, e);
    });
    return [...m.values()].map(e => Object.assign(e, { net: e.owed - e.owe }))
      .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  }

  function summaryTab(L) {
    const out = h('div');
    const t = monthlyTotals(L.monthly);

    // ---- what goes out every month, by category ----
    const cats = Object.keys(t.byCat).sort((a, b) => t.byCat[b] - t.byCat[a]);
    const counts = {};
    L.monthly.filter(expLive).forEach(it => { const c = ((it.data || {}).expCat || '').trim() || UNCAT; counts[c] = (counts[c] || 0) + 1; });
    const mCard = h('div', { class: 'detail-card' },
      h('div', { class: 'section-title' }, 'Every month'),
      h('div', { class: 'big-total' }, fmtMYR(t.total)),
      h('div', { class: 'big-total-sub' }, (t.count + (t.count === 1 ? ' cost' : ' costs'))
        + (t.paused ? ' · ' + t.paused + ' paused' : '') + ' · ' + fmtMYR(t.total * 12) + ' a year'));
    if (!cats.length) {
      mCard.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } }, 'Nothing on the Monthly tab yet.'));
    } else {
      cats.forEach(c => mCard.appendChild(catRow(c, t.byCat[c], counts[c] || 0,
        t.total ? t.byCat[c] / t.total : 0,
        () => { tab = 'monthly'; catFilter = c; try { history.replaceState(null, '', catHash(c)); } catch (e) {} render(); })));
      mCard.appendChild(h('div', { class: 'hint', style: { marginTop: '8px' } }, 'Tap a category to open it.'));
    }
    out.appendChild(mCard);

    // ---- money between you and people, netted off per person ----
    const people = byPerson(L.iou);
    const oweTotal = people.reduce((n, p) => n + p.owe, 0);
    const owedTotal = people.reduce((n, p) => n + p.owed, 0);
    const pCard = h('div', { class: 'detail-card' },
      h('div', { class: 'section-title' }, 'Money owed'));
    if (!people.length) {
      pCard.appendChild(h('div', { class: 'hint', style: { marginTop: '2px' } }, 'Nothing owed either way.'));
    } else {
      pCard.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'You owe'),
        h('span', { class: 'v', style: { color: '#ff8a8a' } }, fmtMYR(oweTotal))));
      pCard.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Owed to you'),
        h('span', { class: 'v', style: { color: 'var(--green, #3ec98a)' } }, fmtMYR(owedTotal))));
      pCard.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, oweTotal > owedTotal ? 'Down overall' : 'Up overall'),
        h('span', { class: 'v' }, fmtMYR(Math.abs(owedTotal - oweTotal)))));
      pCard.appendChild(h('div', { class: 'section-title', style: { marginTop: '12px' } }, 'Person by person'));
      people.forEach(p => {
        const net = p.net;
        const line = net === 0 ? 'square — ' + fmtMYR(p.owe) + ' each way'
          : (net > 0 ? 'owes you ' + fmtMYR(net) : 'you owe ' + fmtMYR(-net));
        pCard.appendChild(h('div', { class: 'sum-row', onclick: () => { tab = 'iou'; render(); } },
          h('div', { class: 'sum-top' },
            h('span', { class: 'sum-name' }, p.who),
            h('span', { class: 'sum-amt', style: { color: net > 0 ? 'var(--green, #3ec98a)' : (net < 0 ? '#ff8a8a' : 'var(--muted)') } },
              net === 0 ? '—' : fmtMYR(Math.abs(net)))),
          h('div', { class: 'sum-sub' }, line + (p.n > 1 ? ' · across ' + p.n + ' things' : ''))));
      });
    }
    out.appendChild(pCard);
    return out;
  }

  /* The FAB means different things depending on where you are: a new category at
     the top of Monthly, a new cost once you are inside one. */
  function setFab() {
    const old = $app().querySelector('.fab');
    if (!old) return;
    let title, go;
    if (tab === 'monthly' && !catFilter) {
      title = 'New category';
      go = () => { adding = true; render(); };
    } else if (tab === 'monthly' && catFilter) {
      title = 'Add a cost to ' + catFilter;
      go = () => {
        _prefill = { cat: 'expenses',
          data: { kind: 'monthly', expCat: catFilter === UNCAT ? '' : catFilter },
          from: catFilter, note: '＋ New cost in “' + catFilter + '”. Nothing is saved until you tap Save.' };
        navigate('#/edit/expenses');
      };
    } else {
      title = 'Add';
      go = () => navigate('#/edit/expenses');
    }
    old.replaceWith(h('button', { class: 'fab', title: title, onclick: go }, '+'));
  }

  /* Every category, including empty ones you just made, plus an Uncategorised
     bucket so a cost filed under nothing is never invisible. */
  function catGroups(monthly) {
    const g = new Map();
    EXP_CATS.forEach(c => g.set(c, { name: c, items: [], total: 0, live: 0 }));
    monthly.forEach(it => {
      const name = ((it.data || {}).expCat || '').trim() || UNCAT;
      if (!g.has(name)) g.set(name, { name, items: [], total: 0, live: 0, unknown: 0, approx: false });
      const e = g.get(name);
      e.items.push(it);
      if (expLive(it)) { e.total += expAmt(it); e.live++; if (expVaries(it)) { e.approx = true; if (expUnknown(it)) e.unknown = (e.unknown || 0) + 1; } }
    });
    const all = [...g.values()].filter(e => e.name !== UNCAT || e.items.length);
    return all.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }

  async function makeCategory(name) {
    const made = await expCatAdd(name);
    if (!made) { toast('Give the category a name'); return false; }
    adding = false;
    catFilter = made;
    try { history.replaceState(null, '', catHash(made)); } catch (e) {}
    toast('Category added: ' + made);
    render();
    return true;
  }

  function newCategoryBox() {
    const input = h('input', { placeholder: 'e.g. Entertainment', maxlength: '40', style: { flex: '1', minWidth: '0' },
      onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); makeCategory(input.value); } } });
    const box = h('div', { class: 'detail-card' },
      h('div', { class: 'section-title' }, 'New category'),
      h('div', { style: { display: 'flex', gap: '6px' } },
        input,
        h('button', { class: 'btn small', type: 'button', style: { flex: 'none' },
          onclick: () => makeCategory(input.value) }, 'Create'),
        h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
          onclick: () => { adding = false; render(); } }, 'Cancel')),
      h('div', { class: 'hint', style: { marginTop: '6px' } },
        'Entertainment, Bills, Allowance to family — however you actually think about where the money goes.'));
    setTimeout(() => input.focus(), 30);
    return box;
  }

  /* Inside one category: its own total, its costs, and the two things you can do
     to the category itself. */
  function categoryScreen(L) {
    const mine = L.monthly.filter(it => (((it.data || {}).expCat || '').trim() || UNCAT) === catFilter);
    const t = expTotals(mine);
    const live = mine.filter(expLive);
    const total = t.total;
    body.appendChild(h('div', { class: 'filter-chip', onclick: () => {
      catFilter = null;
      try { history.replaceState(null, '', '#/cat/expenses'); } catch (e) {}
      render();
    } }, '‹ All categories'));
    body.appendChild(h('div', { class: 'detail-card' },
      h('div', { class: 'section-title' }, catFilter),
      h('div', { class: 'big-total' }, expSum(t)),
      h('div', { class: 'big-total-sub' }, 'every month · ' + (live.length + (live.length === 1 ? ' cost' : ' costs'))
        + (mine.length - live.length ? ' · ' + (mine.length - live.length) + ' paused' : '')
        + (total ? ' · ' + (t.approx ? '≈ ' : '') + fmtMYR(total * 12) + ' a year' : '')),
      t.unknown ? h('div', { class: 'big-total-sub' }, '↕ ' + expVaryNote(t) + ', so the real figure runs higher') : null));
    if (!mine.length) {
      body.appendChild(emptyState('expenses', 'Nothing in ' + catFilter + ' yet. Tap + to add the first one.', true));
    } else {
      body.appendChild(itemRows(mine, 'monthly', true));
    }
    if (catFilter !== UNCAT) body.appendChild(categoryTools(mine.length));
  }

  function categoryTools(count) {
    const box = h('div', { class: 'detail-card' });
    const draw = () => {
      box.innerHTML = '';
      box.appendChild(h('div', { class: 'section-title' }, 'This category'));
      if (renaming) {
        const input = h('input', { value: catFilter, maxlength: '40', style: { flex: '1', minWidth: '0' } });
        const save = async () => {
          const to = String(input.value || '').trim().replace(/\s+/g, ' ').slice(0, 40);
          if (!to) { toast('Give it a name'); return; }
          if (to === catFilter) { renaming = false; draw(); return; }
          if (EXP_CATS.some(c => c.toLowerCase() === to.toLowerCase())) { toast('There is already a category called that'); return; }
          const from = catFilter;
          await expCatsSave(EXP_CATS.map(c => (c === from ? to : c)));
          // every cost filed under the old name moves with it
          for (const it of items.filter(x => (((x.data || {}).expCat || '').trim() === from))) {
            it.data.expCat = to;
            try { await DB.saveItem(it); } catch (e) {}
          }
          renaming = false; catFilter = to;
          try { history.replaceState(null, '', catHash(to)); } catch (e) {}
          toast('Renamed to ' + to);
          render();
        };
        box.appendChild(h('div', { style: { display: 'flex', gap: '6px' } }, input,
          h('button', { class: 'btn small', type: 'button', style: { flex: 'none' }, onclick: save }, 'Save'),
          h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
            onclick: () => { renaming = false; draw(); } }, 'Cancel')));
        box.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } },
          count ? ('All ' + count + (count === 1 ? ' cost' : ' costs') + ' in here move with it.') : 'Nothing is filed under it yet.'));
        setTimeout(() => input.focus(), 30);
        return;
      }
      box.appendChild(h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        h('button', { class: 'btn small secondary', type: 'button', onclick: () => { renaming = true; draw(); } }, '✎ Rename'),
        h('button', { class: 'btn small secondary', type: 'button', onclick: async () => {
          if (count) { toast('Move or delete its ' + count + (count === 1 ? ' cost' : ' costs') + ' first'); return; }
          if (!confirmDel('Delete the category “' + catFilter + '”? Nothing is filed under it.')) return;
          const gone = catFilter;
          await expCatsSave(EXP_CATS.filter(c => c !== gone));
          catFilter = null;
          try { history.replaceState(null, '', '#/cat/expenses'); } catch (e) {}
          toast('Category deleted');
          render();
        } }, '🗑 Delete category')));
      if (count) box.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } },
        'A category can only be deleted once it is empty, so nothing is ever lost with it.'));
    };
    draw();
    return box;
  }

  function monthlyTab(L) {
    const groups = catGroups(L.monthly);
    const card = summaryCard(L);
    if (card) body.appendChild(card);
    if (adding) body.appendChild(newCategoryBox());
    if (!groups.length) {
      body.appendChild(emptyState('expenses', 'No categories yet. Tap + to make your first one — Entertainment, Bills, Allowance to family — then add what you pay into it.', true));
      return;
    }
    const grand = groups.reduce((n, g) => n + g.total, 0);
    const wrap = h('div', { class: 'list' });
    groups.forEach(g => wrap.appendChild(h('div', { class: 'cat-row', onclick: () => {
      catFilter = g.name;
      try { history.replaceState(null, '', catHash(g.name)); } catch (e) {}
      render();
    } },
      h('div', { class: 'cat-row-main' },
        h('div', { class: 'cat-row-top' },
          h('span', { class: 'cat-row-name' }, g.name),
          h('span', { class: 'cat-row-amt' }, (g.approx ? '≈ ' : '') + fmtMYR(g.total))),
        h('div', { class: 'cat-row-sub' },
          g.items.length
            ? (g.live + (g.live === 1 ? ' cost' : ' costs')
               + (g.unknown ? ' · ' + g.unknown + ' varies' : '')
               + (g.items.length - g.live ? ' · ' + (g.items.length - g.live) + ' paused' : '')
               + (grand ? ' · ' + Math.round((g.total / grand) * 100) + '% of the month' : ''))
            : 'Empty — tap to add the first one')),
      h('span', { class: 'cat-row-go' }, '›'))));
    body.appendChild(wrap);
    if (!adding) body.appendChild(h('div', { style: { marginTop: '10px' } },
      h('button', { class: 'btn small secondary', type: 'button', onclick: () => { adding = true; render(); } }, '＋ New category')));
  }

  /* the cost / IOU rows, shared by the category screen and the other tabs */
  function itemRows(list, kind, hideCat) {
    const rows = h('div', { class: 'list' });
    for (const it of list) {
      const d = it.data || {};
      let action;
      if (kind === 'monthly') {
        action = h('button', { class: 'iconbtn small', type: 'button',
          title: d.stopped ? 'Start paying this again' : 'Pause — not paying this at the moment',
          onclick: async (e) => {
            e.stopPropagation();
            d.stopped = !d.stopped;
            try { await DB.saveItem(it); } catch (x) {}
            toast(d.stopped ? 'Paused — left out of the monthly total' : 'Back in the monthly total');
            render();
          } }, d.stopped ? '▶' : '⏸');
      } else {
        const settled = !!d.settled;
        action = h('button', { class: 'iconbtn small', type: 'button',
          title: settled ? 'Put it back as outstanding' : 'Mark it settled',
          onclick: async (e) => {
            e.stopPropagation();
            d.settled = !d.settled;
            d.settledAt = d.settled ? Date.now() : 0;
            d.settledBy = d.settled ? 'hand' : '';   // settled by hand: payments won't re-open it
            try { await DB.saveItem(it); } catch (x) {}
            toast(d.settled ? 'Settled' : 'Back on the IOU list');
            render();
          } }, settled ? '↩' : '✓');
      }
      try {
        const row = buildRow('expenses', it, { action, hideCat });
        if ((kind === 'monthly' && d.stopped) || d.settled) row.classList.add('cancelled-row');
        rows.appendChild(row);
      } catch (err) { console.error('row render failed expenses', it.id, err); }
    }
    return rows;
  }

  /* The Due tab: what wants dealing with, soonest first, in three plain groups.
     A card that is actively nagging carries its ⏹ Turn off here, so the tab is
     somewhere you can act, not just a list. */
  function dueTab(L) {
    const now = Date.now();
    const all = L.monthly.concat(L.iou);
    const due = expDueList(all, now);
    if (!due.length) {
      body.appendChild(emptyState('expenses', 'Nothing due. No bill about to go out, and nothing owed coming up or late.', true));
      return;
    }
    const groups = [
      ['overdue', 'Late', 'Past the date it was meant to be paid back.'],
      ['today', 'Today', 'Money owed due today, and reminders going off today.'],
      ['soon', 'Coming up', 'In the next ' + EXP_DUE_WIN + ' days.']
    ];
    groups.forEach(([key, title, blurb]) => {
      const mine = due.filter(e => e.bucket === key);
      if (!mine.length) return;
      body.appendChild(h('div', { class: 'section-title', style: { margin: '14px 2px 2px' } }, title + ' (' + mine.length + ')'));
      body.appendChild(h('div', { class: 'hint', style: { margin: '0 2px 8px' } }, blurb));
      const rows = h('div', { class: 'list' });
      mine.forEach(e => {
        const d = e.it.data || {};
        const nagging = expNagging(d, now);
        const action = nagging
          ? h('button', { class: 'iconbtn small', type: 'button', title: 'Turn off this reminder',
              onclick: async (ev) => {
                ev.stopPropagation();
                const o = expOccur(d, Date.now());
                if (o.cur) remAck(d, o.cur.key, true);
                try { await DB.saveItem(e.it); } catch (x) {}
                toast('Turned off until next time');
                render();
              } }, '⏹')
          : (d.kind === 'iou'
              ? h('button', { class: 'iconbtn small', type: 'button', title: 'Mark it settled',
                  onclick: async (ev) => {
                    ev.stopPropagation();
                    d.settled = true; d.settledAt = Date.now(); d.settledBy = 'hand';
                    try { await DB.saveItem(e.it); } catch (x) {}
                    toast('Settled');
                    render();
                  } }, '✓')
              : null);
        try {
          const row = buildRow('expenses', e.it, { action, hideDue: true });
          const meta = row.querySelector('.meta');
          const line = h('div', { class: 'due-when' + (e.bucket === 'overdue' ? ' late' : '') }, expDueWhen(e));
          if (meta) meta.parentNode.insertBefore(line, meta); else row.appendChild(line);
          rows.appendChild(row);
        } catch (err) { console.error('due row failed', e.it.id, err); }
      });
      body.appendChild(rows);
    });
  }

  function render() {
    const L = lists();
    if (tab === 'settled' && !L.settled.length) {     // the last one went back to outstanding
      tab = 'iou';
      try { history.replaceState(null, '', '#/cat/expenses/iou'); } catch (e) {}
    }
    if (catFilter && tab !== 'monthly') catFilter = null;
    tabsEl.innerHTML = '';
    const dueCount = expDueList(L.monthly.concat(L.iou), Date.now()).length;
    const defs = [['due', 'Due' + (dueCount ? ' (' + dueCount + ')' : '')],
     ['summary', 'Summary'],
     ['monthly', 'Monthly (' + L.monthly.length + ')'],
     ['iou', 'IOU (' + L.iou.length + ')']];
    if (L.settled.length) defs.push(['settled', 'Settled (' + L.settled.length + ')']);
    defs.forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => {
        tab = k; catFilter = null; adding = false; renaming = false;
        try { history.replaceState(null, '', k === 'monthly' ? '#/cat/expenses' : '#/cat/expenses/' + k); } catch (e) {}
        render();
      } }, label)));

    body.innerHTML = '';
    if (tab === 'due') { dueTab(L); setFab(); return; }
    if (tab === 'summary') { body.appendChild(summaryTab(L)); setFab(); return; }
    if (tab === 'monthly') { catFilter ? categoryScreen(L) : monthlyTab(L); setFab(); return; }

    const card = summaryCard(L);
    if (card) body.appendChild(card);
    if (tab === 'iou') body.appendChild(h('div', { class: 'buy-note' }, 'Money between you and other people, either way round. Tap ✓ once it is paid back.'));
    const list = L[tab];
    if (!list.length) {
      body.appendChild(emptyState('expenses',
        tab === 'iou' ? 'Nothing owed either way. Tap + and pick “Money owed”.' : 'Nothing settled yet.'));
      setFab(); return;
    }
    body.appendChild(itemRows(list, tab));
    setFab();
  }
  render();
}

/* ----- CATEGORY LIST ----- */
async function listScreen(cat, sub, sub2) {
  // saved items / trip categories live under their parent screen, not their own
  if (cat === 'shopitem') { navigate('#/cat/shopping/items'); return; }
  if (cat === 'tripcat') { navigate('#/cat/trips/cats'); return; }
  const bar = appbar(catName(cat), null, { back: () => goBack() });
  const listEl = h('div', { class: 'list' }, h('div', { class: 'spinner' }));
  mount(screen(bar, listEl));
  if (cat === 'worldcup') { renderWorldCupScreen(listEl); return; } // read-only live screen, no add button
  if (cat === 'running') { renderRunningScreen(listEl); return; }   // synced from Strava, nothing typed by hand
  const fab = h('button', { class: 'fab', onclick: () => navigate('#/edit/' + cat) }, '+');
  $app().appendChild(fab);

  const items = await DB.listItems(cat);
  listEl.innerHTML = '';

  if (cat === 'reminder') { renderReminderScreen(listEl, items, sub); return; }
  if (cat === 'workout') { renderWorkoutScreen(listEl, items, fab, sub); return; }
  if (cat === 'carpark') { renderCarParkScreen(listEl, items, fab); return; }
  if (cat === 'buy') { renderBuyScreen(listEl, items, fab); return; }
  if (cat === 'vault') { renderVaultScreen(listEl, items, fab); return; }
  if (cat === 'memberships' || cat === 'records') { renderReorderList(listEl, cat, items); return; }
  if (cat === 'party') { renderArchiveList(listEl, 'party', items, partyIsArchived, { duplicate: true }); startLive(() => listScreen(cat, sub)); return; }
  if (cat === 'mysched') { renderMySchedScreen(listEl, items, sub); return; }
  if (cat === 'events') { renderArchiveList(listEl, 'events', items, eventIsArchived, { distance: true, archiveLabel: 'Past', reminderOff: true }); startLive(() => listScreen(cat, sub)); return; }
  if (cat === 'appointments') { renderArchiveList(listEl, 'appointments', items, eventIsArchived, { distance: true, archiveLabel: 'Past', duplicateAll: true, reminderOff: true }); startLive(() => listScreen(cat, sub)); return; }
  if (cat === 'schedule') { renderScheduleScreen(listEl, items, fab, sub === 'def' ? 'schedule' : 'upcoming'); return; }
  if (cat === 'tax') { renderTaxList(listEl, items, sub); return; }
  if (cat === 'expenses') { renderExpensesScreen(listEl, items, sub, sub2); return; }
  if (cat === 'trips') { renderTripScreen(listEl, items, fab, sub === 'cats' ? 'cats' : 'trips'); startLive(() => listScreen(cat, sub)); return; }
  if (cat === 'shopping') { renderShoppingScreen(listEl, items, fab, sub === 'items' ? 'items' : 'lists'); return; }

  if (cat === 'todo') startLive(() => listScreen(cat, sub)); // live updates for shared lists

  if (!items.length) {
    listEl.appendChild(emptyState(cat));
    return;
  }
  const posP = cat === 'schedule' ? currentPosition() : null; // ask location once for distance
  for (const it of items) {
    if (cat === 'todo') { listEl.appendChild(buildTodoRow(it)); continue; }
    const canDelete = cat === 'todo' || cat === 'quick';
    const del = canDelete
      ? h('button', { class: 'row-del', type: 'button', title: 'Delete', onclick: async (e) => {
          e.stopPropagation();
          if (!confirmDel('Delete this ' + (cat === 'quick' ? 'note' : 'to-do list') + '?')) return;
          await DB.deleteItem(cat, it.id); toast('Deleted'); navigate('#/cat/' + cat);
        } }, '🗑')
      : null;
    const target = (cat === 'quick' || cat === 'todo') ? ('#/edit/' + cat + '/' + it.id) : undefined;
    const row = buildRow(cat, it, { action: del, target });
    listEl.appendChild(row);
    if (posP) enrichRowDistance(it, row, posP);
  }
}

async function renderTripScreen(listEl, trips, fab, initialTab) {
  const cats = await DB.listItems('tripcat');
  let tab = initialTab || 'trips';
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', { class: 'list' });
  function render() {
    tabsEl.innerHTML = '';
    [['trips', 'Trips (' + trips.length + ')'], ['cats', 'Areas (' + cats.length + ')']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; render(); } }, label)));
    body.innerHTML = '';
    if (tab === 'trips') {
      if (fab) fab.onclick = () => navigate('#/edit/trips');
      if (!trips.length) { body.appendChild(emptyState('trips', 'No trips yet. Tap + to plan one.')); return; }
      for (const it of trips) body.appendChild(buildRow('trips', it));
    } else {
      if (fab) fab.onclick = () => navigate('#/edit/tripcat');
      if (!cats.length) { body.appendChild(emptyState('trips', 'No categories yet. Tap + to add one (e.g. Beach, City).')); return; }
      for (const it of cats) {
        const del = h('button', { class: 'row-del', type: 'button', title: 'Delete', onclick: async (e) => {
          e.stopPropagation(); if (!confirmDel('Delete this category?')) return;
          await DB.deleteItem('tripcat', it.id); toast('Deleted'); navigate('#/cat/trips/cats');
        } }, '🗑');
        body.appendChild(buildRow('tripcat', it, { action: del }));
      }
    }
  }
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);
  render();
}

async function renderShoppingScreen(listEl, lists, fab, initialTab) {
  const items = await DB.listItems('shopitem');
  let tab = initialTab || 'lists';
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', { class: 'list' });
  function render() {
    stopLive(); // clear any live listener from a previous tab
    tabsEl.innerHTML = '';
    [['lists', 'Grocery list'], ['items', 'Saved items (' + items.length + ')'], ['cats', 'Categories']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; render(); } }, label)));
    body.innerHTML = '';
    if (tab === 'cats') {
      if (fab) fab.style.display = 'none';
      renderCategoryManager(body);
      return;
    }
    if (tab === 'lists') {
      if (fab) fab.style.display = 'none'; // adding happens inline, no separate list cards
      renderShoppingItems(body);
      startLive(() => render()); // live-refresh when a shared grocery list changes
      return;
    }
    if (fab) fab.style.display = '';
    {
      if (fab) fab.onclick = () => navigate('#/edit/shopitem');
      if (!items.length) { body.appendChild(emptyState('shopping', 'No saved items yet. Tap + to add one.')); return; }
      for (const it of items) {
        const del = h('button', { class: 'row-del', type: 'button', title: 'Delete', onclick: async (e) => {
          e.stopPropagation(); if (!confirmDel('Delete this saved item?')) return;
          await DB.deleteItem('shopitem', it.id); toast('Deleted'); navigate('#/cat/shopping/items');
        } }, '🗑');
        body.appendChild(buildRow('shopitem', it, { action: del }));
      }
    }
  }
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);
  render();
}

function renderCategoryManager(container) {
  DB.getShopCats().then(cats => {
    container.innerHTML = '';
    const input = h('input', { placeholder: 'New category (e.g. hotpot)' });
    const add = async () => {
      const v = (input.value || '').trim(); if (!v) return;
      if (!cats.includes(v)) { cats.push(v); await DB.setShopCats(cats); }
      renderCategoryManager(container);
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    container.appendChild(h('div', { class: 'field' }, h('label', null, 'Add a category'),
      h('div', { class: 'sub-head' }, input, h('button', { class: 'btn small', type: 'button', onclick: add }, 'Add'))));
    if (!cats.length) { container.appendChild(h('div', { class: 'hint' }, 'No categories yet. Add ones like hotpot, bbq…')); return; }
    cats.forEach(c => container.appendChild(h('div', { class: 'check-row' },
      h('span', { class: 'ttl' }, c),
      h('button', { class: 'row-del', type: 'button', title: 'Delete', onclick: async () => {
        if (!confirmDel('Delete category “' + c + '”?')) return;
        await DB.setShopCats(cats.filter(x => x !== c)); renderCategoryManager(container);
      } }, '🗑'))));
  });
}

/* Receipts are filed by tax year: one tab per year (newest first) plus All years.
   Each tab totals only what it shows, so a year's tab is what you file from. */
function renderTaxList(listEl, items, sub) {
  if (!items.length) { listEl.appendChild(emptyState('tax')); return; }
  const yearOf = it => (it.data || {}).year || 'No year';
  const totalsFor = list => {
    const t = { total: 0, cats: {} };
    list.forEach(it => {
      const d = it.data || {}, c = d.taxCat || 'Uncategorised', amt = parseFloat(d.amount) || 0;
      t.total += amt;
      t.cats[c] = (t.cats[c] || 0) + amt;
    });
    return t;
  };
  // newest year first; "No year" always last so a mis-scanned receipt is easy to find and fix
  const years = [...new Set(items.map(yearOf))].sort((a, b) => {
    if (a === 'No year') return 1;
    if (b === 'No year') return -1;
    return String(b).localeCompare(String(a));
  });
  let tab = (sub && (years.includes(sub) || sub === 'all')) ? sub : years[0];

  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', null);
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);

  function draw() {
    tabsEl.innerHTML = '';
    [...years.map(y => [y, y + ' (' + items.filter(it => yearOf(it) === y).length + ')']), ['all', 'All years']]
      .forEach(([k, label]) => tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''),
        onclick: () => {
          tab = k;
          try { history.replaceState(null, '', '#/cat/tax' + (k === years[0] ? '' : '/' + k)); } catch (e) {}
          draw();
        } }, label)));

    body.innerHTML = '';
    const shown = tab === 'all' ? items : items.filter(it => yearOf(it) === tab);
    // newest receipt first within the year
    shown.sort((a, b) => String((b.data || {}).date || '').localeCompare(String((a.data || {}).date || '')));

    if (tab === 'all') {
      const card = h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Yearly totals (MYR)'));
      years.forEach(y => {
        const t = totalsFor(items.filter(it => yearOf(it) === y));
        card.appendChild(h('div', { class: 'kv' },
          h('span', { class: 'k', style: { fontWeight: '700', color: 'var(--text)' } }, y),
          h('span', { class: 'v' }, fmtMYR(t.total))));
        Object.keys(t.cats).sort().forEach(c => card.appendChild(h('div', { class: 'kv', style: { paddingLeft: '14px' } },
          h('span', { class: 'k', style: { fontSize: '12.5px' } }, c),
          h('span', { class: 'v', style: { fontWeight: '500' } }, fmtMYR(t.cats[c])))));
      });
      body.appendChild(card);
    } else {
      const t = totalsFor(shown);
      const card = h('div', { class: 'detail-card' },
        h('div', { class: 'section-title' }, tab + ' total (MYR)'),
        h('div', { class: 'kv' },
          h('span', { class: 'k', style: { fontWeight: '700', color: 'var(--text)' } },
            shown.length + ' receipt' + (shown.length === 1 ? '' : 's')),
          h('span', { class: 'v' }, fmtMYR(t.total))));
      Object.keys(t.cats).sort().forEach(c => card.appendChild(h('div', { class: 'kv', style: { paddingLeft: '14px' } },
        h('span', { class: 'k', style: { fontSize: '12.5px' } }, c),
        h('span', { class: 'v', style: { fontWeight: '500' } }, fmtMYR(t.cats[c])))));
      body.appendChild(card);
    }
    for (const it of shown) body.appendChild(buildRow('tax', it));
  }
  draw();
}

function emptyState(cat, msg, noTip) {
  return h('div', { class: 'empty' },
    h('div', { class: 'big' }, (CATS.find(c => c.key === cat) || {}).emoji),
    h('div', null, msg || 'No notes yet.'),
    noTip ? null : h('div', { style: { marginTop: '6px', fontSize: '13px' } }, 'Tap + to add your first one.'));
}

function buildRow(cat, it, opts = {}) {
  const s = summary(cat, it.data || {}, opts);
  const target = opts.target || ('#/view/' + cat + '/' + it.id);
  // to-do cards show a short preview of their items
  let preview = null;
  if (cat === 'todo') {
    const its = (it.data && it.data.items) || [];
    if (its.length) {
      const show = its.slice(0, 6);
      preview = h('ul', { class: 'row-items' }, show.map(t =>
        h('li', { class: t.checked ? 'done' : '' }, t.name || '',
          t.eta ? h('span', { class: 'eta' }, ' · ' + fmtDate(t.eta)) : null)));
      if (its.length > show.length) preview.appendChild(h('li', { class: 'more' }, '+' + (its.length - show.length) + ' more'));
    }
  }
  const sharedBadge = it._shared
    ? h('div', { class: 'meta', style: { color: 'var(--accent)' } }, it._amOwner ? '👥 Shared by you' : ('👥 Shared by ' + (it._ownerEmail || 'someone')))
    : null;
  // a card that is not running reads quieter than one that is
  const resting = s.tag && (s.tag.cls === 'pause' || s.tag.cls === 'brk');
  const row = h('div', { class: 'row' + (resting ? ' resting-row' : ''), onclick: () => navigate(target) },
    s.thumb ? h('img', { class: 'thumb', src: '' }) : null,
    h('div', { class: 'main' },
      h('div', { class: 'title' }, s.fav ? h('span', { class: 'fav-star' }, '★ ') : null, s.title),
      (s.meta || s.tag) ? h('div', { class: 'meta' },
        s.tag ? h('span', { class: 'kind-tag ' + s.tag.cls }, s.tag.text) : null, s.meta) : null,
      s.meta2 ? h('div', { class: 'meta' }, s.meta2) : null,
      sharedBadge,
      preview),
    opts.action || h('div', { class: 'chev' }, '›'));
  if (s.thumb) DB.getImage(s.thumb).then(src => { const img = row.querySelector('.thumb'); if (img && src) img.src = src; });
  return row;
}

/* to-do card: tap an item to strike it out; pencil opens the editor to add/remove */
function buildTodoRow(item) {
  const d = item.data || {};
  const its = d.items || [];
  const meta = h('div', { class: 'meta' });
  function setMeta() {
    const done = its.filter(i => i.checked).length;
    const next = its.filter(i => !i.checked && i.eta).map(i => i.eta).sort()[0];
    meta.textContent = [(next && ('next due ' + fmtDate(next))), done + '/' + its.length + ' done'].filter(Boolean).join(' · ');
  }
  const isOwner = !item._shared || item._amOwner === true;
  const editBtn = h('button', { class: 'iconbtn small', title: 'Edit', onclick: (e) => { e.stopPropagation(); navigate('#/edit/todo/' + item.id); } }, '✎');
  const delBtn = isOwner ? h('button', { class: 'iconbtn small', title: 'Delete', onclick: async (e) => {
    e.stopPropagation();
    if (!confirmDel('Delete this to-do list?')) return;
    await DB.deleteItem('todo', item.id); toast('Deleted'); navigate('#/cat/todo');
  } }, '🗑') : null;
  const sharedBadge = item._shared
    ? h('div', { class: 'meta', style: { color: 'var(--accent)' } }, item._amOwner ? '👥 Shared by you' : ('👥 Shared by ' + (item._ownerEmail || 'someone')))
    : null;
  const head = h('div', { class: 'todo-head' },
    h('div', { class: 'title' }, d.title || 'To-Do'),
    h('div', { class: 'todo-actions' }, editBtn, delBtn));
  const ul = h('ul', { class: 'row-items tappable' });
  its.forEach((t) => {
    const li = h('li', { class: t.checked ? 'done' : '' },
      t.name || '', t.eta ? h('span', { class: 'eta' }, ' · ' + fmtDate(t.eta)) : null);
    li.onclick = async () => {
      t.checked = !t.checked;
      li.classList.toggle('done', t.checked);
      setMeta();
      try { await DB.saveItem(item); } catch (e) {}
    };
    ul.appendChild(li);
  });
  setMeta();
  return h('div', { class: 'row todo-row' },
    h('div', { class: 'main' }, head, meta, sharedBadge,
      its.length ? ul : h('div', { class: 'hint', style: { marginTop: '6px' } }, 'No items yet — tap ✎ to add.')));
}

function dayPassed(dateStr) {
  if (!dateStr) return false;
  const e = new Date(dateStr); e.setHours(0, 0, 0, 0);
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return e < t;
}
/* Everything written to a party from its own page — a tick on the timeline, the
   notes, the post-mortem — goes through here. Each write re-reads the party,
   changes its one thing and puts that back, and the writes queue behind one
   another, so two people on two phones (or two quick taps) can never write back
   a stale copy of each other's work. */
let _partyQ = Promise.resolve();
function partyPatch(item, cat, fn) {
  const run = _partyQ.then(async () => {
    const fresh = (await DB.getItem(cat, item.id)) || item;
    const data = fresh.data || {};
    if (fn(data) === false) return false;        // nothing to change — skip the write
    await DB.saveItem({ id: fresh.id, cat: cat, data: data, _ownerUid: fresh._ownerUid, _ownerEmail: fresh._ownerEmail });
    return true;
  });
  _partyQ = run.catch(() => {});                 // one failed write must not jam the queue
  return run;                                    // the caller still sees the failure
}
/* 📝 Notes, and 🔎 the post-mortem for afterwards: free writing, typed straight
   onto the party's page and saved as you type (both are on the edit page too,
   same fields). They are part of the party, so everyone it is shared with reads
   and writes the same text. */
const PARTY_NOTES_PH = 'Write anything — reminders, who brings what, ideas…';
const PARTY_PM_PH = 'Afterwards — what worked, what you would do differently, whether the food was enough, who to thank…';
function partyTextCard(item, cat, key, title, ph) {
  const status = h('span', { class: 'notes-status' });
  let last = (item.data && item.data[key]) || '', timer = null;
  const ta = h('textarea', { class: 'party-notes', placeholder: ph }, last);
  const save = () => {
    clearTimeout(timer); timer = null;
    const text = ta.value;
    if (text === last) { status.textContent = 'Saved ✓'; return Promise.resolve(); }
    last = text;
    return partyPatch(item, cat, (d) => { d[key] = text; }).then(() => {
      if (item.data) item.data[key] = text;      // one object, so the page keeps reading the same thing
      status.textContent = 'Saved ✓';
    }, () => {
      last = null;                               // so the next pause tries again
      status.textContent = 'Not saved — check the connection';
    });
  };
  ta.addEventListener('input', () => { status.textContent = 'Saving…'; clearTimeout(timer); timer = setTimeout(save, 700); });
  ta.addEventListener('blur', () => { if (timer) save(); });
  // leaving the page (Back, Home, the phone's back button) before the pause still saves it
  window.addEventListener('hashchange', () => { if (timer) save(); }, { once: true });
  return h('div', { class: 'detail-card' },
    h('div', { class: 'section-title notes-head' }, h('span', null, title), status),
    ta);
}

/* "Items to buy" is in two halves: what you pick up with the groceries, and
   what you get anywhere else. Both go onto the household grocery list, so
   whoever is at the shop sees the lot. */
const PARTY_BUY = [
  { key: 'toBuy',  label: 'Grocery',  emoji: '🛒',  ph: 'e.g. Ice cream' },
  { key: 'toShop', label: 'Shopping', emoji: '🛍️', ph: 'e.g. Paper cups' }
];
/* These rows used to be plain strings. They now carry an id and a bought flag:
   the id so a grocery row can point back at exactly one of them, and the flag
   because a bought grocery row clears itself after two hours — the tick has to
   live somewhere that lasts. Old strings are folded in the first time they are
   read, so nothing already written is lost. */
function partyBuyList(data, key) {
  const raw = Array.isArray(data[key]) ? data[key] : [];
  const out = [];
  for (const x of raw) {
    if (typeof x === 'string') { if (x.trim()) out.push({ id: uid(), name: x }); }
    else if (x && typeof x === 'object') { if (!x.id) x.id = uid(); out.push(x); }
  }
  data[key] = out;
  return out;
}
/* THE household grocery list: the shared one if there is one, otherwise your
   own. The same choice renderShoppingItems makes, so both land on one list. */
async function groceryDoc() {
  const all = await DB.listItems('shopping');
  const shared = all.filter(it => it._shared).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const doc = shared[0] || all.find(it => !it._shared) ||
    { id: '_shoplist', cat: 'shopping', data: { title: 'Grocery list', items: [] } };
  if (!doc.data) doc.data = {};
  if (!Array.isArray(doc.data.items)) doc.data.items = [];
  return doc;
}
/* Put this party's shopping onto that list. Rows are matched on the party
   item's own id, so renaming one edits its row instead of adding a second, and
   deleting one takes its row away. Something already bought is NOT put back:
   its row has done its job and the tick is on the party card now. */
async function partySyncGrocery(item) {
  if (!item || !item.id) return false;
  const data = item.data || {};
  const want = [];
  for (const g of PARTY_BUY)
    for (const t of partyBuyList(data, g.key))
      if ((t.name || '').trim()) want.push({ key: g.key, t: t });
  let doc;
  try { doc = await groceryDoc(); } catch (e) { return false; }
  const ded = groceryDedupe(doc.data.items);
  const items = ded.items;
  let changed = ded.merged > 0;
  const title = (data.title || '').trim() || 'Party';
  const mineOn = r => rowSrcs(r).filter(s => s.cat === 'party' && s.id === item.id);
  const live = {};
  want.forEach(w => { live[w.t.id] = true; });
  /* Something this party no longer wants loses its link. The row only goes if
     nothing else wants it and nobody wrote it down by hand. */
  for (let i = items.length - 1; i >= 0; i--) {
    const r = items[i];
    const stale = mineOn(r).filter(s => !live[s.uid]);
    if (!stale.length) continue;
    const kept = rowSrcs(r).filter(s => stale.indexOf(s) < 0);
    setSrcs(r, kept);
    changed = true;
    if (!kept.length && !r.hand) items.splice(i, 1);
  }
  for (const w of want) {
    let row = items.find(r => mineOn(r).some(s => s.uid === w.t.id));
    if (row) {
      if (row.name !== w.t.name) { row.name = w.t.name; changed = true; }
      const s = mineOn(row).find(x => x.uid === w.t.id);
      if (s && s.party !== title) { s.party = title; changed = true; }
      continue;
    }
    if (w.t.bought) continue;          // already bought: do not put it back
    const src = { cat: 'party', id: item.id, key: w.key, uid: w.t.id, party: title };
    // it may already be on the list by hand — join that row instead of adding a copy
    row = items.find(r => groceryKey(r.name) === groceryKey(w.t.name));
    if (row) setSrcs(row, rowSrcs(row).concat([src]));
    else items.push({ name: w.t.name, checked: false, srcs: [src] });
    changed = true;
  }
  doc.data.items = items;
  if (changed) { try { await DB.saveItem(doc); } catch (e) { return false; } }
  return changed;
}
/* Tick something off at the shop and the party card it came from shows it
   bought. Written onto the party itself rather than left on the grocery row,
   which clears two hours after it is bought. */
async function partyBought(src, on) {
  if (!src || src.cat !== 'party' || !src.id || !src.uid) return;
  try {
    const it = await DB.getItem('party', src.id);
    if (!it) return;
    const t = partyBuyList(it.data || {}, src.key).find(x => x.id === src.uid);
    if (!t || !!t.bought === !!on) return;
    if (on) { t.bought = true; t.boughtAt = Date.now(); }
    else { delete t.bought; delete t.boughtAt; }
    await DB.saveItem(it);
  } catch (e) {}
}
function partyIsArchived(it) {
  const d = it.data || {};
  return d.archived || dayPassed(d.eventDate);
}
function scheduleIsCompleted(it) {
  const d = it.data || {};
  // Only schedules with a fixed end date can ever finish; perpetual ones never do.
  if (d.repeatMode !== 'until' || !d.until) return false;
  const end = new Date(d.until + 'T23:59:59').getTime();
  if (isNaN(end)) return false;
  return Date.now() > end;
}
function eventIsArchived(it) {
  const d = it.data || {};
  if (d.archived) return true;
  const w = d.when || d.eventDate;
  if (!w) return false;
  const t = new Date(w).getTime();
  if (isNaN(t)) return false;
  return Date.now() > t + 3600000; // 1 hour after the event time
}

/* ---------------- MY SCHEDULE (events + appointments + weekly schedule, unified) ---------------- */
/* Normalise a card: sync `when` ⇄ startDate/time for one-time cards; fill recurrence defaults.
   Recurrence model: repeatSel daily|weekly|monthly|yearly|custom (custom = interval + customUnit),
   weekdays[] (weekly, multi), anchor = startDate (drives monthly day / yearly date / interval math),
   repeatMode forever|until|count (+ until date / count N). */
function normMySched(d) {
  if (!d || typeof d !== 'object') return d;
  if (d.schedType === 'recur') {
    if (!d.repeatSel) d.repeatSel = (parseInt(d.interval, 10) > 1) ? 'custom' : (d.freq || 'weekly');
    if (!d.customUnit) d.customUnit = { daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' }[d.freq] || 'weeks';
    d.interval = Math.max(1, parseInt(d.interval, 10) || 1);
    if (!Array.isArray(d.weekdays) || !d.weekdays.length) d.weekdays = (d.weekday != null && d.weekday !== '') ? [String(d.weekday)] : [];
    if (!d.startDate) {
      // anchor the series: old monthly/yearly fields, else today
      const t = new Date();
      if (d.freq === 'monthly' && d.monthDay) { const day = Math.min(parseInt(d.monthDay, 10) || 1, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate()); d.startDate = localDateStr(new Date(t.getFullYear(), t.getMonth(), day)); }
      else if (d.freq === 'yearly' && d.yearDate) d.startDate = t.getFullYear() + d.yearDate.slice(4);
      else d.startDate = localDateStr(t);
    }
    if (!d.weekdays.length && myschedFreq(d) === 'weekly') d.weekdays = [String(new Date(d.startDate + 'T00:00').getDay())];
    if (!d.repeatMode) d.repeatMode = 'forever';
  } else {
    if (d.when && !d.startDate) { d.startDate = d.when.slice(0, 10); d.time = d.time || d.when.slice(11, 16); }
    if (d.startDate && d.time) d.when = d.startDate + 'T' + d.time;
  }
  return d;
}
/* effective frequency: 'custom' resolves through its unit */
function myschedFreq(d) {
  if (d.repeatSel === 'custom') return { days: 'daily', weeks: 'weekly', months: 'monthly', years: 'yearly' }[d.customUnit] || 'weekly';
  return d.repeatSel || d.freq || 'weekly';
}
/* Breaks: stretches when a recurring card simply isn't happening — a school
   holiday, a teacher away, a gym shut for a month. The series keeps its shape
   and picks up again by itself the day after. Stored as
   d.breaks = [{ from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', why: '' }]. */
function myschedBreaks(d) {
  // no "to" means an open break: paused from that day until you end it
  return (Array.isArray(d.breaks) ? d.breaks : [])
    .filter(b => b && b.from && (!b.to || b.to >= b.from));
}
const myschedBreakOpen = b => !!(b && b.from && !b.to);
function myschedOnBreak(d, dateStr) {
  return myschedBreaks(d).some(b => dateStr >= b.from && (!b.to || dateStr <= b.to));
}
/* an open break has no end, so nothing after it can be scheduled either */
function myschedBreakOpenNow(d) {
  const today = localDateStr(new Date());
  return myschedBreaks(d).find(b => myschedBreakOpen(b) && today >= b.from) || null;
}
/* Skipping one occurrence. Turning the bell off on a recurring card means
   "not this time" — this Tuesday's class is off, the series carries on. Kept
   as dates, the same shape as a break, so everything that already respects a
   break respects these too: the calendar, the next-occurrence scan, the row,
   and the reminders the server sends. */
function myschedSkips(d) {
  return (Array.isArray(d.skips) ? d.skips : []).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x || ''));
}
function myschedSkipped(d, dateStr) { return myschedSkips(d).indexOf(dateStr) >= 0; }
/* the next skip still ahead of us — what the bell offers to put back */
function myschedSkipNext(d) {
  const today = localDateStr(new Date());
  return myschedSkips(d).filter(x => x >= today).sort()[0] || null;
}
/* the break covering today, if there is one — for the "paused" note on a card */
function myschedBreakNow(d) {
  const today = localDateStr(new Date());
  return myschedBreaks(d).find(b => today >= b.from && (!b.to || today <= b.to)) || null;
}
/* does the series occur on this local calendar date? (ignores until/count caps) */
function myschedOccursOn(d, dt) {
  const anchor = d.startDate ? new Date(d.startDate + 'T00:00') : null;
  const day0 = new Date(dt); day0.setHours(0, 0, 0, 0);
  if (anchor && day0 < anchor) return false;
  const ds0 = localDateStr(day0);
  if (myschedOnBreak(d, ds0)) return false;   // on a break — nothing happens, and it resumes after
  if (myschedSkipped(d, ds0)) return false;   // skipped just this once — the series is untouched
  const iv = Math.max(1, parseInt(d.interval, 10) || 1);
  const freq = myschedFreq(d);
  if (freq === 'daily') {
    if (!anchor) return true;
    return Math.round((day0 - anchor) / 86400000) % iv === 0;
  }
  if (freq === 'weekly') {
    const wds = (Array.isArray(d.weekdays) && d.weekdays.length) ? d.weekdays.map(Number) : (anchor ? [anchor.getDay()] : []);
    if (!wds.includes(day0.getDay())) return false;
    if (!anchor || iv === 1) return true;
    const monday = x => { const m = new Date(x); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); m.setHours(0, 0, 0, 0); return m; };
    return Math.round((monday(day0) - monday(anchor)) / 604800000) % iv === 0;
  }
  if (freq === 'monthly') {
    const want = anchor ? anchor.getDate() : 1;
    const dim = new Date(day0.getFullYear(), day0.getMonth() + 1, 0).getDate();
    if (day0.getDate() !== Math.min(want, dim)) return false;
    if (!anchor || iv === 1) return true;
    return ((day0.getFullYear() - anchor.getFullYear()) * 12 + (day0.getMonth() - anchor.getMonth())) % iv === 0;
  }
  if (freq === 'yearly') {
    if (!anchor) return false;
    const dim = new Date(day0.getFullYear(), anchor.getMonth() + 1, 0).getDate();
    if (day0.getMonth() !== anchor.getMonth() || day0.getDate() !== Math.min(anchor.getDate(), dim)) return false;
    return (day0.getFullYear() - anchor.getFullYear()) % iv === 0;
  }
  return false;
}
/* next occurrence as a local Date, honouring until/count endings; null when the series is over.
   Scans day-by-day (bounded) — simple and identical in spirit to the serverless copy. */
function myschedNextOccur(d, from) {
  if (d.schedType !== 'recur') { const t = new Date(d.when || ''); return isNaN(t) ? null : t; }
  normMySched(d);
  const base = from ? new Date(from) : new Date();
  const [hh, mm] = String(d.time || '09:00').split(':').map(Number);
  const at = x => { const c = new Date(x); c.setHours(hh || 0, mm || 0, 0, 0); return c; };
  const cnt = (d.repeatMode === 'count') ? Math.max(1, parseInt(d.count, 10) || 1) : null;
  let cursor = new Date(d.startDate + 'T00:00');
  const today = new Date(base); today.setHours(0, 0, 0, 0);
  if (!cnt && cursor < today) cursor = new Date(today); // no counting needed → start scanning from today
  let seen = 0;
  for (let i = 0; i < 3700; i++) {
    if (myschedOccursOn(d, cursor)) {
      seen++;
      if (cnt && seen > cnt) return null;                       // series exhausted
      if (d.repeatMode === 'until' && d.until && localDateStr(cursor) > d.until) return null;
      const c = at(cursor);
      if (c > base) return c;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return null;
}
function myschedFreqLabel(d) {
  normMySched(d);
  const freq = myschedFreq(d), iv = Math.max(1, parseInt(d.interval, 10) || 1);
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[freq];
  let lbl = iv === 1 ? ('Every ' + unit) : ('Every ' + iv + ' ' + unit + 's');
  if (freq === 'weekly' && Array.isArray(d.weekdays) && d.weekdays.length) lbl += ' · ' + d.weekdays.slice().sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(w => DOW_SHORT[Number(w)]).join(', ');
  if (freq === 'monthly' && d.startDate) lbl += ' · day ' + new Date(d.startDate + 'T00:00').getDate();
  if (freq === 'yearly' && d.startDate) { const a = new Date(d.startDate + 'T00:00'); lbl += ' · ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][a.getMonth()] + ' ' + a.getDate(); }
  if (d.repeatMode === 'until' && d.until) lbl += ' · until ' + fmtDate(d.until);
  if (d.repeatMode === 'count' && d.count) lbl += ' · ' + d.count + '×';
  return lbl;
}
/* one-time cards archive like events; recurring cards archive when their series is over */
function myschedIsArchived(it) {
  const d = it.data || {};
  // paused with no end date: no occurrence will ever be found, but the card is
  // waiting on you, not finished — it must not drift into Past
  if (d.schedType === 'recur' && myschedBreakOpenNow(d)) return false;
  if (d.schedType === 'recur') return myschedNextOccur(d) === null;
  if (d.endDate) return localDateStr(new Date()) > d.endDate; // multi-day (trips): stays until check-out passes
  return eventIsArchived(it);
}
/* When does this card next happen, as local ms? Recurring cards ask the
   series (which already steps over breaks and skipped days); one-off cards
   use their own date. null when there is nothing left to come. */
function myschedNextMs(it) {
  const d = it.data || {};
  if (d.schedType === 'recur') { const n = myschedNextOccur(d); return n ? n.getTime() : null; }
  const t = new Date(d.when || (d.startDate ? d.startDate + 'T00:00' : ''));
  return isNaN(t) ? null : t.getTime();
}
/* How far ahead Upcoming looks. */
const MYSCHED_SOON_DAYS = 8;
/* Every day waved off that is still ahead — one entry per day, not per card,
   so two skipped Sundays are two things you can put back. */
function myschedSkippedAhead(items) {
  const today = localDateStr(new Date());
  const out = [];
  for (const it of items) {
    const d = it.data || {};
    if (d.schedType !== 'recur') continue;
    // the whole card is off, so its days are not happening for a bigger reason
    if (myschedBreakOpenNow(d)) continue;
    for (const on of myschedSkips(d)) {
      // likewise a day inside a break: putting it back would change nothing
      if (on >= today && !myschedOnBreak(d, on)) out.push({ it, on });
    }
  }
  return out.sort((a, b) => a.on.localeCompare(b.on));
}
/* does this card have anything inside that window? (used to word a toast) */
function myschedIsSoonEnough(it) { return myschedOccurrencesIn([it], MYSCHED_SOON_DAYS).length > 0; }
/* When has an occurrence been and gone? An hour after it ends, or two hours
   after it starts when there is no end time — long enough that it is still
   there while you are at the thing, gone once it is behind you. With no clock
   on it at all, it lasts the day; a multi-day card lasts until its last day. */
function myschedOccUntil(d, on) {
  const HM = new RegExp('^([0-9]{2}):([0-9]{2})$');
  const at = (ds, hm) => {
    const m = HM.exec(hm || '');
    if (!m || !ds) return null;
    const t = new Date(ds + 'T00:00');
    if (isNaN(t)) return null;
    t.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return t.getTime();
  };
  const nextMidnight = ds => { const t = new Date(ds + 'T00:00'); t.setDate(t.getDate() + 1); return t.getTime(); };
  const startHm = d.time || String(d.when || '').slice(11, 16);
  const lastDay = (d.endDate && d.endDate > on) ? d.endDate : on;
  let endMs = at(lastDay, d.end);
  if (endMs == null && lastDay !== on) endMs = nextMidnight(lastDay);   // runs for days, no check-out time
  const startMs = at(on, startHm);
  if (endMs != null) {
    // an evening thing ending after midnight reads as an earlier clock time
    if (startMs != null && lastDay === on && endMs <= startMs) endMs += 86400000;
    return endMs + 3600000;
  }
  if (startMs != null) return startMs + 7200000;
  return nextMidnight(on);
}
/* Every occurrence landing inside the window, one entry each — a weekly class
   seen across a fortnight is two separate things to turn up to, not one card
   with a date on it. Walks the series through myschedNextOccur, so the caps,
   the breaks and the skipped days are all honoured without restating them. */
function myschedOccurrencesIn(items, days) {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + days);
  const out = [];
  for (const it of items) {
    const d = it.data || {};
    if (d.schedType === 'recur') {
      let from = new Date(start.getTime() - 1);
      for (let k = 0; k < 400; k++) {                 // bounded: a daily card is 14 of these
        const n = myschedNextOccur(d, from);
        if (!n || n.getTime() >= end.getTime()) break;
        const on = localDateStr(n);
        if (myschedOccUntil(d, on) > Date.now()) out.push({ it, ms: n.getTime(), on });
        from = n;
      }
    } else {
      const ms = myschedNextMs(it);
      if (ms == null) continue;
      // a trip already under way still counts as on now, so go by when it ends
      const endMs = d.endDate ? new Date(d.endDate + 'T23:59').getTime() : ms;
      const on = localDateStr(new Date(ms));
      if (endMs >= start.getTime() && ms < end.getTime() && myschedOccUntil(d, on) > Date.now()) out.push({ it, ms, on });
    }
  }
  return out.sort((a, b) => a.ms - b.ms);
}
/* One-time migration: fold existing Events, Appointments and Weekly Schedules into My Schedule.
   Events/appointments → one-time cards (fields carried verbatim). Each weekly-schedule session →
   a recurring-weekly card (title, place, times and all three reminders preserved). Originals are
   deleted afterwards so the old reminder loops don't double-fire. Runs once (settings flag). */
async function migrateToMySched() {
  let s = {}; try { s = await DB.getSettings(); } catch (e) {}
  if (s.myschedMigrated) return false;
  let changed = false;
  try {
    const evs = await DB.listItems('events');
    const apps = await DB.listItems('appointments');
    for (const it of [...evs, ...apps]) {
      if (it._shared && !it._amOwner) continue; // never migrate someone else's shared card
      const d = JSON.parse(JSON.stringify(it.data || {}));
      delete d.sharedWith;
      d.schedType = 'once';
      d.remWhen = 'start';
      await DB.saveItem({ cat: 'mysched', data: d });
      await DB.deleteItem(it.cat, it.id);
      changed = true;
    }
    const scheds = await DB.listItems('schedule');
    for (const sc of scheds) {
      const d = sc.data || {};
      const slots = (d.slots || []).filter(sl => sl.day !== undefined && sl.start);
      if (!scheduleIsCompleted(sc)) for (const sl of slots) {
        await DB.saveItem({ cat: 'mysched', data: {
          title: d.title || 'Activity', schedType: 'recur', repeatSel: 'weekly', freq: 'weekly', interval: 1,
          weekdays: [String(sl.day)], time: sl.start, end: sl.end || '',
          startDate: localDateStr(new Date()),
          repeatMode: (d.repeatMode === 'until' && d.until) ? 'until' : 'forever', until: d.until || '',
          location: d.location || '', map: d.map || '', lat: d.lat, lng: d.lng, _coordSrc: d._coordSrc,
          notes: d.notes || '',
          remWhen: d.endReminder ? (d.startReminder !== false ? 'both' : 'end') : 'start',
          startReminder: d.startReminder, startRemindMin: d.startRemindMin,
          startReminder2: d.startReminder2, startRemind2Min: d.startRemind2Min,
          endReminder: d.endReminder, endRemindMin: d.endRemindMin
        } });
      }
      await DB.deleteItem('schedule', sc.id);
      changed = true;
    }
    // clear generated activity instances — reminders now come from the recurring cards
    const acts = await DB.listItems('activity');
    for (const a of acts) { await DB.deleteItem('activity', a.id); changed = true; }
    await DB.saveSettings(Object.assign({}, s, { myschedMigrated: true }));
  } catch (e) { console.error('mysched migration failed', e); }
  return changed;
}
/* the local date a card's life ended: one-time → its event date; recurring → its until date or the
   last counted occurrence. null = still active or never ends. */
function myschedEndedOn(d) {
  if (d.schedType !== 'recur') { const w = d.endDate || d.when || d.eventDate; return w ? w.slice(0, 10) : null; }
  normMySched(d);
  if (d.repeatMode === 'until' && d.until) return d.until;
  if (d.repeatMode === 'count') {
    const cnt = Math.max(1, parseInt(d.count, 10) || 1);
    let cur = new Date(d.startDate + 'T00:00'), seen = 0;
    for (let i = 0; i < 3700; i++) { if (myschedOccursOn(d, cur)) { seen++; if (seen === cnt) return localDateStr(cur); } cur.setDate(cur.getDate() + 1); }
  }
  return null;
}
async function renderMySchedScreen(listEl, items, sub) {
  if (await migrateToMySched()) { try { items = await DB.listItems('mysched'); } catch (e) {} }
  /* Nothing in Past is ever removed. It used to delete cards that had been
     there over three months; a schedule you have finished with is still a
     record of it, and it only ever goes when you delete it yourself. */
  // chronological: sort by next occurrence (recurring) / event time (one-time)
  const nextMs = it => {
    const d = it.data || {};
    if (d.schedType === 'recur') { const n = myschedNextOccur(d); return n ? n.getTime() : Infinity; }
    const t = new Date(d.when || '').getTime(); return isNaN(t) ? Infinity : t;
  };
  items.sort((a, b) => nextMs(a) - nextMs(b));
  let tab = (sub === 'schedule' || sub === 'past' || sub === 'cancelled') ? sub : 'upcoming';
  const tabsEl = h('div', { class: 'tabs' });
  const note = h('div');
  const body = h('div', { class: 'list' });
  listEl.appendChild(tabsEl); listEl.appendChild(note); listEl.appendChild(body);
  const posP = currentPosition(); // for distance on upcoming rows
  /* Cancelling a card (🔕) keeps every detail but steps it out of the way: it leaves Upcoming and
     Schedule and waits under Cancelled until you tap 🔔 to put it back. */
  const off = it => !!(it.data && it.data.done);
  /* A break means it is not happening for a while, so it has no business under
     Upcoming — it would sit there claiming a date that is weeks off while the
     row itself says it is paused. It stays under Schedule, where the recurring
     set-up lives, and comes back on its own the day the break ends. */
  const paused = it => { const d = it.data || {}; return d.schedType === 'recur' && !!myschedBreakNow(d); };
  const lists = () => {
    const live = items.filter(it => !myschedIsArchived(it));
    const onNow = live.filter(it => !off(it));
    return {
      // one row per time it actually happens in the window — a break or a
      // skipped day simply has no occurrence, so nothing needs filtering here
      upcoming: myschedOccurrencesIn(onNow, MYSCHED_SOON_DAYS),
      paused: onNow.filter(paused),

      schedule: onNow,                     // every card you have made, break or no break
      // both kinds of "I turned this off and may want it back": a single day
      // of a recurring card, and a one-time card cancelled outright
      cancelled: myschedSkippedAhead(onNow).concat(live.filter(off).map(it => ({ it, on: null }))),
      past: items.filter(myschedIsArchived)
    };
  };
  function render() {
    const L = lists();
    if (tab === 'cancelled' && !L.cancelled.length) { // the last one was put back
      tab = 'upcoming';
      try { history.replaceState(null, '', '#/cat/mysched'); } catch (e) {}
    }
    const defs = [['upcoming', 'Upcoming (' + L.upcoming.length + ')'], ['schedule', 'Schedule (' + L.schedule.length + ')']];
    if (L.cancelled.length) defs.push(['cancelled', 'Cancelled (' + L.cancelled.length + ')']); // shown only when something is in it
    defs.push(['past', 'Past (' + L.past.length + ')']);
    tabsEl.innerHTML = '';
    defs.forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => {
        tab = k;
        try { history.replaceState(null, '', k === 'upcoming' ? '#/cat/mysched' : '#/cat/mysched/' + k); } catch (e) {}
        render();
      } }, label)));
    note.innerHTML = '';
    if (tab === 'cancelled') note.appendChild(h('div', { class: 'buy-note' },
      'Called off — tap 🔔 to put one back. Cancelling one day of a repeating card leaves the card itself alone; it keeps going, and stays under Schedule.'));
    if (tab === 'schedule') note.appendChild(h('div', { class: 'buy-note' },
      'The cards themselves. Each one makes the days you see under Upcoming. Tap 🔕 to pause a repeating card with no end date, 🔔 to start it up again — delete it and it stops for good.'));
    if (tab === 'upcoming') {
      const bits = ['The next ' + MYSCHED_SOON_DAYS + ' days, one row for each time it happens.'];
      if (L.paused.length) bits.push(L.paused.length + ' on a break ' + (L.paused.length === 1 ? 'is' : 'are')
        + ' skipped until it is over: ' + L.paused.map(it => (it.data || {}).title || 'Untitled').join(', ') + '.');
      bits.push('Every card is under Schedule.');
      note.appendChild(h('div', { class: 'buy-note' }, bits.join(' ')));
    }
    body.innerHTML = '';
    const list = L[tab];
    if (!list.length) {
      body.appendChild(emptyState('mysched', tab === 'upcoming' ? ('Nothing in the next ' + MYSCHED_SOON_DAYS + ' days.' + (L.schedule.length ? ' Your cards are under Schedule.' : ' Tap + to add one.'))
        : tab === 'schedule' ? 'No cards yet. Tap + to add one.'
        : tab === 'cancelled' ? 'Nothing cancelled.' : 'Nothing in past yet.'));
      return;
    }
    for (const entry of list) {
      // Upcoming and Cancelled deal in single days ({it, on}); Schedule and
      // Past deal in the cards themselves, which arrive bare.
      const it = entry.it || entry;
      const occOn = entry.on || null;                      // the one day this row stands for, if any
      const btns = [];
      if (tab === 'cancelled') {
        /* The only thing to do to something called off is put it back — so one
           bell, whether the row is a single day or a whole card. (A recurring
           card cancelled by an older version lands here as a card, and asking
           it about days instead would strand it.) */
        btns.push(h('button', { class: 'iconbtn small', type: 'button',
          title: occOn ? ('Put ' + fmtDate(occOn) + ' back on') : 'Put this card back',
          onclick: async (e) => {
            e.stopPropagation();
            const dd = it.data || {};
            if (occOn) { dd.skips = myschedSkips(dd).filter(x => x !== occOn); }
            else { dd.done = false; }
            try { await DB.saveItem(it); } catch (x) {}
            toast(occOn ? ('Back on for ' + fmtDate(occOn))
                        : ('Back on — under Schedule' + (myschedIsSoonEnough(it) ? ' and Upcoming' : '')));
            render();
          } }, '🔔'));
      } else if (tab !== 'past') {
        const dd = it.data || {};
        if (dd.schedType === 'recur' && occOn) {
          /* On Upcoming the row IS one day, so the bell turns off that day. */
          btns.push(h('button', { class: 'iconbtn small', type: 'button',
            title: 'Call off ' + fmtDate(occOn) + ' only — the card itself carries on',
            onclick: async (e) => {
              e.stopPropagation();
              const today = localDateStr(new Date());
              dd.skips = myschedSkips(dd).filter(x => x >= today).concat([occOn]);
              try { await DB.saveItem(it); } catch (x) {}
              toast(fmtDate(occOn) + ' called off — put it back under Cancelled');
              render();
            } }, '🔕'));
        } else if (dd.schedType === 'recur') {
          /* Here the row is the card, not one of its days, so the bell pauses
             the card itself — with no end date, until you start it up again.
             (Calling off a single day is Upcoming's bell, where a row is a day.) */
          const openBrk = myschedBreakOpenNow(dd);
          btns.push(h('button', { class: 'iconbtn small', type: 'button',
            title: openBrk ? 'Start it up again' : 'Pause it — no end date, until you turn it back on',
            onclick: async (e) => {
              e.stopPropagation();
              if (openBrk) {
                const today = localDateStr(new Date());
                // clear every open-ended pause; breaks with real dates stay put
                dd.breaks = (Array.isArray(dd.breaks) ? dd.breaks : []).filter(b => !(b && b.from && !b.to));
                // and any day called off while it was stopped, which pausing now
                // clears anyway — this catches cards paused before it did
                const stale = myschedSkips(dd).filter(x => x >= today).length;
                dd.skips = myschedSkips(dd).filter(x => x < today);
                try { await DB.saveItem(it); } catch (x) {}
                toast('Back on — next ' + (function () { const n = myschedNextOccur(dd, new Date()); return n ? fmtDate(localDateStr(n)) : 'time it comes round'; })()
                  + (stale ? ' · cleared ' + stale + ' day' + (stale === 1 ? '' : 's') + ' called off while it was paused' : ''));
              } else {
                const today = localDateStr(new Date());
                // the whole card is stopping, so days called off one at a time
                // no longer mean anything — drop them rather than leave them to
                // reappear under Cancelled the moment it starts up again
                const dropped = myschedSkips(dd).filter(x => x >= today).length;
                dd.skips = myschedSkips(dd).filter(x => x < today);
                dd.breaks = (Array.isArray(dd.breaks) ? dd.breaks : []).concat([{ from: today, to: '', why: 'Paused' }]);
                try { await DB.saveItem(it); } catch (x) {}
                toast('Paused — tap 🔔 here when you want it back'
                  + (dropped ? ' · cleared ' + dropped + ' day' + (dropped === 1 ? '' : 's') + ' you had called off' : ''));
              }
              render();
            } }, openBrk ? '🔔' : '🔕'));
        } else {
          const isOff = off(it);
          btns.push(h('button', { class: 'iconbtn small', type: 'button', title: isOff ? 'Put back on Upcoming' : 'Cancel this one (reminders off)', onclick: async (e) => {
            e.stopPropagation();
            it.data.done = !it.data.done;
            try { await DB.saveItem(it); } catch (x) {}
            toast(it.data.done ? 'Cancelled — moved to the Cancelled tab' : 'Back on Upcoming — reminders on');
            render();
          } }, isOff ? '🔔' : '🔕'));
        }
      }
      const action = btns.length ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, ...btns) : null;
      try { // one bad card must not blank the rest of the list
        const row = buildRow('mysched', it, { action, occOn });
        if (it.data && it.data.done) row.classList.add('cancelled-row');
        body.appendChild(row);
        if (tab === 'upcoming' && posP) enrichRowDistance(it, row, posP);
      } catch (err) { console.error('row render failed mysched', it.id, err); }
    }
  }
  render();
}

async function duplicateItem(cat, it) {
  const data = JSON.parse(JSON.stringify(it.data || {}));
  data.archived = false;
  data.eventDate = '';
  data.when = '';
  data.title = (data.title || 'Item') + ' (copy)';
  delete data.sharedWith;                       // the copy starts private
  delete data._notifiedFor; delete data._notifiedHalf; delete data._notifiedEnd;
  await DB.saveItem({ cat, data });
}

/* A copy of a card waiting in the "New …" editor. Nothing is saved (and no reminders are
   armed) until Save — a copied schedule nearly always needs a new date first. */
let _prefill = null;

/* open the editor on a fresh copy of a My Schedule card */
function duplicateMySched(it) {
  const d = JSON.parse(JSON.stringify(it.data || {}));
  // reminder bookkeeping belongs to the original — a copy carrying it would skip its own reminders
  ['_notifiedFor', '_notifiedHalf', '_notifiedEnd', '_notifiedEnd2', '_ackKey', '_acks', '_ackAt'].forEach(k => delete d[k]);
  d.done = false;       // reminders on, even if the original was silenced with 🔕
  d.archived = false;
  delete d.sharedWith;  // the copy starts private
  _prefill = { cat: 'mysched', data: d, from: d.title || 'Schedule' };
  navigate('#/edit/mysched');
}

function renderArchiveList(listEl, cat, items, isArchivedFn, opts = {}) {
  const upcoming = items.filter(it => !isArchivedFn(it));
  const archived = items.filter(isArchivedFn);
  let tab = 'upcoming';
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', { class: 'list' });
  const posP = opts.distance ? currentPosition() : null;  // ask location once
  const upLabel = opts.upcomingLabel || 'Upcoming';
  const arLabel = opts.archiveLabel || 'Archive';
  function render() {
    tabsEl.innerHTML = '';
    [['upcoming', upLabel + ' (' + upcoming.length + ')'], ['archive', arLabel + ' (' + archived.length + ')']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; render(); } }, label)));
    body.innerHTML = '';
    const list = tab === 'upcoming' ? upcoming : archived;
    if (!list.length) { body.appendChild(emptyState(cat, tab === 'upcoming' ? ('Nothing in ' + upLabel.toLowerCase() + '.') : ('Nothing in ' + arLabel.toLowerCase() + ' yet.'))); return; }
    for (const it of list) {
      const btns = [];
      if (tab === 'upcoming' && opts.reminderOff) {
        const done = it.data && it.data.done;
        btns.push(h('button', { class: 'iconbtn small', type: 'button', title: done ? 'Turn reminders on' : 'Turn reminders off', onclick: async (e) => {
          e.stopPropagation();
          it.data.done = !it.data.done;
          try { await DB.saveItem(it); } catch (x) {}
          toast(it.data.done ? 'Reminders turned off' : 'Reminders back on');
          render();
        } }, done ? '🔔' : '🔕'));
      }
      const canDup = opts.duplicateAll || (tab === 'archive' && opts.duplicate);
      if (canDup) btns.push(h('button', { class: 'btn small secondary', type: 'button', onclick: async (e) => { e.stopPropagation(); await duplicateItem(cat, it); toast('Duplicated to Upcoming'); navigate('#/cat/' + cat); } }, 'Duplicate'));
      const action = btns.length ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, ...btns) : null;
      try { // one bad card must not blank the rest of the list
        const row = buildRow(cat, it, { action });
        if (it.data && it.data.done) row.classList.add('cancelled-row');
        body.appendChild(row);
        if (posP) enrichRowDistance(it, row, posP);
      } catch (err) { console.error('row render failed', cat, it.id, err); }
    }
  }
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);
  render();
}

/* One-time recovery for workouts ticked under an older version (before set-level tracking, ≤ v144):
   those only wrote to Progress when the WHOLE day was finished, so a partial session left tick marks
   (setsDone) but no dated record. Turn any such leftover ticks into a completion for that day's most
   recent occurrence, so nothing already done is lost. Runs once per day (stamped via setsFor). */
async function recoverLegacyWorkoutTicks(items) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const it of items) {
    const d = it.data || {};
    if (d.setsFor) continue; // already on set-level tracking — nothing legacy to recover
    const exs = (d.exercises || []).filter(e => e.name && e.name.trim());
    exs.forEach(normalizeWorkoutExercise);
    const setCount = ex => Math.max(1, parseInt(ex.sets, 10) || 0);
    const ticked = ex => { const c = setCount(ex); let n = 0; for (let i = 0; i < c; i++) if (Array.isArray(ex.setsDone) && ex.setsDone[i]) n++; return n; };
    if (!exs.some(e => ticked(e) > 0)) continue;
    const w = Number(d.weekday);
    const dt = new Date(today); dt.setDate(today.getDate() - (((today.getDay() - w) + 7) % 7)); // most recent occurrence ≤ today
    const ds = localDateStr(dt);
    d.completions = Array.isArray(d.completions) ? d.completions : [];
    d.completions = d.completions.filter(c => !(c && typeof c === 'object' && !Array.isArray(c.ex) && c.n && c.d === ds));
    exs.forEach(e => { const t = ticked(e); if (t > 0) d.completions.push({ d: ds, n: e.name, s: t, u: e.unit === 'secs' ? 'secs' : 'reps', r: (e.reps != null ? String(e.reps) : ''), c: exerciseCategory(e), m: exerciseMuscles(e), w: e.weight || '' }); });
    d.setsFor = ds; // stamp so this runs once; the ticks now belong to that occurrence
    try { await DB.saveItem(it); } catch (e) {}
  }
}

/* One-time: adopt every distinct exercise already used on a workout day into the Setup library,
   preserving any inline category/muscles/video, so existing plans keep working and the Schedule
   dropdown isn't empty. Only adds names not already in the library. */
async function seedExLibraryFromWorkouts(workoutItems) {
  const have = new Set(EX_LIBRARY.map(x => ((x.data && x.data.name) || '').trim().toLowerCase()).filter(Boolean));
  const seen = new Set(), toAdd = [];
  (workoutItems || []).forEach(it => (it.data.exercises || []).forEach(e => {
    const nm = (e.name || '').trim(); if (!nm) return;
    const key = nm.toLowerCase();
    if (have.has(key) || seen.has(key)) return;
    seen.add(key);
    toAdd.push({ name: nm, category: e.category || '', muscles: e.muscles || '', video: e.video || '' });
  }));
  if (!toAdd.length) return;
  for (const d of toAdd) { try { await DB.saveItem({ cat: 'exercise', data: d }); } catch (e) {} }
  await loadExLibrary();
}

/* Workout Schedule — 4 tabs: Upcoming (do & tick), Schedule (build workout days from library
   exercises), Setup (the exercise library), Progress (report). */
async function renderWorkoutScreen(listEl, items, fab, sub) {
  await recoverLegacyWorkoutTicks(items); // rescue partial sessions ticked under an older version
  await loadExLibrary();
  await seedExLibraryFromWorkouts(items); // one-time: adopt exercises from existing workout days into the library
  let tab = (sub === 'schedule' || sub === 'setup' || sub === 'progress') ? sub : 'upcoming';
  let progYear = null; // selected year in the Progress report (null = latest)
  let workoutGoal = 3; try { workoutGoal = parseInt((await DB.getSettings()).workoutWeeklyGoal, 10) || 3; } catch (e) {}
  const setGoal = async (g) => { workoutGoal = Math.max(1, g); try { const s = await DB.getSettings(); await DB.saveSettings(Object.assign({}, s, { workoutWeeklyGoal: workoutGoal })); } catch (e) {} draw(); };
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', { class: 'list' });
  listEl.innerHTML = '';
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);
  const refresh = async () => { try { items = await DB.listItems('workout'); } catch (e) {} await loadExLibrary(); draw(); };
  const wkOrder = w => ((Number(w) + 6) % 7); // Monday-first
  const dayLabel = (d, n) => 'Day ' + n + ' · ' + (DOW[Number(d.weekday)] || '');
  function renderExerciseLibrary(container) {
    container.appendChild(h('div', { class: 'hint', style: { margin: '0 2px 12px' } },
      'Your exercise library. Add each exercise once — name, category, muscles, video. Then pick them when building workout days in the Schedule tab.'));
    const lib = EX_LIBRARY.slice().sort((a, b) => ((a.data.name || '').localeCompare(b.data.name || '')));
    if (!lib.length) { container.appendChild(emptyState('exercise', 'No exercises yet. Tap + to add your first one.')); return; }
    lib.forEach(it => {
      const d = it.data || {};
      container.appendChild(h('div', { class: 'row', onclick: () => navigate('#/edit/exercise/' + it.id) },
        h('div', { class: 'main' },
          h('div', { class: 'title' }, d.name || 'Exercise'),
          h('div', { class: 'meta' }, [exerciseCategory(d), exerciseMuscles(d)].filter(Boolean).join(' · ') + (exerciseVideo(d) ? ' · ▶' : ''))),
        h('div', { class: 'chev' }, '›')));
    });
  }
  // a completion can be a plain date string (old) or { d, ex:[...] } (new) — normalise the date out
  const compDate = c => (typeof c === 'string' ? c : (c && c.d)) || '';
  const doneOn = (it, ds) => (it.data.completions || []).some(c => compDate(c) === ds);
  const dateHeading = (dt, off) => off === 0 ? 'Today · ' + DOW[dt.getDay()]
    : off === 1 ? 'Tomorrow · ' + DOW[dt.getDay()]
    : DOW[dt.getDay()] + ' · ' + fmtDate(localDateStr(dt));

  function scheduleCard(it, n) {
    const d = it.data || {};
    const exCount = (d.exercises || []).filter(e => e.name && e.name.trim()).length;
    return h('div', { class: 'row', onclick: () => navigate('#/edit/workout/' + it.id) },
      h('div', { class: 'main' },
        h('div', { class: 'title' }, dayLabel(d, n)),
        h('div', { class: 'meta' }, exCount + (exCount === 1 ? ' exercise' : ' exercises'))),
      h('div', { class: 'chev' }, '›'));
  }

  function upcomingCard(it, dayNo, occ) {
    const d = it.data || {};
    const isToday = occ.off === 0;
    const exs = (d.exercises || []).filter(e => e.name && e.name.trim());
    exs.forEach(normalizeWorkoutExercise);
    const setCount = ex => Math.max(1, parseInt(ex.sets, 10) || 0);
    // The tick display DERIVES from the durable completions log for THIS date — so anything you
    // logged stays ticked when you leave and reopen (even hours later, even in a new session), and a
    // fresh occurrence (a new date with no records) starts empty. setsDone is just a view of the log.
    exs.forEach(e => {
      const cnt = setCount(e);
      let done = 0;
      if (isToday) {
        const rec = (d.completions || []).find(c => c && typeof c === 'object' && !Array.isArray(c.ex) && c.n && compDate(c) === occ.ds && String(c.n).trim().toLowerCase() === String(e.name || '').trim().toLowerCase());
        done = rec ? Math.min(cnt, Math.max(0, Number(rec.s) || 0)) : 0;
      }
      e.setsDone = [];
      for (let i = 0; i < done; i++) e.setsDone[i] = true;
    });
    if (isToday) d.setsFor = occ.ds;
    const setsTicked = ex => { const c = setCount(ex); let n = 0; for (let i = 0; i < c; i++) if (ex.setsDone[i]) n++; return n; };
    const doneSetsN = () => exs.reduce((a, e) => a + setsTicked(e), 0);
    const totalSetsN = exs.reduce((a, e) => a + setCount(e), 0);
    // Set-level tracking: log each exercise with the number of sets you've actually ticked (≥1),
    // even a partial one (e.g. 1 of 3 sets → "1 set"). Un-ticking updates it; nothing waits for a full day.
    const syncToday = async () => {
      d.completions = Array.isArray(d.completions) ? d.completions : [];
      // rebuild today's log from scratch: drop EVERY record dated today (any old format), then re-add
      // only the exercises with sets still ticked — so unticking always removes it from the count.
      d.completions = d.completions.filter(c => compDate(c) !== occ.ds);
      exs.forEach(e => { const t = setsTicked(e); if (t > 0) d.completions.push({ d: occ.ds, n: e.name, s: t, u: e.unit === 'secs' ? 'secs' : 'reps', r: (e.reps != null ? String(e.reps) : ''), c: exerciseCategory(e), m: exerciseMuscles(e), w: e.weight || '' }); });
      // never swallow a failed save — the tick would look done but be gone on the next open
      try { await DB.saveItem(it); } catch (e) { console.error('workout save failed', e); toast('⚠ Not saved — check your connection and tap again'); }
    };
    const card = h('div', { class: 'detail-card' + (isToday ? '' : ' muted'), style: isToday ? null : { opacity: '.82' } },
      h('div', { class: 'section-title', style: { marginTop: '0' } }, dateHeading(occ.date, occ.off)));
    const dayLine = h('div', { style: { fontWeight: '700', marginBottom: '8px' } },
      dayLabel(d, dayNo) + (isToday && exs.length ? '  (' + doneSetsN() + '/' + totalSetsN + ' sets)' : ''));
    card.appendChild(dayLine);
    if (!exs.length) { card.appendChild(h('div', { class: 'hint' }, 'No exercises yet.')); return card; }
    const videoLink = ex => { const v = exerciseVideo(ex); return v
      ? h('a', { href: v, target: '_blank', rel: 'noopener', onclick: e => e.stopPropagation(),
          style: { display: 'inline-block', marginTop: '3px', color: 'var(--accent)', fontWeight: '700', fontSize: '12px', textDecoration: 'none' } }, '▶ Watch')
      : null; };
    const maxSets = Math.max(1, ...exs.map(setCount));
    const border = '1px solid var(--line)';
    const th = (txt, left) => h('th', { style: { padding: '6px 8px', borderBottom: border, color: 'var(--muted)', fontSize: '11px', fontWeight: '700', textAlign: left ? 'left' : 'center', whiteSpace: 'nowrap' } }, txt);
    const head = h('tr', null, th('Exercise', true));
    for (let i = 1; i <= maxSets; i++) head.appendChild(th('Set ' + i));
    const tbody = h('tbody');
    exs.forEach(ex => {
      const c = setCount(ex);
      const unit = ex.unit === 'secs' ? 'secs' : 'reps';
      const val = (ex.reps != null && ex.reps !== '') ? String(ex.reps) : '–';
      const meta = [exerciseCategory(ex), exerciseMuscles(ex), unit, (ex.weight && String(ex.weight).trim()) ? '⚖ ' + ex.weight : ''].filter(Boolean).join(' · ');
      const nameTd = h('td', { style: { padding: '8px', borderBottom: border, textAlign: 'left', minWidth: '110px' } },
        h('div', { style: { fontWeight: '600' } }, ex.name),
        h('div', { style: { fontSize: '11px', color: 'var(--muted)', lineHeight: '1.35' } }, meta),
        videoLink(ex));
      const tr = h('tr', null, nameTd);
      for (let i = 0; i < maxSets; i++) {
        if (i >= c) { tr.appendChild(h('td', { style: { borderBottom: border, textAlign: 'center', color: 'var(--muted)', opacity: '.4' } }, '·')); continue; }
        const cellStyle = () => {
          const on = isToday && ex.setsDone[i];
          return { padding: '8px 6px', borderBottom: border, textAlign: 'center', minWidth: '46px', fontWeight: on ? '800' : '600',
            background: on ? 'var(--green)' : 'transparent', color: on ? '#fff' : 'var(--text)', cursor: isToday ? 'pointer' : 'default', userSelect: 'none' };
        };
        const cell = h('td', { style: cellStyle() }, (isToday && ex.setsDone[i] ? '✓ ' : '') + val);
        if (isToday) cell.onclick = async () => {
          const before = !!ex.setsDone[i];
          // rebuild as a dense boolean array — ticking Set 3 before Set 1 must not leave holes
          // (Firestore rejects sparse arrays, which would kill the save)
          const next = [];
          for (let k = 0; k < c; k++) next[k] = (k === i) ? !before : !!ex.setsDone[k];
          ex.setsDone = next;
          Object.assign(cell.style, cellStyle()); cell.textContent = (ex.setsDone[i] ? '✓ ' : '') + val;
          dayLine.textContent = dayLabel(d, dayNo) + '  (' + doneSetsN() + '/' + totalSetsN + ' sets)';
          if (!before && ex.setsDone[i]) toast('Set logged 💪'); // that set now counts in Progress
          await syncToday();
        };
        tr.appendChild(cell);
      }
      tbody.appendChild(tr);
    });
    card.appendChild(h('div', { style: { overflowX: 'auto', margin: '2px -4px 0' } },
      h('table', { style: { borderCollapse: 'collapse', width: '100%', fontSize: '13px' } }, h('thead', null, head), tbody)));
    if (isToday) card.appendChild(h('div', { style: { fontSize: '11.5px', color: 'var(--muted)', marginTop: '8px' } },
      'Tap each set as you finish it. Whatever you tick today is saved to Progress; this card clears tomorrow.'));
    return card;
  }

  function progressList(list, dayNumOf, selYear, onYear, weeklyGoal, onGoal) {
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const setCountOf = ex => Math.max(1, parseInt(ex.sets, 10) || 0);
    // Build one session per (workout day, date), collecting the exercises logged for it. A completion
    // record is either a plain date string (legacy), a { d, ex:[…] } day snapshot, or a single
    // per-exercise { d, n, s, u, r } (item-level). Multiple per-exercise records on the same day merge.
    const sessMap = {};
    list.forEach(it => {
      const dayLbl = dayLabel(it.data, dayNumOf[it.id]);
      (it.data.completions || []).forEach(c => {
        const date = compDate(c);
        if (!date) return;
        const key = it.id + '|' + date;
        const sess = sessMap[key] || (sessMap[key] = { date, day: dayLbl, exs: [] });
        if (typeof c === 'string') { // legacy date-only → the day's current exercises
          (it.data.exercises || []).filter(e => e.name && e.name.trim()).map(normalizeWorkoutExercise)
            .forEach(e => sess.exs.push({ name: e.name, sets: setCountOf(e), unit: e.unit, reps: e.reps, category: exerciseCategory(e), muscles: exerciseMuscles(e) }));
        } else if (Array.isArray(c.ex)) { // day snapshot
          c.ex.forEach(e => sess.exs.push({ name: e.n, sets: Number(e.s) || 0, unit: e.u === 'secs' ? 'secs' : 'reps', reps: e.r, category: e.c || lookupExercise(e.n).category || 'Other', muscles: e.m || lookupExercise(e.n).muscles || '' }));
        } else if (c.n) { // single completed exercise
          sess.exs.push({ name: c.n, sets: Number(c.s) || 0, unit: c.u === 'secs' ? 'secs' : 'reps', reps: c.r, category: c.c || lookupExercise(c.n).category || 'Other', muscles: c.m || lookupExercise(c.n).muscles || '', weight: c.w || '' });
        }
      });
    });
    const vol = e => (e.sets || 0) * (parseInt(e.reps, 10) || 0);
    const sessions = Object.values(sessMap).filter(s => s.exs.length).map(s => Object.assign(s, {
      totalSets: s.exs.reduce((a, e) => a + (e.sets || 0), 0),
      totalReps: s.exs.reduce((a, e) => a + (e.unit === 'secs' ? 0 : vol(e)), 0),
      totalSecs: s.exs.reduce((a, e) => a + (e.unit === 'secs' ? vol(e) : 0), 0)
    }));
    if (!sessions.length) return emptyState('workout', 'No workouts logged yet. Tick your exercises in the Upcoming tab and they show up here.');
    sessions.sort((a, b) => b.date.localeCompare(a.date));

    /* ---- report building blocks (category palette is CVD-validated for the dark surface) ---- */
    const CAT_COLOR = { Strength: '#6366f1', Cardio: '#f43f5e', Core: '#059669', Mobility: '#d97706', Other: '#0891b2' };
    const catColor = c => CAT_COLOR[c] || '#0891b2';
    const statTile = (value, label) => h('div', { style: { flex: '1', minWidth: '64px', background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: '12px', padding: '12px 6px', textAlign: 'center' } },
      h('div', { style: { fontSize: '21px', fontWeight: '800', lineHeight: '1.1' } }, String(value)),
      h('div', { style: { fontSize: '10px', color: 'var(--muted)', marginTop: '3px', textTransform: 'uppercase', letterSpacing: '.6px' } }, label));
    const dot = color => h('span', { style: { width: '9px', height: '9px', borderRadius: '3px', background: color, display: 'inline-block', flex: 'none' } });
    const bar = (label, value, max, color, suffix) => h('div', { style: { margin: '0 0 9px' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', marginBottom: '4px', gap: '8px' } },
        h('span', { style: { fontWeight: '600', display: 'flex', alignItems: 'center', gap: '6px' } }, color ? dot(color) : null, label),
        h('span', { style: { color: 'var(--muted)', whiteSpace: 'nowrap' } }, value + (suffix || ''))),
      h('div', { style: { height: '8px', background: 'var(--card-2)', borderRadius: '999px', overflow: 'hidden' } },
        h('div', { style: { height: '100%', width: Math.max(max > 0 ? value / max * 100 : 0, 2) + '%', background: color || 'var(--accent)', borderRadius: '999px' } })));
    const stackBar = (byCat, total) => {
      const row = h('div', { style: { display: 'flex', height: '11px', borderRadius: '999px', overflow: 'hidden', gap: '2px' } });
      Object.keys(byCat).sort((a, b) => byCat[b] - byCat[a]).forEach(cat => { const w = total > 0 ? byCat[cat] / total * 100 : 0; if (w > 0) row.appendChild(h('div', { style: { width: w + '%', minWidth: '4px', background: catColor(cat) }, title: cat + ' ' + byCat[cat] })); });
      return row;
    };
    const aggByCat = arr => { const o = {}; arr.forEach(s => s.exs.forEach(e => { const k = e.category || 'Other'; o[k] = (o[k] || 0) + (e.sets || 0); })); return o; };
    const aggByMuscle = arr => { const o = {}; arr.forEach(s => s.exs.forEach(e => (e.muscles || '').split(',').map(canonMuscle).filter(Boolean).forEach(m => { o[m] = (o[m] || 0) + (e.sets || 0); }))); return o; };
    const sumSets = arr => arr.reduce((a, s) => a + s.totalSets, 0);
    const sumReps = arr => arr.reduce((a, s) => a + s.totalReps, 0);

    /* ---- year scope ---- */
    const years = [...new Set(sessions.map(s => s.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a));
    const year = (selYear && years.includes(selYear)) ? selYear : years[0];
    const ySess = sessions.filter(s => s.date.slice(0, 4) === year);
    const wrap = h('div', null);

    if (years.length > 1) {
      const pills = h('div', { style: { display: 'flex', gap: '6px', margin: '0 0 12px', flexWrap: 'wrap' } });
      years.forEach(y => pills.appendChild(h('button', { class: 'btn small ' + (y === year ? '' : 'secondary'), type: 'button', onclick: () => onYear && onYear(y) }, y)));
      wrap.appendChild(pills);
    }

    /* ---- year summary ---- */
    const yCat = aggByCat(ySess), yMus = aggByMuscle(ySess);
    const summary = h('div', { class: 'detail-card' },
      h('div', { style: { fontSize: '18px', fontWeight: '800' } }, year + ' — Workout report'),
      h('div', { style: { fontSize: '12.5px', color: 'var(--muted)', margin: '2px 0 14px' } }, 'Everything you\'ve completed this year'),
      h('div', { style: { display: 'flex', gap: '7px', marginBottom: '16px' } },
        statTile(ySess.length, 'Workouts'), statTile(sumSets(ySess), 'Sets'), statTile(sumReps(ySess), 'Reps'), statTile(new Set(ySess.map(s => s.date)).size, 'Days')));
    summary.appendChild(h('div', { class: 'section-title', style: { margin: '0 0 8px' } }, 'By category'));
    const catMax = Math.max(1, ...Object.values(yCat));
    Object.keys(yCat).sort((a, b) => yCat[b] - yCat[a]).forEach(cat => summary.appendChild(bar(cat, yCat[cat], catMax, catColor(cat), ' sets')));
    const yTopMus = Object.keys(yMus).sort((a, b) => yMus[b] - yMus[a]).slice(0, 8);
    if (yTopMus.length) {
      summary.appendChild(h('div', { class: 'section-title', style: { margin: '16px 0 8px' } }, 'Primary muscles worked'));
      const mMax = Math.max(1, ...yTopMus.map(m => yMus[m]));
      yTopMus.forEach(m => summary.appendChild(bar(m, yMus[m], mMax, null, ' sets')));
    }
    wrap.appendChild(summary);

    /* =================== INSIGHTS =================== */
    const localDS = d => localDateStr(d);
    const weekIdx = ds => { const d = new Date(ds + 'T00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return Math.round(d.getTime() / 604800000); };
    const insight = h('div', { class: 'detail-card' }, h('div', { class: 'section-title', style: { marginTop: '0' } }, 'Highlights'));
    const tileRow = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } });

    // Workout streak (consecutive weeks with ≥1 workout, across all data)
    const activeWeeks = [...new Set(sessions.map(s => weekIdx(s.date)))].sort((a, b) => a - b);
    let best = 0, run = 0, prev = null;
    activeWeeks.forEach(w => { run = (prev !== null && w === prev + 1) ? run + 1 : 1; best = Math.max(best, run); prev = w; });
    let trail = 0; for (let i = activeWeeks.length - 1; i >= 0; i--) { if (i === activeWeeks.length - 1 || activeWeeks[i] === activeWeeks[i + 1] - 1) trail++; else break; }
    const thisWeek = weekIdx(localDS(new Date()));
    const curStreak = (activeWeeks.length && activeWeeks[activeWeeks.length - 1] >= thisWeek - 1) ? trail : 0;
    const miniTile = (big, label, sub) => h('div', { style: { background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: '12px', padding: '11px 12px' } },
      h('div', { style: { fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.5px', marginBottom: '4px' } }, label),
      h('div', { style: { fontSize: '18px', fontWeight: '800', lineHeight: '1.15' } }, big),
      sub ? h('div', { style: { fontSize: '11.5px', color: 'var(--muted)', marginTop: '2px' } }, sub) : null);
    tileRow.appendChild(miniTile('🔥 ' + curStreak + (curStreak === 1 ? ' week' : ' weeks'), 'Workout streak', 'Best: ' + best + (best === 1 ? ' week' : ' weeks')));

    // Most performed exercise (this year, by number of sessions it appears in)
    const perf = {};
    ySess.forEach(s => new Set(s.exs.map(e => e.name).filter(Boolean)).forEach(n => { perf[n] = (perf[n] || 0) + 1; }));
    const topPerf = Object.keys(perf).sort((a, b) => perf[b] - perf[a])[0];
    tileRow.appendChild(miniTile(topPerf || '—', 'Most performed', topPerf ? perf[topPerf] + ' session' + (perf[topPerf] === 1 ? '' : 's') : 'No data yet'));

    // Strength vs Cardio ratio (this year, by sets)
    const strSets = yCat.Strength || 0, carSets = yCat.Cardio || 0, scTot = strSets + carSets;
    const scStr = scTot ? Math.round(strSets / scTot * 100) : 0;
    tileRow.appendChild(miniTile(scTot ? (scStr + '% / ' + (100 - scStr) + '%') : '—', 'Strength vs Cardio', scTot ? (strSets + ' vs ' + carSets + ' sets') : 'No data yet'));

    // Weekly goal (this week's active days vs goal; editable)
    const goal = Math.max(1, weeklyGoal || 3);
    const thisWeekDays = new Set(sessions.filter(s => weekIdx(s.date) === thisWeek).map(s => s.date)).size;
    const goalTile = h('div', { style: { background: 'var(--bg-2)', border: '1px solid var(--line)', borderRadius: '12px', padding: '11px 12px' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        h('div', { style: { fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', letterSpacing: '.5px' } }, 'Weekly goal'),
        h('div', { style: { display: 'flex', gap: '4px' } },
          h('button', { class: 'iconbtn small', type: 'button', title: 'Lower goal', onclick: () => onGoal && onGoal(goal - 1) }, '−'),
          h('button', { class: 'iconbtn small', type: 'button', title: 'Raise goal', onclick: () => onGoal && onGoal(goal + 1) }, '+'))),
      h('div', { style: { fontSize: '18px', fontWeight: '800', margin: '3px 0 5px' } }, thisWeekDays + ' / ' + goal + (thisWeekDays >= goal ? ' ✅' : '')),
      h('div', { style: { height: '7px', background: 'var(--card-2)', borderRadius: '999px', overflow: 'hidden' } },
        h('div', { style: { height: '100%', width: Math.min(100, thisWeekDays / goal * 100) + '%', background: thisWeekDays >= goal ? 'var(--green)' : 'var(--accent)', borderRadius: '999px' } })));
    tileRow.appendChild(goalTile);
    insight.appendChild(tileRow);
    wrap.appendChild(insight);

    /* =================== WORKOUT CALENDAR (heatmap) =================== */
    const perDay = {};
    ySess.forEach(s => { perDay[s.date] = (perDay[s.date] || 0) + s.totalSets; });
    const dayMax = Math.max(1, ...Object.values(perDay));
    const level = n => !n ? 0 : n <= dayMax * 0.25 ? 1 : n <= dayMax * 0.5 ? 2 : n <= dayMax * 0.75 ? 3 : 4;
    const LVL = ['var(--card-2)', 'rgba(109,99,255,.30)', 'rgba(109,99,255,.55)', 'rgba(109,99,255,.80)', 'rgba(109,99,255,1)'];
    const heat = h('div', { class: 'detail-card' }, h('div', { class: 'section-title', style: { marginTop: '0' } }, 'Workout calendar'));
    const start = new Date(year + '-01-01T00:00'); start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // back to Monday
    const end = new Date(year + '-12-31T00:00');
    const cols = h('div', { style: { display: 'flex', gap: '3px' } });
    const monthLabels = h('div', { style: { display: 'flex', gap: '3px', marginBottom: '3px', paddingLeft: '2px' } });
    let cur = new Date(start), lastMonth = -1;
    while (cur <= end) {
      const col = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } });
      const weekStartMonth = cur.getMonth();
      for (let dowr = 0; dowr < 7; dowr++) {
        const ds = localDS(cur);
        const inYear = cur.getFullYear() === Number(year);
        const n = inYear ? (perDay[ds] || 0) : 0;
        col.appendChild(h('div', { title: inYear ? (fmtDate(ds) + ' · ' + n + ' sets') : '', style: { width: '11px', height: '11px', borderRadius: '3px', background: inYear ? LVL[level(n)] : 'transparent' } }));
        cur.setDate(cur.getDate() + 1);
      }
      monthLabels.appendChild(h('div', { style: { width: '11px', fontSize: '9px', color: 'var(--muted)', overflow: 'visible', whiteSpace: 'nowrap' } }, weekStartMonth !== lastMonth ? MONTHS[weekStartMonth].slice(0, 3) : ''));
      lastMonth = weekStartMonth;
      cols.appendChild(col);
    }
    heat.appendChild(h('div', { style: { overflowX: 'auto', paddingBottom: '4px' } }, h('div', null, monthLabels, cols)));
    const legend = h('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', marginTop: '8px', fontSize: '11px', color: 'var(--muted)' } }, 'Less');
    LVL.forEach(c => legend.appendChild(h('div', { style: { width: '11px', height: '11px', borderRadius: '3px', background: c } })));
    legend.appendChild(h('span', null, 'More'));
    heat.appendChild(legend);
    wrap.appendChild(heat);

    /* =================== CATEGORY TREND + MUSCLE BALANCE + EXERCISE DISTRIBUTION =================== */
    const trendCard = h('div', { class: 'detail-card' });
    // Category trend — a mini stacked bar per month, oldest → newest
    const mAsc = {};
    ySess.forEach(s => { const k = s.date.slice(0, 7); (mAsc[k] = mAsc[k] || []).push(s); });
    const trendKeys = Object.keys(mAsc).sort();
    if (trendKeys.length) {
      trendCard.appendChild(h('div', { class: 'section-title', style: { marginTop: '0' } }, 'Category trend'));
      const trendRow = h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end', overflowX: 'auto', paddingBottom: '2px' } });
      trendKeys.forEach(k => {
        const mc = aggByCat(mAsc[k]); const tot = Object.values(mc).reduce((a, b) => a + b, 0);
        const colBar = h('div', { style: { display: 'flex', flexDirection: 'column-reverse', height: '64px', width: '22px', borderRadius: '5px', overflow: 'hidden', gap: '2px', background: 'var(--card-2)' } });
        Object.keys(mc).sort((a, b) => mc[a] - mc[b]).forEach(cat => colBar.appendChild(h('div', { style: { height: (tot ? mc[cat] / tot * 100 : 0) + '%', background: catColor(cat) }, title: cat + ' ' + mc[cat] })));
        trendRow.appendChild(h('div', { style: { textAlign: 'center', flex: 'none' } }, colBar,
          h('div', { style: { fontSize: '10px', color: 'var(--muted)', marginTop: '4px' } }, MONTHS[parseInt(k.split('-')[1], 10) - 1].slice(0, 3))));
      });
      trendCard.appendChild(trendRow);
    }
    // Muscle balance — sets grouped into body regions
    const REGION = { Chest: 'Upper', Back: 'Upper', Shoulders: 'Upper', Biceps: 'Upper', Triceps: 'Upper', Quads: 'Lower', Glutes: 'Lower', Hamstrings: 'Lower', Calves: 'Lower', Legs: 'Lower', Abs: 'Core', Obliques: 'Core', Core: 'Core', 'Hip flexors': 'Core', 'Lower abs': 'Core' };
    const byRegion = { Upper: 0, Lower: 0, Core: 0 };
    ySess.forEach(s => s.exs.forEach(e => (e.muscles || '').split(',').map(canonMuscle).filter(Boolean).forEach(m => { const r = REGION[m]; if (r) byRegion[r] += (e.sets || 0); })));
    const regTot = byRegion.Upper + byRegion.Lower + byRegion.Core;
    if (regTot) {
      trendCard.appendChild(h('div', { class: 'section-title', style: { margin: '16px 0 8px' } }, 'Muscle balance'));
      const REGCOL = { Upper: '#6366f1', Lower: '#059669', Core: '#d97706' };
      const regMax = Math.max(byRegion.Upper, byRegion.Lower, byRegion.Core);
      ['Upper', 'Lower', 'Core'].forEach(r => trendCard.appendChild(bar(r + ' body', byRegion[r], regMax, REGCOL[r], ' sets (' + Math.round(byRegion[r] / regTot * 100) + '%)')));
      const shares = ['Upper', 'Lower', 'Core'].map(r => byRegion[r] / regTot);
      const spread = Math.max(...shares) - Math.min(...shares);
      trendCard.appendChild(h('div', { style: { fontSize: '12px', color: 'var(--muted)', marginTop: '4px' } },
        spread <= 0.2 ? '✅ Nicely balanced across the body.' : ('⚠ Leaning ' + ['Upper', 'Lower', 'Core'][shares.indexOf(Math.max(...shares))].toLowerCase() + '-heavy — mix in the others.')));
    }
    if (trendCard.childNodes.length) wrap.appendChild(trendCard);

    // Exercise distribution — top exercises by total sets (this year)
    const byEx2 = {};
    ySess.forEach(s => s.exs.forEach(e => { if (e.name) byEx2[e.name] = (byEx2[e.name] || 0) + (e.sets || 0); }));
    const topExs = Object.keys(byEx2).sort((a, b) => byEx2[b] - byEx2[a]).slice(0, 8);
    if (topExs.length) {
      const distCard = h('div', { class: 'detail-card' }, h('div', { class: 'section-title', style: { marginTop: '0' } }, 'Exercise distribution'));
      const exMax = Math.max(1, ...topExs.map(n => byEx2[n]));
      topExs.forEach(n => distCard.appendChild(bar(n, byEx2[n], exMax, 'var(--accent-2)', ' sets')));
      wrap.appendChild(distCard);
    }

    /* ---- month by month ---- */
    const months = {};
    ySess.forEach(s => { const k = s.date.slice(0, 7); (months[k] = months[k] || []).push(s); });
    wrap.appendChild(h('div', { class: 'section-title', style: { margin: '20px 2px 8px' } }, 'Month by month'));
    Object.keys(months).sort((a, b) => b.localeCompare(a)).forEach(k => {
      const ss = months[k];
      const mCat = aggByCat(ss), mMus = aggByMuscle(ss), mSets = sumSets(ss), mReps = sumReps(ss);
      const card = h('div', { class: 'detail-card' });
      card.appendChild(h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', marginBottom: '9px' } },
        h('div', { style: { fontWeight: '800', fontSize: '15px' } }, MONTHS[parseInt(k.split('-')[1], 10) - 1]),
        h('div', { style: { fontSize: '11.5px', color: 'var(--muted)', textAlign: 'right' } }, ss.length + ' workout' + (ss.length === 1 ? '' : 's') + ' · ' + mSets + ' sets · ' + mReps + ' reps')));
      card.appendChild(stackBar(mCat, mSets));
      const legend = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px', margin: '9px 0 0', fontSize: '11.5px', color: 'var(--muted)' } });
      Object.keys(mCat).sort((a, b) => mCat[b] - mCat[a]).forEach(cat => legend.appendChild(
        h('span', { style: { display: 'flex', alignItems: 'center', gap: '5px' } }, dot(catColor(cat)), cat + ' ' + mCat[cat])));
      card.appendChild(legend);
      const tm = Object.keys(mMus).sort((a, b) => mMus[b] - mMus[a]).slice(0, 6);
      if (tm.length) card.appendChild(h('div', { style: { fontSize: '12px', color: 'var(--muted)', marginTop: '9px', lineHeight: '1.5' } },
        h('span', { style: { fontWeight: '700' } }, 'Muscles: '), tm.map(m => m + ' ' + mMus[m]).join(' · ')));
      const det = h('details', { style: { marginTop: '10px' } },
        h('summary', { style: { cursor: 'pointer', fontSize: '12.5px', color: 'var(--accent)', fontWeight: '600' } }, 'View sessions'));
      ss.forEach(s => {
        const exText = s.exs.map(e => e.name + (e.sets ? ' (' + e.sets + '×' + (e.reps || '?') + (e.unit === 'secs' ? 's' : '') + (e.weight ? ' @ ' + e.weight : '') + ')' : '')).join(', ');
        det.appendChild(h('div', { style: { margin: '8px 0 0' } },
          h('div', { style: { fontWeight: '600', fontSize: '12.5px' } }, fmtDate(s.date) + ' · ' + s.day + ' · ' + s.totalSets + ' sets' + (s.totalReps ? ' · ' + s.totalReps + ' reps' : '') + (s.totalSecs ? ' · ' + s.totalSecs + 's' : '')),
          h('div', { style: { color: 'var(--muted)', fontSize: '12px', lineHeight: '1.5' } }, exText || '—')));
      });
      card.appendChild(det);
      wrap.appendChild(card);
    });
    return wrap;
  }

  function draw() {
    tabsEl.innerHTML = '';
    [['upcoming', 'Upcoming'], ['schedule', 'Schedule'], ['setup', 'Setup'], ['progress', 'Progress']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => {
        tab = k;
        try { history.replaceState(null, '', k === 'upcoming' ? '#/cat/workout' : '#/cat/workout/' + k); } catch (e) {}
        draw();
      } }, label)));
    // FAB: Schedule adds a workout day, Setup adds a library exercise, others none
    if (fab) {
      if (tab === 'schedule') { fab.style.display = ''; fab.onclick = () => navigate('#/edit/workout'); }
      else if (tab === 'setup') { fab.style.display = ''; fab.onclick = () => navigate('#/edit/exercise'); }
      else fab.style.display = 'none';
    }
    body.innerHTML = '';
    const list = items.slice().sort((a, b) => wkOrder(a.data.weekday) - wkOrder(b.data.weekday));
    if (tab === 'progress') { body.appendChild(progressList(list, Object.fromEntries(list.map((it, i) => [it.id, i + 1])), progYear, y => { progYear = y; draw(); }, workoutGoal, setGoal)); return; }
    if (tab === 'setup') { renderExerciseLibrary(body); return; }
    if (tab === 'schedule') {
      if (!list.length) { body.appendChild(emptyState('workout', 'No workout days yet. Tap + to add one.')); return; }
      list.forEach((it, i) => body.appendChild(scheduleCard(it, i + 1))); return;
    }
    if (!list.length) { body.appendChild(h('div', { class: 'empty' }, h('div', { class: 'big' }, '😌'),
      h('div', null, 'No workout days yet. Add exercises in Setup, then build your week in Schedule.'))); return; }
    // Upcoming = the next full 7 days. Today's card is interactive (tick each set; each finished
    // exercise is logged to Progress on its own). It stays visible all day and simply rolls off
    // tomorrow as the 7-day window slides forward; future days are read-only previews.
    const dayNumOf = Object.fromEntries(list.map((it, i) => [it.id, i + 1]));
    const base = new Date(); base.setHours(0, 0, 0, 0);
    const occs = [];
    for (let off = 0; off < 7; off++) {
      const dt = new Date(base); dt.setDate(base.getDate() + off);
      const w = String(dt.getDay());
      const ds = localDateStr(dt);
      list.filter(it => String(it.data.weekday) === w).forEach(it => occs.push({ it, date: dt, ds, off }));
    }
    if (!occs.length) {
      body.appendChild(h('div', { class: 'empty' }, h('div', { class: 'big' }, '😌'),
        h('div', null, 'No workout days scheduled. Add one in Setup.')));
      return;
    }
    occs.forEach(o => body.appendChild(upcomingCard(o.it, dayNumOf[o.it.id], o)));
  }
  draw();
}

/* Access Vault — password store behind a re-auth gate. Locked by default each time you open it;
   unlock by re-entering your own account password. Passwords are masked until you reveal them. */
/* Car Park — a single self-updating card. No + button: opening the screen shows your current spot
   and a big Snap button. Each snap overwrites the one card with a fresh photo/lot/time/GPS. */
/* Shopping — one running list of things to buy. Each item is its own card, so ticking one
   never rewrites the whole list (and can't lose anything the way a nested array can). */
/* a ticked-off item clears itself three hours after you bought it */
const BOUGHT_TTL_MS = 3 * 60 * 60 * 1000;
let _buyTimer = null;
function stopBuyTimer() { if (_buyTimer) { clearTimeout(_buyTimer); _buyTimer = null; } }

function renderBuyScreen(listEl, items, fab) {
  if (fab) fab.onclick = () => navigate('#/edit/buy');
  stopBuyTimer();
  const body = h('div', { class: 'list' });
  const refresh = async () => { try { items = await DB.listItems('buy'); } catch (e) {} await sweepBought(); draw(); };

  /* Drop bought items once their three hours are up. An item ticked off by an older
     version has no boughtAt — stamp it now so it gets its full three hours rather than
     vanishing the moment this runs. Returns true when the list changed. */
  async function sweepBought() {
    const now = Date.now();
    let changed = false;
    for (const it of items.slice()) {
      const d = it.data || {};
      if (!d.bought) continue;
      if (!d.boughtAt) {
        d.boughtAt = now;
        try { await DB.saveItem({ id: it.id, cat: 'buy', data: d }); } catch (e) {}
        continue;
      }
      if (now - d.boughtAt >= BOUGHT_TTL_MS) {
        try { await DB.deleteItem('buy', it.id); items = items.filter(x => x.id !== it.id); changed = true; }
        catch (e) {}
      }
    }
    return changed;
  }

  /* wake up exactly when the next bought item is due to go, so it disappears while you watch */
  function scheduleSweep() {
    stopBuyTimer();
    const due = items.filter(it => (it.data || {}).bought && (it.data || {}).boughtAt)
      .map(it => it.data.boughtAt + BOUGHT_TTL_MS - Date.now());
    if (!due.length) return;
    // setTimeout tops out at ~24.8 days; nothing here comes close, but clamp anyway
    const next = Math.min(Math.max(1000, Math.min(...due) + 1000), 2147483647);
    _buyTimer = setTimeout(async () => {
      if (!location.hash.replace(/^#/, '').startsWith('/cat/buy')) { stopBuyTimer(); return; }
      if (await sweepBought()) draw(); else scheduleSweep();
    }, next);
  }

  // quick add: type a name, hit Add (or Enter) — details can be filled in later by tapping the row
  const input = h('input', { placeholder: 'What do I need to buy?', autocapitalize: 'sentences' });
  const addNow = async () => {
    const name = (input.value || '').trim();
    if (!name) return;
    input.value = '';
    try { await DB.saveItem({ cat: 'buy', data: { title: name, addedAt: Date.now() } }); }
    catch (e) { toast('⚠ Not saved — check your connection'); return; }
    await refresh();
    input.focus();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addNow(); } });
  const addBox = h('div', { class: 'buy-add' }, input,
    h('button', { class: 'btn small', type: 'button', onclick: addNow }, 'Add'));

  const lineTotal = d => (Number(d.price) || 0) * (Number(d.qty) || 1);

  function row(it) {
    const d = it.data || {};
    const cb = h('div', { class: 'cb' + (d.bought ? ' on' : '') });
    const bits = [d.qty && Number(d.qty) > 1 ? '×' + d.qty : '', d.shop, d.price ? fmtMoneyMaybe(d.price) : '', d.notes]
      .filter(Boolean).join(' · ');
    const tag = d.urgency === 'urgent' ? h('span', { class: 'buy-tag urgent' }, 'Urgent')
      : d.urgency === 'soon' ? h('span', { class: 'buy-tag' }, 'Soon') : null;
    const r = h('div', { class: 'check-row' + (d.bought ? ' done' : '') }, cb,
      h('div', { class: 'ttl', onclick: () => navigate('#/edit/buy/' + it.id) },
        d.title || 'Item', tag, bits ? h('div', { class: 'px' }, bits) : null),
      h('button', { class: 'row-del', type: 'button', title: 'Delete', onclick: async e => {
        e.stopPropagation();
        if (!confirmDel('Remove "' + (d.title || 'this item') + '" from the list?')) return;
        await DB.deleteItem('buy', it.id); await refresh();
      } }, '🗑'));
    cb.onclick = async () => {
      d.bought = !d.bought; d.boughtAt = d.bought ? Date.now() : null;
      try { await DB.saveItem({ id: it.id, cat: 'buy', data: d }); }
      catch (e) { toast('⚠ Not saved — check your connection'); return; }
      await refresh();
    };
    return r;
  }

  function draw() {
    body.innerHTML = '';
    body.appendChild(addBox);
    const todo = items.filter(it => !(it.data || {}).bought);
    const done = items.filter(it => (it.data || {}).bought)
      .sort((a, b) => ((b.data || {}).boughtAt || 0) - ((a.data || {}).boughtAt || 0));
    // urgent first, then the order they were added
    const rank = it => ({ urgent: 0, soon: 1 }[(it.data || {}).urgency] != null ? { urgent: 0, soon: 1 }[(it.data || {}).urgency] : 2);
    todo.sort((a, b) => rank(a) - rank(b) || ((a.data || {}).addedAt || 0) - ((b.data || {}).addedAt || 0));

    if (!todo.length && !done.length) {
      body.appendChild(h('div', { class: 'empty', style: { paddingTop: '30px' } }, h('div', { class: 'big' }, '🛍️'),
        h('div', null, 'Nothing on the list. Type what you need above and tap Add.')));
      return;
    }
    const est = todo.reduce((n, it) => n + lineTotal(it.data || {}), 0);
    body.appendChild(h('div', { class: 'section-title' },
      'To buy (' + todo.length + ')' + (est ? ' · about ' + fmtMYR(est) : '')));
    if (!todo.length) body.appendChild(h('div', { class: 'hint', style: { margin: '0 2px 8px' } }, 'All done — nothing left to buy.'));
    todo.forEach(it => body.appendChild(row(it)));

    if (done.length) {
      body.appendChild(h('div', { class: 'section-title' }, 'Bought (' + done.length + ')'));
      body.appendChild(h('div', { class: 'buy-note' }, 'Clears itself 3 hours after you tick it off.'));
      done.forEach(it => body.appendChild(row(it)));
      body.appendChild(h('button', { class: 'btn small secondary', type: 'button', style: { marginTop: '10px' },
        onclick: async () => {
          if (!confirmDel('Clear all ' + done.length + ' bought item' + (done.length === 1 ? '' : 's') + '?')) return;
          for (const it of done) { try { await DB.deleteItem('buy', it.id); } catch (e) {} }
          await refresh();
        } }, '🧹 Clear bought'));
    }
    scheduleSweep();
  }
  listEl.innerHTML = '';
  listEl.appendChild(body);
  draw();
  sweepBought().then(changed => { if (changed) draw(); });
}

function renderCarParkScreen(listEl, items, fab) {
  if (fab) fab.style.display = 'none';
  let item = (items && items[0]) || null;
  const body = h('div', { class: 'list' });
  listEl.innerHTML = ''; listEl.appendChild(body);
  const refresh = async () => { try { items = await DB.listItems('carpark'); item = items[0] || null; } catch (e) {} draw(); };
  const camInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' }, onchange: async e => {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    toast('🅿 Saving your spot…');
    const data = {}; // fresh card overwrites the previous spot
    try {
      const res = await readParkingSnap(f, data);
      await DB.saveItem({ id: item ? item.id : undefined, cat: 'carpark', data });
      toast(res.pos ? ('🅿 Spot saved' + (data.lot ? ' — ' + data.lot : '') + ' 📍') : '🅿 Saved — allow location access for GPS');
      await refresh();
    } catch (err) { toast('⚠ Could not process that photo.'); }
    e.target.value = '';
  } });
  function draw() {
    body.innerHTML = '';
    body.appendChild(camInput);
    body.appendChild(h('button', { class: 'btn', type: 'button', style: { width: '100%' }, onclick: () => camInput.click() },
      item ? '📷 Snap a new spot' : '📷 Snap my parking spot'));
    if (!item) {
      body.appendChild(h('div', { class: 'empty', style: { paddingTop: '36px' } }, h('div', { class: 'big' }, '🅿️'),
        h('div', null, 'No parking spot saved yet. Snap the pillar or level sign — the lot, time and your location fill in automatically.')));
      return;
    }
    const d = item.data || {};
    const card = h('div', { class: 'detail-card', style: { marginTop: '12px' } }, h('h3', null, d.lot || 'My parking spot'),
      // the building is what you actually look for when you come back — keep it up top
      d.location ? h('div', { class: 'meta', style: { margin: '-4px 0 8px', fontSize: '15px' } }, '📍 ' + d.location) : null,
      d.when ? h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Parked at'), h('span', { class: 'v' }, fmtDT(d.when))) : null,
      d.address ? h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Address'), h('span', { class: 'v' }, d.address)) : null,
      d.notes ? h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Notes'), h('span', { class: 'v' }, d.notes)) : null);
    (async () => { const s = await DB.getImage((d.images || [])[0]); if (s) card.appendChild(h('img', { class: 'detail-img', src: s, onclick: () => openLightbox(s) })); })();
    card.appendChild(h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' } },
      h('button', { class: 'btn small secondary', type: 'button', onclick: () => navigate('#/edit/carpark/' + item.id) }, '✎ Edit details'),
      h('button', { class: 'btn small secondary', type: 'button', onclick: async () => { if (!confirmDel('Clear this parking spot?')) return; await DB.deleteItem('carpark', item.id); await refresh(); } }, '🗑 Clear')));
    body.appendChild(card);
    if (typeof d.lat === 'number') {
      body.appendChild(h('div', { class: 'detail-card' }, h('div', { class: 'section-title' }, 'Find my car'),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('a', { class: 'btn small', href: 'https://www.google.com/maps/dir/?api=1&destination=' + d.lat + ',' + d.lng + '&travelmode=walking', target: '_blank' }, '🧭 Walk me to my car'),
          h('a', { class: 'btn small secondary', href: 'https://www.google.com/maps/search/?api=1&query=' + d.lat + ',' + d.lng, target: '_blank' }, '📍 Open in Google Maps'))));
    }
  }
  draw();
}

function renderVaultScreen(listEl, items, fab) {
  // a labelled value row with a Copy button, and (for secrets) a reveal toggle
  function fieldRow(label, value, secret) {
    const val = h('span', { style: { fontFamily: secret ? 'ui-monospace, monospace' : 'inherit', letterSpacing: secret ? '1px' : '0', wordBreak: 'break-all' } }, secret ? '••••••••' : value);
    let shown = false;
    const actions = [];
    if (secret) {
      const eye = h('button', { class: 'btn small secondary', type: 'button' }, 'Show');
      eye.onclick = () => { shown = !shown; val.textContent = shown ? value : '••••••••'; eye.textContent = shown ? 'Hide' : 'Show'; };
      actions.push(eye);
    }
    actions.push(h('button', { class: 'btn small secondary', type: 'button', onclick: () => copyText(value) }, 'Copy'));
    return h('div', { class: 'kv', style: { alignItems: 'flex-start', gap: '8px' } },
      h('span', { class: 'k' }, label),
      h('span', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end', flex: '1' } }, val, ...actions));
  }

  function cardFor(it) {
    const d = it.data || {};
    const card = h('div', { class: 'detail-card' },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' } },
        h('h3', { style: { margin: '0', flex: '1' } }, d.platform || 'Login'),
        h('button', { class: 'iconbtn small', title: 'Edit', onclick: () => navigate('#/edit/vault/' + it.id) }, '✎')));
    if (d.username) card.appendChild(fieldRow('Username', d.username, false));
    if (d.password) card.appendChild(fieldRow('Password', d.password, true));
    if (d.notes) card.appendChild(h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Notes'),
      h('span', { class: 'v', style: { whiteSpace: 'pre-wrap' } }, d.notes)));
    return card;
  }

  function gate() {
    if (fab) fab.style.display = 'none';
    listEl.innerHTML = '';
    const pw = h('input', { type: 'password', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', placeholder: 'Account password', style: { textAlign: 'center' } });
    const err = h('div', { class: 'hint', style: { color: '#ff6b6b', minHeight: '16px', margin: '6px 0' } }, '');
    const btn = h('button', { class: 'btn', type: 'button', style: { width: '100%' } }, 'Unlock');
    const submit = async () => {
      if (btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Checking…'; err.textContent = '';
      const ok = await Auth.verifyPassword(pw.value);
      if (ok) { vaultUnlocked = true; render(); }
      else { btn.disabled = false; btn.textContent = 'Unlock'; err.textContent = 'Wrong password. Try again.'; pw.value = ''; pw.focus(); }
    };
    btn.onclick = submit;
    pw.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
    listEl.appendChild(h('div', { class: 'detail-card', style: { textAlign: 'center', maxWidth: '400px', margin: '24px auto' } },
      h('div', { style: { fontSize: '46px' } }, '🔑'),
      h('div', { class: 'section-title', style: { marginTop: '8px' } }, 'Access Vault'),
      h('div', { style: { color: 'var(--muted)', fontSize: '14px', margin: '4px 0 16px', lineHeight: '1.5' } },
        'Locked. Enter your account password' + (myEmail() ? ' (' + myEmail() + ')' : '') + ' to view your saved logins.'),
      h('div', { class: 'field' }, pw), err, btn));
    setTimeout(() => pw.focus(), 60);
  }

  function render() {
    if (!vaultUnlocked) { gate(); return; }
    if (fab) fab.style.display = '';
    listEl.innerHTML = '';
    listEl.appendChild(h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginBottom: '6px' } },
      h('button', { class: 'btn small secondary', type: 'button', onclick: () => { vaultUnlocked = false; render(); } }, '🔒 Lock')));
    if (!items.length) { listEl.appendChild(emptyState('vault', 'No logins saved yet.')); return; }
    items.slice().sort((a, b) => (a.data.platform || '').localeCompare(b.data.platform || ''))
      .forEach(it => listEl.appendChild(cardFor(it)));
  }

  render();
}

/* Memberships — manual ranking with ↑/↓ (sorted by data.sortIndex; you choose what's on top) */
/* A plain list the user arranges by hand. The ↑/↓ buttons would crowd every card, so they
   appear only while "Reorder" is on; the rest of the time the cards are left clean.
   Order is kept in data.sortIndex. */
function renderReorderList(listEl, cat, items) {
  let reordering = false;
  const ord = it => (it.data && it.data.sortIndex != null) ? it.data.sortIndex : 1e9;
  async function move(i, j) {
    if (j < 0 || j >= items.length) return;
    items.forEach((it, idx) => { if (it.data.sortIndex == null) it.data.sortIndex = idx; }); // persist current order first
    const a = items[i], b = items[j];
    const t = a.data.sortIndex; a.data.sortIndex = b.data.sortIndex; b.data.sortIndex = t;
    try { await DB.saveItem(a); await DB.saveItem(b); } catch (e) { toast('⚠ Not saved — check your connection'); }
    render();
  }
  function render() {
    items.sort((a, b) => ord(a) - ord(b));
    listEl.innerHTML = '';
    if (!items.length) { listEl.appendChild(emptyState(cat)); return; }
    if (items.length > 1) {
      listEl.appendChild(h('div', { class: 'list-tools' },
        reordering ? h('span', { class: 'list-tools-hint' }, 'Use ↑ ↓ to arrange') : null,
        h('button', { class: 'btn small' + (reordering ? '' : ' secondary'), type: 'button',
          onclick: () => { reordering = !reordering; render(); } },
          reordering ? '✓ Done' : '⇅ Reorder')));
    }
    items.forEach((it, i) => {
      let actions = null;
      if (reordering) {
        const up = h('button', { class: 'iconbtn small', type: 'button', title: 'Move up', style: { opacity: i === 0 ? '.3' : '1' }, onclick: (e) => { e.stopPropagation(); move(i, i - 1); } }, '↑');
        const down = h('button', { class: 'iconbtn small', type: 'button', title: 'Move down', style: { opacity: i === items.length - 1 ? '.3' : '1' }, onclick: (e) => { e.stopPropagation(); move(i, i + 1); } }, '↓');
        actions = h('div', { style: { display: 'flex', gap: '4px' } }, up, down);
      }
      listEl.appendChild(buildRow(cat, it, { action: actions }));
    });
  }
  render();
}

/* ============================================================
   FIFA WORLD CUP 2026 — live scores, group tables, knockout.
   Data via the /api/worldcup proxy (football-data.org). Read-only.
   ============================================================ */
let _wcTimer = null;
function stopWorldCup() { if (_wcTimer) { clearInterval(_wcTimer); _wcTimer = null; } }
function wcIsLive(s) { return s === 'IN_PLAY' || s === 'PAUSED' || s === 'LIVE'; }
function wcScore(m) { const f = (m.score && m.score.fullTime) || {}; return [f.home == null ? 0 : f.home, f.away == null ? 0 : f.away]; }
function wcTeam(t) { return (t && t.name) || 'TBD'; }
function wcStageLabel(stage, group) {
  if (stage === 'GROUP_STAGE') return group ? group.replace('GROUP_', 'Group ') : 'Group stage';
  return ({ REGULAR_SEASON: 'Premier League', LEAGUE_STAGE: 'League stage', PLAYOFFS: 'Play-offs', LAST_32: 'Round of 32', LAST_16: 'Round of 16',
    QUARTER_FINALS: 'Quarter-final', SEMI_FINALS: 'Semi-final', THIRD_PLACE: 'Third place', FINAL: 'Final' }[stage]
    || (stage ? stage.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : ''));
}
function wcFmtTime(utc) {
  try {
    const d = new Date(utc);
    if (isNaN(d.getTime())) return '';
    // always show Malaysia time + date, regardless of the phone's timezone
    return d.toLocaleString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) + ' MYT';
  } catch (e) { return ''; }
}
/* the season a date belongs to: the PL season starting in August, so Jan–Jun belongs to the previous year */
function wcSeasonOf(d) { return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; }

/* ---- Goal scorers and cards -------------------------------------------
   football-data's free plan carries no match events, so the scoresheet
   comes from ESPN's open scoreboard feed. One call covers every match a
   competition played on a date, so matches sharing a date share a single
   fetch. A finished day never changes, so it is kept for the session; a
   day with a match still in play is re-read so goals arrive as they go in. */
const ESPN_URL = 'https://site.api.espn.com/apis/site/v2/sports/soccer/';
const ESPN_LEAGUES = { PL: 'eng.1', CL: 'uefa.champions', EL: 'uefa.europa', ELC: 'eng.2' };
const _espnDays = new Map(); // league|YYYYMMDD -> { at, events }
const ESPN_LIVE_MS = 25000;  // how long a cached day stays good while a match is in play

/* club names as the two feeds spell them, reduced to one comparable form
   ("Brighton & Hove Albion FC" and "Brighton & Hove Albion" -> "brighton and hove albion") */
function wcNameKey(name) {
  return String(name || '').replace(/\s*&\s*/g, ' and ').replace(/^AFC\s+/i, '')
    .replace(/\s+A?FC$/i, '').trim().toLowerCase();
}
function wcYmd(d) {
  return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
}
/* which ESPN scoreboard covers this fixture — null for a competition it doesn't carry */
function espnLeague(m) { return ESPN_LEAGUES[(m.competition && m.competition.code) || 'PL'] || null; }

async function espnDay(league, ymd, fresh) {
  const key = league + '|' + ymd;
  const hit = _espnDays.get(key);
  if (hit && (!fresh || Date.now() - hit.at < ESPN_LIVE_MS)) return hit.events;
  try {
    const r = await fetch(ESPN_URL + league + '/scoreboard?dates=' + ymd);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const events = (j && j.events) || [];
    _espnDays.set(key, { at: Date.now(), events }); // only a real answer is worth keeping — a failed day retries
    return events;
  } catch (e) { return (hit && hit.events) || []; }
}

/* the goals and cards of one match, or null when the feed has no record of it.
   `fresh` re-reads a day that may still be changing (a match in play). */
async function wcMatchEvents(m, fresh) {
  const league = espnLeague(m), kick = new Date(m.utcDate);
  if (!league || isNaN(kick)) return null;
  const home = wcNameKey(wcTeam(m.homeTeam)), away = wcNameKey(wcTeam(m.awayTeam));
  const [hs, as] = wcScore(m);
  const sideOf = e => {
    const c = (e.competitions || [])[0], teams = (c && c.competitors) || [];
    return { h: teams.find(t => t.homeAway === 'home'), a: teams.find(t => t.homeAway === 'away') };
  };
  const nameOf = t => wcNameKey(t && t.team && t.team.displayName);
  // a late kick-off can land on the neighbouring date in ESPN's calendar
  const days = [0, -1, 1].map(off => wcYmd(new Date(kick.getTime() + off * 864e5)));
  for (const ymd of days) {
    const events = await espnDay(league, ymd, fresh);
    // both clubs named the same way — the ordinary case
    let ev = events.find(e => { const s = sideOf(e); return s.h && s.a && nameOf(s.h) === home && nameOf(s.a) === away; });
    // European clubs are spelt differently by the two feeds ("FC Bayern München" / "Bayern Munich"),
    // so fall back to one club plus the scoreline — and only when that picks out a single match.
    if (!ev) {
      const near = events.filter(e => {
        const s = sideOf(e);
        if (!s.h || !s.a) return false;
        if (nameOf(s.h) !== home && nameOf(s.a) !== away) return false;
        return Number(s.h.score) === hs && Number(s.a.score) === as;
      });
      if (near.length === 1) ev = near[0];
    }
    if (ev) return espnScoresheet(ev);
  }
  return null;
}

function espnScoresheet(ev) {
  const c = (ev.competitions || [])[0] || {};
  const homeId = ((c.competitors || []).find(t => t.homeAway === 'home') || {}).id;
  const details = (c.details || []).slice().sort((a, b) => ((a.clock || {}).value || 0) - ((b.clock || {}).value || 0));
  const side = d => String((d.team || {}).id) === String(homeId);
  // ESPN writes stoppage time as "90'+1'" — the usual notation is 90+1'
  const min = d => String((d.clock || {}).displayValue || '').replace(/'(?=\s*\+)/, '');
  const player = d => ((d.athletesInvolved || [])[0] || {}).displayName || 'Unknown';
  return {
    goals: details.filter(d => d.scoringPlay).map(d => ({
      min: min(d), player: player(d), home: side(d), own: !!d.ownGoal,
      // "Goal - Header" / "Goal - Free-kick" — a plain "Goal" needs no label
      how: d.penaltyKick ? 'pen' : (d.ownGoal ? 'o.g.'
        : String((d.type || {}).text || '').replace(/^Goal\s*-?\s*/i, '').trim().toLowerCase())
    })),
    // a card shown to the bench carries no player — nothing useful to list
    cards: details.filter(d => (d.yellowCard || d.redCard) && (d.athletesInvolved || []).length).map(d => ({
      min: min(d), player: player(d), home: side(d), red: !!d.redCard,
      second: !!(d.redCard && d.yellowCard)
    }))
  };
}

/* one match's goals and cards, laid out as a scoresheet */
function wcEventsView(m, ev, live) {
  const [hs, as] = wcScore(m);
  const wrap = h('div', null);
  const missing = () => h('div', { class: 'hint' }, hs + as === 0
    ? (live ? 'No goals yet.' : 'Goalless — nobody scored.')
    : 'The scorers for this match aren’t published yet.');
  if (!ev || !ev.goals.length) { wrap.appendChild(missing()); }
  else {
    // Own goals count for the other side, but feeds differ on which team they file
    // them under — so run the tally both ways and trust the one that reaches the
    // final score. If neither does, the goal list is incomplete: drop the running score.
    const tally = flip => {
      let rh = 0, ra = 0;
      const rows = ev.goals.map(g => {
        const forHome = (flip && g.own) ? !g.home : g.home;
        if (forHome) rh++; else ra++;
        return { g: g, forHome: forHome, score: rh + '–' + ra };
      });
      return { rows: rows, ok: rh === hs && ra === as };
    };
    const straight = tally(false), flipped = tally(true);
    const best = straight.ok ? straight : (flipped.ok ? flipped : straight);
    // while a match is in play the two feeds can be a goal apart, and neither score is
    // final — so the running tally stands on its own and nothing is called missing
    if (live) best.ok = true;
    wrap.appendChild(h('div', { class: 'wc-sec' }, live ? 'Goals so far' : 'Goals'));
    best.rows.forEach(r => wrap.appendChild(h('div', { class: 'wc-goal' },
      h('span', { class: 'min' }, r.g.min),
      h('span', { class: 'tla' }, ((r.forHome ? m.homeTeam : m.awayTeam) || {}).tla || ''),
      h('span', { class: 'who' }, h('span', { class: 'nm' }, r.g.player),
        r.g.how ? h('span', { class: 'tag' }, r.g.how) : null),
      best.ok ? h('span', { class: 'rs' }, r.score) : null)));
    if (!best.ok) wrap.appendChild(h('div', { class: 'hint', style: { marginTop: '6px' } },
      'Showing ' + ev.goals.length + ' of the ' + (hs + as) + ' goals — the rest aren’t in the feed.'));
  }
  if (ev && ev.cards.length) {
    wrap.appendChild(h('div', { class: 'wc-sec' }, 'Cards'));
    ev.cards.forEach(c => wrap.appendChild(h('div', { class: 'wc-goal' },
      h('span', { class: 'min' }, c.min),
      h('span', { class: 'tla' }, ((c.home ? m.homeTeam : m.awayTeam) || {}).tla || ''),
      h('span', { class: 'card-chip' + (c.red ? ' red' : '') }),
      h('span', { class: 'who' }, h('span', { class: 'nm' }, c.player),
        c.second ? h('span', { class: 'tag' }, '2nd yellow') : null))));
  }
  if (ev) wrap.appendChild(h('div', { class: 'hint', style: { marginTop: '8px' } }, 'Match events via ESPN.'));
  return wrap;
}

/* one finished match, tappable to reveal its scoresheet */
function wcResultRow(m, clubId) {
  const [hs, as] = wcScore(m);
  const ht = (m.score && m.score.halfTime) || {};
  const homeId = m.homeTeam && m.homeTeam.id, awayId = m.awayTeam && m.awayTeam.id;
  // colour the row by how MY club did (only when a club is selected)
  let outcome = '';
  if (clubId && (homeId === clubId || awayId === clubId)) {
    const mine = homeId === clubId ? hs : as, theirs = homeId === clubId ? as : hs;
    outcome = mine > theirs ? 'w' : (mine < theirs ? 'l' : 'd');
  }
  const det = h('div', { class: 'wc-det' });
  let built = false;
  const row = h('div', { class: 'wc-match wc-res' + (outcome ? ' ' + outcome : '') },
    h('div', { class: 'wc-teams' },
      h('div', { class: 'wc-tm' + (hs > as ? ' win' : '') }, wcTeam(m.homeTeam)),
      h('div', { class: 'wc-tm' + (as > hs ? ' win' : '') }, wcTeam(m.awayTeam)),
      h('div', { style: { fontSize: '10.5px', color: 'var(--muted)', marginTop: '2px' } },
        wcFmtDateOnly(m.utcDate) + (m.competition && m.competition.name ? ' · ' + m.competition.name : ''))),
    h('div', { class: 'wc-right' }, h('span', { class: 'wc-ft' }, 'FT'), h('div', { class: 'wc-score' }, hs + ' – ' + as)));
  const wrap = h('div', null, row, det);
  row.onclick = () => {
    if (!built) {
      built = true;
      const kv = (k, v) => v ? h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)) : null;
      const ref = (m.referees || []).filter(r => r.name).map(r => r.name + (r.type === 'REFEREE' ? '' : ' (' + String(r.type || '').toLowerCase().replace(/_/g, ' ') + ')'));
      // scorers load on this first tap, then stay cached for the session
      const events = h('div', { style: { marginTop: '10px' } }, h('div', { class: 'spinner', style: { margin: '18px auto' } }));
      wcMatchEvents(m).then(ev => { events.innerHTML = ''; events.appendChild(wcEventsView(m, ev)); })
        .catch(() => { events.innerHTML = ''; events.appendChild(h('div', { class: 'hint' }, 'Couldn\'t load the scorers — check your connection.')); });
      det.appendChild(h('div', { class: 'detail-card', style: { margin: '0 0 8px' } },
        kv('Full time', hs + ' – ' + as),
        kv('Half time', (ht.home == null ? '—' : ht.home) + ' – ' + (ht.away == null ? '—' : ht.away)),
        kv('Kick-off', wcFmtTime(m.utcDate)),
        kv('Matchday', m.matchday ? 'Matchday ' + m.matchday : null),
        kv('Venue', m.venue),
        kv('Referee', ref.length ? ref.join(', ') : null),
        events));
    }
    det.style.display = det.style.display === 'none' || !det.style.display ? 'block' : 'none';
  };
  det.style.display = 'none';
  return wrap;
}

/* 12 months of finished matches, newest first, grouped by month — plus a season summary for my club */
function wcResultsView(history, clubId, clubName, note) {
  const wrap = h('div', null);
  if (note) wrap.appendChild(h('div', { class: 'hint', style: { margin: '0 2px 10px' } }, note));
  if (!history.length) {
    wrap.appendChild(h('div', { class: 'empty' }, h('div', { class: 'big' }, '⚽'),
      h('div', null, 'No finished matches in the last 12 months yet.')));
    return wrap;
  }
  if (clubId) {
    // real stats, computed from the results themselves
    let w = 0, d = 0, l = 0, gf = 0, ga = 0;
    history.forEach(m => {
      const [hs, as] = wcScore(m);
      const home = m.homeTeam && m.homeTeam.id === clubId;
      const mine = home ? hs : as, theirs = home ? as : hs;
      gf += mine; ga += theirs;
      if (mine > theirs) w++; else if (mine < theirs) l++; else d++;
    });
    const form = history.slice(0, 6).map(m => {
      const [hs, as] = wcScore(m);
      const home = m.homeTeam && m.homeTeam.id === clubId;
      const mine = home ? hs : as, theirs = home ? as : hs;
      return mine > theirs ? 'W' : (mine < theirs ? 'L' : 'D');
    });
    wrap.appendChild(h('div', { class: 'detail-card', style: { marginBottom: '12px' } },
      h('h3', null, (clubName || 'My club') + ' — last 12 months'),
      h('div', { class: 'wc-stats' },
        h('div', null, h('b', null, history.length), h('span', null, 'Played')),
        h('div', null, h('b', null, w), h('span', null, 'Won')),
        h('div', null, h('b', null, d), h('span', null, 'Drawn')),
        h('div', null, h('b', null, l), h('span', null, 'Lost')),
        h('div', null, h('b', null, gf), h('span', null, 'Scored')),
        h('div', null, h('b', null, ga), h('span', null, 'Conceded')),
        h('div', null, h('b', null, (gf - ga > 0 ? '+' : '') + (gf - ga)), h('span', null, 'Goal diff'))),
      h('div', { style: { marginTop: '10px' } },
        h('span', { class: 'k', style: { marginRight: '8px' } }, 'Recent form'),
        ...form.map(f => h('span', { class: 'wc-form ' + f.toLowerCase() }, f)))));
  }
  // group by month, newest first
  let curMonth = '';
  history.forEach(m => {
    const dt = new Date(m.utcDate);
    const label = isNaN(dt) ? '' : dt.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
    if (label && label !== curMonth) { curMonth = label; wrap.appendChild(h('div', { class: 'wc-h' }, label)); }
    wrap.appendChild(wcResultRow(m, clubId));
  });
  return wrap;
}

function wcFmtDateOnly(utc) {
  try {
    const d = new Date(utc);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short' });
  } catch (e) { return ''; }
}

/* which fixtures the reader has opened — the Matches tab redraws itself every 45s
   for live scores, and an open scoresheet should survive that redraw */
const _wcOpen = new Set();

function wcMatchRow(m, showComp) {
  const [hs, as] = wcScore(m);
  const live = wcIsLive(m.status), fin = m.status === 'FINISHED';
  const right = (live || fin)
    ? h('div', { class: 'wc-score' }, hs + ' – ' + as)
    : h('div', { class: 'wc-time' }, wcFmtTime(m.utcDate));
  const badge = live ? h('span', { class: 'wc-live' }, '● LIVE') : (fin ? h('span', { class: 'wc-ft' }, 'FT') : null);
  const comp = showComp && m.competition && m.competition.name
    ? h('div', { style: { fontSize: '10.5px', color: 'var(--muted)', marginTop: '2px' } }, m.competition.name)
    : null;
  const row = h('div', { class: 'wc-match' + (live ? ' is-live' : '') },
    h('div', { class: 'wc-teams' },
      h('div', { class: 'wc-tm' }, wcTeam(m.homeTeam)),
      h('div', { class: 'wc-tm' }, wcTeam(m.awayTeam)),
      comp),
    h('div', { class: 'wc-right' }, badge, right));
  if (!live && !fin) return row; // a fixture yet to kick off has nothing to open

  const det = h('div', { class: 'wc-det' });
  const wrap = h('div', null, row, det);
  row.classList.add('wc-tap');
  function fill() {
    det.innerHTML = '';
    det.appendChild(h('div', { class: 'spinner', style: { margin: '18px auto' } }));
    wcMatchEvents(m, live).then(ev => {
      det.innerHTML = '';
      det.appendChild(h('div', { class: 'detail-card', style: { margin: '0 0 8px' } }, wcEventsView(m, ev, live)));
    }).catch(() => {
      det.innerHTML = '';
      det.appendChild(h('div', { class: 'hint' }, 'Couldn\'t load the scorers — check your connection.'));
    });
  }
  const open = _wcOpen.has(m.id);
  det.style.display = open ? 'block' : 'none';
  row.classList.toggle('is-open', open);
  if (open) fill(); // a live scoresheet reloads with the row, so new goals show up
  row.onclick = () => {
    const nowOpen = !_wcOpen.has(m.id);
    if (nowOpen) { _wcOpen.add(m.id); fill(); } else _wcOpen.delete(m.id);
    det.style.display = nowOpen ? 'block' : 'none';
    row.classList.toggle('is-open', nowOpen);
  };
  return wrap;
}
function wcMatchesView(matches, showComp) {
  if (!matches.length) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '⚽'), h('div', null, 'No fixtures published yet.'));
  const wrap = h('div', null);
  const live = matches.filter(m => wcIsLive(m.status));
  const upcoming = matches.filter(m => m.status === 'SCHEDULED' || m.status === 'TIMED').sort((a, b) => (a.utcDate || '').localeCompare(b.utcDate || ''));
  const recent = matches.filter(m => m.status === 'FINISHED').sort((a, b) => (b.utcDate || '').localeCompare(a.utcDate || ''));
  if (live.length) { wrap.appendChild(h('div', { class: 'wc-h live' }, 'Live now')); live.forEach(m => wrap.appendChild(wcMatchRow(m, showComp))); }
  if (upcoming.length) { wrap.appendChild(h('div', { class: 'wc-h' }, 'Upcoming' + (upcoming.length > 20 ? ' (next 20)' : ''))); upcoming.slice(0, 20).forEach(m => wrap.appendChild(wcMatchRow(m, showComp))); }
  if (recent.length) { wrap.appendChild(h('div', { class: 'wc-h' }, 'Results' + (recent.length > 30 ? ' (last 30 of ' + recent.length + ')' : ' (' + recent.length + ')'))); recent.slice(0, 30).forEach(m => wrap.appendChild(wcMatchRow(m, showComp))); }
  return wrap;
}
function wcGroupsView(standings) {
  // league (one TOTAL table, e.g. Premier League) or tournament groups — render whichever the feed gives
  const tables = (standings || []).filter(s => s.type === 'TOTAL' && Array.isArray(s.table) && s.table.length);
  if (!tables.length) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '📊'), h('div', null, 'The table appears once the season starts.'));
  const wrap = h('div', null);
  tables.forEach(g => {
    const qualN = g.group ? 2 : 4; // groups: top 2 qualify · league: top 4 (Champions League spots)
    wrap.appendChild(h('div', { class: 'wc-h' }, g.group ? g.group.replace('GROUP_', 'Group ') : 'League table'));
    wrap.appendChild(h('table', { class: 'wc-table' },
      h('thead', null, h('tr', null,
        h('th', null, '#'), h('th', { class: 'tl' }, 'Team'), h('th', null, 'P'),
        h('th', null, 'W'), h('th', null, 'D'), h('th', null, 'L'), h('th', null, 'GD'), h('th', null, 'Pts'))),
      h('tbody', null, (g.table || []).map(r =>
        h('tr', { class: r.position <= qualN ? 'qual' : '' },
          h('td', null, r.position), h('td', { class: 'tl' }, wcTeam(r.team)),
          h('td', null, r.playedGames), h('td', null, r.won), h('td', null, r.draw), h('td', null, r.lost),
          h('td', null, (r.goalDifference > 0 ? '+' : '') + r.goalDifference), h('td', { class: 'pts' }, r.points))))));
  });
  return wrap;
}
function wcKnockoutView(matches) {
  const order = ['PLAYOFFS', 'LAST_32', 'LAST_16', 'QUARTER_FINALS', 'SEMI_FINALS', 'THIRD_PLACE', 'FINAL'];
  const ko = matches.filter(m => m.stage && m.stage !== 'GROUP_STAGE' && m.stage !== 'LEAGUE_STAGE');
  if (!ko.length) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '🏆'), h('div', null, 'Knockout fixtures appear after the group stage.'));
  const wrap = h('div', null);
  const tbd = ko.filter(m => !(m.homeTeam && m.homeTeam.name) || !(m.awayTeam && m.awayTeam.name)).length;
  if (tbd) wrap.appendChild(h('div', { class: 'hint', style: { margin: '12px 2px 2px' } },
    '“TBD” slots fill in as the data feed confirms each qualifier — a team can be through (see Groups) before its bracket spot updates here.'));
  const known = new Set(order);
  order.forEach(stage => {
    const ms = ko.filter(m => m.stage === stage).sort((a, b) => (a.utcDate || '').localeCompare(b.utcDate || ''));
    if (!ms.length) return;
    wrap.appendChild(h('div', { class: 'wc-h' }, wcStageLabel(stage)));
    ms.forEach(m => wrap.appendChild(wcMatchRow(m)));
  });
  ko.filter(m => !known.has(m.stage)).forEach(m => wrap.appendChild(wcMatchRow(m)));
  return wrap;
}
async function wcFetch(type) {
  const r = await fetch('/api/worldcup?type=' + type, { cache: 'no-store' });
  return r.json();
}
async function renderWorldCupScreen(listEl) {
  stopWorldCup();
  let tab = 'matches';
  let matches = null, standings = null, errMsg = null;
  let teamMatches = null, clStandings = null; // club mode: the club's fixtures (all feed competitions) + CL table
  let history = null, histNote = '';          // Results tab: 12 months of finished matches
  let clubId = null, clubName = '';
  try { const s = await DB.getSettings(); clubId = parseInt(s.plClubId, 10) || null; clubName = s.plClubName || ''; } catch (e) {}
  const selWrap = h('div', null);
  const tabsEl = h('div', { class: 'tabs' });
  const body = h('div', null);
  listEl.innerHTML = '';
  listEl.appendChild(selWrap);
  listEl.appendChild(tabsEl);
  listEl.appendChild(body);

  function drawSelector() {
    selWrap.innerHTML = '';
    const teams = [];
    (standings || []).filter(s => s.type === 'TOTAL').forEach(s => (s.table || []).forEach(r => {
      if (r.team && r.team.id && !teams.some(t => t.id === r.team.id)) teams.push({ id: r.team.id, name: r.team.name });
    }));
    if (!teams.length) return;
    teams.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    const sel = h('select', { onchange: async e => {
      const v = e.target.value;
      clubId = v ? parseInt(v, 10) : null;
      clubName = v ? ((teams.find(t => String(t.id) === v) || {}).name || '') : '';
      teamMatches = null; clStandings = null; history = null; // results are club-filtered too
      try { const s = await DB.getSettings(); await DB.saveSettings(Object.assign({}, s, { plClubId: clubId || '', plClubName: clubName })); } catch (err) {}
      render(); load();
      if (tab === 'results') loadHistory();
    } },
      h('option', { value: '', selected: !clubId ? 'selected' : null }, 'All clubs'),
      ...teams.map(t => h('option', { value: String(t.id), selected: clubId === t.id ? 'selected' : null }, t.name)));
    selWrap.appendChild(h('div', { class: 'field', style: { margin: '0 0 4px' } }, h('label', null, 'My club'), sel));
  }
  function drawTabs() {
    tabsEl.innerHTML = '';
    [['matches', 'Matches'], ['results', 'Results'], ['groups', 'Table']].forEach(([k, label]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; render(); if (k === 'results' && history == null) loadHistory(); } }, label)));
  }
  function clubTableView() { // Champions League table shown only when the club is in it
    const wrap = h('div', null);
    const tables = (clStandings || []).filter(s => s.type === 'TOTAL' && Array.isArray(s.table) && s.table.length);
    const mine = tables.filter(g => (g.table || []).some(r => r.team && r.team.id === clubId));
    mine.forEach(g => {
      wrap.appendChild(h('div', { class: 'wc-h' }, 'Champions League' + (g.group ? ' · ' + g.group.replace('GROUP_', 'Group ') : '')));
      wrap.appendChild(h('table', { class: 'wc-table' },
        h('thead', null, h('tr', null,
          h('th', null, '#'), h('th', { class: 'tl' }, 'Team'), h('th', null, 'P'),
          h('th', null, 'W'), h('th', null, 'D'), h('th', null, 'L'), h('th', null, 'GD'), h('th', null, 'Pts'))),
        h('tbody', null, (g.table || []).map(r =>
          h('tr', { class: (r.team && r.team.id === clubId) ? 'qual' : '' },
            h('td', null, r.position), h('td', { class: 'tl' }, wcTeam(r.team)),
            h('td', null, r.playedGames), h('td', null, r.won), h('td', null, r.draw), h('td', null, r.lost),
            h('td', null, (r.goalDifference > 0 ? '+' : '') + r.goalDifference), h('td', { class: 'pts' }, r.points))))));
    });
    return wrap;
  }
  function render() {
    drawSelector();
    drawTabs();
    body.innerHTML = '';
    if (matches == null && !errMsg) { body.appendChild(h('div', { class: 'spinner' })); return; }
    if (errMsg) { body.appendChild(h('div', { class: 'empty' }, h('div', { class: 'big' }, '⚽'), h('div', null, errMsg), h('div', { style: { marginTop: '6px', fontSize: '13px' } }, 'Live Premier League data needs a free API key set up on the server.'))); return; }
    if (tab === 'matches') {
      if (clubId) {
        if (teamMatches == null) { body.appendChild(h('div', { class: 'spinner' })); return; }
        body.appendChild(wcMatchesView(teamMatches, true)); // per-fixture competition labels
        body.appendChild(h('div', { class: 'hint', style: { margin: '10px 2px' } },
          clubName + ' fixtures across the competitions in the data feed (Premier League, Champions League…). Domestic cups aren\'t included in the free feed.'));
      } else body.appendChild(wcMatchesView(matches));
    } else if (tab === 'results') {
      if (history == null) { body.appendChild(h('div', { class: 'spinner' })); return; }
      body.appendChild(wcResultsView(history, clubId, clubName, histNote));
    } else {
      body.appendChild(wcGroupsView(standings));
      if (clubId && clStandings) body.appendChild(clubTableView());
    }
  }
  async function load() {
    try {
      const jobs = [wcFetch('matches'), wcFetch('standings')];
      if (clubId) { jobs.push(wcFetch('team&id=' + clubId)); jobs.push(wcFetch('clstandings')); }
      const [mj, sj, tj, cj] = await Promise.all(jobs);
      if (mj && mj.error) { errMsg = mj.message || 'Premier League data is not available right now.'; }
      else {
        matches = (mj && mj.matches) || []; standings = (sj && sj.standings) || []; errMsg = null;
        if (clubId) {
          teamMatches = (tj && tj.matches) || [];
          clStandings = (cj && cj.standings) || [];
        }
      }
    } catch (e) { errMsg = 'Could not load — check your connection.'; }
    render();
  }
  // Results tab: the PL season runs Aug→May, so a rolling 12 months always spans two seasons.
  // Fetched on demand (first tap) so opening the screen stays fast.
  async function loadHistory() {
    const now = new Date();
    const cutoff = new Date(now); cutoff.setFullYear(cutoff.getFullYear() - 1);
    const thisSeason = wcSeasonOf(now);
    const seasons = [thisSeason, thisSeason - 1];
    const got = [];
    let missed = 0;
    for (const s of seasons) {
      try {
        const j = await wcFetch('matches&season=' + s + '&status=FINISHED');
        if (j && j.error) { missed++; continue; }
        got.push(...((j && j.matches) || []));
      } catch (e) { missed++; }
    }
    const seen = new Set();
    let list = got.filter(m => {
      if (!m || seen.has(m.id)) return false;
      seen.add(m.id);
      const d = new Date(m.utcDate);
      return !isNaN(d) && d >= cutoff && d <= now;
    });
    if (clubId) list = list.filter(m => (m.homeTeam && m.homeTeam.id === clubId) || (m.awayTeam && m.awayTeam.id === clubId));
    list.sort((a, b) => (b.utcDate || '').localeCompare(a.utcDate || ''));
    history = list;
    histNote = missed
      ? 'Showing what the feed allows — ' + missed + ' of the ' + seasons.length + ' seasons in this window isn\'t available on the current football-data plan.'
      : '';
    render();
  }
  render(); // initial spinner
  await load();
  // refresh live scores while the screen stays open
  _wcTimer = setInterval(() => { if (location.hash.replace(/^#/, '').startsWith('/cat/worldcup')) load(); else stopWorldCup(); }, 45000);
}

/* add "x km · ~y min" to an event row (rough straight-line estimate) */
async function enrichRowDistance(it, row, posP) {
  const d = it.data || {};
  if (!d.map && !d.location) return;
  const pos = await posP;
  if (!pos) return;
  const dest = await placeCoords(it);
  if (!dest) return;
  const { km, mins } = await drivingMetrics(pos, dest);
  const txt = km.toFixed(1) + ' km · ~' + mins + ' min';
  const meta = row.querySelector('.meta');
  if (meta) meta.textContent = meta.textContent + ' · ' + txt;
  else { const main = row.querySelector('.main'); if (main) main.appendChild(h('div', { class: 'meta' }, txt)); }
}

/* Take `fresh` as it stands, and lay over it only the fields that changed in
   this form (`mine` against `orig`, the copy it opened with). A field nobody
   touched here keeps whatever the other person has made of it. */
function mergeChangedKeys(orig, mine, fresh) {
  const out = Object.assign({}, fresh || {});
  const keys = new Set(Object.keys(mine || {}).concat(Object.keys(orig || {})));
  for (const k of keys) {
    const before = JSON.stringify((orig || {})[k]), now = JSON.stringify((mine || {})[k]);
    if (before === now) continue;                    // untouched here — keep what is there now
    if (!(k in (mine || {}))) delete out[k]; else out[k] = mine[k];
  }
  return out;
}

/* ----- EDITOR ----- */
async function editScreen(cat, id) {
  await loadFriends(); // so share boxes can offer the saved-friends dropdown
  if (cat === 'workout') await loadExLibrary(); // the workout-day editor picks exercises from the library
  let item = id ? await DB.getItem(cat, id) : null;
  if (id && !item) { redirectReplace('#/cat/' + cat); return; } // editing a deleted item — skip it for Back
  let currentId = id;
  // a duplicate arrives as a pre-filled new card (see duplicateMySched)
  const copy = (!id && _prefill && _prefill.cat === cat) ? _prefill : null;
  _prefill = null;
  const data = item ? JSON.parse(JSON.stringify(item.data || {})) : (copy ? copy.data : {});
  // what the card said when this form opened — see mergeChangedKeys
  const orig = item ? JSON.parse(JSON.stringify(item.data || {})) : {};
  /* A new party starts shared with the same people as the grocery list, so the
     household can see it without being set up a second time. Only a brand new
     one: an existing party keeps whatever it was given. */
  if (cat === 'party' && !item && !Array.isArray(data.sharedWith)) {
    try {
      const em = cleanEmails(((await DB.getSettings()) || {}).groceryShare || []);
      if (em.length) data.sharedWith = em;
    } catch (e) {}
  }
  // ownership of a shared item (members can edit content but not the share list)
  const amOwner = !item || !item._shared || item._amOwner === true;
  const ownerUid = item ? item._ownerUid : undefined;
  const ownerEmail = item ? item._ownerEmail : undefined;
  const formHost = h('div');
  function renderForm() { formHost.innerHTML = ''; formHost.appendChild(buildEditor(cat, data, amOwner)); }
  _rerender = renderForm;
  renderForm();

  const isQuick = cat === 'quick';
  /* A party is long and fiddly — you fill it in over days — so it writes
     itself rather than waiting for a button you might not come back to. */
  const autoSave = isQuick || cat === 'party';
  let gone = false;   // deleted: never let a pending save write it back
  const hasContent = () => {
    if (cat === 'records' || cat === 'workout') return true;
    if (cat === 'carpark') return !!(data.lot || (data.images || []).length || data.when);
    if (cat === 'exercise') return !!(data.name && data.name.trim());
    if (cat === 'vault') return !!(data.platform || data.username || data.password);
    if (cat === 'expenses') return !!(data.kind === 'iou' ? data.person : data.title); // an IOU is named after the person
    if (isQuick) return !!(data.title || (data.bodyHtml || '').replace(/<[^>]+>/g, '').trim() || (data.strokes && data.strokes.length));
    return !!data.title;
  };
  async function saveNow() {
    if (gone || !hasContent()) return null;
    let payload = data;
    /* A party is open on two phones more often than not, and this form saves
       itself every few keystrokes — so it writes back only the fields this
       person actually changed and takes the rest as it stands now. Otherwise a
       note or a tick added on the other phone while this form sat open would be
       quietly undone by the next keystroke. */
    if (cat === 'party' && currentId) {
      try {
        const fresh = await DB.getItem(cat, currentId);
        if (fresh) payload = mergeChangedKeys(orig, data, fresh.data || {});
      } catch (e) {}
    }
    const saved = await DB.saveItem({ id: currentId || undefined, cat, data: payload, _ownerUid: ownerUid, _ownerEmail: ownerEmail });
    currentId = saved.id;
    /* The party's shopping goes onto the household grocery list the moment it
       is saved, so it is waiting for whoever reaches a shop first. */
    if (cat === 'party') { try { await partySyncGrocery({ id: saved.id, data: payload }); } catch (e) {} }
    return saved;
  }

  let controls;
  if (autoSave) {
    // auto-save: no Save button needed
    const status = h('div', { class: 'autosave-status' }, 'Auto-saves as you type');
    let timer = null;
    const del = h('button', { class: 'btn danger',
      style: { marginTop: '10px', display: currentId ? '' : 'none' },
      onclick: async () => {
        if (!confirm('Delete this note?')) return;
        // deleting has to win: a save still pending would write it straight back
        gone = true;
        clearTimeout(timer);
        if (currentId) await DB.deleteItem(cat, currentId);
        toast('Deleted');
        navigate('#/cat/' + cat);
      } }, 'Delete');
    const bump = () => {
      if (gone) return;
      status.textContent = 'Saving…';
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const saved = await saveNow();
        status.textContent = saved ? 'Saved ✓' : 'Auto-saves as you type';
        if (saved) {
          history.replaceState(null, '', '#/edit/' + cat + '/' + currentId);
          del.style.display = '';   // there is something to delete now
        }
      }, 600);
    };
    formHost.addEventListener('input', bump);
    /* A party is mostly buttons — add a dish, switch Cook to Buy out, remove a
       guest — and none of those fire `input`, so the change would sit unsaved
       until the next time you typed something. */
    if (!isQuick) {
      formHost.addEventListener('change', bump);
      formHost.addEventListener('click', bump);
    }
    controls = h('div', { style: { marginTop: '18px' } }, status, isQuick ? null : del);
  } else {
    const saveBtn = h('button', { class: 'btn', onclick: async () => {
      if (!hasContent()) { toast('Add a title first'); return; }
      await saveNow(); toast('Saved'); goBack();
    } }, id ? 'Save changes' : 'Save');
    const delBtn = currentId ? h('button', { class: 'btn danger', style: { marginTop: '10px' }, onclick: async () => {
      if (confirm('Delete this note?')) { await DB.deleteItem(cat, currentId); toast('Deleted'); navigate('#/cat/' + cat); }
    } }, 'Delete') : null;
    controls = h('div', { style: { marginTop: '18px' } }, saveBtn, delBtn);
  }

  const bar = appbar((id ? 'Edit ' : 'New ') + catSingular(cat), null, {
    back: async () => { if (autoSave) await saveNow(); goBack(); },
    home: async () => { if (autoSave) await saveNow(); navigate('#/'); }
  });
  const copyNote = copy ? h('div', { class: 'copy-note' },
    copy.note || ('⧉ Copy of “' + copy.from + '” — change the date or anything else, then Save. Nothing is saved until you do.')) : null;
  mount(screen(bar, h('div', null, copyNote, formHost, controls)));
}

/* ----- DETAIL ----- */
async function viewScreen(cat, id) {
  const item = await DB.getItem(cat, id);
  if (!item) { redirectReplace('#/cat/' + cat); return; } // deleted/missing — skip over it for Back
  const bar = appbar(catSingular(cat), null, {
    back: () => goBack(),
    action: h('div', { style: { display: 'flex', gap: '6px' } },
      h('button', { class: 'iconbtn', title: 'Share', onclick: () => shareCard(cat, item) }, '⤴'),
      h('button', { class: 'iconbtn', title: 'Edit', onclick: () => navigate('#/edit/' + cat + '/' + id) }, '✎'))
  });
  const host = h('div', null, h('div', { class: 'spinner' }));
  mount(screen(bar, host));
  const detail = await renderDetail(cat, item);
  host.innerHTML = '';
  host.appendChild(detail);
  // live-refresh shared trips/parties when the other person edits (e.g. ticks a packing item)
  if (SHARE_CATS.includes(cat) && item._shared) startLive(() => viewScreen(cat, id));
}

/* keys that hold arrays of image ids anywhere in a card's data */
const IMG_KEYS = ['imgs', 'images', 'ingredientImgs'];

/* deep-clone a card's data and strip private flags (image references are kept so photos can travel) */
function sanitizeForShare(obj) {
  const clone = JSON.parse(JSON.stringify(obj || {}));
  (function walk(o) {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (k.startsWith('_') || k === 'fav' || k === 'archived' || k === 'checked') { delete o[k]; continue; }
        walk(o[k]);
      }
    }
  })(clone);
  return clone;
}

/* gather every image id referenced inside a data tree */
function collectImageIds(data) {
  const ids = [];
  (function walk(o) {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (IMG_KEYS.includes(k) && Array.isArray(o[k])) { for (const v of o[k]) if (typeof v === 'string') ids.push(v); }
        else walk(o[k]);
      }
    }
  })(data);
  return ids;
}

/* swap old image ids for new ones (recipient re-saves the photos under their own account) */
function remapImageIds(data, map) {
  (function walk(o) {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        if (IMG_KEYS.includes(k) && Array.isArray(o[k])) o[k] = o[k].map(v => map[v] || v).filter(Boolean);
        else walk(o[k]);
      }
    }
  })(data);
}

/* tap Share on a card -> create a link the recipient opens in the app to add it */
async function shareCard(cat, item) {
  const data = sanitizeForShare(item.data || {});
  const name = summary(cat, data).title || 'a card';
  // bundle the actual photo data so it travels with the card
  const images = {};
  for (const id of collectImageIds(data)) {
    if (images[id]) continue;
    try { const d = await DB.getImage(id); if (d) images[id] = d; } catch (e) {}
  }
  let code;
  try { code = await DB.createShare({ cat, data, title: name, images }); }
  catch (e) { toast('Could not create the share link — the photos may be too large.'); return; }
  const url = location.origin + location.pathname + '?s=' + code;
  const text = 'I shared "' + name + '" with you from MyLife Hub. Open this link in the app to add it to yours:';
  if (navigator.share) {
    try { await navigator.share({ title: name, text, url }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Share link copied — paste it on WhatsApp'); }
  catch (e) { toast(url); }
}

/* opening a #/import/<code> link: confirm, then add the shared card to the signed-in user's app */
async function importScreen(code) {
  const bar = appbar('Shared card', null, { back: () => navigate('#/') });
  const host = h('div', null, h('div', { class: 'spinner' }));
  mount(screen(bar, host));
  let share = null;
  try { share = await DB.getShare(code); } catch (e) { share = null; }
  host.innerHTML = '';
  if (!share || !share.cat) {
    host.appendChild(h('div', { class: 'detail-card' },
      h('h3', null, 'Card not found'),
      h('div', { class: 'hint' }, 'This shared link is invalid or has been removed.')));
    return;
  }
  const where = catName(share.cat);
  const card = h('div', { class: 'detail-card' },
    h('h3', null, 'Add to your app?'),
    h('div', { class: 'hint', style: { margin: '6px 0 14px' } },
      '"' + (share.title || 'A card') + '" was shared with you. Add it to your ' + where + '?'),
    h('button', { class: 'btn', onclick: async () => {
      const btn = card.querySelector('.btn');
      btn.disabled = true; btn.textContent = 'Adding…';
      try {
        const data = sanitizeForShare(share.data || {});
        // re-save each bundled photo under MY account, then point the card at the new ids
        const incoming = share.images || {};
        const map = {};
        for (const oldId of collectImageIds(data)) {
          if (map[oldId] || !incoming[oldId]) continue;
          try { map[oldId] = await DB.saveImage(incoming[oldId]); } catch (e) {}
        }
        remapImageIds(data, map);
        await DB.saveItem({ cat: share.cat, data });
        toast('Added to your ' + where);
        navigate('#/cat/' + share.cat);
      } catch (e) { btn.disabled = false; btn.textContent = '✓ Add to my app'; toast('Could not add it. Try again.'); }
    } }, '✓ Add to my app'),
    h('button', { class: 'btn secondary', style: { marginTop: '8px' }, onclick: () => navigate('#/') }, 'No thanks'));
  host.appendChild(card);
}

/* ---- prefer Chrome for shared links (WhatsApp's in-app browser handles login/PWA poorly) ---- */
function isInAppBrowser() {
  const ua = navigator.userAgent || '';
  return /WhatsApp|FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|MicroMessenger|; wv\)/i.test(ua);
}
function isChrome() {
  const ua = navigator.userAgent || '';
  if (isInAppBrowser()) return false; // in-app webviews embed "Chrome/…" but aren't real Chrome
  if (/CriOS/i.test(ua)) return true; // Chrome on iOS
  return /Chrome\//i.test(ua) && !/; wv\)|Edg|EdgA|OPR|SamsungBrowser/i.test(ua);
}
function openInChrome(code) {
  const target = location.origin + location.pathname + '?s=' + code + '&here=1';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) {
    const u = new URL(target);
    location.href = 'intent://' + u.host + u.pathname + u.search +
      '#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(target) + ';end';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    location.href = target.replace(/^https/, 'googlechromes');
  } else {
    location.href = target;
  }
}
function showOpenInChrome(code) {
  const cont = () => { location.href = location.origin + location.pathname + '?s=' + code + '&here=1'; };
  mount(h('div', { class: 'auth-wrap' },
    h('div', { class: 'brand' },
      h('img', { src: 'icons/icon.svg' }),
      h('h1', null, 'MyLife Hub'),
      h('p', null, 'A card was shared with you.')),
    h('div', { class: 'auth-card' },
      h('h2', null, 'Open in Chrome'),
      h('div', { class: 'hint', style: { margin: '6px 0 16px' } },
        'For sign-in and adding the card to work, open this in Chrome rather than the in-app browser.'),
      h('button', { class: 'btn', onclick: () => openInChrome(code) }, 'Open in Chrome'),
      h('div', { class: 'auth-switch', style: { marginTop: '12px' } },
        h('a', { onclick: cont }, 'Continue in this browser')))));
  // Android intents carry a safe fallback URL, so auto-attempting won't strand the user
  if (/Android/i.test(navigator.userAgent || '')) setTimeout(() => openInChrome(code), 500);
}

/* ============================================================
   ROUTER
   ============================================================ */
function navigate(hash) { if (location.hash === hash) routeChanged(); else location.hash = hash; }
/* replace the current history entry (used to skip over a deleted item so the phone Back button doesn't loop) */
function redirectReplace(hash) { history.replaceState(null, '', hash); routeChanged(); }
/* in-app "‹" back = pop browser history, exactly like the phone's Back button.
   Navigations push history, so Back pops screen-by-screen to Home, then exits the app at Home. */
function goBack() {
  if (window.history.length > 1) window.history.back();
  else navigate('#/');
}

/* live re-render: re-run the current screen when shared data changes (skips while you're typing) */
let _liveUnsub = null;
function stopLive() { if (_liveUnsub) { try { _liveUnsub(); } catch (e) {} _liveUnsub = null; } }
function startLive(renderFn) {
  stopLive();
  let first = true, pending = false, timer = null;
  const typing = () => {
    const ae = document.activeElement;
    return !!(ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable));
  };
  const run = () => {
    pending = false;
    const y = window.scrollY; // a remote change: re-render but keep the scroll position
    _suppressScroll = true;
    Promise.resolve(renderFn()).finally(() => {
      setTimeout(() => { window.scrollTo(0, y); _suppressScroll = false; }, 80);
    });
  };
  /* A change that arrives while you are typing is held, not thrown away: it is
     drawn once you stop, after a pause long enough for your own last words to
     have been saved. Otherwise the two of you keep different pages. */
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (pending && !typing()) run(); }, 1800);
  };
  const unsub = DB.watchShared(() => {
    if (first) { first = false; return; } // initial snapshot is the data we just rendered
    if (typing()) { pending = true; later(); return; } // don't clobber active typing
    if (Date.now() - _lastLocalWrite < 2500) return; // my own change — already shown in place, don't rebuild
    run();
  });
  document.addEventListener('focusout', later);
  _liveUnsub = () => {
    try { unsub(); } catch (e) {}
    document.removeEventListener('focusout', later);
    clearTimeout(timer);
  };
}

/* ============================================================
   RUNNING — your watch's workouts, synced in from Strava.
   ------------------------------------------------------------
   The chain is: watch → Mi Fitness → Strava → /api/strava → here.
   It deliberately goes nowhere near Health Connect, which has no web
   API at all and would have forced an Android app into the middle of
   a web app just to act as a courier.

   Read-only: nothing on this screen is typed by hand, so there is no
   + button and no editor. Re-syncing is safe — each activity is stored
   under its Strava id, so the same workout can never land twice.
   ============================================================ */
const STRAVA_LS_KEY = 'mlh_strava_handoff'; // must match api/strava.js

function runFmtDist(m) {
  if (!m) return '';
  const km = m / 1000;
  return (km < 10 ? km.toFixed(2) : km.toFixed(1)) + ' km';
}
function runFmtDur(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  const hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
  return hh ? (hh + 'h ' + String(mm).padStart(2, '0') + 'm')
            : (mm + 'm ' + String(ss).padStart(2, '0') + 's');
}
/* min/km — the number a runner actually reads. Strava stores metres per
   second, which is how nobody has ever described a run. */
function runFmtPace(distanceM, movingSec) {
  if (!distanceM || !movingSec) return '';
  const secPerKm = movingSec / (distanceM / 1000);
  if (!isFinite(secPerKm) || secPerKm <= 0) return '';
  const mm = Math.floor(secPerKm / 60), ss = Math.round(secPerKm % 60);
  return mm + ':' + String(ss).padStart(2, '0') + '/km';
}
/* Strava's start_date_local carries a trailing "Z" but is already the local
   clock time the watch recorded. Parsing it as UTC would shift every workout
   by the timezone offset — an 7am run would read as 3pm here. */
function runLocalDate(iso) {
  if (!iso) return null;
  const d = new Date(String(iso).replace(/Z$/, ''));
  return isNaN(d.getTime()) ? null : d;
}
function runFmtWhen(iso) {
  const d = runLocalDate(iso);
  if (!d) return '';
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
}
function runEmoji(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('run')) return '🏃';
  if (t.includes('ride') || t.includes('cycl') || t.includes('bike')) return '🚴';
  if (t.includes('swim')) return '🏊';
  if (t.includes('walk') || t.includes('hike')) return '🚶';
  if (t.includes('weight') || t.includes('workout')) return '🏋️';
  return '🏅';
}

/* Coming back from Strava's consent page, the serverless callback has left the
   tokens in localStorage on this same origin. Picking them up here — rather
   than reading them out of the URL — keeps the refresh token out of the query
   string, out of browser history and out of any server log along the way. */
async function stravaClaimHandoff() {
  let raw = null;
  try { raw = localStorage.getItem(STRAVA_LS_KEY); } catch (e) {}
  if (!raw) return null;
  try { localStorage.removeItem(STRAVA_LS_KEY); } catch (e) {} // one-time use
  let p = null;
  try { p = JSON.parse(raw); } catch (e) { return { error: 'bad-handoff' }; }
  if (!p || p.error) return { error: (p && p.error) || 'bad-handoff' };
  if (!p.refreshToken) return { error: 'no-token' };
  try {
    const s = await DB.getSettings();
    await DB.saveSettings(Object.assign({}, s, {
      stravaRefresh: p.refreshToken,
      stravaAthlete: p.athleteName || '',
      stravaConnectedAt: p.at || Date.now()
    }));
  } catch (e) { return { error: 'save-failed' }; }
  return { ok: true };
}

/* Pull anything new from Strava and file it. Only activities newer than the
   newest one already held are requested, so a routine sync is one small call
   rather than a re-download of everything. */
async function stravaSync() {
  let s = {};
  try { s = await DB.getSettings(); } catch (e) {}
  if (!s.stravaRefresh) return { error: 'not-connected' };

  let existing = [];
  try { existing = await DB.listItems('running'); } catch (e) {}
  let after = 0;
  existing.forEach(it => {
    const t = Date.parse((it.data && it.data.start) || '');
    if (!isNaN(t)) after = Math.max(after, Math.floor(t / 1000));
  });

  let j = null;
  try {
    j = await fetch('/api/strava', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync', refresh_token: s.stravaRefresh, after })
    }).then(r => r.json());
  } catch (e) {
    return { error: 'offline', message: String((e && e.message) || e) };
  }
  if (!j || j.error) return { error: (j && j.error) || 'failed', message: j && j.message };

  const acts = Array.isArray(j.activities) ? j.activities : [];
  let saved = 0;
  for (const a of acts) {
    if (!a || !a.stravaId) continue;
    try { await DB.saveItem({ id: 'st_' + a.stravaId, cat: 'running', data: a }); saved++; } catch (e) {}
  }

  const patch = { stravaLastSync: Date.now() };
  // Strava can hand back a rotated refresh token; keeping the old one after
  // that point would lock the app out at the next sync.
  if (j.refreshToken && j.refreshToken !== s.stravaRefresh) patch.stravaRefresh = j.refreshToken;
  try { const s2 = await DB.getSettings(); await DB.saveSettings(Object.assign({}, s2, patch)); } catch (e) {}

  return { ok: true, added: saved };
}

function stravaErrorText(err, message) {
  if (err === 'not-configured') return 'Strava keys are not set on the server yet — add STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET in Vercel.';
  if (err === 'not-connected') return 'Not connected to Strava yet.';
  if (err === 'refresh-failed') return 'Strava refused the saved login. Tap Disconnect, then connect again.';
  if (err === 'offline') return 'No connection — try again when you have signal.';
  if (err === 'api-error') return 'Strava said: ' + (message || 'something went wrong');
  return message || String(err || 'Something went wrong');
}

async function renderRunningScreen(listEl) {
  // Arriving back from Strava's consent page lands us here with tokens waiting.
  const claimed = await stravaClaimHandoff();

  let settings = {};
  try { settings = await DB.getSettings(); } catch (e) {}
  let items = [];
  try { items = await DB.listItems('running'); } catch (e) {}

  const body = h('div', null);
  listEl.innerHTML = '';
  listEl.appendChild(body);

  const reload = async () => {
    try { settings = await DB.getSettings(); } catch (e) {}
    try { items = await DB.listItems('running'); } catch (e) {}
    draw();
  };

  const doSync = async (btn) => {
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Syncing…';
    const r = await stravaSync();
    btn.disabled = false; btn.textContent = label;
    if (r.ok) toast(r.added ? ('✅ ' + r.added + ' new ' + (r.added === 1 ? 'activity' : 'activities')) : 'Up to date');
    else toast('⚠ ' + stravaErrorText(r.error, r.message));
    await reload();
  };

  function connectCard() {
    return h('div', { class: 'detail-card', style: { padding: '22px 18px', textAlign: 'center' } },
      h('div', { style: { fontSize: '44px', lineHeight: '1' } }, '🏃'),
      h('div', { style: { fontWeight: '800', fontSize: '18px', margin: '10px 0 6px' } }, 'Bring your watch in'),
      h('div', { style: { color: 'var(--muted)', fontSize: '14px', lineHeight: '1.6', marginBottom: '18px' } },
        'Your watch sends workouts to Mi Fitness, Mi Fitness sends them to Strava, and this reads them from Strava. '
        + 'Distance, pace, duration and heart rate all come through.'),
      h('button', { class: 'btn', type: 'button', onclick: () => { location.href = '/api/strava?action=authorize'; } },
        'Connect Strava'),
      h('div', { class: 'hint', style: { marginTop: '14px' } },
        'You sign in on Strava\'s own page — MyLife Hub never sees your Strava password.'));
  }

  function summary(list) {
    // Last 7 days, because "this week" resets on a Monday and makes Sunday
    // evening look like a wasted week when it was anything but.
    const since = Date.now() - 7 * 864e5;
    const recent = list.filter(a => { const d = runLocalDate(a.startLocal || a.start); return d && d.getTime() >= since; });
    const dist = recent.reduce((n, a) => n + (a.distanceM || 0), 0);
    const time = recent.reduce((n, a) => n + (a.movingSec || 0), 0);
    const hrs = recent.filter(a => a.avgHr != null).map(a => a.avgHr);
    const avgHr = hrs.length ? Math.round(hrs.reduce((n, v) => n + v, 0) / hrs.length) : null;
    const cell = (big, small) => h('div', { style: { flex: '1', textAlign: 'center' } },
      h('div', { style: { fontSize: '19px', fontWeight: '800' } }, big),
      h('div', { style: { fontSize: '11.5px', color: 'var(--muted)', marginTop: '2px' } }, small));
    return h('div', { class: 'detail-card', style: { display: 'flex', padding: '14px 10px', marginBottom: '4px' } },
      cell(String(recent.length), 'sessions'),
      cell(dist ? runFmtDist(dist) : '—', 'distance'),
      cell(time ? runFmtDur(time) : '—', 'moving'),
      cell(avgHr == null ? '—' : (avgHr + ' bpm'), 'avg HR'));
  }

  function activityRow(a) {
    const bits = [];
    if (a.distanceM) bits.push(runFmtDist(a.distanceM));
    if (a.movingSec) bits.push(runFmtDur(a.movingSec));
    const pace = runFmtPace(a.distanceM, a.movingSec);
    if (pace) bits.push(pace);
    const hr = a.avgHr != null
      ? h('span', { style: { color: 'var(--red, #ff5d6c)' } }, '♥ ' + a.avgHr + (a.maxHr != null ? ' / ' + a.maxHr : '') + ' bpm')
      : h('span', { style: { color: 'var(--muted)' } }, 'no heart rate');
    return h('div', { class: 'row', style: { cursor: 'default' } },
      h('div', { style: { fontSize: '24px', width: '34px', textAlign: 'center', flex: '0 0 auto' } }, runEmoji(a.type)),
      h('div', { class: 'main' },
        h('div', { class: 'title' }, a.name || 'Activity'),
        h('div', { class: 'meta' }, runFmtWhen(a.startLocal || a.start)),
        h('div', { class: 'meta', style: { marginTop: '2px' } }, bits.join(' · ')),
        h('div', { class: 'meta', style: { marginTop: '2px' } }, hr)));
  }

  function draw() {
    body.innerHTML = '';
    if (!settings.stravaRefresh) { body.appendChild(connectCard()); return; }

    const list = items.map(it => it.data).filter(Boolean)
      .sort((a, b) => String(b.startLocal || b.start || '').localeCompare(String(a.startLocal || a.start || '')));

    const syncBtn = h('button', { class: 'btn small secondary', type: 'button' }, 'Sync now');
    syncBtn.onclick = () => doSync(syncBtn);
    const last = settings.stravaLastSync
      ? 'Last synced ' + new Date(settings.stravaLastSync).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })
      : 'Not synced yet';
    body.appendChild(h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', margin: '0 2px 12px' } },
      h('div', { style: { flex: '1', minWidth: '0' } },
        h('div', { style: { fontWeight: '700', fontSize: '14px' } }, settings.stravaAthlete || 'Strava connected'),
        h('div', { style: { fontSize: '11.5px', color: 'var(--muted)', marginTop: '2px' } }, last)),
      syncBtn));

    body.appendChild(summary(list));

    if (!list.length) {
      body.appendChild(h('div', { class: 'detail-card', style: { padding: '20px 18px', textAlign: 'center' } },
        h('div', { style: { fontSize: '15px', fontWeight: '700', marginBottom: '6px' } }, 'Nothing synced yet'),
        h('div', { style: { color: 'var(--muted)', fontSize: '13.5px', lineHeight: '1.6' } },
          'Record a workout on the watch, open Mi Fitness so it uploads, then tap Sync now. '
          + 'Only workouts recorded after you connected Mi Fitness to Strava will appear.')));
    } else {
      body.appendChild(h('div', { class: 'section-title' }, 'Activities'));
      const wrap = h('div', { class: 'list' });
      list.forEach(a => wrap.appendChild(activityRow(a)));
      body.appendChild(wrap);
    }

    const dis = h('button', { class: 'btn small danger', type: 'button', style: { marginTop: '18px' } }, 'Disconnect Strava');
    dis.onclick = async () => {
      if (!confirmDel('Disconnect Strava? Activities already synced stay in the app.')) return;
      try {
        const s = await DB.getSettings();
        await DB.saveSettings(Object.assign({}, s, { stravaRefresh: '', stravaAthlete: '', stravaLastSync: 0 }));
      } catch (e) {}
      toast('Disconnected');
      await reload();
    };
    body.appendChild(dis);
  }

  draw();

  // Just connected? Pull straight away so the screen isn't empty on arrival.
  if (claimed && claimed.ok) {
    toast('✅ Strava connected');
    const r = await stravaSync();
    if (r && r.error) toast('⚠ ' + stravaErrorText(r.error, r.message));
    await reload();
  } else if (claimed && claimed.error) {
    toast('⚠ Strava: ' + stravaErrorText(claimed.error));
  }
}

function routeChanged() {
  stopLive(); // drop any live listener from the previous screen
  stopWorldCup(); // drop the World Cup auto-refresh from the previous screen
  if (!CURRENT) {
    const v = location.hash.includes('signup') ? 'signup' : location.hash.includes('forgot') ? 'forgot' : 'login';
    mount(authScreen(v));
    return;
  }
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  // remove any stray FAB from previous screen
  const stale = $app().querySelector('.fab'); if (stale) stale.remove();

  // Access Vault: re-lock the moment we navigate anywhere outside it, so it always asks for the
  // password again on the next visit (editing/viewing its own cards stays unlocked).
  const inVault = (parts[0] === 'cat' || parts[0] === 'edit' || parts[0] === 'view') && parts[1] === 'vault';
  if (!inVault) vaultUnlocked = false;

  if (parts.length === 0) return void homeScreen();
  // Vault edit/detail routes are only reachable once the vault is unlocked.
  if ((parts[0] === 'edit' || parts[0] === 'view') && parts[1] === 'vault' && !vaultUnlocked) {
    return void navigate('#/cat/vault');
  }
  if (parts[0] === 'import') return void importScreen(parts[1]);
  if (parts[0] === 'settings') return void settingsScreen();
  if (parts[0] === 'calendar') return void calendarScreen(parts[1]);
  if (parts[0] === 'cat') return void listScreen(parts[1], parts[2], parts[3]);
  if (parts[0] === 'edit') return void editScreen(parts[1], parts[2]);
  if (parts[0] === 'view') return void viewScreen(parts[1], parts[2]);
  homeScreen();
}

/* ----- Connected apps: one pairing key that lets another app of yours (MyTrip)
   put trips straight onto My Schedule. The key lives in your own data, so
   clearing it here cuts every connected app off at once. ----- */
function makeConnectKey() {
  const b = new Uint8Array(24);
  (window.crypto || window.msCrypto).getRandomValues(b);
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function connectedAppsSection() {
  const wrap = h('div');
  let conn = null;              // { key, createdAt } once loaded
  let unread = false;           // the read itself failed — not the same thing
  const draw = () => {
    wrap.innerHTML = '';
    wrap.appendChild(h('div', { class: 'section-title' }, 'Connected apps'));
    wrap.appendChild(h('div', { class: 'hint', style: { margin: '2px 2px 10px' } },
      'MyTrip puts a trip straight onto My Schedule and keeps it in step, and reads back what else is on those days so it can tell you about a clash. It never changes anything else.'));
    if (unread) {
      // Offline, or Firestore said no. Showing the no-key screen here would
      // invite a tap that writes an empty key over a real one on the server
      // — which is how a working connection quietly dies.
      wrap.appendChild(h('div', { class: 'hint', style: { margin: '2px 2px 10px' } },
        'Could not read your connection settings just now. Nothing has changed. Try again when you are back online.'));
      wrap.appendChild(h('button', { class: 'btn small secondary', type: 'button', onclick: () => {
        unread = false; conn = null; draw(); load();
      } }, '↻ Try again'));
      return;
    }
    if (conn === null) { wrap.appendChild(h('div', { class: 'spinner' })); return; }

    // The way in that needs nothing pasted: MyTrip proves it is signed in as
    // you, and Google says whether that is true. This switch is how you say
    // no — it is the Disconnect button for a connection with no key in it.
    const allowed = conn.allowMyTrip !== false;
    const sw = h('button', { class: 'btn small ' + (allowed ? '' : 'secondary'), type: 'button' },
      allowed ? '✓ MyTrip is let in' : '✕ MyTrip is shut out');
    sw.onclick = async () => {
      const next = !(conn.allowMyTrip !== false);
      sw.disabled = true;
      try { await DB.saveItem({ id: '_connect', cat: '_connect', data: Object.assign({}, conn, { allowMyTrip: next }) }); }
      catch (e) { sw.disabled = false; toast('Could not save that'); return; }
      conn = Object.assign({}, conn, { allowMyTrip: next });
      toast(next ? 'MyTrip can sync again' : 'MyTrip is shut out');
      draw();
    };
    wrap.appendChild(h('div', { class: 'field' }, sw,
      h('div', { class: 'hint' }, allowed
        ? 'Signed in to MyTrip with this same email address? Then it works — nothing to paste. Tap to shut it out.'
        : 'MyTrip cannot sync or read, however it signs in. Tap to let it back in.')));
    if (!conn.key) {
      wrap.appendChild(h('div', { class: 'hint', style: { margin: '14px 2px 6px' } },
        'A pairing key is only needed for something that cannot sign in as you. MyTrip no longer needs one.'));
      wrap.appendChild(h('button', { class: 'btn secondary', type: 'button', onclick: async () => {
        const key = makeConnectKey();
        try { await DB.saveItem({ id: '_connect', cat: '_connect', data: Object.assign({}, conn, { key, createdAt: Date.now() }) }); }
        catch (e) { toast('Could not create a key'); return; }
        conn = Object.assign({}, conn, { key, createdAt: Date.now() });
        toast('Pairing key created');
        draw();
      } }, '🔗 Create a pairing key'));
      return;
    }
    // masked until you tap Show, like the Telegram token above it
    const box = h('input', { type: 'password', value: conn.key, readonly: 'readonly',
      autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false',
      style: { flex: '1', minWidth: '0', fontFamily: 'monospace', fontSize: '13px' } });
    const eye = h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
      onclick: () => { const show = box.type === 'password'; box.type = show ? 'text' : 'password'; eye.textContent = show ? 'Hide' : 'Show'; } }, 'Show');
    wrap.appendChild(h('div', { class: 'field' }, h('label', null, 'Pairing key'),
      h('div', { style: { display: 'flex', gap: '6px' } }, box, eye),
      h('div', { class: 'hint' }, 'Created ' + fmtDate(new Date(conn.createdAt || Date.now()).toISOString()) + '. Treat it like a password.')));
    wrap.appendChild(h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
      h('button', { class: 'btn small', type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(conn.key); toast('Key copied'); }
        catch (e) { box.type = 'text'; eye.textContent = 'Hide'; box.select(); toast('Copy it by hand — tap and hold'); }
      } }, '📋 Copy key'),
      h('button', { class: 'btn small secondary', type: 'button', onclick: async () => {
        if (!confirmDel('Create a new key? Any app using the old one stops syncing until you paste the new key into it.')) return;
        const key = makeConnectKey();
        try { await DB.saveItem({ id: '_connect', cat: '_connect', data: Object.assign({}, conn, { key, createdAt: Date.now() }) }); } catch (e) { toast('Could not replace the key'); return; }
        conn = Object.assign({}, conn, { key, createdAt: Date.now() });
        toast('New key created — paste it into MyTrip');
        draw();
      } }, '↻ New key'),
      h('button', { class: 'btn small secondary', type: 'button', onclick: async () => {
        if (!confirmDel('Clear the key? Anything using it stops syncing. MyTrip signs in as you and is not affected — use the switch above to shut that out. Trips already on your schedule stay.')) return;
        try { await DB.saveItem({ id: '_connect', cat: '_connect', data: Object.assign({}, conn, { key: '', createdAt: 0 }) }); } catch (e) { toast('Could not disconnect'); return; }
        conn = Object.assign({}, conn, { key: '', createdAt: 0 });
        toast('Disconnected');
        draw();
      } }, '✕ Disconnect')));
  };
  // A missing document means there is no key yet. A failed read means we do
  // not know, and must not write anything until we do.
  const load = () => DB.getItem('_connect', '_connect')
    .then(it => { conn = (it && it.data) || { key: '' }; unread = false; draw(); })
    .catch(() => { conn = { key: '' }; unread = true; draw(); });
  draw();
  load();
  return wrap;
}

/* Telegram setup block for Settings: token, find-chat-id, test */
function telegramSection(form) {
  const chatInput = h('input', { value: form.telegramChatId, placeholder: 'e.g. 123456789', oninput: e => form.telegramChatId = e.target.value, autocapitalize: 'none' });
  const findBtn = h('button', { class: 'btn small secondary', type: 'button', onclick: async () => {
    if (!form.telegramToken.trim()) { toast('Enter the bot token first'); return; }
    findBtn.textContent = 'Looking…';
    try {
      const r = await fetch('https://api.telegram.org/bot' + form.telegramToken.trim() + '/getUpdates').then(x => x.json());
      const upd = (r.result || []).reverse().find(u => (u.message && u.message.chat) || (u.channel_post && u.channel_post.chat));
      const chat = upd && ((upd.message && upd.message.chat) || (upd.channel_post && upd.channel_post.chat));
      if (!chat) { toast('Send any message to your bot first, then tap again'); }
      else { form.telegramChatId = String(chat.id); chatInput.value = form.telegramChatId; toast('Found chat ID: ' + form.telegramChatId); }
    } catch (e) { toast('Failed: ' + e.message); }
    findBtn.textContent = 'Find my chat ID';
  } }, 'Find my chat ID');
  const testBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    if (!form.telegramToken.trim() || !form.telegramChatId.trim()) { toast('Enter token and chat ID'); return; }
    try { await sendTelegram(form.telegramToken, form.telegramChatId, '✅ MyLife Hub — Telegram reminders are connected.'); toast('Sent! Check Telegram'); }
    catch (e) { toast('Failed: ' + e.message); }
  } }, 'Send test message');
  const moneyInput = h('input', { value: form.telegramMoneyChatId, placeholder: 'leave blank to use the chat above',
    oninput: e => form.telegramMoneyChatId = e.target.value, autocapitalize: 'none' });
  const findMoneyBtn = h('button', { class: 'btn small secondary', type: 'button', onclick: async () => {
    if (!form.telegramToken.trim()) { toast('Enter the bot token first'); return; }
    findMoneyBtn.textContent = 'Looking…';
    try {
      const r = await fetch('https://api.telegram.org/bot' + form.telegramToken.trim() + '/getUpdates').then(x => x.json());
      const upd = (r.result || []).reverse().find(u => (u.message && u.message.chat) || (u.channel_post && u.channel_post.chat));
      const chat = upd && ((upd.message && upd.message.chat) || (upd.channel_post && upd.channel_post.chat));
      if (!chat) toast('Message the money group from your bot first, then tap again');
      else { form.telegramMoneyChatId = String(chat.id); moneyInput.value = form.telegramMoneyChatId; toast('Found chat ID: ' + form.telegramMoneyChatId); }
    } catch (e) { toast('Failed: ' + e.message); }
    findMoneyBtn.textContent = 'Find the money chat ID';
  } }, 'Find the money chat ID');
  const testMoneyBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    const to = form.telegramMoneyChatId.trim() || form.telegramChatId.trim();
    if (!form.telegramToken.trim() || !to) { toast('Enter token and a chat ID'); return; }
    try { await sendTelegram(form.telegramToken, to, '💸 MyLife Hub — money reminders will come through here.'); toast('Sent! Check Telegram'); }
    catch (e) { toast('Failed: ' + e.message); }
  } }, 'Test the money chat');
  const help = h('details', { class: 'tg-help' },
    h('summary', null, 'How do I get a bot token & chat ID?'),
    h('ol', { class: 'help-list' },
      h('li', null, 'In Telegram, search for the user @BotFather (blue tick) and open the chat.'),
      h('li', null, 'Send the message /newbot, then follow its prompts: type a name, then a username that ends in “bot” (e.g. wing_reminders_bot).'),
      h('li', null, 'BotFather replies with a token that looks like 123456789:ABCdefGhIJ… — copy it and paste it in “Bot token” above.'),
      h('li', null, 'Already have a bot? Send /mybots to BotFather → pick your bot → API Token.'),
      h('li', null, 'Now open YOUR new bot and send it any message (e.g. “hi”) — this is needed before the next step.'),
      h('li', null, 'Come back here and tap “Find my chat ID”, then “Send test message” to confirm.')));
  return h('div', null,
    h('div', { class: 'section-title' }, 'Telegram reminders'),
    help,
    (() => { // masked like a password — tap Show to reveal while editing
      const tok = h('input', { type: 'password', value: form.telegramToken, placeholder: '123456:ABC-DEF…',
        oninput: e => form.telegramToken = e.target.value, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', style: { flex: '1', minWidth: '0' } });
      const eye = h('button', { class: 'btn small secondary', type: 'button', style: { flex: 'none' },
        onclick: () => { const show = tok.type === 'password'; tok.type = show ? 'text' : 'password'; eye.textContent = show ? 'Hide' : 'Show'; } }, 'Show');
      return h('div', { class: 'field' }, h('label', null, 'Bot token'),
        h('div', { style: { display: 'flex', gap: '6px' } }, tok, eye),
        h('div', { class: 'hint' }, 'From @BotFather (see guide above). Saved in your account only.'));
    })(),
    h('div', { class: 'field' }, h('label', null, 'Chat ID'), chatInput,
      h('div', { class: 'hint' }, 'Message your bot once, then tap “Find my chat ID”.')),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, findBtn, testBtn),
    h('div', { class: 'field', style: { marginTop: '14px' } }, h('label', null, 'Money chat ID (optional)'), moneyInput,
      h('div', { class: 'hint' }, 'Anything from Expenses — a bill about to go out, money owed coming due — goes here instead, so it is not mixed in with the rest. Make a second group (or a channel) with the same bot in it, message it once, and put its chat ID here. Leave it blank and money reminders go to the chat above like everything else.')),
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, findMoneyBtn, testMoneyBtn),
    h('div', { class: 'hint', style: { marginTop: '8px' } }, 'When set, due reminders are sent to Telegram (delivered to your phone even after you close the app, as long as the app was open when the reminder came due).'));
}

/* ----- SETTINGS ----- */
async function settingsScreen() {
  const s = await DB.getSettings();
  FRIENDS = Array.isArray(s.friends) ? s.friends : []; // so the grocery share box here can use the dropdown
  const form = { telegramChatId: s.telegramChatId || '', telegramMoneyChatId: s.telegramMoneyChatId || '', telegramToken: s.telegramToken || '', wcAlerts: s.worldcupAlerts !== false, tripReminders: Object.assign({}, s.tripReminders || {}) };
  const gShareObj = { sharedWith: (s.groceryShare || []).slice() }; // grocery sharing list lives in settings
  const friendsObj = { list: (s.friends || []).map(f => ({ name: f.name || '', email: f.email || '' })) };
  const friendsEditor = () => {
    const wrap = h('div');
    const draw = () => {
      wrap.innerHTML = '';
      friendsObj.list.forEach((f, i) => {
        wrap.appendChild(h('div', { class: 'sub-item' },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px' } },
            h('input', { class: 'grow', placeholder: 'Name (e.g. Mum)', value: f.name, oninput: e => f.name = e.target.value }),
            h('button', { class: 'del-x', type: 'button', onclick: () => { friendsObj.list.splice(i, 1); draw(); } }, '✕')),
          h('input', { type: 'email', autocapitalize: 'none', inputmode: 'email', placeholder: 'their login email', value: f.email, oninput: e => f.email = e.target.value.trim().toLowerCase() })));
      });
      wrap.appendChild(h('button', { class: 'btn ghost', type: 'button', onclick: () => { friendsObj.list.push({ name: '', email: '' }); draw(); } }, '+ Add friend'));
    };
    draw();
    return wrap;
  };
  const wcToggle = (() => {
    const lbl = () => (form.wcAlerts ? '✓ Premier League score alerts on' : 'Premier League score alerts off');
    const b = h('button', { class: 'btn small ' + (form.wcAlerts ? '' : 'secondary'), type: 'button' }, lbl());
    b.onclick = () => { form.wcAlerts = !form.wcAlerts; b.className = 'btn small ' + (form.wcAlerts ? '' : 'secondary'); b.textContent = lbl(); };
    return b;
  })();

  const generalTab = () => h('div', null,
    h('div', { class: 'hint', style: { margin: '2px 2px 14px' } }, 'All reminders are sent to your Telegram. Reminder timing for events, weekly schedules and to-do lists is set on each card.'),
    h('div', { class: 'section-title' }, 'Grocery list sharing'),
    h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Add the login email of anyone in your household. You\'ll all share ONE grocery list — whoever adds an item, everyone sees it. Stays on until you remove them here.'),
    shareWithEditor(gShareObj),
    h('div', { class: 'section-title' }, 'Premier League'),
    h('div', { class: 'hint', style: { margin: '2px 2px 8px' } }, 'Get live goal & full-time score updates pushed to your Telegram during matches.'),
    h('div', { class: 'field' }, wcToggle),
    telegramSection(form),
    connectedAppsSection());

  const tripsTab = () => h('div', null,
    h('div', { class: 'hint', style: { margin: '2px 2px 12px' } }, 'Choose which trip reminders you want. They apply to every trip and are sent to your Telegram, timed off that trip\'s departure, return flight, and hotel check-in/out.'),
    tripRemindersEditor(form.tripReminders));

  const friendsTab = () => h('div', null,
    h('div', { class: 'hint', style: { margin: '2px 2px 12px' } }, 'Save people once with their name + login email. Then anywhere you share (trips, parties, lists, grocery…) you can just pick them from a dropdown — no need to type the email each time.'),
    h('div', { class: 'section-title' }, 'Friends'),
    friendsEditor());

  const hiddenObj = { set: new Set(Array.isArray(s.hiddenCats) ? s.hiddenCats : []) };
  /* The category switches save themselves, so there is no Save to forget.
     Settings is ONE document and saveSettings replaces it whole, so each write
     merges into what is already stored rather than sending hiddenCats on its
     own — that would wipe the Telegram token, friends and the rest. Writes are
     queued, so flipping several switches quickly cannot race. */
  let catSave = Promise.resolve();
  const saveHidden = () => {
    LS.set('mln_hidden_' + ((CURRENT && CURRENT.uid) || 'anon'), [...hiddenObj.set]); // home draws from this mirror instantly
    catSave = catSave.then(async () => {
      try {
        const cur = await DB.getSettings();
        await DB.saveSettings(Object.assign({}, cur, { hiddenCats: [...hiddenObj.set] }));
      } catch (e) { toast('Could not save that'); }
    });
  };
  /* Leaving waits for a write still in the air, so going straight home cannot
     beat it and read the old list back. Never for long: a write that is stuck
     must not trap you on this screen. */
  const catSettled = () => Promise.race([catSave, new Promise(r => setTimeout(r, 1200))]);
  const categoriesTab = () => {
    const wrap = h('div', null,
      h('div', { class: 'hint', style: { margin: '2px 2px 14px' } }, 'Show or hide categories on your home menu, and see what each one does. Hiding a category only removes it from the menu — anything you saved in it stays and returns when you show it again. Changes here save themselves.'));
    CATS.filter(c => !c.hidden).forEach(c => {
      const g = CAT_GUIDE[c.key] || {};
      const toggle = h('button', { class: 'btn small', type: 'button', style: { flex: 'none' } });
      const card = h('div', { class: 'detail-card' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
          h('div', { style: { fontSize: '26px' } }, c.emoji),
          h('div', { style: { flex: '1', fontWeight: '700' } }, c.name),
          toggle),
        g.what ? h('div', { style: { color: 'var(--muted)', fontSize: '13px', lineHeight: '1.55', marginTop: '8px' } }, g.what) : null,
        g.unique ? h('div', { style: { fontSize: '13px', lineHeight: '1.55', marginTop: '6px' } },
          h('span', { style: { fontWeight: '700' } }, '✨ What makes it special: '), g.unique) : null,
        h('div', { style: { fontSize: '13px', lineHeight: '1.55', marginTop: '6px' } },
          h('span', { style: { fontWeight: '700' } }, '🔔 Reminders: '),
          g.reminders || 'None — this category never sends alerts.'));
      const paint = () => {
        const shown = !hiddenObj.set.has(c.key);
        toggle.textContent = shown ? '✓ Shown' : 'Hidden';
        toggle.className = 'btn small ' + (shown ? '' : 'secondary');
        card.style.opacity = shown ? '' : '.55';
      };
      toggle.onclick = () => { hiddenObj.set.has(c.key) ? hiddenObj.set.delete(c.key) : hiddenObj.set.add(c.key); paint(); saveHidden(); };
      paint();
      wrap.appendChild(card);
    });
    return wrap;
  };

  let tab = 'general';
  const tabsEl = h('div', { class: 'tabs' });
  const content = h('div');
  const drawTabs = () => {
    tabsEl.innerHTML = '';
    [['general', 'General'], ['categories', 'Categories'], ['friends', 'Friends']].forEach(([k, l]) =>
      tabsEl.appendChild(h('div', { class: 'tab' + (tab === k ? ' active' : ''), onclick: () => { tab = k; render(); } }, l)));
  };
  /* Categories write themselves, so a Save button on that tab would be a lie —
     it belongs to the other two, which still hold their changes until you tap
     it. Shown and hidden with the tab rather than removed, so the General and
     Friends tabs keep whatever you have typed into them. */
  const render = () => {
    drawTabs();
    content.innerHTML = '';
    content.appendChild(tab === 'general' ? generalTab() : tab === 'categories' ? categoriesTab() : friendsTab());
    saveBtn.style.display = tab === 'categories' ? 'none' : '';
  };

  const saveBtn = h('button', { class: 'btn', style: { marginTop: '18px' }, onclick: async () => {
    const friends = friendsObj.list.map(f => ({ name: (f.name || '').trim(), email: (f.email || '').trim().toLowerCase() })).filter(f => f.email);
    await DB.saveSettings({ telegramChatId: form.telegramChatId.trim(), telegramMoneyChatId: form.telegramMoneyChatId.trim(), telegramToken: form.telegramToken.trim(), worldcupAlerts: form.wcAlerts, tripReminders: form.tripReminders, friends, groceryShare: cleanEmails(gShareObj.sharedWith), groceryShareSet: true, hiddenCats: [...hiddenObj.set] });
    LS.set('mln_hidden_' + ((CURRENT && CURRENT.uid) || 'anon'), [...hiddenObj.set]); // home draws from this mirror instantly
    FRIENDS = friends;
    toast('Settings saved');
    startReminders();
    navigate('#/');
  } }, 'Save settings');
  render();

  const bar = appbar('Settings', null, {
    back: async () => { await catSettled(); goBack(); },
    home: async () => { await catSettled(); navigate('#/'); } });
  mount(screen(bar, h('div', null, tabsEl, content, saveBtn)));
}

/* ---------- in-app reminder engine ---------- */
let reminderTimer = null;
function startReminders() {
  if (reminderTimer) clearInterval(reminderTimer);
  reminderTimer = setInterval(checkReminders, 60000);
  currentPosition().then(p => saveLastLocation(p)); // capture location for the closed-app scheduler
  checkReminders();
}
async function checkReminders() {
  try {
    if (!CURRENT) return;
    const s = await DB.getSettings();
    if (!s.telegramToken || !s.telegramChatId) return; // reminders go to Telegram only
    const fire = (title, body) => {
      sendTelegram(s.telegramToken, s.telegramChatId, title + (body ? '\n' + body : '')).catch(() => {});
    };
    let _pos;
    const getMyPos = async () => (_pos !== undefined ? _pos : (_pos = await currentPosition()));
    const travelFor = async (d) => {
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return '';
      const pos = await getMyPos();
      if (!pos) return '';
      saveLastLocation(pos);
      const m = await drivingMetrics(pos, [d.lat, d.lng]);
      return ` You're about ${m.km.toFixed(1)} km away — roughly ${m.mins} min to get there.`;
    };
    const travelMinsFor = async (d) => {
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return null;
      const pos = await getMyPos();
      if (!pos) return null;
      saveLastLocation(pos);
      const m = await drivingMetrics(pos, [d.lat, d.lng]);
      return m.mins;
    };
    const now = Date.now();
    const events = [...await DB.listItems('events'), ...await DB.listItems('appointments')];
    for (const ev of events) {
      const d = ev.data || {};
      if (!d.when || d.done) continue;
      const t = new Date(d.when).getTime();
      if (isNaN(t) || now >= t) continue;
      const mins = Math.round((t - now) / 60000);
      const at = fmtTimeOnly(d.when);
      const title = d.title || 'your event';
      const lead1 = (parseInt(d.startRemindMin, 10) > 0 ? parseInt(d.startRemindMin, 10) : 60) * 60000;
      const lead2 = (parseInt(d.startRemind2Min, 10) > 0 ? parseInt(d.startRemind2Min, 10) : 15) * 60000;
      let changed = false;
      if (d.startReminder !== false && now >= t - lead1 && d._notifiedFor !== d.when) {
        const msg = mins > 0
          ? (`Hey, ${title} is coming up in ${mins} minute${mins === 1 ? '' : 's'}. ` + (d.location ? `Don't forget to be at ${d.location} by ${at}.` : `It starts at ${at}.`))
          : (`Hey, ${title} is starting now${d.location ? ` at ${d.location}` : ''}.`);
        fire(msg + (await travelFor(d)), '', 'ev-' + ev.id);
        d._notifiedFor = d.when; changed = true;
      }
      if (d.startReminder2 === true && now >= t - lead2 && d._notifiedHalf !== d.when) {
        fire(`Hey, are you on your way to ${title}? It's at ${at}.` + (await travelFor(d)), '', 'evh-' + ev.id);
        d._notifiedHalf = d.when; changed = true;
      }
      if (changed) await DB.saveItem(ev);
    }
    // to-do due dates: nudge once a day from (eta - list's leadDays) through the due date
    const todayStr = localDateStr(new Date());
    const todayMid = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    const nowD = new Date();
    const nowHM = String(nowD.getHours()).padStart(2, '0') + ':' + String(nowD.getMinutes()).padStart(2, '0');
    const todos = await DB.listItems('todo');
    for (const td of todos) {
      const items = (td.data || {}).items || [];
      const remindTime = (td.data || {}).remindTime || ''; // HH:MM; empty = any time
      if (remindTime && nowHM < remindTime) continue; // not yet time today
      let changed = false;
      items.forEach((it, idx) => {
        if (!it.eta || it.checked) return;
        if (todayStr === it.eta && it._notified !== todayStr) { // remind on the due date only
          const [y, m, dd] = it.eta.split('-').map(Number);
          const daysLeft = Math.round((new Date(y, m - 1, dd) - todayMid) / 86400000);
          const due = daysLeft > 0 ? ('due in ' + daysLeft + ' day' + (daysLeft > 1 ? 's' : '')) : 'due today';
        fire(`Hey, don't forget: ${it.name || 'your to-do'} is ${due} (${fmtDate(it.eta)}).`, '', 'todo-' + td.id + '-' + idx);
          it._notified = todayStr;
          changed = true;
        }
      });
      if (changed) await DB.saveItem(td);
    }
    // weekly schedule reminders are sent ONLY by the server (api/send-reminders), never from the
    // app — otherwise the app + the 5-min cron can both send the same one and you get duplicates.
    // We still materialise the activities so the Upcoming screen is up to date.
    await generateActivities();
  } catch (e) { /* ignore */ }
}
function localDateStr(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function etaMinusDays(etaStr, days) {
  const [y, m, dd] = etaStr.split('-').map(Number);
  const d = new Date(y, m - 1, dd); d.setDate(d.getDate() - days);
  return localDateStr(d);
}

/* ============================================================
   BOOT
   ============================================================ */
export async function startApp() {
  await initStorage();
  // Convenience: on localhost in local mode, auto-sign-in a test user so the
  // developer/tester skips the login screen. Never triggers on the deployed site.
  if (MODE === 'local' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !LS.get('mln_session', null)) {
    const email = 'test@local';
    LS.set('mln_session', { uid: 'local_' + (await sha256(email)).slice(0, 16), email });
  }
  // Shared-card links arrive as ?s=<code>. Try to hand off to Chrome unless we're already
  // in Chrome / a normal browser (?here=1 means the user chose to stay put).
  const sp = new URLSearchParams(location.search);
  const shareCode = sp.get('s');
  if (shareCode) {
    if (!sp.get('here') && isInAppBrowser() && !isChrome()) { showOpenInChrome(shareCode); return; }
    history.replaceState(null, '', location.pathname + '#/import/' + shareCode);
  }
  Auth.onChange(() => { routeChanged(); if (CURRENT) startReminders(); });
  window.addEventListener('hashchange', routeChanged);
  // register service worker (PWA install) + auto-update to newest deploy
  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js').then((reg) => reg.update()).catch(() => {});
  }
}
