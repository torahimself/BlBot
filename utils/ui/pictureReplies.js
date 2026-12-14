'use strict';
// Every embed the bot sends back to a slash command or a button becomes a picture (utils/ui/embedCard.js),
// drawn on the member's own card background, or on the default purple gradient when they have none.
// Buttons and menus stay real Discord components under the picture. Anything that already carries its own
// picture (an embed image, a file, a Components V2 card) is left as it is, and if drawing fails the original
// text embed is sent instead, so a reply is never lost.
//
// Opt out: a command module can set `pictures: false`; a single reply can pass `textEmbeds: true`.

const R = require('./render');
const card = require('./embedCard');

const OFF = process.env.BL_PICTURE_REPLIES === 'off';
const SKIP_COMMANDS = new Set();               // command names that keep text embeds (filled by wrap())

function hasOwnPicture(e) {
  const img = e.image && e.image.url, th = e.thumbnail && e.thumbnail.url, vid = e.video && e.video.url;
  return !!(img || vid || (th && !/^https?:/.test(th)));
}

// A plain text reply (no embed) becomes a picture too, unless it carries a link that must stay clickable.
function textConvertible(p) {
  if (typeof p === 'string') p = { content: p };
  if (!p || typeof p !== 'object' || p.textEmbeds) return false;
  if (p.embeds && p.embeds.length) return false;
  if (p.files && p.files.length) return false;
  if (p.flags && (Number(p.flags) & (1 << 15))) return false;
  const c = typeof p.content === 'string' ? p.content.trim() : '';
  return !!c && !/https?:\/\//.test(c) && /\p{L}/u.test(c);
}
const accentOf = (c) => (/^\s*(❌|⛔|🚫|⚠️)/u.test(c) ? 0xef4444 : /^\s*(✅|🎉|💰|🏆)/u.test(c) ? 0x22c55e : 0x8b5cf6);

function convertible(p) {
  if (!p || typeof p !== 'object' || p.textEmbeds) return false;
  if (!Array.isArray(p.embeds) || !p.embeds.length) return false;
  if (p.files && p.files.length) return false;
  if (p.flags && (Number(p.flags) & (1 << 15))) return false;         // Components V2 message
  const list = p.embeds.map(e => (e && typeof e.toJSON === 'function' ? e.toJSON() : e));
  return list.every(e => e && !hasOwnPicture(e) && (e.title || e.description || (e.fields && e.fields.length)));
}

// Server names often carry decorations the card font can't draw («🎲。cas・shop», «𝓜𝓮𝓻𝓾»): keep letters,
// digits and simple punctuation, so a channel reads «cas shop» and a fancy name its plain letters.
function cleanName(name) {
  const s = String(name || '').normalize('NFKC').replace(/[^\p{L}\p{N}\p{M} _'.-]+/gu, ' ').replace(/\s+/g, ' ')
    .replace(/^[\s._'-]+|[\s._'-]+$/g, '');
  return s || null;
}

function resolver(interaction) {
  const guild = interaction.guild;
  return {
    user: (id) => {
      const m = guild && guild.members.cache.get(id);
      if (m) return cleanName(m.displayName) || cleanName(m.user && m.user.username);
      const u = interaction.client.users.cache.get(id);
      return u ? (cleanName(u.globalName) || cleanName(u.username)) : null;
    },
    role: (id) => { const r = guild && guild.roles.cache.get(id); return r ? cleanName(r.name) : null; },
    channel: (id) => { const c = interaction.client.channels.cache.get(id); return c ? cleanName(c.name) : null; },
  };
}

async function convert(interaction, payload, isEdit) {
  if (OFF || !R.available()) return payload;
  const fromText = textConvertible(payload);
  if (!fromText && !convertible(payload)) return payload;
  const original = payload;
  if (fromText) {
    if (typeof payload === 'string') payload = { content: payload };
    const c = payload.content;
    // Member and role mentions keep pinging: they stay as text above the picture (channel links don't ping).
    const pings = [...new Set(c.match(/<@[!&]?\d+>/g) || [])].join(' ');
    payload = { ...payload, content: pings || (isEdit ? '' : undefined), embeds: [{ description: c, color: accentOf(c) }] };
  }
  try {
    const i18n = require('../i18n.js');
    let lang = 'ar';
    try { lang = i18n.of(interaction); } catch (_) {}
    let bg = null;
    try { bg = (await require('./prefs.js').get(interaction.user.id)).bg || null; } catch (_) {}
    const resolve = resolver(interaction);
    const files = [];
    let n = 0;
    for (const raw of payload.embeds.slice(0, 4)) {
      const e = typeof raw.toJSON === 'function' ? raw.toJSON() : raw;
      let thumb = null;
      if (e.thumbnail && e.thumbnail.url) thumb = await R.loadAvatar(e.thumbnail.url);
      const buf = await card.render(e, { lang, bg, resolve, thumb, format: 'webp' });
      if (!buf) return original;
      files.push({ attachment: buf, name: `blbot-${++n}.webp` });
    }
    const out = { ...payload, embeds: [], files };
    if (isEdit) out.attachments = [];                                  // replace the old picture, keep the buttons
    return out;
  } catch (err) {
    console.error('[UI] picture reply failed, sending it as text:', err.message);
    return original;
  }
}

/** Patches one interaction's reply methods. Safe to call more than once. */
function wrap(interaction, command) {
  if (OFF || !interaction || interaction.__blPictures) return;
  if (command && command.pictures === false) return;
  if (interaction.commandName && SKIP_COMMANDS.has(interaction.commandName)) return;
  interaction.__blPictures = true;
  for (const [method, isEdit] of [['reply', false], ['editReply', true], ['followUp', false], ['update', true]]) {
    const orig = interaction[method];
    if (typeof orig !== 'function') continue;
    interaction[method] = async function (payload, ...rest) {
      return orig.call(this, await convert(interaction, payload, isEdit && method !== 'followUp'), ...rest);
    };
  }
}

module.exports = { wrap, convert, convertible, textConvertible, cleanName };
