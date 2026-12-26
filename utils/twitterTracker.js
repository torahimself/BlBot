'use strict';

const fs   = require('fs');
const path = require('path');
const { Scraper } = require('@the-convocation/twitter-scraper');
const cookieAlert = require('./cookieAlert.js');
const { TextDisplayBuilder, MessageFlags } = require('discord.js');
const { buildTweetCard, prepareMedia, decodeEntities } = require('./social/tweetCard.js');
const { uploadLimit } = require('./social/media.js');
const { setAccountFetcher } = require('./social/fxtwitter.js');

// ── Config ────────────────────────────────────────────────────────────────────
// All posts go to the same CHANNEL_ID.
const CHANNEL_ID = '1437107048348123136';

// The accounts are managed with /xaccounts and kept in data/twitter_accounts.json.
// This list is only what that file starts with.
const FIRST_ACCOUNTS = [
  { username: 'Michael8uo2', displayName: 'Mori' },
  { username: 'Emmaoinkk',   displayName: 'Emma 🐷' },
  { username: 'vxard8',      displayName: 'Vxard' },
  { username: 'vxard9',      displayName: 'Vxard' },
  { username: 'th1x8',       displayName: 'th1x8' },
  { username: 'g1n4aa',      displayName: 'g1n4aa' },
  { username: 'xard85',      displayName: 'xard85' },
];

// Post the account's own threads (a reply to their own post)? Replies to other
// people are always skipped.
const INCLUDE_SELF_THREADS = true;

// Each account is polled on its OWN schedule, offset from the others, so one
// account having an issue does not delay the others.
const BASE_INTERVAL_MS = 20 * 60 * 1000;      // 20 min
const JITTER_MS        = 5 * 60 * 1000;       // + up to 5 min random
const MAX_BACKOFF_MS   = 3 * 60 * 60 * 1000;  // backoff cap 3h
const MIN_BACKOFF_MS   = 10 * 60 * 1000;      // first backoff step 10 min
const AUTH_RETRY_MS    = 15 * 60 * 1000;      // re-check cookies every 15 min while logged out
const MAX_NEW_PER_POLL = 5;
const PROFILE_TTL_MS   = 6 * 60 * 60 * 1000;  // refresh name/avatar every 6h

const ACCOUNTS_FILE = process.env.BL_X_ACCOUNTS_FILE || path.join(__dirname, '../data/twitter_accounts.json');
const STATE_FILE = path.join(__dirname, '../data/twitter_tracker.json');

// ── Cookie-based auth ──────────────────────────────────────────────────────────
// Upload your X/Twitter cookies via Pebble File Manager as:  data/twitter_cookies.txt
// (Netscape cookies.txt format, e.g. from the "Get cookies.txt LOCALLY"
// extension while logged into x.com). The file is re-read automatically when
// it changes, so fresh cookies work WITHOUT restarting the bot.
//
// ⚠️ This file is equivalent to being logged into that X account. It's in
// .gitignore; treat it like a password and ideally use a secondary account.
const TWITTER_COOKIES_FILE = path.join(__dirname, '../data/twitter_cookies.txt');

function parseNetscapeCookiesFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^﻿/, '');
  const cookieStrings = [];
  for (let line of raw.split(/\r?\n/)) {
    line = line.trim();
    if (!line) continue;
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length);
    else if (line.startsWith('#')) continue;
    const cols = line.split('\t');
    if (cols.length < 7) continue;
    const name = cols[5];
    const value = cols.slice(6).join('\t').trim();
    if (!name) continue;
    cookieStrings.push(`${name}=${value}`);
  }
  return cookieStrings;
}

let scraper = new Scraper();
let scraperReady = false;
let cookiesMtime = 0;
let authTimer = null;

