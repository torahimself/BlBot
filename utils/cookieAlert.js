'use strict';
// DMs the bot's owner when the X or Instagram cookies (or the Apify account) stop working, so it's noticed before embeds or the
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
  instagram_age: { label: 'Instagram', file: 'data/instagram_cookies.txt', site: 'instagram.com', breaks: 'Only age-restricted Instagram posts are affected: they fall back to a plain preview link until this is fixed.' },
  // Instagram through Apify (utils/social/apify.js): not cookies, but the same person has to act.
  apify_limit: {
    label: 'Apify limit', repeatMs: 7 * 24 * 60 * 60 * 1000,
    text: '⚠️ **The monthly Apify limit is used up.**\nInstagram posts may come out incomplete, or as a plain preview link, until it resets. YouTube Shorts may stay as normal links.\n\n' +
      '**Fix:** wait for the next monthly cycle, or upgrade the plan at <https://console.apify.com/billing>. The bot starts using Apify again by itself.',
  },
  apify_token: {
    label: 'Apify token',
    text: '⚠️ **Apify refused the bot\'s token.**\nInstagram posts may come out incomplete, or as a plain preview link, until this is fixed. YouTube Shorts may stay as normal links.\n\n' +
      '**Fix:** copy the API token from <https://console.apify.com/settings/integrations>, put it in `.env` on PebbleHost as `APIFY_TOKEN`, and restart the bot.',
  },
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
  const n = NAMES[service] || { label: service, file: 'the cookie file', site: service, breaks: '' };
  if (prev && prev.alertedAt && now - prev.alertedAt < (n.repeatMs || REPEAT_MS)) return false;
  st[service] = { alertedAt: now };
  save(st);
  console.warn(`[CookieAlert] ${n.label}${n.text ? '' : ' cookies'} failed: ${String(reason).slice(0, 200)}`);
  if (!client) return false;
  try {
    const user = await client.users.fetch(ALERT_USER_ID);
    await user.send(
      (n.text ? `${n.text}\n` : `⚠️ **The ${n.label} cookies stopped working.**\n${n.breaks}\n\n` +
      `**Fix:** log into ${n.site} in your browser, export the cookies again, and upload them on PebbleHost as \`${n.file}\`. No restart needed.\n`) +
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
