'use strict';
// Media rooms: rotation + monthly top posters (config.mediaRooms).
//
// • Each forum in config.mediaRooms.rooms is wiped every `everyDays` days at
//   6 AM Riyadh: it is copied (name, guidelines, tags, permissions, slowmode,
//   layout, place in the list) and the old one is deleted, like the daily
//   Shat al-Fasad rotation (utils/rotationSystem.js). The bot follows the new ID.
// • Just before any of these rooms is deleted (the daily chat too), every
//   member's media posts in it are counted and added to that month's totals.
//   A post counts when it has an attachment (picture, video, GIF), a media
//   embed, or a link.
// • At 1 AM Riyadh on the 1st, the rooms that are still up are counted too,
//   the top posters of the month just ended are sent by DM to
//   config.mediaRooms.reportUserId, and that month's totals are cleared.
//
// Saved in data/media_rooms.json, so restarts lose nothing.

const fs = require('fs');
const path = require('path');
const { ChannelType, EmbedBuilder } = require('discord.js');
const config = require('../config.js');
const { RIYADH_OFFSET_MS, MONTH_NAMES, getRiyadhYearMonth, riyadhMonthStartUTC } = require('./dateHelpers.js');

const STATE_FILE = process.env.BL_MEDIA_ROOMS_FILE || path.join(__dirname, '../data/media_rooms.json');
const DAY_MS = 24 * 60 * 60 * 1000;
const FORUM_TYPES = new Set([ChannelType.GuildForum, ChannelType.GuildMedia]);
const LINK_RE = /https?:\/\/\S+/i;

const cfg = () => config.mediaRooms || {};
const hour = () => (Number.isInteger(cfg().hourRiyadh) ? cfg().hourRiyadh : 6);
const DAILY = 'daily'; // key for the daily Shat al-Fasad chat
/** Rooms that are wiped (and counted). everyDays: 0 turns a room off. */
const activeRooms = () => (cfg().rooms || []).filter(r => r.everyDays > 0);

// ─── State ──────────────────────────────────────────────────────────────────
// {
//   ids:       { oldChannelId: newChannelId },
//   lastRun:   { roomId: ISO },            roomId = the ID written in config
//   countedTo: { channelId: ISO },         media before this is already counted
//   months:    { 'YYYY-MM': { userId: { username, total, rooms: { roomId: n } } } },
//   lastReportMonth: 'YYYY-MM'
// }
let state = null;
function load() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) { state = {}; }
  for (const k of ['ids', 'lastRun', 'countedTo', 'months']) state[k] = state[k] || {};
  return state;
}
function save() {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

/** The room's channel ID today, following every rotation since. */
function currentId(id) {
  const ids = load().ids;
  let cur = String(id);
  for (let i = 0; i < 10000 && ids[cur]; i++) cur = ids[cur];
  return cur;
}

const monthKey = (date) => {
  const { year, month } = getRiyadhYearMonth(date);
  return `${year}-${String(month + 1).padStart(2, '0')}`;
};
const monthLabel = (key) => `${MONTH_NAMES[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;

// One job at a time (rotations, the daily chat, the monthly count), so a room
// is never counted while it is being deleted.
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// ─── Counting ───────────────────────────────────────────────────────────────

/** Media in one message: attachments + media embeds (same as the old counter); a plain link counts as one. */
function countMessageMedia(message) {
  let n = message.attachments?.size || 0;
  for (const e of message.embeds || []) if (e.image || e.video || e.thumbnail) n++;
  if (!n && LINK_RE.test(message.content || '')) n = 1;
  return n;
}

/** Counts media posted after `since` in a channel (or every post of a forum), by month, into `into`. */
async function countChannel(channel, since, roomId, into = {}, until = null) {
  let counted = 0;
  const scan = async (ch) => {
    let before, fetched = 0;
    for (;;) {
      const batch = await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      if (!batch.size) return;
      for (const msg of batch.values()) {
        before = msg.id;
        if (since && msg.createdAt <= since) return;
        if (until && msg.createdAt > until) continue; // counted next time
        if (msg.author?.bot) continue;
        const n = countMessageMedia(msg);
        if (!n) continue;
        const month = (into[monthKey(msg.createdAt)] ||= {});
        const u = (month[msg.author.id] ||= { username: msg.author.tag || msg.author.username, total: 0, rooms: {} });
        u.total += n;
        u.rooms[roomId] = (u.rooms[roomId] || 0) + n;
        counted += n;
      }
      fetched += batch.size;
      if (fetched >= 50000) { console.warn(`⚠️ Media rooms: stopped counting #${ch.name} at 50,000 messages`); return; }
      if (batch.size < 100) return;
      await new Promise(r => setTimeout(r, 300));
    }
  };

  if (FORUM_TYPES.has(channel.type)) {
    const threads = new Map();
    const active = await channel.threads.fetchActive();
    active.threads.forEach(t => threads.set(t.id, t));
    let before;
    for (;;) {
      const res = await channel.threads.fetchArchived({ limit: 100, ...(before ? { before } : {}) });
      if (!res || !res.threads.size) break;
      let any = false;
      res.threads.forEach(t => {
        const ts = t.archiveTimestamp ? new Date(t.archiveTimestamp) : t.createdAt;
        // A post archived before `since` can't have anything newer (a new message reopens it).
        if (!since || ts > since) { threads.set(t.id, t); any = true; }
        before = t.id;
      });
      if (!any || !res.hasMore) break;
    }
    for (const t of threads.values()) await scan(t);
  } else {
    await scan(channel);
  }
  return { counts: into, counted };
}

