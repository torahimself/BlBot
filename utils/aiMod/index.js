'use strict';
// AI moderator (config.aiMod). Looks at every member message and does four things:
//
//   1. Media: pictures, GIFs, stickers, videos and link previews are checked on the bot's own machine (scanner.js).
//      Underage sexual content (drawn or real) is deleted at once; staff are told who and where. The media itself is
//      never saved, copied or shown again.
//   2. Flagged words (طفل, ورعان, بزران…, disguised spellings too): the text goes to staff as evidence.
//      Names of custom emojis and stickers are checked against a word list too (config.aiMod.names); an emoji with an
//      unclear name is checked as a picture.
//   3. Anyone asking where the +18 rooms are gets a private guide to the age lock. Someone who says they are under 18
//      never gets it: staff are told instead.
//   4. Rooms with a purpose (config.aiMod.rooms). The source room: messages that don't belong are deleted. The daily
//      naughty chat: staff hear about a conversation that is neither role play nor adult. Clean rooms: staff hear
//      about NSFW pictures; what people write there is not read.
//
// No warnings and no punishments are given here. When the AI can't answer, nothing is deleted because of text.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StickerFormatType } = require('discord.js');
const config = require('../../config.js');
const staff = require('../staffText.js');
const words = require('./words.js');
const textAi = require('./textAi.js');
const state = require('./state.js');
const scanner = require('./scanner.js');
const { worst } = require('./decide.js');

const cfg = () => config.aiMod || {};
const DAY = 24 * 60 * 60 * 1000;
const parentOf = (ch) => (ch && ch.isThread && ch.isThread() ? ch.parentId : null);
const isStarter = (m) => !!(m.channel && m.channel.isThread && m.channel.isThread() && m.id === m.channel.id);

/** Why the text rules skip this member, or null. */
function exemptReason(message) {
  if ((cfg().testUserIds || []).includes(message.author.id)) return null;      // tries the rules like a normal member
  const m = message.member;
  if (!m) return null;
  if (m.permissions && m.permissions.has && m.permissions.has('Administrator')) return 'administrator';
  return (cfg().exemptRoleIds || []).some((id) => m.roles && m.roles.cache && m.roles.cache.has(id)) ? 'staff role' : null;
}
const isExempt = (message) => !!exemptReason(message);
// Tickets, staff and log categories, by name: private matters there are never sent to the text AI.
const plain = (s) => String(s || '').normalize('NFKC').toLowerCase();
const inPrivateCategory = (ch) => {
  const top = ch.isThread && ch.isThread() ? ch.parent : ch, name = plain(top && top.parent && top.parent.name);
  return !!name && (cfg().ignoreCategoryNames || []).some((n) => name.includes(plain(n)));
};
const isStaffRoom = (ch) => inPrivateCategory(ch) || [cfg().staffChannelId, ...(cfg().ignoreChannelIds || [])].some((id) => id && (ch.id === id || parentOf(ch) === id));

// One console line for every decision, without the text, so the log shows that it works.
const log = (message, what) => console.log(`[AiMod] ${what} · member ${message.author.id} · #${(message.channel && message.channel.name) || message.channelId}`);

// ─── Telling staff ──────────────────────────────────────────────────────────
const lastPing = new Map();             // member + reason → ms: ten files in a row ping once
async function tellStaff(client, { title, color, lines, text, footer, ping = true, pingKey = '' }) {
  const channel = client.channels.cache.get(cfg().staffChannelId) || await client.channels.fetch(cfg().staffChannelId).catch(() => null);
  if (!channel) { console.error(`[AiMod] staff channel not found: ${cfg().staffChannelId}`); return false; }
  const now = Date.now();
  if (ping && pingKey) { if (now - (lastPing.get(pingKey) || 0) < 60000) ping = false; else { if (lastPing.size > 5000) lastPing.clear(); lastPing.set(pingKey, now); } }
  const users = ping ? cfg().mentionUserIds || [] : [];
  const roles = ping && !users.length && cfg().staffRoleId ? [cfg().staffRoleId] : [];
  return channel.send({
    content: [...users.map((id) => `<@${id}>`), ...roles.map((id) => `<@&${id}>`)].join(' ') || undefined,
    embeds: [staff.card({ title, color, lines, text, footer })],
    allowedMentions: { parse: [], users, roles },
  }).then(() => true).catch((e) => { console.error('[AiMod] could not tell staff:', e.message); return false; });
}

