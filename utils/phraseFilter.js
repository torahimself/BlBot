'use strict';
// Auto-delete + auto-warn for "بلا حدود" in the channels of config.phraseFilter.
//
// • Watched: the fixed channelIds, the daily rotated chat (followed by its saved
//   current ID) and the media-room forums (followed through every rotation),
//   including every post (thread) inside those forums.
// • A message whose text has "بلا حدود" (also written بلاحدود, with tashkeel,
//   tatweel ـ, or spaced letters) and NOT the word "ممنوع" is deleted, and its
//   author is warned through the normal warn system (DM, log, punishment ladder),
//   issued by the bot with config.phraseFilter.warnReason.
// • A forum post whose title or first message has it is deleted as a whole post.
// • Edits are checked too (a message edited to add the phrase).

const config = require('../config.js');

const cfg = () => config.phraseFilter || {};

// ─── Text matching ──────────────────────────────────────────────────────────

/** Arabic text made comparable: no tashkeel/tatweel/invisible marks, one form of alef/yaa/taa marbuta. */
function normalize(text) {
  return String(text || '')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')   // tashkeel and Quranic marks
    .replace(/[\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/g, '') // tatweel, zero-width and direction marks
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

// "بلا حدود": the ب must start a word (a و/ف in front is fine, وبلا حدود), and the
// letters may be split by spaces or symbols (بلاحدود, ب.لا ح-د-و-د). "طلب لا حدود"
// does not match, because there the ب ends another word.
const SEP = '[^\\p{L}\\p{N}]*';
const PHRASE_RE = new RegExp(
  '(?:^|[^\\p{L}])[وف]?' + ['ب', 'ل', 'ا', 'ح', 'د', 'و', 'د'].join(SEP),
  'u'
);

function hasPhrase(text) {
  return PHRASE_RE.test(normalize(text));
}

function isAllowed(text) {
  const t = normalize(text);
  return (cfg().allowIfContains || ['ممنوع']).some(w => t.includes(normalize(w)));
}

/** true when this text should be removed. */
function violates(text) {
  return hasPhrase(text) && !isAllowed(text);
}

// ─── Which channels ─────────────────────────────────────────────────────────

/** IDs of every channel watched right now (rotated channels at their current IDs). */
function watchedChannelIds(guild) {
  const c = cfg();
  const ids = new Set((c.channelIds || []).map(String));
  if (c.dailyRotationChat !== false && config.rotation) {
    ids.add(String(config.rotation.currentChannelId));
    try {
      const ch = guild && require('./rotationSystem.js').getCurrentChannel(guild);
      if (ch) ids.add(ch.id);
    } catch (_) {}
  }
  if (c.mediaRooms !== false && config.mediaRooms) {
    let currentId = (id) => String(id);
    try { currentId = require('./mediaRooms.js').currentId; } catch (_) {}
    for (const room of config.mediaRooms.rooms || []) {
      ids.add(String(room.id));
      ids.add(String(currentId(room.id)));
    }
  }
  return ids;
}

function isWatched(channel) {
  if (!channel) return false;
  const ids = watchedChannelIds(channel.guild);
  if (ids.has(channel.id)) return true;
  // A post (thread) in a watched forum, or a thread in a watched chat.
  return !!(channel.isThread && channel.isThread() && channel.parentId && ids.has(channel.parentId));
}

// ─── Action ─────────────────────────────────────────────────────────────────

const lastWarnAt = new Map(); // userId → ms

async function warnAuthor(message) {
  const c = cfg();
  const now = Date.now();
  const cooldown = Number.isFinite(c.warnCooldownMs) ? c.warnCooldownMs : 60 * 1000;
  const last = lastWarnAt.get(message.author.id) || 0;
  if (now - last < cooldown) return null;
  lastWarnAt.set(message.author.id, now);

  const guild = message.guild;
  const member = message.member || await guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return null;

  const { addWarning, sendLog } = require('./warn/warnManager.js');
  const result = await addWarning(message.client, guild, member, message.client.user, c.warnReason || 'ممنوع طلب بلا حدود يخالف السيرفر');
  // What they wrote, for staff (the message itself is gone).
  await sendLog(message.client, {
    title: '🧹 Auto-deleted: بلا حدود',
    color: 0x95A5A6,
    fields: [
      { name: 'User', value: `<@${member.id}> (${member.id})`, inline: false },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Warning ID', value: `${result.warningId}`, inline: true },
      { name: 'Message', value: (message.content || '(no text)').slice(0, 1000), inline: false },
    ],
  }).catch(() => {});
  return result;
}

/**
 * Checks one message (new or edited). Returns true when it was removed,
 * so messageCreate can stop (no coins, no games, no link embed for it).
 */
async function onMessage(message) {
  const c = cfg();
  if (!c.enabled || !message || !message.guild || !message.author || message.author.bot) return false;
  if (!isWatched(message.channel)) return false;

  // The first message of a forum post: its title counts too, and the whole post goes.
  const ch = message.channel;
  const isPostStarter = ch.isThread && ch.isThread() && message.id === ch.id;
  const text = isPostStarter ? `${ch.name || ''}\n${message.content || ''}` : (message.content || '');
  if (!violates(text)) return false;

  let removed = false;
  if (isPostStarter) removed = await ch.delete('بلا حدود (auto)').then(() => true).catch(() => false);
  if (!removed) removed = await message.delete().then(() => true).catch((e) => { console.error('[PhraseFilter] delete failed:', e.message); return false; });

  try { await warnAuthor(message); } catch (e) { console.error('[PhraseFilter] warn failed:', e); }
  return true;
}

module.exports = { onMessage, violates, hasPhrase, isAllowed, normalize, watchedChannelIds, isWatched, _lastWarnAt: lastWarnAt };