/** Adds counts from countChannel to the saved monthly totals. */
function commit(counts) {
  const months = load().months;
  for (const [key, users] of Object.entries(counts)) {
    const m = (months[key] ||= {});
    for (const [userId, u] of Object.entries(users)) {
      const t = (m[userId] ||= { username: u.username, total: 0, rooms: {} });
      t.username = u.username;
      t.total += u.total;
      for (const [r, n] of Object.entries(u.rooms)) t.rooms[r] = (t.rooms[r] || 0) + n;
    }
  }
}

const sinceFor = (channelId) => (load().countedTo[channelId] ? new Date(load().countedTo[channelId]) : null);

/**
 * Called by the daily rotation right before it deletes the old Shat al-Fasad
 * channel. Returns a function to call once the delete worked.
 */
async function countBeforeDailyDelete(channel) {
  if (!cfg().enabled || !cfg().countDailyRotation) return () => {};
  return exclusive(async () => {
    const { counts, counted } = await countChannel(channel, sinceFor(channel.id), DAILY);
    return () => {
      commit(counts);
      delete load().countedTo[channel.id];
      save();
      console.log(`📸 Media rooms: saved ${counted} media from #${channel.name} before the daily rotation`);
    };
  });
}

// ─── Rotation of the forums ─────────────────────────────────────────────────

/** 6 AM Riyadh on the day of `date`. */
function slotOf(date) {
  const r = new Date(date.getTime() + RIYADH_OFFSET_MS);
  return new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth(), r.getUTCDate(), hour()) - RIYADH_OFFSET_MS);
}
/** Last 6 AM Riyadh at or before `now`. */
function lastSlot(now) {
  const s = slotOf(now);
  return s <= now ? s : new Date(s.getTime() - DAY_MS);
}

function nextRunTime(room, now = new Date()) {
  const last = load().lastRun[room.id];
  // Never rotated: count today's 6 AM as day one, so the first wipe is `everyDays` days later.
  const base = last ? slotOf(new Date(last)) : lastSlot(now);
  return new Date(base.getTime() + room.everyDays * DAY_MS);
}

function copyOptions(ch) {
  const o = {
    name: ch.name,
    type: ch.type,
    parent: ch.parentId,
    topic: ch.topic ?? undefined,
    nsfw: ch.nsfw,
    rateLimitPerUser: ch.rateLimitPerUser ?? undefined,
    permissionOverwrites: ch.permissionOverwrites.cache.map(ow => ({ id: ow.id, type: ow.type, allow: ow.allow.bitfield, deny: ow.deny.bitfield })),
    defaultAutoArchiveDuration: ch.defaultAutoArchiveDuration ?? undefined,
    position: ch.rawPosition,
    reason: 'Media room rotation',
  };
  if (FORUM_TYPES.has(ch.type)) {
    Object.assign(o, {
      availableTags: ch.availableTags?.map(({ name, moderated, emoji }) => ({ name, moderated, emoji })),
      defaultReactionEmoji: ch.defaultReactionEmoji ?? undefined,
      defaultThreadRateLimitPerUser: ch.defaultThreadRateLimitPerUser ?? undefined,
      defaultSortOrder: ch.defaultSortOrder ?? undefined,
      defaultForumLayout: ch.defaultForumLayout ?? undefined,
    });
  }
  return o;
}

const getGuild = (client) => client.guilds.cache.get(cfg().serverId || config.rotation.serverId);

