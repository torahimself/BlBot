'use strict';

const db = require('./database.js');
const config = require('../../config.js');
const staff = require('../staffText.js');

// ── Duration parsing ──────────────────────────────────────────────────────────
// Accepts "45m", "3h", "1d12h30m", "2 weeks", "1mo", "2 months" … Returns milliseconds, or null when any
// part of the text can't be read (so "2 months" is never taken as 2 minutes).
const UNIT_MS = { m: 60e3, h: 3600e3, d: 86400e3, w: 7 * 86400e3, mo: 30 * 86400e3 };
const UNIT_WORDS = {
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd', w: 'w', wk: 'w', week: 'w', weeks: 'w',
  mo: 'mo', month: 'mo', months: 'mo',
};
function parseDuration(input) {
  if (!input || typeof input !== 'string') return null;
  const text = input.trim().toLowerCase();
  if (!/^(\d{1,4}\s*[a-z]+[\s,]*)+$/.test(text)) return null;
  let totalMs = 0;
  for (const [, n, word] of text.matchAll(/(\d+)\s*([a-z]+)/g)) {
    const unit = Object.prototype.hasOwnProperty.call(UNIT_WORDS, word) ? UNIT_WORDS[word] : null;
    if (!unit) return null;
    totalMs += Number(n) * UNIT_MS[unit];
  }
  return totalMs > 0 ? totalMs : null;
}

function formatDuration(ms) {
  if (!ms || ms <= 0) return null;
  const days = Math.floor(ms / (24 * 60 * 60 * 1000));
  const hours = Math.floor((ms % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  const minutes = Math.floor((ms % (60 * 60 * 1000)) / (60 * 1000));
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  return parts.length ? parts.join(' ') : '0m';
}

// ── DB helpers (promisified) ──────────────────────────────────────────────────
function dbGet(query, params = []) {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => err ? reject(err) : resolve(row));
  });
}
function dbAll(query, params = []) {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => err ? reject(err) : resolve(rows));
  });
}
function dbRun(query, params = []) {
  return new Promise((resolve, reject) => {
    db.run(query, params, function (err) { err ? reject(err) : resolve(this); });
  });
}

// Managed roles (Server Booster, bot-linked/integration roles, etc.) can
// NEVER be added or removed by any bot via the API, regardless of
// permissions or hierarchy — Discord rejects it as "Missing Permissions".
// Whenever we call member.roles.set([...]), we must include the member's
// current managed roles in that list untouched, or Discord will try (and
// fail) to remove them as part of the same atomic operation.
function getManagedRoleIds(member) {
  return member.roles.cache.filter(r => r.managed).map(r => r.id);
}

async function getJailRecord(userId) {
  return dbGet('SELECT * FROM jailed_users WHERE userId = ?', [userId]);
}

async function getAllJailRecords() {
  return dbAll('SELECT * FROM jailed_users');
}

// ── Messages from jailed members who rejoined ────────────────────────────────
// Some jailed members leave, rejoin and post before the jail role is back on
// (an auto-role or another bot hands them roles, or the bot was restarting).
// Every message from someone with an active jail record is remembered for a
// while, and when they are re-jailed everything they sent since rejoining is
// deleted. A message they send while still missing the jail role re-jails them
// on the spot instead of waiting for the 2-minute check.
const jailedIds = new Set();                 // userIds with an active jail record (kept in step with the DB)
const tracked = new Map();                   // userId → [{ channelId, messageId, at }]
const TRACK_PER_USER = 100;
const TRACK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const rechecking = new Set();                // userIds being re-jailed right now (one message triggers it, not ten)
const lastRejail = new Map();                // userId → when their last on-message re-jail finished

async function loadJailedIds() {
  const rows = await dbAll('SELECT userId FROM jailed_users');
  jailedIds.clear();
  for (const r of rows) jailedIds.add(String(r.userId));
}

