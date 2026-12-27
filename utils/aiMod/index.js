'use strict';
// AI moderator (config.aiMod). Looks at every member message and does four things:
//
//   1. Media: pictures, GIFs, stickers, videos and link previews are checked on the bot's own machine (scanner.js).
//      Underage sexual content (drawn or real) is deleted at once; staff are told who and where. The media itself is
//      never saved, copied or shown again.
//   2. Flagged words (طفل, ورعان, بزران…, disguised spellings too): the text goes to staff as evidence.
//   3. Newcomers asking where the +18 rooms are get a private guide to the age lock. Someone who says they are under
//      18 never gets it: staff are told instead.
//   4. Rooms with a purpose (config.aiMod.rooms, like the source room): messages that don't belong are deleted.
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

function isExempt(message) {
  const m = message.member;
  if (!m) return false;
  if (m.permissions && m.permissions.has && m.permissions.has('Administrator')) return true;
  return (cfg().exemptRoleIds || []).some((id) => m.roles && m.roles.cache && m.roles.cache.has(id));
}
const isStaffRoom = (ch) => [cfg().staffChannelId, ...(cfg().ignoreChannelIds || [])].some((id) => id && (ch.id === id || parentOf(ch) === id));

// ─── Telling staff ──────────────────────────────────────────────────────────
const lastPing = new Map();             // member + reason → ms: ten files in a row ping once
async function tellStaff(client, { title, color, lines, text, footer, ping = true, pingKey = '' }) {
  const channel = client.channels.cache.get(cfg().staffChannelId) || await client.channels.fetch(cfg().staffChannelId).catch(() => null);
  if (!channel) { console.error(`[AiMod] staff channel not found: ${cfg().staffChannelId}`); return false; }
  const now = Date.now();
  if (ping && pingKey) { if (now - (lastPing.get(pingKey) || 0) < 60000) ping = false; else { if (lastPing.size > 5000) lastPing.clear(); lastPing.set(pingKey, now); } }
  const role = ping && cfg().staffRoleId;
  return channel.send({
    content: role ? `<@&${role}>` : undefined,
    embeds: [staff.card({ title, color, lines, text, footer })],
    allowedMentions: { parse: [], roles: role ? [role] : [] },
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
const EXT = { image: /\.(?:png|jpe?g|webp|avif|bmp)$/i, video: /\.(?:gif|mp4|mov|webm|mkv|m4v|avi)$/i };
const asStill = (url) => { try { const u = new URL(url); u.hostname = 'media.discordapp.net'; u.searchParams.set('format', 'jpeg'); return u.toString(); } catch (_) { return null; } };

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
    else if (type.startsWith('image/') || EXT.image.test(path)) add('image', a.url, null, 'picture');
  }
  for (const s of each(message.stickers)) if (s.format !== StickerFormatType.Lottie) add(s.format === StickerFormatType.GIF ? 'video' : 'image', s.url, s.url, 'sticker');
  for (const e of each(message.embeds)) {
    const still = (e.thumbnail && (e.thumbnail.proxyURL || e.thumbnail.proxy_url)) || null;
    const video = e.video && (e.video.proxyURL || e.video.proxy_url);
    if (video && fromDiscord(video)) add('video', video, still, 'link preview (video)');
    else if (still) add('image', still, null, 'link preview');
    if (e.image) add('image', e.image.proxyURL || e.image.proxy_url, null, 'link preview');
  }
  // Newer message layout (the bot's own reposts of X and Instagram posts).
  const walk = (c) => {
    const j = c && (typeof c.toJSON === 'function' ? c.toJSON() : c); if (!j) return;
    for (const m of [...(j.items || []).map((i) => i.media), j.media, j.file].filter(Boolean)) {
      const type = String(m.content_type || m.contentType || ''), url = m.proxy_url || m.proxyURL || m.url;
      let name = ''; try { name = new URL(m.url).pathname; } catch (_) { /* attachment:// */ }
      if (type.startsWith('video/') || type === 'image/gif' || EXT.video.test(name)) add('video', url, asStill(url), 'video');
      else if (type.startsWith('image/') || EXT.image.test(name)) add('image', url, null, 'picture');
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
  const items = mediaOf(message).filter((i) => { const k = message.id + i.url.split('?')[0]; if (done.has(k)) return false; done.add(k); return true; });
  if (done.size > 20000) done.clear();
  let maybe = null;
  for (const item of items) {
    const r = await scanner.check(item);
    if (!r || r.action === 'ok') continue;
    if (r.action === 'delete' && c.deleteAutomatically !== false) { await onUnderage(message, item, r, userId, repost); return 'deleted'; }
    if (!maybe || worst(maybe.r, r) === r) maybe = { item, r };
  }
  if (!maybe) return 'ok';
  const sure = maybe.r.action === 'delete';       // only here while deleteAutomatically is off
  await tellStaff(message.client, {
    title: sure ? '🚨 Underage content: please check and delete it' : '⚠️ Please check: possible underage content', color: sure ? staff.COLORS.red : staff.COLORS.orange, pingKey: `maybe:${userId}`,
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
  if (label === 'harmless' && !c.reportHarmless) return label;
  await tellStaff(message.client, {
    title: label === 'harmful' ? '🚩 Flagged word: looks harmful' : '🚩 Flagged word',
    color: label === 'harmful' ? staff.COLORS.red : label === 'harmless' ? staff.COLORS.grey : staff.COLORS.orange,
    ping: label !== 'harmless', pingKey: `word:${message.author.id}`,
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
  const n = cfg().newcomers;
  if (!state.claimGuide(message.author.id, n.repeatDays || 7)) return 'already';
  const sent = await message.author.send({ content: guideText(), allowedMentions: { parse: [] } }).then(() => true).catch(() => false);
  if (sent) return 'dm';
  // Their DMs are closed: a small button in the room. Only they can open it, and only they see the guide.
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`aimod:guide:${message.author.id}`).setLabel('افتح الرد الخاص').setEmoji('📩').setStyle(ButtonStyle.Primary));
  const note = await message.reply({ content: 'عندك رد خاص من البوت، ما يشوفه غيرك 👇', components: [row], allowedMentions: { parse: [], repliedUser: true } }).catch(() => null);
  if (!note) { state.releaseGuide(message.author.id); return 'failed'; }
  setTimeout(() => note.delete().catch(() => {}), (n.buttonMinutes || 5) * 60000).unref();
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
    title: '🔞 A new member may be under 18', color: staff.COLORS.orange, pingKey: `minor:${message.author.id}`,
    lines: [['Member', staff.who(message.author.id)], ['Channel', `<#${message.channelId}>`], ['Message', message.url], ['Joined', `<t:${Math.floor(message.member.joinedTimestamp / 1000)}:R>`]],
    text: `\`\`\`\n${words.evidence(text)}\n\`\`\``, footer: 'The bot did not send them the age lock steps.',
  });
  state.neverGuide(message.author.id);
}

async function checkNewcomer(message, text) {
  const n = cfg().newcomers;
  if (!n || !n.enabled || isExempt(message) || !isNewcomer(message)) return null;
  if (words.saysMinor(text)) { await tellMinor(message, text); return 'minor'; }
  if (!words.maybeLost(text)) return null;
  const verdict = await textAi.ask({ task: 'newcomer', text, ...(await context(message)) });
  if (verdict && verdict.minor) { await tellMinor(message, text); return 'minor'; }
  if (verdict ? verdict.label === 'wants_adult_rooms' : words.clearlyWantsAdult(text)) return sendGuide(message);
  return null;
}

// ─── 4. Rooms with a purpose ────────────────────────────────────────────────
const roomRule = (ch) => { const r = cfg().rooms || {}; return r[ch.id] || r[parentOf(ch)] || null; };

async function checkRoom(message, text) {
  const rule = roomRule(message.channel);
  if (!rule || isExempt(message)) return null;
  // Files, stickers and links are part of asking for or giving a source, and so is naming one: no AI needed.
  if (mediaOf(message).length || (message.attachments && message.attachments.size) || words.looksLikeSource(text)) return 'keep';
  if (!/[\p{L}\p{N}]/u.test(words.stripMarkup(text))) return null;                      // only an emoji
  const verdict = await textAi.ask({ task: rule.task, text, ...(await context(message)) });
  if (!verdict || verdict.label !== 'off_topic') return 'keep';
  return remove(message, `Not a source question or answer (auto)`);
}

// ─── Entry points ───────────────────────────────────────────────────────────
const quiet = (name, p) => p.catch((e) => console.error(`[AiMod] ${name} failed:`, e.message));

/** A new or edited message. Never waits and never throws: the work goes on in the background. */
function onMessage(message, { edited = false } = {}) {
  const c = cfg();
  if (!c.enabled || !message.guild || message.guild.id !== c.serverId || !message.author || message.author.bot || message.system) return null;
  const jobs = [quiet('media check', checkMedia(message))];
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

function start() {
  if (!cfg().enabled) return;
  scanner.start().catch((e) => console.error('[AiMod] start failed:', e.message));
  if (!textAi.configured()) console.warn('[AiMod] No free AI key in .env (GROQ_API_KEY): the source room is not filtered, and newcomers and flagged words use simple rules only.');
}

module.exports = { start, onMessage, onEdit, onRepost, handleButton, guideText, mediaOf, roomRule,
  _test: { checkMedia, checkWords, checkNewcomer, checkRoom, lastPing, done } };
