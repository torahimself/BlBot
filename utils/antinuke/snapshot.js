'use strict';
// Keeps what the guard needs to put things back: the full state of a channel or
// role at the moment it is deleted, who held each role, every channel overwrite
// that names a role, and the last known category of every channel.
//
// Discord's audit log says WHO deleted something but not the whole thing, and by
// the time a role is gone its members and overwrites are gone too, so this is
// captured from the gateway events and from a snapshot refreshed every few minutes.

const KEEP_MS = 15 * 60 * 1000;       // a deleted channel/role can be restored for 15 min
const REFRESH_MS = 5 * 60 * 1000;     // full snapshot refresh

const deletedChannels = new Map();    // channelId -> { at, data }
const deletedRoles = new Map();       // roleId -> { at, data, memberIds, overwrites }
const roleMembers = new Map();        // guildId -> Map(roleId -> Set(memberId))
const roleOverwrites = new Map();     // guildId -> Map(roleId -> [{ channelId, allow, deny }])
const lastParent = new Map();         // channelId -> parentId (kept when the parent is deleted)
const waiters = new Map();            // key -> [resolve]

function prune() {
  const cutoff = Date.now() - KEEP_MS;
  for (const m of [deletedChannels, deletedRoles]) for (const [k, v] of m) if (v.at < cutoff) m.delete(k);
}

function notify(key, value) {
  const list = waiters.get(key);
  if (!list) return;
  waiters.delete(key);
  for (const r of list) r(value);
}

// The audit entry can arrive before the gateway delete event: wait a little for it.
function waitFor(map, key, ms = 4000) {
  const have = map.get(key);
  if (have) return Promise.resolve(have);
  return new Promise(resolve => {
    const k = `${map === deletedRoles ? 'r' : 'c'}:${key}`;
    const timer = setTimeout(() => { resolve(map.get(key) || null); }, ms);
    if (timer.unref) timer.unref();
    const list = waiters.get(k) || [];
    list.push(v => { clearTimeout(timer); resolve(v); });
    waiters.set(k, list);
  });
}

function overwriteData(o) {
  return { id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() };
}

function channelData(ch) {
  return {
    id: ch.id,
    guildId: ch.guild?.id,
    name: ch.name,
    type: ch.type,
    parentId: ch.parentId ?? lastParent.get(ch.id) ?? null,
    rawPosition: ch.rawPosition,
    topic: ch.topic ?? undefined,
    nsfw: ch.nsfw ?? undefined,
    bitrate: ch.bitrate ?? undefined,
    userLimit: ch.userLimit ?? undefined,
    rateLimitPerUser: ch.rateLimitPerUser ?? undefined,
    rtcRegion: ch.rtcRegion ?? undefined,
    videoQualityMode: ch.videoQualityMode ?? undefined,
    defaultAutoArchiveDuration: ch.defaultAutoArchiveDuration ?? undefined,
    defaultThreadRateLimitPerUser: ch.defaultThreadRateLimitPerUser ?? undefined,
    availableTags: ch.availableTags ? ch.availableTags.map(t => ({ name: t.name, moderated: t.moderated, emoji: t.emoji ? { id: t.emoji.id, name: t.emoji.name } : null })) : undefined,
    defaultReactionEmoji: ch.defaultReactionEmoji ? { id: ch.defaultReactionEmoji.id, name: ch.defaultReactionEmoji.name } : undefined,
    defaultSortOrder: ch.defaultSortOrder ?? undefined,
    defaultForumLayout: ch.defaultForumLayout ?? undefined,
    overwrites: ch.permissionOverwrites ? [...ch.permissionOverwrites.cache.values()].map(overwriteData) : [],
  };
}

function roleData(role) {
  return {
    id: role.id,
    guildId: role.guild?.id,
    name: role.name,
    colors: role.colors ? { ...role.colors } : { primaryColor: role.color ?? 0 },
    hoist: role.hoist,
    mentionable: role.mentionable,
    permissions: role.permissions.bitfield.toString(),
    icon: role.icon || null,
    unicodeEmoji: role.unicodeEmoji || null,
    rawPosition: role.rawPosition,
    managed: role.managed,
  };
}

// ── gateway hooks ────────────────────────────────────────────────────────────
function onChannelDelete(ch) {
  if (!ch.guild) return;
  prune();
  const entry = { at: Date.now(), data: channelData(ch) };
  deletedChannels.set(ch.id, entry);
  notify(`c:${ch.id}`, entry);
}

function onRoleDelete(role) {
  prune();
  const guild = role.guild;
  // Members still list the deleted role right after the event; add the last snapshot too.
  const ids = new Set(roleMembers.get(guild.id)?.get(role.id) || []);
  for (const m of guild.members.cache.values()) if ((m._roles || []).includes(role.id)) ids.add(m.id);
  const ows = new Map();
  for (const o of roleOverwrites.get(guild.id)?.get(role.id) || []) ows.set(o.channelId, o);
  for (const ch of guild.channels.cache.values()) {
    const o = ch.permissionOverwrites?.cache.get(role.id);
    if (o) ows.set(ch.id, { channelId: ch.id, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() });
  }
  const entry = { at: Date.now(), data: roleData(role), memberIds: [...ids], overwrites: [...ows.values()] };
  deletedRoles.set(role.id, entry);
  notify(`r:${role.id}`, entry);
}

function onChannelUpsert(ch) {
  if (!ch.guild) return;
  // A category delete orphans its channels: keep remembering the old category.
  if (ch.parentId) lastParent.set(ch.id, ch.parentId);
  else {
    const prev = lastParent.get(ch.id);
    if (!prev || ch.guild.channels.cache.has(prev)) lastParent.delete(ch.id);
  }
}

function refresh(guild) {
  const rm = new Map();
  for (const m of guild.members.cache.values()) {
    for (const r of m._roles || []) {
      if (!rm.has(r)) rm.set(r, new Set());
      rm.get(r).add(m.id);
    }
  }
  roleMembers.set(guild.id, rm);
  const ro = new Map();
  for (const ch of guild.channels.cache.values()) {
    onChannelUpsert(ch);
    for (const o of ch.permissionOverwrites?.cache.values() || []) {
      if (o.type !== 0) continue;
      if (!ro.has(o.id)) ro.set(o.id, []);
      ro.get(o.id).push({ channelId: ch.id, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() });
    }
  }
  roleOverwrites.set(guild.id, ro);
}

function childrenOf(categoryId) {
  return [...lastParent].filter(([, p]) => p === categoryId).map(([c]) => c);
}

function setParent(channelId, parentId) {
  if (parentId) lastParent.set(channelId, parentId); else lastParent.delete(channelId);
}

function getDeletedChannel(id, ms) { return waitFor(deletedChannels, id, ms); }
function getDeletedRole(id, ms) { return waitFor(deletedRoles, id, ms); }

function _reset() {
  for (const m of [deletedChannels, deletedRoles, roleMembers, roleOverwrites, lastParent, waiters]) m.clear();
}

module.exports = {
  REFRESH_MS, onChannelDelete, onRoleDelete, onChannelUpsert, refresh, childrenOf, setParent,
  getDeletedChannel, getDeletedRole, channelData, roleData, _reset,
};