function rememberMessage(message) {
  const uid = message.author.id;
  const now = Date.now();
  const list = (tracked.get(uid) || []).filter(m => now - m.at < TRACK_MAX_AGE_MS);
  list.push({ channelId: message.channelId, messageId: message.id, at: message.createdTimestamp || now });
  while (list.length > TRACK_PER_USER) list.shift();
  tracked.set(uid, list);
}

// True when the member is wearing exactly the jail state (jail role, nothing
// else but managed roles). Anything else means they slipped out of it.
function isJailStateIntact(member, roleId) {
  if (!member.roles.cache.has(roleId)) return false;
  return !member.roles.cache.some(r => r.id !== member.guild.id && r.id !== roleId && !r.managed);
}

// Deletes what the member sent since they (re)joined. Messages the bot saw are
// deleted straight from memory. If the member joined while the bot was offline
// it never saw them, so the recent history of each text channel is searched.
async function deleteMessagesSinceRejoin(client, member, record) {
  const since = member.joinedTimestamp || 0;
  // Only someone who came back while jailed. A member who never left (staff
  // gave a role back by hand, say) keeps their old messages.
  if (!since || !record || !record.jailedAt || since <= record.jailedAt) { tracked.delete(member.id); return 0; }
  const list = (tracked.get(member.id) || []).filter(m => m.at >= since);
  tracked.delete(member.id);
  let deleted = 0;

  for (const m of list) {
    const ch = client.channels.cache.get(m.channelId);
    if (!ch || !ch.messages) continue;
    const ok = await ch.messages.delete(m.messageId).then(() => true).catch(() => false);
    if (ok) deleted++;
  }

  const botWasOffline = client.readyTimestamp && since && since < client.readyTimestamp;
  if (botWasOffline) {
    const me = member.guild.members.me;
    const channels = member.guild.channels.cache.filter(c =>
      c.isTextBased && c.isTextBased() && c.messages &&
      (!me || (c.permissionsFor(me) && c.permissionsFor(me).has(['ViewChannel', 'ReadMessageHistory', 'ManageMessages']))));
    for (const ch of channels.values()) {
      const recent = await ch.messages.fetch({ limit: 100 }).catch(() => null);
      if (!recent) continue;
      for (const msg of recent.values()) {
        if (msg.author && msg.author.id === member.id && msg.createdTimestamp >= since) {
          if (await msg.delete().then(() => true).catch(() => false)) deleted++;
        }
      }
    }
  }

  if (deleted) console.log(`[Jail] Deleted ${deleted} message(s) ${member.id} sent after rejoining`);
  return deleted;
}

// Puts the jail role back and deletes what they posted since rejoining.
async function reJail(client, member, record, why) {
  const roleId = record.jailRoleId || config.jail.jailRoleId;
  const managedRoleIds = getManagedRoleIds(member);
  await member.roles.set([roleId, ...managedRoleIds], why);
  const deleted = await deleteMessagesSinceRejoin(client, member, record).catch(err => {
    console.error(`[Jail] Could not delete messages from ${member.id}:`, err.message);
    return 0;
  });
  return deleted;
}

// Called from messageCreate for every guild message.
async function onMessage(message) {
  if (!message.guild || !message.author || message.author.bot) return false;
  if (!jailedIds.has(message.author.id)) return false;

  const record = await getJailRecord(message.author.id);
  if (!record) { jailedIds.delete(message.author.id); tracked.delete(message.author.id); return false; }
  if (record.guildId && record.guildId !== message.guild.id) return false;

  // A re-jail for them is running, or this message was posted before the last one finished
  // (it reached us a moment late): it was sent while out of jail, so delete it too.
  const rejailedAt = lastRejail.get(message.author.id);
  if (rechecking.has(message.author.id) || (rejailedAt && (message.createdTimestamp || 0) <= rejailedAt)) {
    await message.delete().catch(() => {});
    return true;
  }

  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return false;
  const roleId = record.jailRoleId || config.jail.jailRoleId;
  if (isJailStateIntact(member, roleId)) return false;   // a normal message from inside jail: leave it
  rememberMessage(message);

  rechecking.add(member.id);
  try {
    const deleted = await reJail(message.client, member, record, 'Re-jailed: posted while out of jail (jail record still active)');
    await sendLog(message.client, {
      title: '🔁 Member Posted After Rejoining — Re-Jailed',
      color: 0xE67E22,
      fields: [
        { name: 'Member', value: staff.who(member.id), inline: false },
        { name: 'Reason', value: record.reason || '—', inline: false },
        { name: 'Messages Deleted', value: String(deleted), inline: false },
      ],
    });
  } catch (err) {
    console.error(`[Jail] Failed to re-jail ${member.id} on message:`, err.message);
  } finally {
    lastRejail.set(member.id, Date.now());
    rechecking.delete(member.id);
  }
  return true;
}

