'use strict';
// Anti-nuke guard for ONE watched user (config.antiNuke.watchedUserIds).
//
// Every action that user takes shows up as an audit-log entry. The guard counts
// them, and when a rule fires it first takes away the Lord role (and any other
// Administrator role they hold), then undoes what it can and logs everything in
// config.antiNuke.logChannelId. Nobody else is ever affected: actions by other
// members, other Lord members included, are ignored.

const { AuditLogEvent, EmbedBuilder, PermissionsBitField } = require('discord.js');
const config = require('../../config.js');
const snapshot = require('./snapshot');
const restore = require('./restore');

const cfg = () => config.antiNuke || {};
const isWatched = id => !!id && (cfg().watchedUserIds || []).includes(id);

// ── counters ─────────────────────────────────────────────────────────────────
const hits = new Map();   // `${userId}:${rule}` -> [{ at, data }]
function count(userId, rule, data) {
  const lim = cfg().limits[rule];
  const key = `${userId}:${rule}`;
  const now = Date.now();
  const list = (hits.get(key) || []).filter(h => now - h.at < lim.windowMs);
  list.push({ at: now, data });
  hits.set(key, list);
  return { n: list.length, max: lim.max, windowMs: lim.windowMs, fired: list.length > lim.max, list };
}
const mins = ms => `${Math.round(ms / 60000)} min`;
const countText = c => `${c.n} in ${mins(c.windowMs)} (allowed: ${c.max})`;