/** Deletes a message (or the whole post, when it opens a forum post). 'deleted' | 'gone' | 'failed' */
async function remove(message, reason) {
  if (isStarter(message) && await message.channel.delete(reason).then(() => true).catch(() => false)) return 'deleted';
  return message.delete().then(() => 'deleted').catch((e) => {
    if (e.code === 10008) return 'gone';
    console.error('[AiMod] delete failed:', e.message);
    return 'failed';
  });
}

// ─── 1. Media ───────────────────────────────────────────────────────────────
const HOSTS = /^(?:cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/;
const fromDiscord = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && HOSTS.test(u.hostname); } catch (_) { return false; } };
const EXT = { image: /\.(?:a?png|jpe?g|jfif|webp|avif|bmp|hei[cf]|tiff?)$/i, video: /\.(?:gif|mp4|mov|webm|mkv|m4v|avi)$/i };
// Discord's own JPEG copy of a file (a cover for videos, a readable copy for formats like HEIC).
const asStill = (url) => { try { const u = new URL(url); if (u.hostname === 'cdn.discordapp.com') u.hostname = 'media.discordapp.net'; u.searchParams.set('format', 'jpeg'); return u.toString(); } catch (_) { return null; } };

/** Discord's own smaller copy of a very large picture (opening the original could take hundreds of MB). */
function smaller(a) {
  if (!(a.width * a.height > 4e6)) return null;
  try {
    const u = new URL(a.proxyURL || a.url), k = 1280 / Math.max(a.width, a.height);
    u.hostname = 'media.discordapp.net'; u.searchParams.set('width', String(Math.round(a.width * k))); u.searchParams.set('height', String(Math.round(a.height * k)));
    return u.toString();
  } catch (_) { return null; }
}

/** Everything to look at in a message: [{ kind: 'image'|'video', url, still, what }] */
function mediaOf(message) {
  const list = [];
  const add = (kind, url, still, what) => { if (url && fromDiscord(url) && !list.some((i) => i.url === url)) list.push({ kind, url, still: still && fromDiscord(still) ? still : null, what }); };
  const each = (c) => (c ? [...(c.values ? c.values() : c)] : []);

  for (const a of each(message.attachments)) {
    const type = String(a.contentType || '');
    const path = String(a.name || '');
    if (type === 'image/gif' || /\.gif$/i.test(path)) add('video', a.url, a.url, 'GIF');
    else if (type.startsWith('video/') || EXT.video.test(path)) add('video', a.url, asStill(a.proxyURL || a.url), 'video');
    else if (type.startsWith('image/') || EXT.image.test(path)) {
      const small = smaller(a);
      add('image', small || a.url, asStill(a.proxyURL || a.url), 'picture');
      if (small && list.length) list[list.length - 1].full = a.url;
    }
  }
  // PNG, animated PNG and GIF stickers. Lottie ones are skipped: they are drawings in code, and the usual ones are Discord's own packs.
  for (const s of each(message.stickers)) if (s.format !== StickerFormatType.Lottie) add([StickerFormatType.GIF, StickerFormatType.APNG].includes(s.format) ? 'video' : 'image', s.url, s.url, 'sticker');
  for (const e of each(message.embeds)) {
    const still = (e.thumbnail && (e.thumbnail.proxyURL || e.thumbnail.proxy_url)) || null;
    const video = e.video && (e.video.proxyURL || e.video.proxy_url);
    if (video && fromDiscord(video)) add('video', video, still, 'link preview (video)');
    else if (still) add('image', still, asStill(still), 'link preview');
    if (e.image) add('image', e.image.proxyURL || e.image.proxy_url, asStill(e.image.proxyURL || e.image.proxy_url), 'link preview');
  }
  // Newer message layout (the bot's own reposts of X and Instagram posts).
  const walk = (c) => {
    const j = c && (typeof c.toJSON === 'function' ? c.toJSON() : c); if (!j) return;
    for (const m of [...(j.items || []).map((i) => i.media), j.media, j.file].filter(Boolean)) {
      const type = String(m.content_type || m.contentType || ''), url = m.proxy_url || m.proxyURL || m.url;
      let name = ''; try { name = new URL(m.url).pathname; } catch (_) { /* attachment:// */ }
      if (type.startsWith('video/') || type === 'image/gif' || EXT.video.test(name)) add('video', url, asStill(url), 'video');
      else if (type.startsWith('image/') || EXT.image.test(name)) add('image', url, asStill(url), 'picture');
    }
    for (const x of [...(j.components || []), j.accessory].filter(Boolean)) walk(x);
  };
  for (const c of each(message.components)) walk(c);
  for (const snap of each(message.messageSnapshots)) for (const i of mediaOf(snap)) if (!list.some((x) => x.url === i.url)) list.push(i);
  return list;
}

