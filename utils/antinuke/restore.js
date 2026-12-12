'use strict';
// Puts things back after the watched user changed them: recreates channels and
// roles, reverts role and server edits, gives roles back. Every function returns
// a short line for the log and never throws.

const { Routes, ChannelType } = require('discord.js');
const snapshot = require('./snapshot');

const CDN = 'https://cdn.discordapp.com';
const img = (path, hash) => (hash ? `${CDN}/${path}/${hash}.${String(hash).startsWith('a_') ? 'gif' : 'png'}?size=1024` : null);
const errText = e => (e && (e.rawError?.message || e.message)) || String(e);

// ── channels ─────────────────────────────────────────────────────────────────
async function recreateChannel(guild, data, reason) {
  const parent = data.parentId && guild.channels.cache.has(data.parentId) ? data.parentId : null;
  const overwrites = data.overwrites.map(o => ({ id: o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
  const opts = {
    name: data.name, type: data.type, parent, reason,
    topic: data.topic, nsfw: data.nsfw, bitrate: data.bitrate, userLimit: data.userLimit,
    rateLimitPerUser: data.rateLimitPerUser, rtcRegion: data.rtcRegion, videoQualityMode: data.videoQualityMode,
    defaultAutoArchiveDuration: data.defaultAutoArchiveDuration,
    defaultThreadRateLimitPerUser: data.defaultThreadRateLimitPerUser,
    availableTags: data.availableTags, defaultReactionEmoji: data.defaultReactionEmoji,
    defaultSortOrder: data.defaultSortOrder, defaultForumLayout: data.defaultForumLayout,
    permissionOverwrites: overwrites,
  };
  for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
  let ch;
  try {
    ch = await guild.channels.create(opts);
  } catch (e) {
    // An overwrite for a member who left or a role that is gone makes the whole create fail.
    opts.permissionOverwrites = overwrites.filter(o => (o.type === 0 ? guild.roles.cache.has(o.id) : guild.members.cache.has(o.id)));
    try { ch = await guild.channels.create(opts); } catch (e2) { return { ok: false, text: `❌ Could not recreate #${data.name}: ${errText(e2)}` }; }
  }
  const notes = [];
  if (typeof data.rawPosition === 'number') await ch.setPosition(data.rawPosition, { reason }).catch(e => notes.push(`position not restored (${errText(e)})`));
  snapshot.setParent(ch.id, parent);
  // A category: move its old channels back in, keeping their own permissions.
  if (data.type === ChannelType.GuildCategory) {
    let moved = 0;
    for (const childId of snapshot.childrenOf(data.id)) {
      const child = guild.channels.cache.get(childId);
      if (!child) continue;
      try { await child.setParent(ch.id, { lockPermissions: false, reason }); snapshot.setParent(childId, ch.id); moved++; } catch { /* keep going */ }
    }
    if (moved) notes.push(`${moved} channel(s) moved back into it`);
  }
  return { ok: true, channel: ch, text: `♻️ Recreated <#${ch.id}> (#${data.name}) with its permissions, category and settings${notes.length ? ` — ${notes.join(', ')}` : ''}. Old messages cannot be restored.` };
}

// Fallback when the channel was not in the bot's cache: rebuild from the audit entry.
function channelDataFromAudit(entry) {
  const c = {};
  for (const ch of entry.changes) c[ch.key] = ch.old;
  return {
    id: entry.targetId, name: c.name || 'restored-channel', type: c.type ?? 0, parentId: null,
    nsfw: c.nsfw, rateLimitPerUser: c.rate_limit_per_user,
    overwrites: (c.permission_overwrites || []).map(o => ({ id: o.id, type: Number(o.type), allow: String(o.allow), deny: String(o.deny) })),
  };
}

// ── roles ────────────────────────────────────────────────────────────────────
async function recreateRole(guild, saved, reason) {
  const d = saved.data;
  if (d.managed) return { ok: false, text: `⚠️ @${d.name} was a bot/integration role; Discord does not let a bot recreate those.` };
  const opts = {
    name: d.name, colors: d.colors, hoist: d.hoist, mentionable: d.mentionable,
    permissions: BigInt(d.permissions), reason,
  };
  if (d.unicodeEmoji) opts.unicodeEmoji = d.unicodeEmoji;
  if (d.icon) opts.icon = img(`role-icons/${d.id}`, d.icon);
  const notes = [];
  let role;
  try {
    role = await guild.roles.create(opts);
  } catch (e) {
    delete opts.icon; delete opts.unicodeEmoji;
    try { role = await guild.roles.create(opts); notes.push('icon could not be restored'); } catch (e2) { return { ok: false, text: `❌ Could not recreate @${d.name}: ${errText(e2)}` }; }
  }
  if (typeof d.rawPosition === 'number') await role.setPosition(d.rawPosition, { reason }).catch(e => notes.push(`position not restored (${errText(e)})`));

  let ow = 0;
  for (const o of saved.overwrites || []) {
    if (!guild.channels.cache.has(o.channelId)) continue;
    try { await guild.client.rest.put(Routes.channelPermission(o.channelId, role.id), { body: { type: 0, allow: o.allow, deny: o.deny }, reason }); ow++; } catch { /* channel gone or no access */ }
  }
  let given = 0, failed = 0;
  for (const id of saved.memberIds || []) {
    try { await guild.members.addRole({ user: id, role: role.id, reason }); given++; } catch { failed++; }
  }
  if (ow) notes.push(`${ow} channel permission(s) restored`);
  notes.push(`given back to ${given} member(s)${failed ? ` (${failed} failed, probably left the server)` : ''}`);
  return { ok: true, role, text: `♻️ Recreated <@&${role.id}> (@${d.name}) with the same permissions, color, icon and settings — ${notes.join(', ')}.` };
}

function roleDataFromAudit(entry) {
  const c = {};
  for (const ch of entry.changes) c[ch.key] = ch.old;
  return {
    data: {
      id: entry.targetId, name: c.name || 'restored-role',
      colors: c.colors ? { primaryColor: c.colors.primary_color, secondaryColor: c.colors.secondary_color ?? undefined, tertiaryColor: c.colors.tertiary_color ?? undefined } : { primaryColor: c.color || 0 },
      hoist: !!c.hoist, mentionable: !!c.mentionable, permissions: String(c.permissions || '0'),
      icon: c.icon_hash || null, unicodeEmoji: c.unicode_emoji || null, managed: false,
    },
    memberIds: [], overwrites: [],
  };
}

async function revertRoleEdit(guild, entry, reason) {
  const role = guild.roles.cache.get(entry.targetId);
  if (!role) return `⚠️ Role ${entry.targetId} no longer exists.`;
  const edit = {};
  const done = [];
  for (const { key, old } of entry.changes) {
    switch (key) {
      case 'name': edit.name = old; done.push('name'); break;
      case 'color': if (!entry.changes.some(c => c.key === 'colors')) { edit.colors = { primaryColor: old ?? 0 }; done.push('color'); } break;
      case 'colors': edit.colors = { primaryColor: old?.primary_color ?? 0, secondaryColor: old?.secondary_color ?? null, tertiaryColor: old?.tertiary_color ?? null }; done.push('color'); break;
      case 'hoist': edit.hoist = !!old; done.push('hoist'); break;
      case 'mentionable': edit.mentionable = !!old; done.push('mentionable'); break;
      case 'permissions': edit.permissions = BigInt(old || 0); done.push('permissions'); break;
      case 'icon_hash': edit.icon = old ? img(`role-icons/${role.id}`, old) : null; done.push('icon'); break;
      case 'unicode_emoji': edit.unicodeEmoji = old || null; done.push('emoji'); break;
      default: break;
    }
  }
  if (!done.length) return `ℹ️ Nothing to revert on <@&${role.id}>.`;
  try {
    await role.edit({ ...edit, reason });
    return `↩️ Reverted <@&${role.id}>: ${done.join(', ')}.`;
  } catch (e) {
    if ('icon' in edit) {
      delete edit.icon;
      try { await role.edit({ ...edit, reason }); return `↩️ Reverted <@&${role.id}>: ${done.filter(x => x !== 'icon').join(', ')} (icon could not be restored).`; } catch { /* fall through */ }
    }
    return `❌ Could not revert <@&${role.id}>: ${errText(e)}`;
  }
}

// ── member roles ─────────────────────────────────────────────────────────────
// skipReAdd: role IDs that must not be given back (the ones the guard just took away).
async function revertMemberRoles(guild, entry, reason, skipReAdd = new Set()) {
  const added = (entry.changes.find(c => c.key === '$add')?.new || []).map(r => r.id);
  const removed = (entry.changes.find(c => c.key === '$remove')?.new || []).map(r => r.id);
  const usable = id => { const r = guild.roles.cache.get(id); return r && !r.managed; };
  const out = [];
  const toRemove = added.filter(usable);
  const toAdd = removed.filter(id => usable(id) && !skipReAdd.has(id));
  for (const id of toRemove) {
    try { await guild.members.removeRole({ user: entry.targetId, role: id, reason }); out.push(`took back <@&${id}>`); } catch (e) { out.push(`could not take back <@&${id}> (${errText(e)})`); }
  }
  for (const id of toAdd) {
    try { await guild.members.addRole({ user: entry.targetId, role: id, reason }); out.push(`gave back <@&${id}>`); } catch (e) { out.push(`could not give back <@&${id}> (${errText(e)})`); }
  }
  return out.length ? `↩️ <@${entry.targetId}>: ${out.join(', ')}.` : 'ℹ️ No roles to change back.';
}

// ── server settings ──────────────────────────────────────────────────────────
const GUILD_KEYS = {
  name: 'name', description: 'description',
  verification_level: 'verificationLevel', explicit_content_filter: 'explicitContentFilter',
  default_message_notifications: 'defaultMessageNotifications',
  afk_channel_id: 'afkChannel', afk_timeout: 'afkTimeout',
  system_channel_id: 'systemChannel', system_channel_flags: 'systemChannelFlags',
  rules_channel_id: 'rulesChannel', public_updates_channel_id: 'publicUpdatesChannel',
  safety_alerts_channel_id: 'safetyAlertsChannel', preferred_locale: 'preferredLocale',
  premium_progress_bar_enabled: 'premiumProgressBarEnabled',
};
const GUILD_IMAGES = { icon_hash: ['icon', 'icons'], splash_hash: ['splash', 'splashes'], discovery_splash_hash: ['discoverySplash', 'discovery-splashes'], banner_hash: ['banner', 'banners'] };

async function revertGuild(guild, entry, reason) {
  const edit = {};
  const done = [];
  const out = [];
  let vanity;
  for (const { key, old } of entry.changes) {
    if (GUILD_KEYS[key]) { edit[GUILD_KEYS[key]] = old ?? null; done.push(key.replace(/_/g, ' ')); }
    else if (GUILD_IMAGES[key]) { const [opt, path] = GUILD_IMAGES[key]; edit[opt] = old ? img(`${path}/${guild.id}`, old) : null; done.push(opt); }
    else if (key === 'vanity_url_code') vanity = { old };
    else out.push(`⚠️ "${key}" changed; the bot cannot change that back.`);
  }
  if (done.length) {
    try {
      await guild.edit({ ...edit, reason });
      out.unshift(`↩️ Reverted server settings: ${done.join(', ')}.`);
    } catch (e) {
      // Retry without images (an old image can be missing from Discord's CDN).
      const noImg = { ...edit };
      for (const [opt] of Object.values(GUILD_IMAGES)) delete noImg[opt];
      try { await guild.edit({ ...noImg, reason }); out.unshift(`↩️ Reverted server settings except images (${errText(e)}).`); } catch (e2) { out.unshift(`❌ Could not revert server settings: ${errText(e2)}`); }
    }
  }
  if (vanity) {
    try {
      await guild.client.rest.patch(Routes.guildVanityUrl(guild.id), { body: { code: vanity.old }, reason });
      out.push(`↩️ Vanity URL set back to discord.gg/${vanity.old}.`);
    } catch (e) {
      out.push(`❌ Vanity URL could not be set back to "${vanity.old}" (${errText(e)}). Discord may only let the owner change it: set it back by hand.`);
    }
  }
  return out.join('\n') || 'ℹ️ Nothing to revert.';
}

// ── webhooks ─────────────────────────────────────────────────────────────────
async function deleteWebhook(guild, id, reason) {
  try { await guild.client.rest.delete(Routes.webhook(id), { reason }); return '🗑️ Deleted the new webhook.'; } catch (e) { return `❌ Could not delete the webhook: ${errText(e)}`; }
}

async function recreateWebhook(guild, entry, reason) {
  const c = {};
  for (const ch of entry.changes) c[ch.key] = ch.old;
  const channel = guild.channels.cache.get(c.channel_id);
  if (!channel?.createWebhook) return `⚠️ Could not recreate webhook "${c.name || entry.targetId}": its channel is gone.`;
  try {
    const wh = await channel.createWebhook({ name: c.name || 'Webhook', avatar: c.avatar_hash ? img(`avatars/${entry.targetId}`, c.avatar_hash) : undefined, reason });
    return `♻️ Recreated webhook "${wh.name}" in <#${channel.id}>. It has a NEW URL: anything that posted through the old one must be updated.`;
  } catch (e) {
    return `❌ Could not recreate webhook "${c.name}": ${errText(e)}`;
  }
}

module.exports = {
  recreateChannel, channelDataFromAudit, recreateRole, roleDataFromAudit, revertRoleEdit,
  revertMemberRoles, revertGuild, deleteWebhook, recreateWebhook, errText,
};