// ── staff roles ──────────────────────────────────────────────────────────────
// Folds fancy Unicode fonts (𝐀, ᴀ, Ａ…) to plain letters so "ᴍᴏᴅᴇʀᴀᴛᴏʀ 🛡️" matches "moderator".
const SMALL_CAPS = { ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ǫ: 'q', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z' };
function normName(s) {
  return String(s || '').normalize('NFKC').replace(/./gu, ch => SMALL_CAPS[ch] || ch).toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function isStaffRole(role) {
  if (!role) return false;
  if ((cfg().staffRoleIds || []).includes(role.id)) return true;
  const n = ` ${normName(role.name)} `;
  return (cfg().staffRoleNames || []).some(s => n.includes(` ${normName(s)} `));
}
function staffRoleIds(guild) {
  return new Set(guild.roles.cache.filter(isStaffRole).map(r => r.id));
}
function dangerousBits() {
  return new PermissionsBitField((cfg().dangerousPermissions || []).filter(p => p in PermissionsBitField.Flags)).bitfield;
}
function hasDangerous(perms) {
  const bits = BigInt(perms || 0);
  return (bits & dangerousBits()) !== 0n || (bits & PermissionsBitField.Flags.Administrator) !== 0n;
}
function isProtectedMember(guild, userId) {
  if (userId === guild.ownerId) return 'the server owner';
  if (userId === guild.client.user.id) return 'the bot';
  const m = guild.members.cache.get(userId);
  if (m) {
    const staff = staffRoleIds(guild);
    if ((m._roles || []).some(r => staff.has(r))) return 'a staff member';
  }
  return null;
}

// ── logging ──────────────────────────────────────────────────────────────────
async function sendLog(guild, { rule, by, target, count: cnt, actions, punished, note }) {
  const ch = guild.client.channels.cache.get(cfg().logChannelId)
    || await guild.client.channels.fetch(cfg().logChannelId).catch(() => null);
  const clip = v => { const s = String(v || '—'); return s.length > 1020 ? `${s.slice(0, 1019)}…` : s; };
  const embed = new EmbedBuilder()
    .setColor(punished ? 0xE74C3C : (actions?.length ? 0xE67E22 : 0xF1C40F))
    .setTitle(punished ? `🛡️ Anti-nuke: rule fired — ${rule}` : `🛡️ Anti-nuke: ${rule}`)
    .addFields(
      { name: 'Done by', value: clip(`<@${by}> (${by})`), inline: true },
      { name: 'Target', value: clip(target), inline: true },
      { name: 'Rule', value: clip(rule), inline: false },
      { name: 'Count', value: clip(cnt || 'Instant rule (any single action)'), inline: true },
      { name: 'Action taken', value: clip((actions && actions.length) ? actions.join('\n') : 'None (still under the limit, just logged)'), inline: false },
    )
    .setTimestamp();
  if (note) embed.addFields({ name: 'Note', value: clip(note), inline: false });
  if (!ch) { console.error(`[AntiNuke] Log channel ${cfg().logChannelId} not found.`, rule, actions); return; }
  await ch.send({ embeds: [embed] }).catch(e => console.error('[AntiNuke] log failed:', e.message));
}

// ── punishment ───────────────────────────────────────────────────────────────
const punishing = new Map(); // userId -> promise (several events at once share one punishment)
function punish(guild, userId, rule) {
  const key = `${guild.id}:${userId}`;
  if (punishing.has(key)) return punishing.get(key);
  const p = doPunish(guild, userId, rule).finally(() => setTimeout(() => punishing.delete(key), 3000).unref?.());
  punishing.set(key, p);
  return p;
}
async function doPunish(guild, userId, rule) {
  const out = [];
  const stripped = new Set();
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return { lines: ['⚠️ The user is no longer in the server.'], stripped };
  const extraBits = new PermissionsBitField((cfg().alsoRemoveRolesWithPermissions || []).filter(p => p in PermissionsBitField.Flags)).bitfield;
  const roles = member.roles.cache.filter(r => r.id !== guild.id && !r.managed &&
    (r.id === cfg().watchedRoleId || (extraBits !== 0n && (r.permissions.bitfield & extraBits) !== 0n)));
  for (const r of roles.values()) stripped.add(r.id);
  stripped.add(cfg().watchedRoleId);
  if (roles.size) {
    try {
      await member.roles.remove([...roles.keys()], `Anti-nuke: ${rule}`);
      out.push(`🔻 Removed ${[...roles.keys()].map(id => `<@&${id}>`).join(', ')} from <@${userId}>.`);
    } catch (e) {
      out.push(`❌ Could not remove ${[...roles.keys()].map(id => `<@&${id}>`).join(', ')}: ${restore.errText(e)}. The bot's role must sit ABOVE these roles.`);
    }
  } else {
    out.push('ℹ️ They no longer hold the Lord role.');
  }
  if (cfg().jailOnTrigger) {
    try {
      const { jailUser } = require('../jail/jailManager.js');
      const res = await jailUser(guild.client, guild, member, guild.client.user, `Anti-nuke: ${rule}`, null, null);
      out.push(res.success ? '🔒 Jailed (permanent until /unjail).' : `⚠️ Jail: ${res.message}`);
    } catch (e) { out.push(`❌ Jail failed: ${restore.errText(e)}`); }
  }
  return { lines: out, stripped };
}

// Runs the punishment first (to stop the damage), then the undo steps, then logs.
async function fire(guild, info, undo) {
  const p = await punish(guild, info.by, info.rule);
  const actions = [...p.lines];
  if (undo) {
    const r = await undo(p.stripped);
    for (const line of [].concat(r || [])) if (line) actions.push(line);
  }
  await sendLog(guild, { ...info, actions, punished: true });
}
async function revertOnly(guild, info, undo) {
  const r = undo ? await undo(new Set()) : [];
  await sendLog(guild, { ...info, actions: [].concat(r || []).filter(Boolean), punished: false });
}

// Restores run one at a time per server so they never race each other.
const queues = new Map();
function queued(guild, fn) {
  const prev = queues.get(guild.id) || Promise.resolve();
  const next = prev.then(fn, fn).catch(e => console.error('[AntiNuke] handler failed:', e));
  queues.set(guild.id, next);
  return next;
}

// ── audit log entry → rule ───────────────────────────────────────────────────
const why = rule => `Anti-nuke: ${rule}`;
const targetRole = (guild, id, name) => (guild.roles.cache.has(id) ? `<@&${id}> (${id})` : `@${name || 'deleted role'} (${id})`);

async function onAuditEntry(entry, guild) {
  if (!cfg().enabled || !guild || !isWatched(entry.executorId)) return;
  const by = entry.executorId;
  const A = AuditLogEvent;

  switch (entry.action) {
    case A.ChannelDelete: {
      const rule = 'Deleted a channel';
      const name = entry.changes.find(c => c.key === 'name')?.old;
      return queued(guild, () => fire(guild, { rule, by, target: `#${name || '?'} (${entry.targetId})` }, async () => {
        const saved = await snapshot.getDeletedChannel(entry.targetId);
        const data = saved ? saved.data : restore.channelDataFromAudit(entry);
        const r = await restore.recreateChannel(guild, data, why(rule));
        return saved ? r.text : `${r.text} (the channel was not in the bot's memory, so only its name, type and permissions came back)`;
      }));
    }

    case A.RoleDelete: {
      const name = entry.changes.find(c => c.key === 'name')?.old;
      const target = `@${name || '?'} (${entry.targetId})`;
      const protectedRole = entry.targetId === cfg().botRoleId ? "the bot's role" : null;
      const c = count(by, 'roleDelete', entry.targetId);
      const doRestore = async () => {
        const saved = (await snapshot.getDeletedRole(entry.targetId)) || restore.roleDataFromAudit(entry);
        return (await restore.recreateRole(guild, saved, why('Deleted a role'))).text;
      };
      if (protectedRole) return queued(guild, () => fire(guild, { rule: `Deleted ${protectedRole}`, by, target, count: countText(c) }, doRestore));
      if (c.fired) return queued(guild, () => fire(guild, { rule: `Deleted ${c.max + 1}+ roles within ${mins(c.windowMs)}`, by, target, count: countText(c) }, doRestore));
      return queued(guild, () => revertOnly(guild, { rule: 'Deleted a role (recreated, under the limit)', by, target, count: countText(c) }, doRestore));
    }

    case A.ChannelCreate:
    case A.RoleCreate: {
      const isRole = entry.action === A.RoleCreate;
      const name = entry.changes.find(x => x.key === 'name')?.new;
      const target = isRole ? targetRole(guild, entry.targetId, name) : `<#${entry.targetId}> (${entry.targetId})`;
      const c = count(by, 'create', { id: entry.targetId, isRole });
      const perms = isRole ? entry.changes.find(x => x.key === 'permissions')?.new : null;
      const deleteCreated = async () => {
        const out = [];
        for (const h of c.list) {
          if (h.data.done) continue;
          h.data.done = true;
          const obj = h.data.isRole ? guild.roles.cache.get(h.data.id) : guild.channels.cache.get(h.data.id);
          if (!obj) continue;
          try { await obj.delete(why('mass creation')); out.push(`🗑️ Deleted ${h.data.isRole ? 'role' : 'channel'} ${obj.name}`); } catch (e) { out.push(`❌ Could not delete ${obj.name}: ${restore.errText(e)}`); }
        }
        return out;
      };
      if (c.fired) return queued(guild, () => fire(guild, { rule: `Created more than ${c.max} channels/roles within ${mins(c.windowMs)}`, by, target, count: countText(c) }, deleteCreated));
      if (isRole && hasDangerous(perms)) {
        return queued(guild, () => fire(guild, { rule: 'Created a role with Administrator or another dangerous permission', by, target, count: countText(c) }, async () => {
          const role = guild.roles.cache.get(entry.targetId);
          c.list[c.list.length - 1].data.done = true;
          if (!role) return null;
          try { await role.delete(why('dangerous role')); return '🗑️ Deleted the new role.'; } catch (e) { return `❌ Could not delete it: ${restore.errText(e)}`; }
        }));
      }
      return sendLog(guild, { rule: `Created a ${isRole ? 'role' : 'channel'}`, by, target, count: countText(c) });
    }

    case A.GuildUpdate: {
      const keys = entry.changes.map(c => c.key).join(', ');
      return queued(guild, () => fire(guild, { rule: 'Changed server settings', by, target: `Server (${keys})` }, () => restore.revertGuild(guild, entry, why('server settings'))));
    }

    case A.RoleUpdate: {
      const role = guild.roles.cache.get(entry.targetId);
      const target = targetRole(guild, entry.targetId, role?.name);
      const perm = entry.changes.find(c => c.key === 'permissions');
      const gaveDanger = perm && hasDangerous(BigInt(perm.new || 0) & ~BigInt(perm.old || 0));
      const actor = guild.members.cache.get(by);
      const atOrAbove = role && actor && role.comparePositionTo(actor.roles.highest) >= 0;
      let rule = 'Edited a role';
      if (entry.targetId === cfg().botRoleId) rule = "Edited the bot's role";
      else if (gaveDanger) rule = 'Gave Administrator or another dangerous permission to a role';
      else if (isStaffRole(role)) rule = 'Edited a staff role';
      else if (atOrAbove) rule = 'Edited a role at or above their own';
      const serious = rule !== 'Edited a role';
      const undo = () => restore.revertRoleEdit(guild, entry, why(rule));
      if (serious || cfg().punishRoleEdits) return queued(guild, () => fire(guild, { rule, by, target }, undo));
      return queued(guild, () => revertOnly(guild, { rule: `${rule} (reverted)`, by, target }, undo));
    }

    case A.MemberRoleUpdate: {
      const added = entry.changes.find(c => c.key === '$add')?.new || [];
      const removed = entry.changes.find(c => c.key === '$remove')?.new || [];
      const staff = staffRoleIds(guild);
      const all = [...added, ...removed];
      const dangerous = added.some(r => { const role = guild.roles.cache.get(r.id); return role && hasDangerous(role.permissions.bitfield); });
      let rule = 'Added or removed a role on a member';
      if (entry.targetId === guild.client.user.id) rule = 'Changed the roles of the bot';
      else if (all.some(r => staff.has(r.id))) rule = added.some(r => staff.has(r.id)) ? 'Gave a staff role' : 'Removed a staff role';
      else if (dangerous) rule = 'Gave a role with Administrator or another dangerous permission';
      const list = [...added.map(r => `+${r.name}`), ...removed.map(r => `-${r.name}`)].join(' ');
      return queued(guild, () => fire(guild, { rule, by, target: `<@${entry.targetId}> (${list})` },
        stripped => restore.revertMemberRoles(guild, entry, why(rule), entry.targetId === by ? stripped : new Set())));
    }

    case A.BotAdd:
      return queued(guild, () => fire(guild, { rule: 'Added a bot', by, target: `<@${entry.targetId}> (${entry.targetId})` }, async () => {
        for (let i = 0; i < 3; i++) {
          try { await guild.members.kick(entry.targetId, why('bot added')); return '👢 Kicked the bot.'; } catch { await new Promise(r => setTimeout(r, 1500)); }
        }
        return '❌ Could not kick the bot. Remove it by hand.';
      }));

    case A.WebhookCreate:
      return queued(guild, () => fire(guild, { rule: 'Created a webhook', by, target: `Webhook ${entry.changes.find(c => c.key === 'name')?.new || ''} (${entry.targetId})` },
        () => restore.deleteWebhook(guild, entry.targetId, why('webhook created'))));

    case A.WebhookDelete:
      return queued(guild, () => fire(guild, { rule: 'Deleted a webhook', by, target: `Webhook ${entry.changes.find(c => c.key === 'name')?.old || ''} (${entry.targetId})` },
        () => restore.recreateWebhook(guild, entry, why('webhook deleted'))));

    case A.MemberBanAdd:
    case A.MemberKick: {
      const isBan = entry.action === A.MemberBanAdd;
      const word = isBan ? 'Banned' : 'Kicked';
      const target = `<@${entry.targetId}> (${entry.targetId})`;
      const prot = isProtectedMember(guild, entry.targetId);
      const c = count(by, isBan ? 'ban' : 'kick', { id: entry.targetId });
      const undoBans = async list => {
        if (!isBan) return '⚠️ Kicks cannot be undone; the kicked members can rejoin with an invite.';
        const out = [];
        for (const h of list) {
          if (h.data.done) continue;
          h.data.done = true;
          try { await guild.bans.remove(h.data.id, why('mass ban')); out.push(`✅ Unbanned <@${h.data.id}>`); } catch (e) { out.push(`❌ Could not unban <@${h.data.id}>: ${restore.errText(e)}`); }
        }
        return out;
      };
      if (prot) return queued(guild, () => fire(guild, { rule: `${word} ${prot}`, by, target, count: countText(c) }, () => undoBans([c.list[c.list.length - 1]])));
      if (c.fired) return queued(guild, () => fire(guild, { rule: `${word} more than ${c.max} members within ${mins(c.windowMs)}`, by, target, count: countText(c) }, () => undoBans(c.list)));
      return sendLog(guild, { rule: `${word} a member`, by, target, count: countText(c) });
    }

    case A.MemberPrune:
      return queued(guild, () => fire(guild, { rule: 'Pruned members (mass kick)', by, target: `${entry.extra?.removed ?? '?'} members` },
        async () => '⚠️ Pruned members cannot be brought back; they can rejoin with an invite.'));

    case A.MemberUpdate: {
      const t = entry.changes.find(c => c.key === 'communication_disabled_until');
      if (!t || !t.new) return;
      const target = `<@${entry.targetId}> (${entry.targetId})`;
      const prot = isProtectedMember(guild, entry.targetId);
      const c = count(by, 'timeout', { id: entry.targetId });
      const undoTimeouts = async list => {
        const out = [];
        for (const h of list) {
          if (h.data.done) continue;
          h.data.done = true;
          try { await guild.members.edit(h.data.id, { communicationDisabledUntil: null, reason: why('mass timeout') }); out.push(`✅ Removed timeout from <@${h.data.id}>`); } catch (e) { out.push(`❌ Could not remove timeout from <@${h.data.id}>: ${restore.errText(e)}`); }
        }
        return out;
      };
      if (prot) return queued(guild, () => fire(guild, { rule: `Timed out ${prot}`, by, target, count: countText(c) }, () => undoTimeouts([c.list[c.list.length - 1]])));
      if (c.fired) return queued(guild, () => fire(guild, { rule: `Timed out more than ${c.max} members within ${mins(c.windowMs)}`, by, target, count: countText(c) }, () => undoTimeouts(c.list)));
      return sendLog(guild, { rule: 'Timed out a member', by, target, count: countText(c) });
    }

    default:
      return undefined;
  }
}

// ── @everyone / @here ────────────────────────────────────────────────────────
async function onMessage(message) {
  if (!cfg().enabled || !message.guild || !isWatched(message.author?.id) || !message.mentions?.everyone) return;
  const guild = message.guild;
  const by = message.author.id;
  const c = count(by, 'everyone', { id: message.id });
  const target = `<#${message.channel.id}> (${message.url || message.id})`;
  if (!c.fired) return sendLog(guild, { rule: 'Pinged @everyone / @here', by, target, count: countText(c) });
  return fire(guild, { rule: `Pinged @everyone / @here more than ${c.max} times within ${mins(c.windowMs)}`, by, target, count: countText(c) }, async () => {
    try { await message.delete(); return '🗑️ Deleted the message.'; } catch { return null; }
  });
}

// ── start ────────────────────────────────────────────────────────────────────
function start(client) {
  if (!cfg().enabled) { console.log('🛡️ Anti-nuke guard disabled in config'); return; }
  client.on('channelDelete', ch => { try { snapshot.onChannelDelete(ch); } catch (e) { console.error('[AntiNuke]', e); } });
  client.on('roleDelete', role => { try { snapshot.onRoleDelete(role); } catch (e) { console.error('[AntiNuke]', e); } });
  client.on('channelCreate', ch => snapshot.onChannelUpsert(ch));
  client.on('channelUpdate', (_o, ch) => snapshot.onChannelUpsert(ch));

  const refreshAll = async (fetchMembers) => {
    for (const guild of client.guilds.cache.values()) {
      try {
        if (fetchMembers) await guild.members.fetch();
        snapshot.refresh(guild);
      } catch (e) { console.error(`[AntiNuke] snapshot failed for ${guild.id}:`, e.message); }
    }
  };
  refreshAll(true).then(() => console.log(`🛡️ Anti-nuke guard active — watching ${cfg().watchedUserIds.length} user(s)`));
  setInterval(() => refreshAll(false), snapshot.REFRESH_MS).unref?.();

  // Warn early if the bot cannot act on the Lord role.
  setTimeout(() => {
    for (const guild of client.guilds.cache.values()) {
      const lord = guild.roles.cache.get(cfg().watchedRoleId);
      if (!lord) continue;
      const me = guild.members.me;
      if (!me?.permissions.has('ViewAuditLog')) console.error('🛡️ [AntiNuke] Missing "View Audit Log" permission: the guard cannot see anything.');
      if (me && me.roles.highest.comparePositionTo(lord) <= 0) console.error(`🛡️ [AntiNuke] The bot's highest role is not above "${lord.name}": it cannot remove it. Move the bot's role up.`);
    }
  }, 10000).unref?.();
}

function _reset() { hits.clear(); punishing.clear(); queues.clear(); snapshot._reset(); }

module.exports = { start, onAuditEntry, onMessage, isStaffRole, normName, _reset };