async function initScraper() {
  if (!fs.existsSync(TWITTER_COOKIES_FILE)) {
    console.error('🐦 [TwitterTracker] Missing data/twitter_cookies.txt — upload your X/Twitter cookies via Pebble File Manager. See comments in utils/twitterTracker.js.');
    return false;
  }
  try {
    cookiesMtime = fs.statSync(TWITTER_COOKIES_FILE).mtimeMs;
    const cookieStrings = parseNetscapeCookiesFile(TWITTER_COOKIES_FILE);
    const names = cookieStrings.map((c) => c.split('=')[0]);
    if (!names.includes('auth_token') || !names.includes('ct0')) {
      console.error('🐦 [TwitterTracker] data/twitter_cookies.txt has no auth_token/ct0 cookie — export it again while logged into x.com (Netscape format).');
      cookieAlert.alert('x', 'the cookie file has no auth_token/ct0 cookie (exported while logged out?)');
      return false;
    }
    scraper = new Scraper();      // fresh cookie jar, so old/expired cookies don't linger
    await scraper.setCookies(cookieStrings);

    // isLoggedIn() only checks that the cookies exist, so make one real request
    // to be sure they still work.
    const probe = scraper.getTweets((listAccounts()[0] || FIRST_ACCOUNTS[0]).username, 1);
    try { await probe.next(); } finally { probe.return().catch(() => {}); }
    console.log('🐦 [TwitterTracker] ✅ Authenticated via cookies.');
    cookieAlert.ok('x');
    return true;
  } catch (err) {
    console.error(`🐦 [TwitterTracker] Cookie login failed (${String(err.message).slice(0, 200)}). Cookies may be expired — re-export and re-upload data/twitter_cookies.txt.`);
    if (isAuthError(err)) cookieAlert.alert('x', String(err.message).slice(0, 200));
    return false;
  }
}

// While logged out, keep re-trying (and pick up a newly uploaded cookie file).
function scheduleAuthRetry() {
  if (authTimer) return;
  authTimer = setTimeout(async () => {
    authTimer = null;
    scraperReady = await initScraper();
    if (!scraperReady) scheduleAuthRetry();
  }, AUTH_RETRY_MS);
}

function isAuthError(err) {
  return /\b(401|403)\b|unauthori[sz]ed|Could not authenticate|AuthenticationError|forbidden|bad guest token/i.test(String(err && (err.name + ' ' + err.message)));
}

// ── Persistence ───────────────────────────────────────────────────────────────
// { "Michael8uo2": { lastTweetId, backoffMs, failCount } }
function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {};
  } catch (e) {
    console.error('[TwitterTracker] State file unreadable, starting fresh:', e.message);
  }
  return {};
}

function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    const tmp = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);    // atomic: a crash mid-write can't corrupt the file
  } catch (e) {
    console.error('[TwitterTracker] State save error:', e.message);
  }
}

// ── The list of accounts (/xaccounts) ─────────────────────────────────────────
let accounts = null;
function listAccounts() {
  if (accounts) return accounts;
  try {
    const saved = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
    if (!Array.isArray(saved)) throw new Error('not a list');
    accounts = saved.filter((a) => a && cleanUsername(a.username)).map((a) => ({ username: a.username, displayName: a.displayName || a.username }));
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('[TwitterTracker] Account list unreadable, using the first list:', e.message);
    accounts = FIRST_ACCOUNTS.map((a) => ({ ...a }));
  }
  return accounts;
}

function saveAccounts() {
  fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
  fs.writeFileSync(`${ACCOUNTS_FILE}.tmp`, JSON.stringify(accounts, null, 2));
  fs.renameSync(`${ACCOUNTS_FILE}.tmp`, ACCOUNTS_FILE);
}

