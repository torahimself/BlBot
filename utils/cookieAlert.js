'use strict';
// DMs the bot's owner when the X or Instagram cookies stop working, so it's noticed before embeds or the
// tracker quietly break. One DM per service, then quiet until the cookies have worked again (or 12 hours
// passed). Remembered in data/cookie_alerts.json so a restart doesn't send it again.

const fs = require('fs');
const path = require('path');

const ALERT_USER_ID = '1498610562819690616';
const REPEAT_MS = 12 * 60 * 60 * 1000;
const FILE = path.join(__dirname, '../data/cookie_alerts.json');

const NAMES = {
  x: { label: 'X / Twitter', file: 'data/twitter_cookies.txt', site: 'x.com', breaks: 'The Twitter tracker stops posting until this is fixed.' },
  instagram: { label: 'Instagram', file: 'data/instagram_cookies.txt', site: 'instagram.com', breaks: 'Instagram photo posts fall back to a plain preview link until this is fixed.' },
};

let client = null;
function setClient(c) { if (c && !client) client = c; }

function load() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } }
function save(st) {
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(st, null, 2)); } catch { /* best effort */ }
}

/** The cookies for `service` ('x' | 'instagram') just failed. */
async function alert(service, reason, now = Date.now()) {
  const st = load();
  const prev = st[service];
  if (prev && prev.alertedAt && now - prev.alertedAt < REPEAT_MS) return false;
  st[service] = { alertedAt: now };
  save(st);
  const n = NAMES[service] || { label: service, file: 'the cookie file', site: service, breaks: '' };
  console.warn(`[CookieAlert] ${n.label} cookies failed: ${String(reason).slice(0, 200)}`);
  if (!client) return false;
  try {
    const user = await client.users.fetch(ALERT_USER_ID);
    await user.send(
      `⚠️ **The ${n.label} cookies stopped working.**\n${n.breaks}\n\n` +
      `**Fix:** log into ${n.site} in your browser, export the cookies again, and upload them on PebbleHost as \`${n.file}\`. No restart needed.\n` +
      `-# Reason: ${String(reason).slice(0, 300)}`
    );
    return true;
  } catch (err) {
    console.warn('[CookieAlert] Could not send the DM:', err.message);
    return false;
  }
}

/** The cookies for `service` worked: the next failure alerts again right away. */
function ok(service) {
  const st = load();
  if (st[service]) { delete st[service]; save(st); }
}

module.exports = { alert, ok, setClient, ALERT_USER_ID };