const done = new Set();                 // message + file already looked at (an edit or a loaded preview comes back here)
async function checkMedia(message, { userId = message.author.id, repost = false } = {}) {
  const c = cfg().media;
  if (!c || !c.enabled) return 'off';
  const items = [...mediaOf(message), ...unclearEmojis(message, userId)].filter((i) => { const k = message.id + i.url.split('?')[0]; if (done.has(k)) return false; done.add(k); return true; });
  if (done.size > 20000) done.clear();
  let maybe = null, nude = null;
  for (const item of items) {
    const r = await scanner.check(item);
    if (r) log({ author: { id: userId }, channel: message.channel, channelId: message.channelId }, `${item.what} checked: ${{ ok: 'fine', alert: 'not sure', delete: 'underage' }[r.action]}${r.frames > 1 ? ` (${r.frames} frames)` : ''}`);
    if (r && r.action === 'ok' && !nude && r.sexual >= (c.sure || 0.9) && (roomRule(message.channel) || {}).cleanPictures) nude = { item, r };
    if (!r || r.action === 'ok') continue;
    if (r.action === 'delete' && c.deleteAutomatically !== false) { await onUnderage(message, item, r, userId, repost); return 'deleted'; }
    if (!maybe || worst(maybe.r, r) === r) maybe = { item, r };
  }
  if (!maybe && nude) {
    await tellStaff(message.client, {
      title: '🔞 NSFW picture in a clean room', color: staff.COLORS.orange, pingKey: `nude:${userId}`,
      lines: [['Member', staff.who(userId)], ['Channel', `<#${message.channelId}>`], ['Message', message.url], ['What', nude.item.what], ['How sure', `${Math.round(nude.r.sexual * 100)}%`]],
      footer: 'Nothing was deleted and nobody was warned.',
    });
    return 'alerted';
  }
  if (!maybe) return 'ok';
  const sure = maybe.r.action === 'delete';       // only here while deleteAutomatically is off
  await tellStaff(message.client, {
    title: sure ? '🚨 Underage content: please check and delete it' : '⚠️ Please check: maybe underage content', color: sure ? staff.COLORS.red : staff.COLORS.orange, pingKey: `maybe:${userId}`,
    lines: [['Member', staff.who(userId)], ['Channel', `<#${message.channelId}>`], ['Message', message.url], ['What', maybe.item.what], ['Looks like', maybe.r.kind], ['How sure', `${Math.round(maybe.r.score * 100)}%`]],
    footer: sure ? 'Not deleted: automatic deleting is off for now.' : 'Not deleted, because the AI is not sure. Delete it yourself if it breaks the rules.',
  });
  return 'alerted';
}

async function onUnderage(message, item, r, userId, repost) {
  const how = await remove(message, 'Underage content (auto)');
  await tellStaff(message.client, {
    title: how === 'failed' ? '🚨 Underage content: I could NOT delete it' : '🚨 Underage content deleted', color: staff.COLORS.red, pingKey: `media:${userId}`,
    lines: [
      ['Member', staff.who(userId)], ['Channel', `<#${message.channelId}>`],
      how === 'failed' ? ['Message', `${message.url} (delete it now)`] : ['Message ID', `\`${message.id}\``],
      ['What', item.what + (repost ? ', from a link they shared' : '')], ['Looks like', r.kind], ['How sure', `${Math.round(r.score * 100)}%`],
    ],
    footer: 'The media was not saved or copied. The AI can be wrong, so talk to the member first if it looks odd. Real children: report the member to Discord with the IDs above.',
  });
}

