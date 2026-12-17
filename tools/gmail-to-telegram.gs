/**
 * Andrea — a Gmail watcher that talks to you on Telegram.
 * Runs inside your own Google account. It only reads: nothing is ever sent,
 * deleted, labelled or changed in your mailbox.
 *
 * Setup:
 *   1. https://script.google.com → New project
 *   2. Paste this whole file, fill in the settings below
 *   3. Save, run testTelegram once, approve the permission prompt
 *   4. Clock icon (Triggers) → Add trigger → checkMail · Time-driven ·
 *      Minutes timer · Every 15 minutes
 */

// ----- settings -------------------------------------------------------------
const TELEGRAM_TOKEN = 'PASTE_YOUR_BOT_TOKEN';
const CHAT_ID        = 'PASTE_YOUR_CHAT_ID';
const QUERY          = 'label:office newer_than:1d';
const BOT_NAME       = 'Andrea';
const OWNER_NAME     = 'Wing';
const MAX_PER_RUN    = 5;      // most emails to bring you in one run
const MAX_CHARS      = 8000;   // most of one email's body to send
// ----------------------------------------------------------------------------

/* Telegram refuses anything over 4096 characters, so a long email goes as
   several messages rather than being cut off. */
const TG_LIMIT = 3900;

function greeting() {
  const hour = Number(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'H'));
  if (hour < 5)  return 'You are up late, ' + OWNER_NAME;
  if (hour < 12) return 'Morning, ' + OWNER_NAME;
  if (hour < 18) return 'Afternoon, ' + OWNER_NAME;
  return 'Evening, ' + OWNER_NAME;
}

/* A few ways of saying the same thing, so she does not read like a robot
   repeating one line. Rotates by date rather than at random. */
function opener(who, n) {
  const lines = [
    greeting() + ' — something just came in from ' + who + '.',
    who + ' has just written to you, ' + OWNER_NAME + '.',
    greeting() + '. New mail from ' + who + ' for you.',
    'This just landed from ' + who + '.',
    OWNER_NAME + ', ' + who + ' needs your eyes on this one.'
  ];
  return lines[n % lines.length];
}

function checkMail() {
  const props = PropertiesService.getScriptProperties();
  let seen = [];
  try { seen = JSON.parse(props.getProperty('seen') || '[]'); } catch (e) { seen = []; }
  const known = {};
  seen.forEach(function (id) { known[id] = true; });

  const firstRun = props.getProperty('seen') === null;

  const threads = GmailApp.search(QUERY, 0, 25);
  const fresh = [];
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (m) {
      const id = m.getId();
      if (!known[id]) fresh.push({ id: id, msg: m, at: m.getDate().getTime() });
    });
  });

  fresh.sort(function (a, b) { return a.at - b.at; });

  const due = firstRun ? 0 : Math.min(fresh.length, MAX_PER_RUN);

  let sent = 0;
  fresh.forEach(function (f) {
    known[f.id] = true;
    if (firstRun || sent >= MAX_PER_RUN) return;
    const m = f.msg;
    const who = m.getFrom().replace(/<[^>]*>/g, '').replace(/"/g, '').trim();

    // Mail written as HTML leaves long runs of blank lines behind; squeeze them
    // so the message reads the way it looked in Gmail.
    let body = m.getPlainBody().replace(/\r/g, '').replace(/[ \t]+\n/g, '\n');
    body = body.replace(/\n{3,}/g, '\n\n').trim();
    let cut = false;
    if (body.length > MAX_CHARS) { body = body.slice(0, MAX_CHARS); cut = true; }

    // Only the first of a batch gets a greeting; the rest just carry on, the
    // way a person would rather than greeting you five times in a row.
    const head = (sent === 0)
      ? opener(who || m.getFrom(), new Date().getDate())
      : 'Also from ' + (who || m.getFrom()) + ':';

    const more = (due > 1 && sent === 0)
      ? '\n\n(' + due + ' came in — here they are.)'
      : '';

    const text = '📧 ' + head + more +
                 '\n\n' + m.getSubject() +
                 '\n\n' + body +
                 (cut ? '\n\n… that is as much as I can fit — the rest is in Gmail.' : '');
    try { send(text); sent++; } catch (e) { console.log('failed: ' + e.message); }
  });

  const ids = Object.keys(known).slice(-300);
  props.setProperty('seen', JSON.stringify(ids));
  console.log(firstRun ? ('first run - learned ' + fresh.length) : ('sent ' + sent));
}

/* Posts one message. Telegram renders *bold* only when asked to, but it
   rejects the WHOLE message if the text holds an unbalanced * or _ or [ —
   easy to hit in forwarded mail and signatures. So: ask for Markdown, and if
   Telegram complains about parsing, send the same text again as plain.
   Formatting is worth having; losing an email to it is not. */
function post(text, markdown) {
  const payload = { chat_id: CHAT_ID, text: text };
  if (markdown) payload.parse_mode = 'Markdown';
  const res = UrlFetchApp.fetch('https://api.telegram.org/bot' + TELEGRAM_TOKEN + '/sendMessage', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  return JSON.parse(res.getContentText());
}

/* Splits on a line break near the limit where it can, so a message never
   breaks in the middle of a word. */
function send(text) {
  const parts = [];
  let rest = String(text);
  while (rest.length > TG_LIMIT) {
    let at = rest.lastIndexOf('\n', TG_LIMIT);
    if (at < TG_LIMIT * 0.6) at = TG_LIMIT;   // nowhere sensible to break
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n+/, '');
  }
  if (rest.length) parts.push(rest);

  parts.forEach(function (p, i) {
    let body = post(p, true);
    if (!body.ok && /pars|entity|markdown/i.test(body.description || '')) body = post(p, false);
    if (!body.ok) throw new Error('Telegram: ' + (body.description || 'failed'));
    if (i < parts.length - 1) Utilities.sleep(400);   // keep Telegram's order
  });
}

function testTelegram() {
  send(greeting() + '. ' + BOT_NAME + ' here.\n\n' +
       'I am watching your Office mail from now on. Anything you label Office, ' +
       'I will bring straight to you here.');
}

function resetMemory() {
  PropertiesService.getScriptProperties().deleteProperty('seen');
  console.log('memory cleared - the next run will learn silently');
}