/** Wipes one room now: count, copy, delete, save. Returns { channelId, media }. */
function rotateRoom(client, room, { reason = 'scheduled' } = {}) {
  return exclusive(async () => {
    const guild = getGuild(client);
    if (!guild) throw new Error('Server not found');
    const oldId = currentId(room.id);
    const old = guild.channels.cache.get(oldId) || await guild.channels.fetch(oldId).catch(() => null);
    if (!old) throw new Error(`Channel ${oldId} not found`);
    console.log(`♻️ Media rooms: rotating #${old.name} (${reason}, every ${room.everyDays} days)`);

    // Order of the category before, so the copy goes back to the same place.
    const siblings = [...guild.channels.cache.filter(ch => ch.parentId === old.parentId && ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice).values()]
      .sort((a, b) => a.rawPosition - b.rawPosition || (a.id < b.id ? -1 : 1));

    // 1. Count what's about to be deleted (saved only once the delete worked).
    const { counts, counted } = await countChannel(old, sinceFor(old.id), String(room.id));
    // 2. Copy.
    const fresh = await guild.channels.create(copyOptions(old));
    // 3. Delete the old one. If that fails, remove the copy so there aren't two.
    try {
      await old.delete('Media room rotation');
    } catch (e) {
      await fresh.delete('Media room rotation: old channel could not be deleted').catch(() => {});
      throw e;
    }
    const st = load();
    st.ids[old.id] = fresh.id;
    delete st.countedTo[old.id];
    st.lastRun[room.id] = new Date().toISOString();
    commit(counts);
    save();

    // 4. Same place in the list as before.
    try {
      const base = siblings.length ? siblings[0].rawPosition : 0;
      const positions = siblings
        .map((ch, i) => ({ channel: ch.id === old.id ? fresh.id : ch.id, position: base + i }))
        .filter(p => guild.channels.cache.has(p.channel));
      if (positions.length) await guild.channels.setPositions(positions);
    } catch (e) {
      console.error('⚠️ Media rooms: could not restore the channel order:', e.message);
    }
    console.log(`✅ Media rooms: #${old.name} ${old.id} → ${fresh.id}, ${counted} media saved`);
    return { channelId: fresh.id, media: counted };
  });
}

// ─── Monthly report ─────────────────────────────────────────────────────────

/** Counts everything still up in the rooms (and the daily chat) up to now, so the month's totals are complete. */
function countLiveRooms(client, now = new Date()) {
  return exclusive(async () => {
    const guild = getGuild(client);
    if (!guild) throw new Error('Server not found');
    const targets = activeRooms().map(r => ({ id: currentId(r.id), roomId: String(r.id) }));
    if (cfg().countDailyRotation) {
      const daily = require('./rotationSystem.js').getCurrentChannel(guild);
      if (daily) targets.push({ id: daily.id, roomId: DAILY });
    }
    let total = 0;
    for (const t of targets) {
      const ch = guild.channels.cache.get(t.id) || await guild.channels.fetch(t.id).catch(() => null);
      if (!ch) { console.log(`⚠️ Media rooms: channel not found: ${t.id}`); continue; }
      const { counts, counted } = await countChannel(ch, sinceFor(ch.id), t.roomId, {}, now);
      commit(counts);
      load().countedTo[ch.id] = now.toISOString();
      save();
      total += counted;
    }
    return total;
  });
}

/** Top `limit` posters of a month: [{ userId, username, total }]. */
function topPosters(key, limit = cfg().topCount || 5) {
  return Object.entries(load().months[key] || {})
    .map(([userId, u]) => ({ userId, username: u.username, total: u.total }))
    .sort((a, b) => b.total - a.total || (a.userId < b.userId ? -1 : 1))
    .slice(0, limit);
}

function roomName(client, roomId) {
  if (roomId === DAILY) {
    const guild = getGuild(client);
    const ch = guild && require('./rotationSystem.js').getCurrentChannel(guild);
    return ch ? `#${ch.name}` : 'daily chat';
  }
  const ch = client.channels.cache.get(currentId(roomId));
  return ch ? `#${ch.name}` : `room ${roomId}`;
}