/** "@name", "name" or a profile link → "name"; null when it isn't an X name. */
function cleanUsername(input) {
  const s = String(input || '').trim().replace(/^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
  return /^\w{1,15}$/.test(s) ? s : null;
}
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

function addAccount(username, displayName) {
  const list = listAccounts();
  const have = list.find((a) => sameName(a.username, username));
  if (have) return { ok: false, message: `@${have.username} is already on the list.` };
  const account = { username, displayName: String(displayName || '').trim() || username };
  list.push(account);
  saveAccounts();
  if (live) scheduleAccountLoop(account, live.client, live.state, 5_000);
  return { ok: true, account };
}

function removeAccount(username) {
  const list = listAccounts();
  const i = list.findIndex((a) => sameName(a.username, username));
  if (i === -1) return { ok: false, message: `@${username} is not on the list.` };
  const [account] = list.splice(i, 1);      // its loop sees it is gone and stops
  saveAccounts();
  // Forget the bookmark, so adding it again later doesn't repost everything since.
  if (live) { delete live.state[account.username]; saveState(live.state); }
  return { ok: true, account };
}

function getAccountState(state, username) {
  const existing = state[username];
  if (typeof existing === 'string') state[username] = { lastTweetId: existing, backoffMs: 0, failCount: 0 };
  else if (!existing || typeof existing !== 'object') state[username] = { lastTweetId: null, backoffMs: 0, failCount: 0 };
  return state[username];
}

const isNumericId = (v) => typeof v === 'string' && /^\d+$/.test(v);
function compareIds(a, b) {
  if (isNumericId(a) && isNumericId(b)) { const x = BigInt(a), y = BigInt(b); return x === y ? 0 : x > y ? 1 : -1; }
  return String(a).localeCompare(String(b));
}

// ── Profile (real name + avatar) ──────────────────────────────────────────────
const profileCache = new Map();
async function getProfile(account) {
  const hit = profileCache.get(account.username);
  if (hit && Date.now() - hit.at < PROFILE_TTL_MS) return hit;
  let avatar = null;
  try {
    const p = await scraper.getProfile(account.username);
    avatar = p && p.avatar ? p.avatar.replace('_normal.', '_200x200.') : null;
  } catch (err) {
    console.warn(`[TwitterTracker] profile fetch failed for @${account.username}: ${err.message}`);
  }
  const entry = { avatar: avatar || (hit && hit.avatar) || `https://unavatar.io/x/${account.username}`, at: Date.now() };
  if (profileCache.size > 300) profileCache.clear();
  profileCache.set(account.username, entry);
  return entry;
}

// ── Scraper tweet → card tweet ────────────────────────────────────────────────
// Replaces t.co links with the real link, drops the t.co link that only points
// at attached media, decodes &amp; etc.
function cleanText(t) {
  const raw = t.__raw_UNSTABLE || {};
  let text = t.text || '';
  for (const u of (raw.entities?.urls || [])) {
    if (u.url && u.expanded_url) text = text.split(u.url).join(u.expanded_url);
  }
  for (const m of (raw.extended_entities?.media || raw.entities?.media || [])) {
    if (m.url) text = text.split(m.url).join('');
  }
  text = text.replace(/https?:\/\/t\.co\/\w+$/g, '');
  return decodeEntities(text).trim();
}

function mediaFrom(t) {
  const raw = t.__raw_UNSTABLE || {};
  const rawMedia = raw.extended_entities?.media || [];
  const photos = (t.photos || []).map((p) => ({ url: p.url ? `${p.url}?name=large` : null, alt: p.alt_text || null })).filter((p) => p.url);
  const videos = [];
  for (const m of rawMedia) {
    if (m.type !== 'video' && m.type !== 'animated_gif') continue;
    const variants = (m.video_info?.variants || [])
      .filter((v) => v.content_type === 'video/mp4' && v.url)
      .map((v) => ({ url: v.url, bitrate: v.bitrate || 0 }));
    if (variants.length) videos.push({ type: m.type === 'animated_gif' ? 'gif' : 'video', thumbnail: m.media_url_https, variants });
  }
  if (!videos.length) {
    for (const v of (t.videos || [])) if (v.url) videos.push({ type: 'video', thumbnail: v.preview, variants: [{ url: v.url, bitrate: 1 }] });
  }
  return { photos, videos };
}

function toCardTweet(t, account, profile) {
  const handle = t.username || account.username;
  const { photos, videos } = mediaFrom(t);
  const q = t.quotedStatus;
  return {
    id: t.id,
    url: t.permanentUrl || `https://x.com/${handle}/status/${t.id}`,
    text: cleanText(t),
    createdAt: t.timeParsed || (t.timestamp ? new Date(t.timestamp * 1000) : null),
    author: { name: account.displayName || t.name || handle, handle, avatar: profile.avatar },
    stats: { replies: t.replies, reposts: t.retweets, likes: t.likes, views: t.views },
    photos, videos,
    quote: q && q.id ? {
      id: q.id,
      url: q.permanentUrl || `https://x.com/${q.username}/status/${q.id}`,
      text: cleanText(q),
      author: { name: q.name || q.username, handle: q.username },
      ...mediaFrom(q),
    } : null,
    replyingTo: null,
    sensitive: !!t.sensitiveContent,
  };
}

// ── Fetch timeline for one account ────────────────────────────────────────────
async function fetchTimeline(account) {
  const username = account.username;
  const raw = [];
  for await (const tweet of scraper.getTweets(username, 15)) {
    raw.push(tweet);
    if (raw.length >= 15) break;
  }

  const tweets = [];
  for (const t of raw) {
    if (!t.id || t.isPin || t.isRetweet) continue;
    if (t.isReply) {
      const to = t.__raw_UNSTABLE?.in_reply_to_screen_name;
      const selfThread = INCLUDE_SELF_THREADS && to && to.toLowerCase() === username.toLowerCase();
      if (!selfThread) continue;
    }
    // A pinned tweet can still show up again lower down; isPin covers the
    // flagged copy, the id check below covers the rest.
    tweets.push(t);
  }
  // Newest first by id (never trust timeline order).
  tweets.sort((a, b) => compareIds(b.id, a.id));
  return tweets;
}

// ── Posting ───────────────────────────────────────────────────────────────────
async function postTweet(channel, t, account) {
  const profile = await getProfile(account);
  const tweet = toCardTweet(t, account, profile);
  const prepared = await prepareMedia(tweet, uploadLimit(channel.guild));
  try {
    await channel.send({ ...buildTweetCard(tweet, prepared, { mode: 'tracker' }), allowedMentions: { parse: [] } });
  } catch (err) {
    // Card failed (e.g. Discord rejected a media link) — retry without media,
    // then as a plain link, so the post is never silently lost.
    console.warn(`[TwitterTracker] card send failed for ${tweet.id} (${err.message}) — retrying simpler.`);
    try {
      await channel.send({ ...buildTweetCard(tweet, { items: [], files: [], tooBig: (tweet.videos.length ? [tweet.url] : []) }, { mode: 'tracker' }), allowedMentions: { parse: [] } });
    } catch {
      await channel.send({
        flags: MessageFlags.IsComponentsV2,
        components: [new TextDisplayBuilder().setContent(`**${account.displayName}** posted: ${tweet.url.replace(/^https:\/\/(?:www\.)?(?:x|twitter)\.com/, 'https://fixupx.com')}`)],
        allowedMentions: { parse: [] },
      }).catch(() => channel.send({ content: tweet.url.replace(/^https:\/\/(?:www\.)?(?:x|twitter)\.com/, 'https://fixupx.com'), allowedMentions: { parse: [] } }));
    }
  } finally {
    prepared.cleanup();
  }
}

// Returns the delay (ms) before polling this account again.
async function pollAccount(account, channel, state) {
  const username = account.username;
  const acctState = getAccountState(state, username);
  console.log(`[TwitterTracker] Polling @${username}...`);

  let items;
  try {
    items = await fetchTimeline(account);
  } catch (err) {
    acctState.failCount = (acctState.failCount || 0) + 1;
    acctState.backoffMs = Math.min((acctState.backoffMs || MIN_BACKOFF_MS / 2) * 2, MAX_BACKOFF_MS);
    console.error(`[TwitterTracker] @${username} fetch error (fail #${acctState.failCount}): ${String(err.message).slice(0, 300)} — next retry in ~${Math.round((BASE_INTERVAL_MS + acctState.backoffMs) / 60000)} min`);
    if (isAuthError(err) && scraperReady) {
      console.error('🐦 [TwitterTracker] Looks like the X cookies stopped working — re-checking them.');
      scraperReady = false;
      scheduleAuthRetry();
    }
    saveState(state);
    return BASE_INTERVAL_MS + acctState.backoffMs + Math.floor(Math.random() * JITTER_MS);
  }

  acctState.backoffMs = 0;
  acctState.failCount = 0;

  if (!items.length) {
    console.log(`[TwitterTracker] @${username} checked — no original posts found`);
    saveState(state);
    return BASE_INTERVAL_MS + Math.floor(Math.random() * JITTER_MS);
  }

  const lastId = acctState.lastTweetId;

  // First run for this account — post only its newest tweet, then bookmark it.
  if (!lastId) {
    try {
      await postTweet(channel, items[0], account);
      console.log(`[TwitterTracker] ✅ First run — posted and bookmarked @${username} ${items[0].id}`);
    } catch (err) {
      console.error(`[TwitterTracker] Send error (@${username} ${items[0].id}):`, err.message);
    }
    acctState.lastTweetId = items[0].id;   // bookmark either way, so a broken first post isn't retried forever
    saveState(state);
    return BASE_INTERVAL_MS + Math.floor(Math.random() * JITTER_MS);
  }

  // Ids only ever increase, so anything at or below the bookmark was posted.
  const newTweets = items.filter((t) => compareIds(t.id, lastId) > 0);
  if (!newTweets.length) {
    console.log(`[TwitterTracker] @${username} checked — no new posts (latest: ${items[0].id}, bookmark: ${lastId})`);
    saveState(state);
    return BASE_INTERVAL_MS + Math.floor(Math.random() * JITTER_MS);
  }

  // Oldest → newest, at most MAX_NEW_PER_POLL, bookmark moves after each one
  // that posted (if Discord is down we retry the rest next poll, no duplicates).
  const ordered = newTweets.slice().sort((a, b) => compareIds(a.id, b.id));
  const skipped = ordered.length - MAX_NEW_PER_POLL;
  const toPost = ordered.slice(-MAX_NEW_PER_POLL);
  if (skipped > 0) console.log(`[TwitterTracker] @${username} had ${ordered.length} new posts — posting the newest ${MAX_NEW_PER_POLL}`);

  for (const t of toPost) {
    try {
      await postTweet(channel, t, account);
      console.log(`[TwitterTracker] ✅ Posted @${username} ${t.id}`);
    } catch (err) {
      console.error(`[TwitterTracker] Send error (@${username} ${t.id}): ${err.message} — will retry next poll`);
      break;
    }
    acctState.lastTweetId = t.id;
    saveState(state);
    await new Promise((r) => setTimeout(r, 1500));
  }
  return BASE_INTERVAL_MS + Math.floor(Math.random() * JITTER_MS);
}

// ── Backup reader for the link embedder ──────────────────────────────────────
// When the public APIs can't be reached from the host, X links members post
// are read with this logged-in account instead (one request per link).
async function fetchForEmbed(id) {
  if (!scraperReady) throw new Error('tracker not logged in');
  const t = await scraper.getTweet(id);
  if (!t || !t.id) return null;
  const handle = t.username || 'i';
  const profile = await getProfile({ username: handle });
  const tweet = toCardTweet(t, { username: handle, displayName: t.name || handle }, profile);
  if (t.isReply) tweet.replyingTo = t.__raw_UNSTABLE?.in_reply_to_screen_name || null;
  return tweet;
}
setAccountFetcher(fetchForEmbed);

// ── Start ─────────────────────────────────────────────────────────────────────
let _started = false;
let live = null;          // { client, state } once the tracker runs

async function getChannel(client) {
  return client.channels.cache.get(CHANNEL_ID) || client.channels.fetch(CHANNEL_ID).catch(() => null);
}

function scheduleAccountLoop(account, client, state, initialDelayMs) {
  const loop = async () => {
    if (!listAccounts().includes(account)) return;      // removed with /xaccounts
    let nextDelay = BASE_INTERVAL_MS + Math.floor(Math.random() * JITTER_MS);
    try {
      // New cookie file uploaded? Pick it up without a restart.
      if (fs.existsSync(TWITTER_COOKIES_FILE) && fs.statSync(TWITTER_COOKIES_FILE).mtimeMs !== cookiesMtime) {
        console.log('🐦 [TwitterTracker] Cookie file changed — logging in again.');
        scraperReady = await initScraper();
      }
      const channel = await getChannel(client);
      if (!channel) {
        console.error(`[TwitterTracker] Channel ${CHANNEL_ID} not found — retrying in 10 min`);
        nextDelay = 10 * 60 * 1000;
      } else if (!scraperReady) {
        scheduleAuthRetry();
        nextDelay = 10 * 60 * 1000;
      } else {
        nextDelay = await pollAccount(account, channel, state);
      }
    } catch (err) {
      console.error(`[TwitterTracker] Unexpected error for @${account.username}:`, err.message);
    }
    setTimeout(loop, nextDelay);
  };
  setTimeout(loop, initialDelayMs);
}

async function startTracker(client) {
  if (_started) return;
  cookieAlert.setClient(client);
  _started = true;
  try {
    const list = listAccounts();
    const names = list.map((a) => `@${a.username}`).join(', ');
    console.log(`🐦 [TwitterTracker] Starting — tracking ${names} → channel #${CHANNEL_ID}`);

    scraperReady = await initScraper();
    if (!scraperReady) {
      console.error(`🐦 [TwitterTracker] Not logged in yet — will re-check the cookie file every ${AUTH_RETRY_MS / 60000} min (no restart needed).`);
      scheduleAuthRetry();
    }

    const state = loadState();
    live = { client, state };
    // Loops always start; they idle while logged out and resume on their own.
    [...list].forEach((account, i) => {
      const stagger = 20_000 + (i * (5 * 60 * 1000) / Math.max(list.length, 1));
      scheduleAccountLoop(account, client, state, stagger);
    });
  } catch (err) {
    console.error('🐦 [TwitterTracker] Failed to start:', err.message);
  }
}

module.exports = { startTracker, listAccounts, addAccount, removeAccount, cleanUsername, _test: { parseNetscapeCookiesFile, cleanText, mediaFrom, toCardTweet, compareIds, isAuthError } };