// ─── 2. Flagged words ───────────────────────────────────────────────────────
async function checkWords(message, text) {
  const c = cfg().words;
  if (!c || !c.enabled || isExempt(message)) return null;
  const word = words.findFlagged(text, c.list);
  if (!word) return null;
  const ctx = await context(message);
  const verdict = await textAi.ask({ task: 'word', text, ...ctx });
  const label = verdict ? verdict.label : 'none';
  log(message, `flagged word: ${label === 'none' ? 'no AI answer' : label}`);
  if (label === 'harmless' && !c.reportHarmless) return label;
  await tellStaff(message.client, {
    title: label === 'harmful' ? '🚩 Flagged word: looks harmful' : '🚩 Flagged word',
    color: label === 'harmful' ? staff.COLORS.red : label === 'harmless' ? staff.COLORS.grey : staff.COLORS.orange,
    ping: label !== 'harmless' || c.mentionHarmless === true, pingKey: `word:${message.author.id}`,
    lines: [['Member', staff.who(message.author.id)], ['Channel', `<#${message.channelId}>`], ['Message', message.url], ['Word', word],
      ['AI', { harmful: 'looks harmful', harmless: 'looks harmless', unclear: 'not sure, please read it', none: 'not available, please read it' }[label]]],
    text: `\`\`\`\n${words.evidence(text)}\n\`\`\``,
    footer: 'The message was not deleted.',
  });
  return label;
}

/** The message being answered and the few before it, so the AI understands short replies. */
async function context(message) {
  const out = {};
  const refId = message.reference && message.reference.messageId;
  if (refId) {
    const ref = message.channel.messages.cache.get(refId) || await message.channel.messages.fetch(refId).catch(() => null);
    if (ref) out.replyingTo = ref.content || (mediaOf(ref).length ? '[picture or video]' : '');
  }
  const cached = message.channel.messages && message.channel.messages.cache;
  if (cached) {
    out.before = [...cached.values()].filter((m) => m.id !== message.id && BigInt(m.id) < BigInt(message.id)).slice(-(cfg().contextMessages || 4))
      .map((m) => m.content || (mediaOf(m).length ? '[picture or video]' : '')).filter(Boolean);
  }
  return out;
}

// ─── Emoji and sticker names ────────────────────────────────────────────────
const namesTold = new Map();            // member + name → ms
/** Emojis with an unclear name, as pictures to check. At most 3 in a message; the same one from the same member once in a while. */
function unclearEmojis(message, userId, now = Date.now()) {
  const c = cfg().names;
  if (!c || !c.enabled || !(c.unclear || []).length) return [];
  const clean = (roomRule(message.channel) || {}).cleanPictures, wait = (c.repeatHours || 3) * 3600000;
  const list = words.emojis(message.content).filter((e) => words.findInName(e.name, { part: c.unclear }) && !words.findInName(e.name, c.underage) && !(clean && words.findInName(e.name, c.nsfw)))
    .filter((e) => now - (namesTold.get(userId + e.id) || 0) >= wait).slice(0, 3);
  if (namesTold.size > 5000) namesTold.clear();
  return list.map((e) => {
    namesTold.set(userId + e.id, now);
    const url = (ext) => `https://cdn.discordapp.com/emojis/${e.id}.${ext}?size=128`;
    return { kind: e.animated ? 'video' : 'image', url: url(e.animated ? 'gif' : 'png'), still: url('png'), what: `emoji \`:${e.name}:\`` };
  });
}
async function checkNames(message, now = Date.now()) {
  const c = cfg().names;
  if (!c || !c.enabled || isExempt(message)) return null;
  const stickers = message.stickers ? [...message.stickers.values()].map((s) => s.name) : [], clean = (roomRule(message.channel) || {}).cleanPictures;
  const all = [...words.emojis(message.content).map(({ name }) => ({ name, what: 'emoji' })), ...stickers.map((name) => ({ name, what: 'sticker' }))]
    .map((n) => ({ ...n, underage: !!words.findInName(n.name, c.underage) })).filter((n) => n.underage || (clean && words.findInName(n.name, c.nsfw)));
  const fresh = all.filter((n) => now - (namesTold.get(message.author.id + n.name) || 0) >= (c.repeatHours || 3) * 3600000);
  if (!fresh.length) return null;
  if (namesTold.size > 5000) namesTold.clear();
  for (const n of fresh) namesTold.set(message.author.id + n.name, now);
  const underage = fresh.some((n) => n.underage);
  log(message, `emoji or sticker name: ${underage ? 'underage word' : 'NSFW word'}`);
  await tellStaff(message.client, {
    title: underage ? '🚨 Emoji or sticker with an underage name' : '🔞 NSFW emoji or sticker in a clean room', color: underage ? staff.COLORS.red : staff.COLORS.orange, pingKey: `name:${message.author.id}`,
    lines: [['Member', staff.who(message.author.id)], ['Channel', `<#${message.channelId}>`], ['Message', message.url], ['Name', fresh.map((n) => `\`${words.evidence(n.name, 60)}\` (${n.what})`).join(', ')]],
    footer: 'Found by the name only. Nothing was deleted and nobody was warned.',
  });
  return fresh.map((n) => n.name);
}