function buildReport(client, key, { preview = false } = {}) {
  const top = topPosters(key);
  const users = Object.values(load().months[key] || {});
  const total = users.reduce((s, u) => s + u.total, 0);
  const perRoom = {};
  for (const u of users) for (const [r, n] of Object.entries(u.rooms)) perRoom[r] = (perRoom[r] || 0) + n;
  const medals = ['🥇', '🥈', '🥉'];
  const lines = top.length
    ? top.map((u, i) => `${medals[i] || `**${i + 1}.**`} <@${u.userId}> (${u.username}) — **${u.total}** post${u.total === 1 ? '' : 's'}`).join('\n')
    : 'No media posts were counted this month.';
  return new EmbedBuilder()
    .setColor(0xE8A33D)
    .setTitle(`${preview ? '👀 So far — ' : '🏆 '}Top ${cfg().topCount || 5} posters · ${monthLabel(key)}`)
    .setDescription(lines)
    .addFields(
      { name: 'All rooms together', value: `${total} media post${total === 1 ? '' : 's'} from ${users.length} member${users.length === 1 ? '' : 's'}` },
      { name: 'By room', value: Object.entries(perRoom).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${roomName(client, r)}: ${n}`).join('\n') || '—' },
    )
    .setFooter({ text: preview ? 'Preview: counts are saved each time a room is wiped. Nothing was reset.' : 'Counts start again from zero for the new month.' })
    .setTimestamp();
}

async function sendReport(client, key, opts = {}) {
  const user = await client.users.fetch(cfg().reportUserId);
  await user.send({ embeds: [buildReport(client, key, opts)] });
}

let reporting = false;
let retryAt = 0;
/** Sends last month's top posters if not sent yet. Safe to call often. */
async function monthlyReportIfDue(client, now = new Date()) {
  const { year, month } = getRiyadhYearMonth(now);
  const prevKey = monthKey(riyadhMonthStartUTC(year, month - 1));
  const st = load();
  if (reporting || st.lastReportMonth >= prevKey || now.getTime() < retryAt) return false;
  if (now.getTime() < riyadhMonthStartUTC(year, month).getTime() + 60 * 60 * 1000) return false; // 1 AM on the 1st
  reporting = true;
  try {
    await countLiveRooms(client, now);
    await sendReport(client, prevKey);
    // Reset: this month's counting starts from zero.
    for (const k of Object.keys(st.months)) if (k <= prevKey) delete st.months[k];
    st.lastReportMonth = prevKey;
    save();
    console.log(`🏆 Media rooms: ${monthLabel(prevKey)} top posters sent to ${cfg().reportUserId}, totals reset`);
    return true;
  } catch (e) {
    // Totals are kept; it tries again in an hour.
    retryAt = now.getTime() + 60 * 60 * 1000;
    console.error('❌ Media rooms: monthly report failed, trying again in an hour:', e.message);
    return false;
  } finally {
    reporting = false;
  }
}

// ─── Start ──────────────────────────────────────────────────────────────────

let timer = null;
const running = new Set();
const retryRoomAt = new Map();     // room id → when to try a failed wipe again

function start(client) {
  if (!cfg().enabled) { console.log('⏸️ Media rooms are off (config.mediaRooms.enabled)'); return; }
  const st = load();
  // First start ever: nothing to report for the months before.
  if (!st.lastReportMonth) {
    const { year, month } = getRiyadhYearMonth(new Date());
    st.lastReportMonth = monthKey(riyadhMonthStartUTC(year, month - 1));
  }
  // Fix each room's schedule now, so a restart never moves it.
  for (const room of activeRooms()) if (!st.lastRun[room.id]) st.lastRun[room.id] = lastSlot(new Date()).toISOString();
  save();
  for (const room of activeRooms()) console.log(`📸 Media room ${room.id}: every ${room.everyDays} days, next ${nextRunTime(room).toISOString()}`);

  const tick = async () => {
    for (const room of activeRooms()) {
      if (running.has(room.id) || Date.now() < Math.max(nextRunTime(room).getTime(), retryRoomAt.get(room.id) || 0)) continue;
      running.add(room.id);
      rotateRoom(client, room)
        .catch(e => {
          console.error(`❌ Media rooms: rotation of ${room.id} failed:`, e.message);
          // Try again in an hour instead of every minute.
          retryRoomAt.set(room.id, Date.now() + 60 * 60 * 1000);
        })
        .finally(() => running.delete(room.id));
    }
    monthlyReportIfDue(client).catch(() => {});
  };
  if (timer) clearInterval(timer);
  timer = setInterval(tick, 60 * 1000);
  console.log(`📸 Media rooms active: ${activeRooms().length} rooms, monthly top ${cfg().topCount || 5} DM to ${cfg().reportUserId}`);
}

module.exports = {
  activeRooms,
  start, rotateRoom, countLiveRooms, countBeforeDailyDelete, monthlyReportIfDue, sendReport, buildReport,
  topPosters, nextRunTime, currentId, monthKey, countMessageMedia,
  getState: () => load(),
  // tests
  _countChannel: countChannel, _copyOptions: copyOptions, _reset: (s) => { state = s; queue = Promise.resolve(); reporting = false; retryAt = 0; },
};