// ── Log embed helper ──────────────────────────────────────────────────────────
async function sendLog(client, { title, color, fields, evidenceAttachment }) {
  const channel = client.channels.cache.get(config.jail.logChannelId);
  if (!channel) {
    console.error(`[Jail] Log channel not found: ${config.jail.logChannelId}`);
    return;
  }

  const embed = staff.card({ title, color, lines: staff.fromFields(fields) });

  const payload = { embeds: [embed], allowedMentions: { parse: [] } };

  // Evidence attachments are already hosted on Discord's CDN (uploaded as
  // part of the slash command itself) — forward the same URL as a file
  // source rather than re-downloading/re-uploading, discord.js resolves a
  // URL string directly.
  if (evidenceAttachment) {
    payload.files = [{ attachment: evidenceAttachment.url, name: evidenceAttachment.name }];
  }

  await channel.send(payload).catch(err => console.error('[Jail] Failed to send log:', err.message));
}

// ── Jail a user ────────────────────────────────────────────────────────────────
// roleId: which jail role to apply — defaults to the normal jail role.
// /jail with identification: True passes config.jail.jailpRoleId; everything else is identical.
async function jailUser(client, guild, member, jailedBy, reason, durationMs, evidenceAttachment, roleId = config.jail.jailRoleId) {
  const existing = await getJailRecord(member.id);
  if (existing) {
    return { success: false, message: 'This user is already jailed. Use `/unjail` first if you want to re-jail them.' };
  }

  // Save every role except @everyone and Discord-managed roles (booster
  // role, bot integration roles, etc.) — those can't be manually assigned
  // back by the bot anyway, so saving them would just cause errors on unjail.
  // Roles still owed from an earlier unjail are saved with them.
  const owed = await getOwedRoles(member.id);
  const previousRoles = [...new Set([
    ...member.roles.cache.filter(r => r.id !== guild.id && !r.managed).map(r => r.id),
    ...(owed ? owed.roles : []),
  ])].filter(id => !owed || id !== owed.jailRoleId);

  const jailedAt = Date.now();
  const releaseAt = durationMs ? jailedAt + durationMs : null;

  await dbRun(
    `INSERT INTO jailed_users (userId, guildId, jailedBy, reason, jailedAt, releaseAt, previousRoles, jailRoleId)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [member.id, guild.id, jailedBy.id, reason, jailedAt, releaseAt, JSON.stringify(previousRoles), roleId]
  );

  try {
    const managedRoleIds = getManagedRoleIds(member);
    await member.roles.set(
      [roleId, ...managedRoleIds],
      staff.clip(`Jailed by ${jailedBy.tag}: ${reason}`, 500)   // Discord's audit log takes 512 characters
    );
  } catch (err) {
    // Roll back the DB record if we couldn't actually apply the jail role,
    // so we don't end up with a "jailed" record that doesn't match reality.
    await dbRun('DELETE FROM jailed_users WHERE userId = ?', [member.id]);
    return { success: false, message: `Failed to apply jail role: ${err.message}` };
  }
  jailedIds.add(String(member.id));
  if (owed) await dbRun('DELETE FROM roles_owed WHERE userId = ?', [member.id]);

  const durationLabel = durationMs ? formatDuration(durationMs) : 'permanent, until /unjail';
  const isIdent = roleId === config.jail.jailpRoleId;

  await sendLog(client, {
    title: isIdent ? '🔒 Member Jailed (identification)' : '🔒 Member Jailed',
    color: 0xE74C3C,
    fields: [
      { name: 'Member', value: staff.who(member.id) },
      { name: 'By', value: staff.who(jailedBy.id) },
      { name: 'Reason', value: reason, inline: false },
      { name: 'Time', value: releaseAt ? `${durationLabel}, ends <t:${Math.floor(releaseAt / 1000)}:f>` : durationLabel },
      { name: 'Roles Saved', value: `${previousRoles.length} role(s)`, inline: false },
    ],
    evidenceAttachment,
  });

  return { success: true, previousRoleCount: previousRoles.length, releaseAt };
}

// Tells a jailed member why and for how long, in their language. Never says who jailed them.
async function tellJailed(client, userId, { reason, durationMs, releaseAt }) {
  const i18n = require('../i18n.js');
  const lang = i18n.of(userId), T = i18n.T(lang);
  const end = releaseAt ? `<t:${Math.floor(releaseAt / 1000)}:R>` : '';
  const { EmbedBuilder } = require('discord.js');
  const embed = new EmbedBuilder().setColor(staff.COLORS.red)
    .setTitle(T('🔒 You have been jailed', '🔒 تم سجنك'))
    .setDescription([
      `**${T('Reason', 'السبب')}:** ${staff.clip(reason, 1000)}`,
      `**${T('Time', 'المدة')}:** ${durationMs ? timeWords(durationMs, lang) : T('until the staff release you', 'حتى تفك الإدارة سجنك')}`,
      durationMs ? T(`**You get out:** ${end}`, `**تخرج:** ${end}`) : '',
    ].filter(Boolean).join('\n'));
  return require('../economy/engine/notify.js').dm(client, userId, { embeds: [embed] });
}

/** 129600000 → "1 day and 12 hours" / "يوم و12 ساعة". */
function timeWords(ms, lang) {
  const { count, UNITS } = require('../timeLeft.js');
  const i18n = require('../i18n.js');
  const min = Math.floor(ms / 60e3);
  const parts = [[Math.floor(min / 1440), UNITS.day], [Math.floor(min / 60) % 24, UNITS.hour], [min % 60, UNITS.minute]]
    .filter(([n]) => n > 0).map(([n, u]) => count(n, u, lang));
  return i18n.list(lang, parts);
}

// ── Giving roles back ────────────────────────────────────────────────────────
async function getOwedRoles(userId) {
  const row = await dbGet('SELECT * FROM roles_owed WHERE userId = ?', [userId]);
  if (!row) return null;
  let roles = [];
  try { roles = JSON.parse(row.roles || '[]'); } catch { /* damaged row: nothing to give back */ }
  return { ...row, roles };
}

/** Takes the jail role off and gives the owed roles back. True once the member has them (or nothing was owed). */
async function giveBackRoles(member, why) {
  const owed = await getOwedRoles(member.id);
  if (!owed) return true;
  const guild = member.guild;
  // Only roles that still exist (one may have been deleted meanwhile). Managed
  // roles (Server Booster …) were never touched and stay.
  const keep = member.roles.cache.filter(r => r.id !== guild.id && r.id !== owed.jailRoleId).map(r => r.id);
  const back = owed.roles.filter(id => guild.roles.cache.has(id));
  try {
    await member.roles.set([...new Set([...back, ...keep])], staff.clip(why, 500));
  } catch (err) {
    console.error(`[Jail] Failed to restore roles for ${member.id}:`, err.message);
    return false;
  }
  await dbRun('DELETE FROM roles_owed WHERE userId = ?', [member.id]);
  return true;
}

/** Tries again for members who were unjailed but still wear the jail role. */
async function retryOwedRoles(client) {
  for (const row of await dbAll('SELECT userId, guildId, jailRoleId FROM roles_owed')) {
    const guild = client.guilds.cache.get(row.guildId);
    const member = guild && guild.members.cache.get(row.userId);
    if (!member || !member.roles.cache.has(row.jailRoleId)) continue;
    await giveBackRoles(member, 'Unjailed earlier: giving the saved roles back');
    await new Promise(r => setTimeout(r, 250));
  }
}

// ── Unjail a user ──────────────────────────────────────────────────────────────
async function unjailUser(client, guild, userId, unjailedBy, reason, evidenceAttachment, isAuto = false) {
  const record = await getJailRecord(userId);
  if (!record) {
    return { success: false, message: 'This user is not currently jailed.' };
  }

  const unjailedAt = Date.now();

  // Archive to permanent history BEFORE deleting the active record, so
  // /jail history has something to read after this unjail completes.
  await dbRun(
    `INSERT INTO jail_history (userId, guildId, jailedBy, jailReason, jailedAt, releaseAt, jailRoleId, unjailedBy, unjailReason, unjailedAt, wasAuto)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [record.userId, record.guildId, record.jailedBy, record.reason, record.jailedAt, record.releaseAt, record.jailRoleId,
     isAuto ? null : unjailedBy.id, reason, unjailedAt, isAuto ? 1 : 0]
  );

  let previousRoles = [];
  try {
    previousRoles = JSON.parse(record.previousRoles || '[]');
  } catch { /* ignore malformed data, restore with no roles rather than crash */ }

  // The roles are written down as owed before the jail record goes, and struck
  // off only once the member really has them back, so they can't get lost.
  await dbRun('INSERT OR REPLACE INTO roles_owed (userId, guildId, jailRoleId, roles, since) VALUES (?, ?, ?, ?, ?)',
    [userId, guild.id, record.jailRoleId || config.jail.jailRoleId, JSON.stringify(previousRoles), unjailedAt]);
  await dbRun('DELETE FROM jailed_users WHERE userId = ?', [userId]);
  jailedIds.delete(String(userId));
  tracked.delete(String(userId));
  lastRejail.delete(String(userId));

  const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
  const rolesRestored = member
    ? await giveBackRoles(member, `Unjailed by ${isAuto ? 'System (auto)' : unjailedBy.tag}: ${reason}`)
    : false;

  const rolesNote = !member ? `not in the server. ${previousRoles.length} saved, given back if they rejoin`
    : rolesRestored ? `${previousRoles.length} given back`
      : `⚠️ ${previousRoles.length} NOT given back yet, I keep trying. Check that my role is above theirs.`;

  await sendLog(client, {
    title: isAuto ? '🔓 Member Unjailed (time over)' : '🔓 Member Unjailed',
    color: 0x2ECC71,
    fields: [
      { name: 'Member', value: staff.who(userId) },
      { name: 'By', value: isAuto ? 'the bot (time is over)' : staff.who(unjailedBy.id) },
      { name: 'Reason', value: reason, inline: false },
      { name: 'Roles', value: rolesNote },
    ],
    evidenceAttachment,
  });

  return { success: true, rolesRestored, rolesNote };
}