// ─── 3. Newcomers ───────────────────────────────────────────────────────────
const isNewcomer = (message) => !!(message.member && message.member.joinedTimestamp && Date.now() - message.member.joinedTimestamp < (cfg().newcomers.days || 7) * DAY);

const guideText = () => [
  'هلا والله 👋',
  'رومات +18 في السيرفر مقفلة، وتفتحها بنفسك:',
  '',
  `**1.** ادخل روم <#${cfg().newcomers.ageLockChannelId}>`,
  '**2.** انزل لآخر الروم',
  '**3.** اضغط زر **تفعيل الفساد**',
  '',
  'الرومات هذي للبالغين فقط (18 سنة وفوق). إذا ما ضبطت معك، كلّم الإدارة.',
].join('\n');

async function sendGuide(message) {
  if (!state.claimGuide(message.author.id, cfg().newcomers.repeatDays || 7)) return 'already';
  const how = await sendPrivately(message, 'guide', guideText());
  if (how === 'failed') state.releaseGuide(message.author.id);
  return how;
}

/** Private text for a member: a DM, or a button only they can open. 'dm' | 'button' | 'failed' */
async function sendPrivately(message, kind, content) {
  const sent = await message.author.send({ content, allowedMentions: { parse: [] } }).then(() => true).catch(() => false);
  if (sent) return 'dm';
  // Their DMs are closed: a small button in the room. Only they can open it, and only they see the text.
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`aimod:${kind}:${message.author.id}`).setLabel('افتح الرد الخاص').setEmoji('📩').setStyle(ButtonStyle.Primary));
  const note = await message.reply({ content: 'عندك رد خاص من البوت، ما يشوفه غيرك 👇', components: [row], allowedMentions: { parse: [], repliedUser: true } }).catch(() => null);
  if (!note) return 'failed';
  setTimeout(() => note.delete().catch(() => {}), (cfg().buttonMinutes || 5) * 60000).unref();
  return 'button';
}

async function handleButton(interaction) {
  const owner = interaction.customId.split(':')[2];
  if (interaction.user.id !== owner) return interaction.reply({ content: 'هذا الرد مو لك 🙂', flags: 64 });
  await interaction.reply({ content: guideText(), flags: 64, allowedMentions: { parse: [] } });
  await interaction.message.delete().catch(() => {});
}

async function tellMinor(message, text) {
  await tellStaff(message.client, {
    title: '🔞 A member may be under 18', color: staff.COLORS.orange, pingKey: `minor:${message.author.id}`,
    lines: [['Member', staff.who(message.author.id)], ['Channel', `<#${message.channelId}>`], ['Message', message.url], ['Joined', `<t:${Math.floor(message.member.joinedTimestamp / 1000)}:R>`]],
    text: `\`\`\`\n${words.evidence(text)}\n\`\`\``, footer: 'The bot did not send them the age lock steps.',
  });
  state.neverGuide(message.author.id);
}

