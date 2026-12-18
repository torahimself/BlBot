'use strict';

const db = require('./database.js');
const config = require('../../config.js');

// ── Duration parsing ──────────────────────────────────────────────────────────
// Accepts combos like "1d", "3h", "45m", "1d12h30m". Returns milliseconds,
// or null if the string is empty/unparseable (treated as "no auto-unjail").
function parseDuration(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;

  const regex = /(\d+)\s*(d|h|m)/g;
  let totalMs = 0;
  let matched = false;
  let m;
  while ((m = regex.exec(trimmed)) !== null) {
    matched = true;
    const value = parseInt(m[1], 10);
    const unit = m[2];
    if (unit === 'd') totalMs += value * 24 * 60 * 60 * 1000;
    else if (unit === 'h') totalMs += value * 60 * 60 * 1000;
    else if (unit === 'm') totalMs += value * 60 * 1000;
  }

  if (!matched || totalMs <= 0) return null;
  return totalMs;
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
      title: '🔁 Jailed User Posted After Rejoining — Re-Jailed',
      color: 0xE67E22,
      fields: [
        { name: 'User', value: `<@${member.id}> (${member.id})`, inline: false },
        { name: 'Original Reason', value: record.reason || '—', inline: false },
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

  const { EmbedBuilder } = require('discord.js');
  // Discord rejects embed field values over 1024 characters.
  const safeFields = fields.map(f => {
    const v = String(f.value == null ? '' : f.value);
    return { ...f, value: v.length > 1000 ? v.slice(0, 999) + '…' : v };
  });
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .addFields(safeFields)
    .setTimestamp();

  const payload = { embeds: [embed] };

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
// /jailp passes config.jail.jailpRoleId instead; everything else is identical.
async function jailUser(client, guild, member, jailedBy, reason, durationMs, evidenceAttachment, roleId = config.jail.jailRoleId) {
  const existing = await getJailRecord(member.id);
  if (existing) {
    return { success: false, message: 'This user is already jailed. Use `/unjail` first if you want to re-jail them.' };
  }

  // Save every role except @everyone and Discord-managed roles (booster
  // role, bot integration roles, etc.) — those can't be manually assigned
  // back by the bot anyway, so saving them would just cause errors on unjail.
  const previousRoles = member.roles.cache
    .filter(r => r.id !== guild.id && !r.managed)
    .map(r => r.id);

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
      `Jailed by ${jailedBy.tag}: ${reason}`
    );
  } catch (err) {
    // Roll back the DB record if we couldn't actually apply the jail role,
    // so we don't end up with a "jailed" record that doesn't match reality.
    await dbRun('DELETE FROM jailed_users WHERE userId = ?', [member.id]);
    return { success: false, message: `Failed to apply jail role: ${err.message}` };
  }
  jailedIds.add(String(member.id));

  const durationLabel = durationMs ? formatDuration(durationMs) : 'Permanent (no auto-unjail)';
  const isJailp = roleId === config.jail.jailpRoleId;

  await sendLog(client, {
    title: isJailp ? '🔒 User Jailed (jailp)' : '🔒 User Jailed',
    color: 0xE74C3C,
    fields: [
      { name: 'Moderator', value: `<@${jailedBy.id}> (${jailedBy.id})`, inline: false },
      { name: 'Jailed User', value: `<@${member.id}> (${member.id})`, inline: false },
      { name: 'Reason', value: reason, inline: false },
      { name: 'Duration', value: durationLabel, inline: false },
      { name: 'Roles Saved', value: `${previousRoles.length} role(s)`, inline: false },
    ],
    evidenceAttachment,
  });

  return { success: true, previousRoleCount: previousRoles.length, releaseAt };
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

  await dbRun('DELETE FROM jailed_users WHERE userId = ?', [userId]);
  jailedIds.delete(String(userId));
  tracked.delete(String(userId));
  lastRejail.delete(String(userId));

  let previousRoles = [];
  try {
    previousRoles = JSON.parse(record.previousRoles || '[]');
  } catch { /* ignore malformed data, restore with no roles rather than crash */ }

  const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
  let rolesRestored = false;

  if (member) {
    // Only restore roles that still exist in the guild (a role may have
    // been deleted while the user was jailed). Also retain any managed
    // roles they currently have (e.g. Server Booster) — those were never
    // touched during jailing and must stay untouched now too.
    const validRoles = previousRoles.filter(id => guild.roles.cache.has(id));
    const managedRoleIds = getManagedRoleIds(member);
    try {
      await member.roles.set(
        [...new Set([...validRoles, ...managedRoleIds])],
        `Unjailed by ${isAuto ? 'System (auto)' : unjailedBy.tag}: ${reason}`
      );
      rolesRestored = true;
    } catch (err) {
      console.error(`[Jail] Failed to restore roles for ${userId}:`, err.message);
    }
  }
  // If member isn't in the guild, there's nothing to restore right now —
  // the record is already deleted, so if they rejoin later they will NOT
  // be re-jailed (correct: they were properly unjailed).

  await sendLog(client, {
    title: isAuto ? '🔓 User Auto-Unjailed (Time Expired)' : '🔓 User Unjailed',
    color: 0x2ECC71,
    fields: [
      { name: 'Moderator', value: isAuto ? 'System (automatic)' : `<@${unjailedBy.id}> (${unjailedBy.id})`, inline: false },
      { name: 'Unjailed User', value: `<@${userId}> (${userId})`, inline: false },
      { name: 'Reason', value: reason, inline: false },
      { name: 'Roles Restored', value: !member ? 'User not in server — nothing to restore' : (rolesRestored ? `${previousRoles.length} role(s)` : '⚠️ FAILED — roles were NOT restored; fix this member manually (check my role position)'), inline: false },
    ],
    evidenceAttachment,
  });

  return { success: true, rolesRestored };
}

// ── Rejoin handling ──────────────────────────────────────────────────────────
// Called from the guildMemberAdd event. If the rejoining user has an active
// jail record, immediately re-apply the jail role so leaving/rejoining can't
// be used to escape it.
async function handleRejoin(client, member) {
  const record = await getJailRecord(member.id);
  if (!record) return;
  jailedIds.add(String(member.id));

  try {
    const deleted = await reJail(client, member, record, 'Re-jailed on rejoin (jail record still active)');
    await sendLog(client, {
      title: '🔁 Jailed User Rejoined — Re-Jailed',
      color: 0xE67E22,
      fields: [
        { name: 'User', value: `<@${member.id}> (${member.id})`, inline: false },
        { name: 'Original Reason', value: record.reason, inline: false },
        { name: 'Note', value: 'This user left and rejoined while still jailed. Jail role has been automatically re-applied.', inline: false },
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
            title: '🔁 Jailed User Re-Jailed — Messages Deleted',
            color: 0xE67E22,
            fields: [
              { name: 'User', value: `<@${member.id}> (${member.id})`, inline: false },
              { name: 'Original Reason', value: record.reason || '—', inline: false },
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
