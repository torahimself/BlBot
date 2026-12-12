'use strict';

// Reads a public X post through the free FxTwitter API (the people behind
// fixupx.com). No account or cookies needed, so the link embedder doesn't use
// the tracker's X account. v2 endpoint first, the older v1 one as a fallback.

const { fetchJson } = require('./net.js');

function statusIdFrom(url) {
  const m = /\/status(?:es)?\/(\d{2,20})/.exec(url);
  return m ? m[1] : null;
}

function bestPhotoUrl(u) {
  if (!u) return u;
  // ask for the large rendition when the URL allows it
  if (/pbs\.twimg\.com\/media\//.test(u) && !/[?&]name=/.test(u)) return `${u}${u.includes('?') ? '&' : '?'}name=large`;
  return u;
}

function normalise(s) {
  if (!s || s.type === 'tombstone') return null;
  const author = s.author || {};
  const m = s.media || {};
  const photos = (m.photos || []).map((p) => ({ url: bestPhotoUrl(p.url), alt: p.altText || p.alt_text || null }));
  const videos = (m.videos || []).map((v) => {
    const formats = (v.formats || v.variants || [])
      .filter((f) => f.url && (!f.container || f.container === 'mp4') && !/\.m3u8/.test(f.url))
      .map((f) => ({ url: f.url, bitrate: f.bitrate || 0 }));
    if (!formats.length && v.url) formats.push({ url: v.url, bitrate: 1 });
    return { type: v.type === 'gif' ? 'gif' : 'video', thumbnail: v.thumbnail_url || null, variants: formats };
  });
  return {
    id: String(s.id),
    url: s.url || `https://x.com/${author.screen_name}/status/${s.id}`,
    text: s.text || (s.raw_text && s.raw_text.text) || '',
    createdAt: s.created_timestamp ? new Date(s.created_timestamp * 1000) : (s.created_at ? new Date(s.created_at) : null),
    author: { name: author.name, handle: author.screen_name, avatar: author.avatar_url ? author.avatar_url.replace('_normal.', '_200x200.') : null },
    stats: { replies: s.replies, reposts: s.reposts ?? s.retweets, likes: s.likes, views: s.views },
    photos,
    videos,
    quote: s.quote ? normalise(s.quote) : null,
    replyingTo: s.replying_to ? (typeof s.replying_to === 'string' ? s.replying_to : s.replying_to.screen_name) : null,
    sensitive: !!s.possibly_sensitive,
  };
}

async function fetchTweet(url) {
  const id = statusIdFrom(url);
  if (!id) return null;
  const headers = { 'User-Agent': 'BlBot/1.0 (Discord link embedder)' };
  const tries = [
    { u: `https://api.fxtwitter.com/2/status/${id}`, pick: (d) => d && d.status },
    { u: `https://api.fxtwitter.com/i/status/${id}`, pick: (d) => d && d.tweet },
  ];
  for (const t of tries) {
    try {
      const data = await fetchJson(t.u, { headers, timeoutMs: 10000 });
      const tweet = normalise(t.pick(data));
      if (tweet) return tweet;
    } catch (err) {
      console.warn(`[FxTwitter] ${t.u} failed: ${err.message}`);
    }
  }
  return null;
}

module.exports = { fetchTweet, statusIdFrom, normalise };