/** The +18 rooms are already open for them, so they don't need the guide. */
function hasAdultRooms(message) {
  if (isDailyChat(message.channel)) return true;
  if ((cfg().testUserIds || []).includes(message.author.id)) return false;
  try {
    const ch = require('../rotationSystem.js').getCurrentChannel(message.guild), can = (who) => ch.permissionsFor(who).has('ViewChannel');
    return !can(message.guild.roles.everyone) && can(message.member);
  } catch (_) { return false; }
}

async function checkNewcomer(message, text) {
  const n = cfg().newcomers;
  if (!n || !n.enabled || isExempt(message)) return null;
  // New members are read more closely. The others only when they clearly ask for adult content and don't have the rooms yet.
  if (!isNewcomer(message) && (!words.clearlyWantsAdult(text) || hasAdultRooms(message))) return null;
  if (words.saysMinor(text)) { await tellMinor(message, text); return 'minor'; }
  if (!words.maybeLost(text) || hasAdultRooms(message)) return null;
  const verdict = await textAi.ask({ task: 'newcomer', text, ...(await context(message)) });
  log(message, `+18 rooms question: ${verdict ? verdict.label : 'no AI answer'}`);
  if (verdict && verdict.minor) { await tellMinor(message, text); return 'minor'; }
  if (verdict ? verdict.label === 'wants_adult_rooms' : words.clearlyWantsAdult(text)) return sendGuide(message);
  return null;
}

// ─── 4. Rooms with a purpose ────────────────────────────────────────────────
/** The daily chat gets a new ID every morning: its rule is under "daily" and follows it. */
function isDailyChat(ch) {
  try { const now = require('../rotationSystem.js').getCurrentChannel(ch.guild); return !!now && (now.id === ch.id || now.id === parentOf(ch)); } catch (_) { return false; }
}
const roomRule = (ch) => { const r = cfg().rooms || {}; return r[ch.id] || r[parentOf(ch)] || (r.daily && isDailyChat(ch) ? r.daily : null); };

async function checkRoom(message, text) {
  const rule = roomRule(message.channel);
  if (!rule) return null;
  if (rule.task === 'chat') return checkConversation(message, text, rule);
  if (rule.task !== 'source') return null;
  const skip = exemptReason(message);
  if (skip) { log(message, `source room: skipped, the writer has the ${skip === 'administrator' ? 'Administrator permission' : 'staff role'} (add their ID to testUserIds in config.js to test)`); return null; }
  // Files, stickers and links are part of asking for or giving a source, and so is naming one: no AI needed.
  if (mediaOf(message).length || (message.attachments && message.attachments.size) || words.looksLikeSource(text)) { log(message, 'source room: kept (a file, a link or a source word)'); return 'keep'; }
  if (!/[\p{L}\p{N}]/u.test(words.stripMarkup(text))) { log(message, 'source room: kept (only an emoji)'); return null; }
  const verdict = await textAi.ask({ task: rule.task, text, ...(await context(message)) });
  if (!verdict || verdict.label !== 'off_topic') { log(message, `source room: ${verdict ? 'kept' : 'no AI answer, kept'}`); return 'keep'; }
  const how = await remove(message, 'Not a source question or answer (auto)');
  log(message, `source room: off topic, ${{ deleted: 'deleted', gone: 'already gone', failed: 'could NOT be deleted (does the bot have Manage Messages there?)' }[how]}`);
  return how;
}

