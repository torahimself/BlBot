'use strict';

// Builds the X/Twitter post card used by BOTH the tracker channel and the
// link embedder, so they look the same. Uses Discord "Components V2"
// (container + sections + media gallery), which looks like a real post:
// avatar, name, text, up to 10 photos/videos inline, stats and a button.
//
// Input is a normalised tweet:
// {
//   id, url, text, createdAt: Date|null,
//   author: { name, handle, avatar },
//   stats: { replies, reposts, likes, views },
//   photos: [{ url, alt }],
//   videos: [{ type: 'video'|'gif', thumbnail, variants: [{ url, bitrate }] }],
//   quote: <tweet>|null, replyingTo: 'handle'|null, sensitive: boolean,
// }

const fs = require('fs');
const {
  ContainerBuilder, TextDisplayBuilder, SectionBuilder, ThumbnailBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, SeparatorBuilder, SeparatorSpacingSize,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const { downloadFile } = require('./net.js');
const media = require('./media.js');
const { TEXT } = require('./text.js');

const X_BLUE = 0x1D9BF0;
const TEXT_BUDGET = 3900;  // Discord allows 4000 characters across all text in one card

// ── Text formatting ───────────────────────────────────────────────────────────
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" };
function decodeEntities(s) {
  return String(s || '')
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (m) => ENTITIES[m] || m)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

// Escapes Discord markdown in plain text so a tweet with * or _ or # doesn't
// turn into bold/italic/headings.
function escapeMd(s) {
  return s.replace(/([\\*_~`|>#\-\[\]()])/g, (m, c, i, str) => {
    if (c === '-' || c === '#' || c === '>') {
      // only special at the start of a line
      const prev = i === 0 ? '\n' : str[i - 1];
      return prev === '\n' ? `\\${c}` : c;
    }
    return `\\${c}`;
  });
}

// @mentions, #hashtags and links become clickable; everything else is escaped.
const TOKEN_RE = /(https?:\/\/[^\s]+)|(^|[^\w])@(\w{1,15})|(^|[^\w&])#([\p{L}\p{N}_]+)/gu;
function formatTweetText(raw) {
  const text = decodeEntities(raw).trim();
  let out = '';
  let last = 0;
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    const lead = m[2] ?? m[4] ?? '';
    out += escapeMd(text.slice(last, m.index) + lead);
    if (m[1]) {
      const url = m[1].replace(/[.,!?)]+$/, '');
      const trail = m[1].slice(url.length);
      const shown = url.replace(/^https?:\/\/(www\.)?/, '');
      out += `[${escapeMd(shown.length > 40 ? shown.slice(0, 39) + '…' : shown)}](<${url}>)${escapeMd(trail)}`;
    } else if (m[3]) {
      out += `[@${escapeMd(m[3])}](<https://x.com/${m[3]}>)`;
    } else if (m[5]) {
      out += `[#${escapeMd(m[5])}](<https://x.com/hashtag/${encodeURIComponent(m[5])}>)`;
    }
    last = m.index + m[0].length;
  }
  out += escapeMd(text.slice(last));
  return out;
}

function truncate(s, max) {
  if (s.length <= max) return s;
  // don't cut a markdown link in half
  let cut = s.slice(0, max - 1);
  const open = cut.lastIndexOf('[');
  if (open > cut.lastIndexOf(')')) cut = cut.slice(0, open);
  return cut.trimEnd() + '…';
}

function compact(n) {
  if (n == null || isNaN(n)) return null;
  n = Number(n);
  if (n < 1000) return String(n);
  const units = [['B', 1e9], ['M', 1e6], ['K', 1e3]];
  for (const [u, v] of units) if (n >= v) {
    const x = n / v;
    return (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10) + u;
  }
  return String(n);
}

function statsLine(stats = {}) {
  const parts = [];
  const add = (emoji, v) => { const c = compact(v); if (c !== null) parts.push(`${emoji} ${c}`); };
  add('💬', stats.replies);
  add('🔁', stats.reposts);
  add('❤️', stats.likes);
  add('👁️', stats.views);
  return parts.join(' ');
}

// ── Media preparation ─────────────────────────────────────────────────────────
// Videos must be uploaded (Discord can't play twimg links inside a card), so
// they are downloaded here, shrunk if needed, and GIFs become real GIFs.
// Photos are passed as links and Discord loads them itself.
async function prepareMedia(tweet, uploadLimit) {
  const files = [];
  const tmp = [];
  const items = [];          // { url, description, spoiler }
  const tooBig = [];         // video page links we couldn't upload
  let budget = uploadLimit - 256 * 1024; // whole-message limit, keep a margin

  const src = (tweet.photos?.length || tweet.videos?.length) ? tweet : (tweet.quote || tweet);
  const spoiler = !!tweet.sensitive;

  for (const p of (src.photos || []).slice(0, 10)) {
    items.push({ url: p.url, description: p.alt || undefined, spoiler });
  }

  let vIndex = 0;
  for (const v of (src.videos || [])) {
    if (items.length >= 10) break;
    vIndex++;
    // Best quality first, then smaller ones until one fits.
    const variants = [...(v.variants || [])].filter((x) => x.url).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    let file = null;
    for (const variant of variants.slice(0, 4)) {
      const p = media.tmpPath('mp4');
      try {
        await downloadFile(variant.url, p, { maxBytes: Math.max(budget, 0) * 3, timeoutMs: 120000 });
        file = p; tmp.push(p);
        break;
      } catch (err) {
        media.rm(p);
        if (err.code !== 'TOO_LARGE') console.warn(`[TweetCard] video download failed (${err.message})`);
      }
    }
    if (!file) { tooBig.push(src.url); continue; }

    let finalPath = file;
    let name = `${tweet.id}_${vIndex}.mp4`;
    if (v.type === 'gif') {
      const gif = await media.toGif(file);
      if (gif) {
        tmp.push(gif);
        if (fs.statSync(gif).size <= Math.min(budget, 8 * 1024 * 1024)) { finalPath = gif; name = `${tweet.id}_${vIndex}.gif`; }
      }
    }
    let size = fs.statSync(finalPath).size;
    if (size > budget) {
      const small = await media.shrinkToFit(file, budget);
      if (small) { tmp.push(small); finalPath = small; name = `${tweet.id}_${vIndex}.mp4`; size = fs.statSync(small).size; }
    }
    if (size > budget) { tooBig.push(src.url); continue; }

    budget -= size;
    files.push(new AttachmentBuilder(finalPath, { name: spoiler ? `SPOILER_${name}` : name }));
    items.push({ url: `attachment://${spoiler ? `SPOILER_${name}` : name}`, spoiler });
  }

  return {
    files, items, tooBig,
    cleanup: () => media.rm(...tmp),
  };
}

// ── Card ──────────────────────────────────────────────────────────────────────
// opts.mode: 'tracker' (header says "X posted") or 'link' (reposted link).
// opts.prelude: optional text shown above the card (e.g. who shared it + their message).
function buildTweetCard(tweet, prepared, { mode = 'link', prelude = null, accent = X_BLUE } = {}) {
  // Share the 4000-character budget: room is kept for the header, quote and
  // stats so a very long tweet can't push them out.
  let budget = TEXT_BUDGET;
  const take = (s, max) => {
    const room = Math.min(max, budget);
    if (room < 20) return '';
    const t = truncate(s, room);
    budget -= t.length;
    return t;
  };
  const reserveForRest = 400 /* header */ + (tweet.quote ? 800 : 0) + 400 /* stats, notes */;

  const components = [];
  if (prelude) { const p = take(prelude, 1200); if (p) components.push(new TextDisplayBuilder().setContent(p)); }

  const card = new ContainerBuilder().setAccentColor(accent);
  const a = tweet.author || {};
  const profileUrl = `https://x.com/${a.handle}`;
  const ts = tweet.createdAt ? Math.floor(new Date(tweet.createdAt).getTime() / 1000) : null;

  const headLines = [
    `### ${escapeMd(a.name || a.handle || 'X')}`,   // plain: Discord headings don't render masked links (the @handle line below links to the profile)
    `-# [@${escapeMd(a.handle || '')}](<${profileUrl}>)${ts ? ` · <t:${ts}:R>` : ''}${mode === 'tracker' ? ' · 🔔' : ''}`,
  ];
  if (tweet.replyingTo) headLines.push(`-# ↩️ ${escapeMd(TEXT.replyingTo(tweet.replyingTo))}`);
  const head = take(headLines.join('\n'), 400);

  if (a.avatar) {
    card.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(head))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(a.avatar).setDescription(a.handle || 'avatar')));
  } else {
    card.addTextDisplayComponents(new TextDisplayBuilder().setContent(head));
  }

  const body = tweet.text ? formatTweetText(tweet.text) : '';
  const bodyText = body ? take(body, Math.min(3000, budget - reserveForRest + 400)) : '';
  if (bodyText) card.addTextDisplayComponents(new TextDisplayBuilder().setContent(bodyText));

  if (tweet.quote) {
    const q = tweet.quote;
    const qa = q.author || {};
    const qText = q.text ? formatTweetText(q.text) : '';
    const qHead = `**[${escapeMd(qa.name || qa.handle || '')}](<${q.url}>)** · @${escapeMd(qa.handle || '')}`;
    const quoted = [qHead, ...truncate(qText, 600).split('\n')].map((l) => `> ${l}`).join('\n');
    const qt = take(quoted, 800);
    if (qt) card.addTextDisplayComponents(new TextDisplayBuilder().setContent(qt));
  }

  if (prepared?.items?.length) {
    const gallery = new MediaGalleryBuilder();
    for (const it of prepared.items.slice(0, 10)) {
      const item = new MediaGalleryItemBuilder().setURL(it.url).setSpoiler(!!it.spoiler);
      if (it.description) item.setDescription(String(it.description).slice(0, 1000));
      gallery.addItems(item);
    }
    card.addMediaGalleryComponents(gallery);
  }
  if (prepared?.tooBig?.length) {
    const note = take(`-# 🎬 ${TEXT.videoTooBig}`, 200);
    if (note) card.addTextDisplayComponents(new TextDisplayBuilder().setContent(note));
  }

  const stats = statsLine(tweet.stats);
  card.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
  const statsText = stats ? take(`-# ${stats}`, 200) : '';
  if (statsText) card.addTextDisplayComponents(new TextDisplayBuilder().setContent(statsText));

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(tweet.url).setLabel(TEXT.viewOnX).setEmoji('🔗'),
  );
  if (prepared?.tooBig?.length) {
    row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link)
      .setURL(tweet.url.replace(/^https:\/\/(?:www\.)?(?:x|twitter)\.com/, 'https://fixupx.com'))
      .setLabel(TEXT.watchVideo).setEmoji('▶️'));
  }
  card.addActionRowComponents(row);
  components.push(card);

  return {
    flags: MessageFlags.IsComponentsV2,
    components,
    files: prepared?.files || [],
  };
}

module.exports = { buildTweetCard, prepareMedia, formatTweetText, decodeEntities, compact, statsLine, X_BLUE };
