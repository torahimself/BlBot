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

// A plain text reply (no embed) becomes a picture too, unless it carries a link that must stay clickable, or it
// corrects the member ("wrong channel", "not enough coins", "wait 3 hours"): those are quicker to read as text.
const CORRECTION = /^\s*(❌|⛔|🚫|⚠️|⏳|⌛|⏰|🔒)/u;
function textConvertible(p) {
  if (typeof p === 'string') p = { content: p };
  if (!p || typeof p !== 'object' || p.textEmbeds) return false;
  if (p.embeds && p.embeds.length) return false;
  if (p.files && p.files.length) return false;
  if (p.flags && (Number(p.flags) & (1 << 15))) return false;
  const c = typeof p.content === 'string' ? p.content.trim() : '';
  return !!c && !/https?:\/\/|<#\d+>/.test(c) && !CORRECTION.test(c) && /\p{L}/u.test(c);
}
const accentOf = (c) => (/^\s*(✅|🎉|💰|🏆)/u.test(c) ? 0x22c55e : null);

// An embed that shows one of the message's own attached pictures (like /event's progress card) is drawn as one
// picture: the card with that image inside it.
const fileName = (f) => (f && (f.name || (f.data && f.data.name))) || null;
const fileBuf = (f) => (f && Buffer.isBuffer(f.attachment) ? f.attachment : null);
function innerImage(p) {
  if (!p || !Array.isArray(p.embeds) || p.embeds.length !== 1 || !p.files || p.files.length !== 1) return null;
  const e = typeof p.embeds[0].toJSON === 'function' ? p.embeds[0].toJSON() : p.embeds[0];
  const url = e && e.image && e.image.url;
  const m = /^attachment:\/\/(.+)$/.exec(url || '');
  if (!m || fileName(p.files[0]) !== m[1] || !fileBuf(p.files[0])) return null;
  return fileBuf(p.files[0]);
}

