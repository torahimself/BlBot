'use strict';

// Reads a public X post for the link embedder. Tries, in order:
//   1. FxTwitter API (fixupx.com's API)  – v2, then v1
//   2. vxTwitter API (vxtwitter.com's API)
//   3. the Twitter tracker's logged-in X account (same cookies the tracker uses)
// A source that answers with something that isn't JSON (e.g. a Cloudflare
// block page for the host's IP) is skipped for a while so the next links
// don't wait on it. Every failure is logged with the reason.

const { fetchJson, UA } = require('./net.js');

function statusIdFrom(url) {
  const m = /\/status(?:es)?\/(\d{2,20})/.exec(url);
  return m ? m[1] : null;
}

function bestPhotoUrl(u) {
  if (!u) return u;
  if (/pbs\.twimg\.com\/media\//.test(u) && !/[?&]name=/.test(u)) return `${u}${u.includes('?') ? '&' : '?'}name=large`;
  return u;
}
function bigAvatar(u) { return u ? u.replace('_normal.', '_200x200.') : null; }

// ── FxTwitter shape ───────────────────────────────────────────────────────────
function normalise(s) {
  if (!s || typeof s !== 'object' || s.type === 'tombstone' || !s.id) return null;
  const author = s.author || {};
  const m = s.media || {};
  const photos = (m.photos || []).map((p) => ({ url: bestPhotoUrl(p.url), alt: p.altText || p.alt_text || null })).filter((p) => p.url);
  const videos = (m.videos || []).map((v) => {
    const formats = (v.formats || v.variants || [])
      .filter((f) => f && f.url && (!f.container || f.container === 'mp4') && !/\.m3u8/.test(f.url))
      .map((f) => ({ url: f.url, bitrate: f.bitrate || 0 }));
    if (v.url && !/\.m3u8/.test(v.url) && !formats.some((f) => f.url === v.url)) formats.push({ url: v.url, bitrate: formats.length ? 1 : 2e6 });
    return { type: v.type === 'gif' ? 'gif' : 'video', thumbnail: v.thumbnail_url || null, variants: formats };
  }).filter((v) => v.variants.length);
  return {
    id: String(s.id),
    url: s.url || `https://x.com/${author.screen_name || 'i'}/status/${s.id}`,
    text: s.text || (s.raw_text && s.raw_text.text) || '',
    createdAt: s.created_timestamp ? new Date(s.created_timestamp * 1000) : (s.created_at ? new Date(s.created_at) : null),
    author: { name: author.name, handle: author.screen_name, avatar: bigAvatar(author.avatar_url) },
    stats: { replies: s.replies, reposts: s.reposts ?? s.retweets, likes: s.likes, views: s.views },
    photos,
    videos,
    quote: s.quote ? normalise(s.quote) : null,
    replyingTo: s.replying_to ? (typeof s.replying_to === 'string' ? s.replying_to : s.replying_to.screen_name) : null,
    sensitive: !!s.possibly_sensitive,
  };
}

// ── vxTwitter shape ───────────────────────────────────────────────────────────
function normaliseVx(d) {
  if (!d || typeof d !== 'object' || !(d.tweetID || d.conversationID) || !d.user_screen_name) return null;
  const photos = [];
  const videos = [];
  for (const m of (d.media_extended || [])) {
    if (!m || !m.url) continue;
    if (m.type === 'image') photos.push({ url: bestPhotoUrl(m.url), alt: m.altText || null });
    else if (m.type === 'video' || m.type === 'gif') videos.push({ type: m.type, thumbnail: m.thumbnail_url || null, variants: [{ url: m.url, bitrate: 1 }] });
  }
  const id = String(d.tweetID || d.conversationID);
  return {
    id,
    url: d.tweetURL || `https://x.com/${d.user_screen_name}/status/${id}`,
    text: d.text || '',
    createdAt: d.date_epoch ? new Date(d.date_epoch * 1000) : null,
    author: { name: d.user_name, handle: d.user_screen_name, avatar: bigAvatar(d.user_profile_image_url) },
    stats: { replies: d.replies, reposts: d.retweets, likes: d.likes, views: d.views },
    photos, videos,
    quote: d.qrt ? normaliseVx(d.qrt) : null,
    replyingTo: d.replyingTo || null,
    sensitive: !!d.possibly_sensitive,
  };
}

// ── Sources ───────────────────────────────────────────────────────────────────
const blockedUntil = new Map();   // source name → time it may be tried again
const BLOCK_MS = 30 * 60 * 1000;

const SOURCES = [
  { name: 'fxtwitter-v2', url: (id) => `https://api.fxtwitter.com/2/status/${id}`, pick: (d) => normalise(d && d.status) },
  { name: 'fxtwitter-v1', url: (id) => `https://api.fxtwitter.com/i/status/${id}`, pick: (d) => normalise(d && d.tweet) },
  { name: 'vxtwitter',    url: (id) => `https://api.vxtwitter.com/i/status/${id}`, pick: (d) => normaliseVx(d) },
];

// Set by the Twitter tracker once it's logged in: async (id) => card tweet | null
let accountFetcher = null;
function setAccountFetcher(fn) { accountFetcher = fn; }

async function fetchTweet(url) {
  const id = statusIdFrom(url);
  if (!id) return null;
  const reasons = [];

  for (const src of SOURCES) {
    if ((blockedUntil.get(src.name) || 0) > Date.now()) { reasons.push(`${src.name}: skipped (failed recently)`); continue; }
    try {
      const data = await fetchJson(src.url(id), { headers: { 'User-Agent': UA }, timeoutMs: 7000 });
      if (data === null) {               // HTML/empty body: probably blocked for this host
        blockedUntil.set(src.name, Date.now() + BLOCK_MS);
        reasons.push(`${src.name}: not JSON (blocked?)`);
        continue;
      }
      const tweet = src.pick(data);
      if (tweet) {
        if (reasons.length) console.log(`[XFetch] ${id} via ${src.name} (${reasons.join('; ')})`);
        return tweet;
      }
      reasons.push(`${src.name}: ${data.code || ''} ${data.message || data.error || 'no post in answer'}`.trim());
    } catch (err) {
      blockedUntil.set(src.name, Date.now() + BLOCK_MS / 3);   // unreachable: skip it for 10 min
      reasons.push(`${src.name}: ${err.message}`);
    }
  }

  if (accountFetcher) {
    try {
      const tweet = await accountFetcher(id);
      if (tweet) {
        console.log(`[XFetch] ${id} via the tracker's X account (${reasons.join('; ')})`);
        return tweet;
      }
      reasons.push('x-account: no post');
    } catch (err) {
      reasons.push(`x-account: ${String(err.message).slice(0, 120)}`);
    }
  } else {
    reasons.push('x-account: tracker not logged in');
  }

  console.warn(`[XFetch] ❌ could not read post ${id} — ${reasons.join('; ')}`);
  return null;
}

module.exports = { fetchTweet, statusIdFrom, normalise, normaliseVx, setAccountFetcher };