// ── Rejoin handling ──────────────────────────────────────────────────────────
// Called from the guildMemberAdd event. If the rejoining user has an active
// jail record, immediately re-apply the jail role so leaving/rejoining can't
// be used to escape it.
async function handleRejoin(client, member) {
  const record = await getJailRecord(member.id);
  if (!record) {
    // Unjailed while they were away: their saved roles come back now.
    await giveBackRoles(member, 'Unjailed while away: saved roles given back');
    return;
  }
  jailedIds.add(String(member.id));

  try {
    const deleted = await reJail(client, member, record, 'Re-jailed on rejoin (jail record still active)');
    await sendLog(client, {
      title: '🔁 Member Rejoined — Re-Jailed',
      color: 0xE67E22,
      fields: [
        { name: 'Member', value: staff.who(member.id), inline: false },
        { name: 'Reason', value: record.reason, inline: false },
        { name: 'Note', value: 'They left and came back while jailed. The jail role is back on.', inline: false },
        ...(deleted ? [{ name: 'Messages Deleted', value: String(deleted), inline: false }] : []),
      ],
    });
  } catch (err) {
    console.error(`[Jail] Failed to re-jail rejoining user ${member.id}:`, err.message);
  }
}

// ── Periodic background check ─────────────────────────────────────────────────
// Runs every config.jail.checkIntervalMs. Two jobs:
//   1. Auto-unjail anyone whose releaseAt has passed.
//   2. For jailed users still in the guild, verify their role state hasn't
//      drifted (e.g. someone manually restored a role outside /unjail) and
//      re-enforce if needed.
// Users who are jailed but NOT currently in the guild are left alone here —
// handleRejoin() takes care of them the moment they come back.
async function runPeriodicCheck(client) {
  await retryOwedRoles(client);
  const records = await getAllJailRecords();
  jailedIds.clear();
  for (const r of records) jailedIds.add(String(r.userId));
  if (records.length === 0) return;

  const now = Date.now();
  let autoUnjailed = 0;
  let reenforced = 0;

  for (const record of records) {
    const guild = client.guilds.cache.get(record.guildId);
    if (!guild) continue;

    // 1. Expired sentence → auto-unjail
    if (record.releaseAt && now >= record.releaseAt) {
      try {
        await unjailUser(client, guild, record.userId, client.user, 'Jail time expired', null, true);
        autoUnjailed++;
      } catch (err) {
        console.error(`[Jail] Auto-unjail failed for ${record.userId}:`, err.message);
      }
      // Small delay to stay well clear of rate limits during bulk expiry.
      await new Promise(r => setTimeout(r, 250));
      continue;
    }

    // 2. Still jailed, still in guild → verify role state hasn't drifted
    const member = guild.members.cache.get(record.userId);
    if (!member) continue; // not currently in server — handled on rejoin

    const roleId = record.jailRoleId || config.jail.jailRoleId;
    const hasJailRole = member.roles.cache.has(roleId);
    // Managed roles (Booster, integrations) are legitimately retained during
    // jailing — they don't count as "drift".
    const hasExtraRoles = member.roles.cache.some(
      r => r.id !== guild.id && r.id !== roleId && !r.managed
    );

    if (!hasJailRole || hasExtraRoles) {
      try {
        const deleted = await reJail(client, member, record, 'Jail state re-enforced (drift detected)');
        reenforced++;
        if (deleted) {
          await sendLog(client, {
            title: '🔁 Member Re-Jailed — Messages Deleted',
            color: 0xE67E22,
            fields: [
              { name: 'Member', value: staff.who(member.id), inline: false },
              { name: 'Reason', value: record.reason || '—', inline: false },
              { name: 'Messages Deleted', value: `${deleted} (sent after rejoining)`, inline: false },
            ],
          });
        }
      } catch (err) {
        console.error(`[Jail] Failed to re-enforce jail state for ${record.userId}:`, err.message);
      }
      await new Promise(r => setTimeout(r, 250));
    }
  }

  if (autoUnjailed > 0 || reenforced > 0) {
    console.log(`[Jail] Periodic check: ${autoUnjailed} auto-unjailed, ${reenforced} re-enforced (of ${records.length} total jailed)`);
  }
}

function startPeriodicCheck(client) {
  loadJailedIds().catch(err => console.error('[Jail] Could not load jailed list:', err.message));
  setInterval(() => {
    runPeriodicCheck(client).catch(err => console.error('[Jail] Periodic check error:', err.message));
  }, config.jail.checkIntervalMs);
  console.log(`🔒 Jail system periodic check started (every ${config.jail.checkIntervalMs / 60000} min)`);
}

async function getJailHistory(userId) {
  return dbAll('SELECT * FROM jail_history WHERE userId = ? ORDER BY jailedAt DESC', [userId]);
}

module.exports = {
  tellJailed,
  timeWords,
  parseDuration,
  formatDuration,
  jailUser,
  unjailUser,
  handleRejoin,
  onMessage,
  loadJailedIds,
  runPeriodicCheck,
  startPeriodicCheck,
  getJailRecord,
  getAllJailRecords,
  getJailHistory,
};