function convertible(p) {
  if (!p || typeof p !== 'object' || p.textEmbeds) return false;
  if (!Array.isArray(p.embeds) || !p.embeds.length) return false;
  if (innerImage(p)) return true;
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
  if (payload && typeof payload === 'object' && 'pictures' in payload) { const { pictures, ...rest } = payload; payload = rest; }
  // pictureTheme: 'event' → the event's own green / red look instead of the member's background.
  let theme = null;
  if (payload && typeof payload === 'object' && 'pictureTheme' in payload) { const { pictureTheme, ...rest } = payload; theme = pictureTheme; payload = rest; }
  const fromText = textConvertible(payload);
  if (!fromText && !convertible(payload)) {
    // A correction shown as text over an older picture: take that picture away.
    const p = typeof payload === 'string' ? { content: payload } : payload;
    const bare = isEdit && p && !p.attachments && !(p.files && p.files.length) && !(p.embeds && p.embeds.length);
    return bare && CORRECTION.test(String(p.content || '')) ? { ...p, attachments: [] } : payload;
  }
  const original = payload;
  if (fromText) {
    if (typeof payload === 'string') payload = { content: payload };
    const c = payload.content;
    // Member and role mentions keep pinging: they stay as text above the picture (channel links don't ping).
    // (Not when the message was sent with mentions turned off — then they would only add a line of names.)
    const am = payload.allowedMentions;
    const silent = am && Array.isArray(am.parse) && !am.parse.length && !(am.users && am.users.length) && !(am.roles && am.roles.length);
    const pings = silent ? '' : [...new Set(c.match(/<@[!&]?\d+>/g) || [])].join(' ');
    payload = { ...payload, content: pings || (isEdit ? '' : undefined), embeds: [{ description: c, color: accentOf(c) }] };
  }
  try {
    const i18n = require('../i18n.js');
    let lang = 'ar';
    try { lang = interaction.user ? i18n.of(interaction) : (i18n.DEFAULT || 'ar'); } catch (_) {}
    let bg = null;
    try { if (interaction.user && !theme) bg = (await require('./prefs.js').get(interaction.user.id)).bg || null; } catch (_) {}
    const resolve = resolver(interaction);
    const files = [];
    let n = 0;
    // One long embed → pages with ◀ ▶ buttons, so each picture stays readable in the chat.
    const rows = (payload.components || []).map(c => (c && typeof c.toJSON === 'function' ? c.toJSON() : c));
    if (payload.embeds.length === 1 && (rows.length < 5 || innerImage(payload))) {
      const e = typeof payload.embeds[0].toJSON === 'function' ? payload.embeds[0].toJSON() : payload.embeds[0];
      const thumb = e.thumbnail && e.thumbnail.url ? await R.loadAvatar(e.thumbnail.url) : null;
      const inner = innerImage(payload);
      const image = inner ? await R.canvas().loadImage(inner) : null;
      if (image) delete e.image;
      const rctx = { lang, bg, resolve, thumb, image, theme };
      const pages = await splitPages(e, rctx);
      if (pages.length === 1 && image) {
        const buf = await card.render(pages[0], { ...rctx, format: 'webp' });
        if (!buf) return original;
        const out = { ...payload, embeds: [], files: [{ attachment: buf, name: 'blbot-1.webp' }] };
        if (isEdit) out.attachments = [];
        return out;
      }
      if (pages.length > 1 && rows.length < 5) {
        const id = remember({ pages, rctx, owner: interaction.user ? interaction.user.id : null, rows });
        const buf = await card.render(pages[0], { ...rctx, format: 'webp' });
        if (!buf) return original;
        const out = { ...payload, embeds: [], files: [{ attachment: buf, name: 'blbot-1.webp' }], components: [...rows, navRow(id, 0, pages.length)] };
        if (isEdit) out.attachments = [];
        return out;
      }
    }
    for (const raw of payload.embeds.slice(0, 4)) {
      const e = typeof raw.toJSON === 'function' ? raw.toJSON() : raw;
      let thumb = null;
      if (e.thumbnail && e.thumbnail.url) thumb = await R.loadAvatar(e.thumbnail.url);
      const buf = await card.render(e, { lang, bg, resolve, thumb, theme, format: 'webp' });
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

// ── pages ────────────────────────────────────────────────────────────────────
const MAX_PAGES = 10;
const pageWord = (lang) => (lang === 'ar' ? 'صفحة' : 'Page');
function withPageFooter(e, i, n, lang) {
  lang = card.isRtl(e, lang) ? 'ar' : 'en';                  // the card's own language, not the reader's
  const base = e.footer && e.footer.text ? e.footer.text + ' · ' : '';
  return { ...e, footer: { ...(e.footer || {}), text: `${base}${pageWord(lang)} ${i + 1}/${n}` } };
}
async function fits(e, rctx) { return (await card.measure(e, rctx)).fits; }

/** Splits a too-tall embed into pages: by fields when it has several, else by lines of its description. */
async function splitPages(e, rctx) {
  if (await fits(e, rctx)) return [e];
  // A card with its own picture: the picture gets page 1, the text follows on the next pages.
  if (rctx.image) {
    const rest = await splitPages({ ...e, title: e.title, _noImage: true }, { ...rctx, image: null });
    const all = [{ color: e.color, _pictureOnly: true }, ...rest.map(p => ({ ...p, _noImage: true }))];
    const n = Math.min(all.length, MAX_PAGES);
    return all.slice(0, n).map((p, i) => (p._pictureOnly ? p : withPageFooter({ ...p, footer: e.footer }, i, n, rctx.lang)));
  }
  const fields = e.fields || [];
  let chunks = [];
  if (fields.length >= 2) {
    let cur = [];
    for (const f of fields) {
      const test = withPageFooter({ ...e, description: chunks.length ? undefined : e.description, fields: [...cur, f], _noImage: chunks.length > 0 }, 8, 9, rctx.lang);
      if (cur.length && !(await fits(test, rctx))) { chunks.push(cur); cur = [f]; } else cur.push(f);
    }
    if (cur.length) chunks.push(cur);
    chunks = chunks.slice(0, MAX_PAGES);
    return chunks.map((fs, i) => withPageFooter({ ...e, description: i ? undefined : e.description, fields: fs, _noImage: i > 0 }, i, chunks.length, rctx.lang));
  }
  const lines = String(e.description || '').split('\n');
  if (lines.length < 2 || /```/.test(e.description || '')) return [e];
  let cur = [];
  for (const l of lines) {
    const test = withPageFooter({ ...e, description: [...cur, l].join('\n'), fields: chunks.length ? [] : fields, _noImage: chunks.length > 0 }, 8, 9, rctx.lang);
    if (cur.length && !(await fits(test, rctx))) {
      const gap = cur.lastIndexOf('');                       // break at the last empty line, so a paragraph stays on one page
      if (gap > 0 && l !== '') { chunks.push(cur.slice(0, gap)); cur = [...cur.slice(gap + 1), l]; } else { chunks.push(cur); cur = l === '' ? [] : [l]; }
    } else cur.push(l);
  }
  if (cur.length) chunks.push(cur);
  chunks = chunks.slice(0, MAX_PAGES);
  return chunks.map((ls, i) => withPageFooter({ ...e, description: ls.join('\n'), fields: i === chunks.length - 1 ? fields : [], _noImage: i > 0 }, i, chunks.length, rctx.lang));
}

const store = new Map();          // page sets by id, kept an hour
let seq = 0;
function remember(entry) {
  const now = Date.now();
  for (const [k, v] of store) if (now - v.at > 3600000 || store.size > 300) store.delete(k);
  const id = (now.toString(36) + (++seq).toString(36)).slice(-10);
  store.set(id, { ...entry, at: now });
  return id;
}
const btn = (custom_id, o) => ({ type: 2, style: 2, custom_id, ...o });
function navRow(id, i, n) {
  return { type: 1, components: [
    btn(`bpic:${id}:${i - 1}`, { emoji: { name: '◀️' }, disabled: i <= 0 }),
    btn(`bpic:${id}:n`, { label: `${i + 1} / ${n}`, disabled: true }),
    btn(`bpic:${id}:${i + 1}`, { emoji: { name: '▶️' }, disabled: i >= n - 1 }),
  ] };
}

/** The ◀ ▶ buttons under a paged picture. Returns true when it handled the click. */
async function handleButton(interaction) {
  const [, id, raw] = String(interaction.customId).split(':');
  const entry = store.get(id), i = Number(raw);
  const lang = (() => { try { return require('../i18n.js').of(interaction); } catch (_) { return 'ar'; } })();
  if (!entry || !Number.isInteger(i)) {
    await interaction.reply({ content: lang === 'ar' ? '⌛ انتهت صلاحية هذه الصفحات. استخدم الأمر مرة أخرى.' : '⌛ These pages expired. Run the command again.', flags: 64 }).catch(() => {});
    return true;
  }
  if (entry.owner && interaction.user.id !== entry.owner) {
    await interaction.reply({ content: lang === 'ar' ? '🔒 فقط من استخدم الأمر يقلّب الصفحات.' : '🔒 Only the member who ran the command can turn the pages.', flags: 64 }).catch(() => {});
    return true;
  }
  const page = Math.max(0, Math.min(entry.pages.length - 1, i));
  entry.at = Date.now();
  const buf = await card.render(entry.pages[page], { ...entry.rctx, format: 'webp' });
  await interaction.update({ files: [{ attachment: buf, name: `blbot-${page + 1}.webp` }], attachments: [], embeds: [], components: [...entry.rows, navRow(id, page, entry.pages.length)] }).catch((e) => console.error('[UI] page turn failed:', e.message));
  return true;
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

// ── messages the bot posts in the game channels (the «.» games) ──────────────
// discord.js sends Message#reply through channel.send, so patching send + Message#edit covers every game message.
// Only a send that passes `pictures: true` is touched, so game turns, logs, X posts and video links keep their
// normal look. The background: the member being answered, else the default gradient.
let installed = false;
function installChannelPictures(channelIds) {
  if (installed || OFF) return;
  installed = true;
  const ids = new Set(channelIds || []);
  const { BaseGuildTextChannel, Message } = require('discord.js');
  // Game channels used to turn every message into a picture; now a game draws its own pictures only where they
  // help (the lobby's rules card, the score boards in utils/games/scoreCard.js) and the rest is plain chat text.
  // A single message can still ask for a picture with `pictures: true`.
  void ids;
  const want = (ch, p) => !!(p && typeof p === 'object' && p.pictures === true);
  const src = (ch, user) => ({ user: user || null, guild: ch.guild, client: ch.client, locale: null });
  const send = BaseGuildTextChannel.prototype.send;
  BaseGuildTextChannel.prototype.send = async function (payload) {
    if (want(this, payload)) {
      let user = null;
      const ref = payload && payload.reply && payload.reply.messageReference;
      if (ref) { const m = this.messages.cache.get(typeof ref === 'string' ? ref : ref.messageId || ref.id); user = m && m.author && !m.author.bot ? m.author : null; }
      payload = await convert(src(this, user), payload, false);
    } else if (payload && typeof payload === 'object' && 'pictures' in payload) { const { pictures, ...rest } = payload; payload = rest; }
    return send.call(this, payload);
  };
  const edit = Message.prototype.edit;
  Message.prototype.edit = async function (payload) {
    if (this.author && this.client.user && this.author.id === this.client.user.id && want(this.channel, payload)) payload = await convert(src(this.channel, null), payload, true);
    return edit.call(this, payload);
  };
}

module.exports = { handleButton, splitPages, installChannelPictures, wrap, convert, convertible, textConvertible, cleanName };