// Naughty chat: single comments are always fine. Only a lively stretch of messages is read, all of it together, and at
// most once every few minutes. The last messages are kept in memory only.
const talks = new Map();                // room → { lines: [{ user, text, at, message }], fresh, checkedAt }
/** The talk as the AI sees it. Pictures and videos in between are marked, so a reaction to one doesn't look like small talk. */
function transcript(lines, channel, letter) {
  const cached = channel.messages && channel.messages.cache, hasMedia = (m) => !!m && mediaOf(m).length > 0;
  const rows = lines.map((l) => {
    const ref = l.message.reference && cached && cached.get(l.message.reference.messageId);
    return { id: l.message.id, who: letter(l.user), text: `${hasMedia(ref) ? '(reply to a picture or video) ' : ''}${hasMedia(l.message) ? '[picture or video] ' : ''}${l.text}` };
  });
  const ids = new Set(rows.map((r) => r.id)), from = BigInt(rows[0].id), to = BigInt(rows[rows.length - 1].id);
  // Posts without text, and links the bot reposted.
  for (const m of cached ? cached.values() : []) if (!ids.has(m.id) && BigInt(m.id) > from && BigInt(m.id) < to && hasMedia(m)) rows.push({ id: m.id, who: 'post', text: '[picture or video]' });
  return rows.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)).map(({ who, text }) => ({ who, text }));
}
async function checkConversation(message, text, rule, now = Date.now()) {
  const room = message.channelId, talk = talks.get(room) || { lines: [], fresh: 0, checkedAt: 0 };
  if (!talks.has(room)) { if (talks.size > 20) talks.clear(); talks.set(room, talk); }
  if (!/\p{L}{2}/u.test(words.stripMarkup(text))) return null;                           // emoji and reactions don't make a conversation
  if (talk.lines.some((l) => l.message.id === message.id)) return null;                  // an edit
  talk.lines = [...talk.lines, { user: message.author.id, text, at: now, message }].filter((l) => now - l.at < (rule.windowMinutes || 15) * 60000).slice(-25);
  talk.fresh++;
  const count = {}; for (const l of talk.lines) count[l.user] = (count[l.user] || 0) + 1;
  const need = rule.minMessagesEach || 3;
  if (talk.lines.length < (rule.minMessages || 10) || talk.fresh < (rule.minMessages || 10)) return null;
  if (Object.values(count).filter((n) => n >= need).length < (rule.minPeople || 2) || now - talk.checkedAt < (rule.everyMinutes || 8) * 60000) return null;
  talk.checkedAt = now; talk.fresh = 0;

  const lines = talk.lines, users = [...new Set(lines.map((l) => l.user))], letter = (id) => String.fromCharCode(65 + users.indexOf(id));
  const verdict = await textAi.ask({ task: rule.task, conversation: transcript(lines, message.channel, letter) });
  log(message, `conversation: ${verdict ? verdict.label : 'no AI answer'}`);
  const kind = verdict && CONVERSATION[verdict.label];
  if (!kind) return 'fine';
  const who = users.filter((id) => count[id] >= need && verdict.writers.includes(letter(id)) && !isExempt(lines.find((l) => l.user === id).message));
  // Staff hear about the same people in the same room once in a while, not every few minutes.
  const fresh = who.filter((id) => now - (reported.get(room + id) || 0) >= (rule.repeatHours || 3) * 3600000);
  if (!fresh.length) return 'fine';
  if (reported.size > 5000) reported.clear();
  for (const id of who) reported.set(room + id, now);
  const theirs = lines.filter((l) => who.includes(l.user));
  await tellStaff(message.client, {
    title: kind, color: staff.COLORS.orange,
    lines: [['Members', who.map(staff.who).join(', ')], ['Channel', `<#${room}>`], ['Last message', theirs[theirs.length - 1].message.url]],
    text: `\`\`\`\n${theirs.slice(-8).map((l) => `${letter(l.user)}: ${words.evidence(l.text, 200)}`).join('\n')}\n\`\`\``,
    footer: 'Nothing was deleted and nobody was warned. The AI can be wrong, so please read it first.',
  });
  return who;
}
const reported = new Map();              // room + member → when staff last heard about them
const CONVERSATION = { off_topic_conversation: '💬 Everyday small talk in the naughty chat' };

// ─── Trying it out (/aimod test) ────────────────────────────────────────────
/** Asks the AI what it thinks of a text, for every task. Nothing is deleted or sent. */
async function tryText(text) {
  const tasks = [['source', 'Source room'], ['newcomer', 'Asks for the +18 rooms'], ['word', 'Flagged word']];
  const lines = text.split('|').map((s) => s.trim()).filter(Boolean);
  const asks = tasks.map(([task]) => textAi.ask({ task, text, now: true }));
  if (lines.length >= 4) { tasks.push(['chat', 'Naughty chat']); const conversation = lines.map((t, i) => ({ who: 'AB'[i % 2], text: t })); asks.push(textAi.ask({ task: 'chat', conversation, now: true })); }
  const r = await Promise.all(asks);
  return { word: words.findFlagged(text, (cfg().words || {}).list), answers: tasks.map(([, name], i) => [name, r[i] ? r[i].label : null]) };
}

// ─── Entry points ───────────────────────────────────────────────────────────
const quiet = (name, p) => p.catch((e) => console.error(`[AiMod] ${name} failed:`, e.message));

/** A new or edited message. Never waits and never throws: the work goes on in the background. */
function onMessage(message, { edited = false } = {}) {
  const c = cfg();
  if (!c.enabled || !message.guild || message.guild.id !== c.serverId || !message.author || message.author.bot || message.system) return null;
  const jobs = [quiet('media check', checkMedia(message))];
  if (!isStaffRoom(message.channel)) jobs.push(quiet('name check', checkNames(message)));
  const text = isStarter(message) ? `${message.channel.name || ''}\n${message.content || ''}` : (message.content || '');
  if (text.trim() && !isStaffRoom(message.channel)) {
    jobs.push(quiet('word check', checkWords(message, text)), quiet('room check', checkRoom(message, text)));
    if (!edited) jobs.push(quiet('newcomer check', checkNewcomer(message, text)));
  }
  return Promise.all(jobs);
}

/** An edit, or a link preview that finished loading. */
function onEdit(oldMessage, message) {
  const sameText = oldMessage && oldMessage.content === message.content;
  if (!sameText) return onMessage(message, { edited: true });
  if (!cfg().enabled || !message.guild || message.guild.id !== cfg().serverId || !message.author || message.author.bot) return null;
  return quiet('media check', checkMedia(message));
}

/** A link the bot reposted for a member (utils/linkEmbedder.js): checked like their own message. */
function onRepost(sent, userId) {
  if (!cfg().enabled || !sent || !sent.guild || sent.guild.id !== cfg().serverId) return null;
  return quiet('media check', checkMedia(sent, { userId, repost: true }));
}

/** What the text side can and can't do right now, in plain lines. Asks every AI model one real question (one free request each). */
async function textReport(client) {
  const out = [];
  if (!textAi.configured()) out.push({ ok: false, line: 'text AI: no GROQ_API_KEY in .env' });
  for (const r of await textAi.probe()) out.push({ ok: r.ok, line: `text AI ${r.model}: ${r.ok ? 'works' : r.error}` });
  for (const [id, rule] of Object.entries(cfg().rooms || {})) {
    if (!/^\d+$/.test(id) || !rule.task) continue;
    const ch = client.channels.cache.get(id) || await client.channels.fetch(id).catch(() => null);
    if (!ch) { out.push({ ok: false, line: `room ${id} (${rule.task}): the bot can't see it` }); continue; }
    const can = ch.permissionsFor && ch.guild.members.me ? ch.permissionsFor(ch.guild.members.me) : null, problems = [];
    if (can && !can.has('ViewChannel')) problems.push("the bot can't see its messages (View Channel)");
    if (can && rule.task === 'source' && !can.has('ManageMessages')) problems.push("the bot can't delete there (Manage Messages)");
    if (isStaffRoom(ch)) problems.push('its category or room is on the ignore list in config.js');
    out.push({ ok: !problems.length, line: `room #${ch.name} (${rule.task}): ${problems.join(', ') || 'being read'}` });
  }
  return out;
}

function start(client) {
  if (!cfg().enabled) return;
  scanner.start().catch((e) => console.error('[AiMod] start failed:', e.message));
  if (!textAi.configured()) console.warn('[AiMod] No free AI key in .env (GROQ_API_KEY): the source room is not filtered, and the +18 guide and flagged words use simple rules only.');
  if (client) textReport(client).then((list) => { for (const r of list) (r.ok ? console.log : console.warn)(`[AiMod] ${r.line}`); }).catch((e) => console.error('[AiMod] text self-check failed:', e.message));
}

module.exports = { tryText, textReport, start, onMessage, onEdit, onRepost, handleButton, guideText, mediaOf, roomRule,
  _test: { checkMedia, checkWords, checkNewcomer, checkRoom, checkConversation, talks, reported, namesTold, lastPing, done } };
