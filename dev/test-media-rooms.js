'use strict';
// node dev/test-media-rooms.js — media rooms: rotation, counting before delete, monthly top 5 DM.
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.BL_MEDIA_ROOMS_FILE = path.join(os.tmpdir(), `media_rooms_test_${process.pid}.json`);
process.env.BL_DAILY_ROTATION_FILE = path.join(os.tmpdir(), `daily_rotation_test_${process.pid}.json`);
const { Collection, ChannelType } = require('discord.js');
const config = require('../config.js');
const mr = require('../utils/mediaRooms.js');
const rotation = require('../utils/rotationSystem.js');

let passed = 0, failed = 0;
async function t(n, f) { try { mr._reset(null); try { fs.unlinkSync(process.env.BL_MEDIA_ROOMS_FILE); } catch (_) {} await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.stack.split('\n').slice(0, 4).join('\n      ')); } }

const [R2a, R2b, R3a, R3b] = config.mediaRooms.rooms.map(r => r.id);
const CAT = '900000000000000001';
let seq = 1000;
const nid = () => String(800000000000000000n + BigInt(seq++));

function msg(userId, { files = 0, embeds = [], content = '', bot = false, at }) {
  return { id: nid(), author: { id: userId, tag: `user${userId}`, bot }, attachments: { size: files }, embeds, content, createdAt: at };
}
function msgs(list) {
  // newest first, like Discord
  const sorted = [...list].sort((a, b) => b.createdAt - a.createdAt);
  return async ({ before } = {}) => {
    const i = before ? sorted.findIndex(m => m.id === before) + 1 : 0;
    return new Collection(sorted.slice(i, i + 100).map(m => [m.id, m]));
  };
}
function makeGuild() {
  const cache = new Collection();
  const guild = { id: config.mediaRooms.serverId, deletes: [], creates: [], positions: null, failDelete: new Set() };
  const add = (ch) => {
    Object.assign(ch, {
      parentId: ch.parentId ?? CAT, rawPosition: ch.rawPosition ?? cache.size, nsfw: false, topic: ch.topic ?? 'rules',
      permissionOverwrites: { cache: new Collection([['r1', { id: 'r1', type: 0, allow: { bitfield: 2048n }, deny: { bitfield: 0n } }]]) },
      availableTags: ch.type === ChannelType.GuildForum ? [{ id: 't', name: 'art', moderated: false, emoji: { id: null, name: '🎨' } }] : undefined,
      delete: async () => { if (guild.failDelete.has(ch.id)) throw new Error('Missing Permissions'); guild.deletes.push(ch.id); cache.delete(ch.id); },
    });
    cache.set(ch.id, ch);
    return ch;
  };
  guild.add = add;
  guild.channels = {
    cache,
    fetch: async (id) => cache.get(id) || null,
    create: async (o) => { guild.creates.push(o); return add({ id: nid(), name: o.name, type: o.type, parentId: o.parent, rawPosition: o.position, messages: { fetch: msgs([]) }, threads: { fetchActive: async () => ({ threads: new Collection() }), fetchArchived: async () => ({ threads: new Collection(), hasMore: false }) } }); },
    setPositions: async (p) => { guild.positions = p; },
  };
  return guild;
}
function forum(guild, id, posts, pos) {
  // posts: [{ archivedAt?, messages: [...] }]
  const threads = posts.map(p => ({ id: nid(), name: 'post', createdAt: p.messages[0].createdAt, archiveTimestamp: p.archivedAt ? p.archivedAt.getTime() : null, archived: !!p.archivedAt, messages: { fetch: msgs(p.messages) } }));
  return guild.add({ id, name: `forum-${id.slice(-3)}`, type: ChannelType.GuildForum, rawPosition: pos,
    messages: { fetch: msgs([]) },
    threads: {
      fetchActive: async () => ({ threads: new Collection(threads.filter(x => !x.archived).map(x => [x.id, x])) }),
      fetchArchived: async () => ({ threads: new Collection(threads.filter(x => x.archived).map(x => [x.id, x])), hasMore: false }),
    } });
}
function client(guild, dms = []) {
  return {
    guilds: { cache: new Collection([[guild.id, guild]]) },
    channels: { cache: guild.channels.cache },
    users: { fetch: async (id) => ({ id, send: async (m) => { dms.push({ id, m }); } }) },
  };
}
const D = (s) => new Date(s);

(async () => {
  console.log('Media rooms');

  await t('config: the 4 forums are off (only the daily chat rotates), DM to the given member, top 5', async () => {
    assert.deepStrictEqual(config.mediaRooms.rooms.map(r => [r.id, r.everyDays]), [
      ['1583521087197810828', 0], ['1583521285374345288', 0], ['1583521063550197870', 0], ['1583521266101395638', 0]]);
    assert.deepStrictEqual(mr.activeRooms(), []);
    assert.strictEqual(config.mediaRooms.reportUserId, '1498610562819690616');
    assert.strictEqual(config.mediaRooms.topCount, 5);
  });

  await t('counting: pictures/videos/GIFs, media embeds and links count; plain text and bots do not', async () => {
    assert.strictEqual(mr.countMessageMedia({ attachments: { size: 2 }, embeds: [], content: '' }), 2);
    assert.strictEqual(mr.countMessageMedia({ attachments: { size: 0 }, embeds: [{ video: {} }], content: 'https://x.com/a' }), 1);
    assert.strictEqual(mr.countMessageMedia({ attachments: { size: 0 }, embeds: [], content: 'look https://tenor.com/view/x' }), 1);
    assert.strictEqual(mr.countMessageMedia({ attachments: { size: 0 }, embeds: [], content: 'hello' }), 0);
  });

  await t('2-day and 3-day schedule at 6 AM Riyadh, kept across restarts', async () => {
    const st = mr.getState();
    st.lastRun[R2a] = D('2026-12-18T05:00:00Z').toISOString(); // 08:00 Riyadh on the 18th
    st.lastRun[R3a] = D('2026-12-18T03:00:00Z').toISOString();
    assert.strictEqual(mr.nextRunTime({ id: R2a, everyDays: 2 }).toISOString(), '2026-12-20T03:00:00.000Z');
    assert.strictEqual(mr.nextRunTime({ id: R3a, everyDays: 3 }).toISOString(), '2026-12-21T03:00:00.000Z');
    // never rotated yet: today's 6 AM counts as day one
    assert.strictEqual(mr.nextRunTime({ id: R3b, everyDays: 3 }, D('2026-12-18T16:00:00Z')).toISOString(), '2026-12-21T03:00:00.000Z');
    assert.strictEqual(mr.nextRunTime({ id: R3b, everyDays: 3 }, D('2026-12-18T01:00:00Z')).toISOString(), '2026-12-20T03:00:00.000Z');
  });

  await t('rotation: counts every post before deleting, copies the forum to the same place, follows the new ID', async () => {
    const g = makeGuild();
    g.add({ id: '700000000000000001', name: 'above', type: ChannelType.GuildText, rawPosition: 0, messages: { fetch: msgs([]) } });
    forum(g, R2a, [
      { messages: [msg('A', { files: 1, at: D('2026-12-17T10:00:00Z') }), msg('B', { content: 'nice', at: D('2026-12-17T11:00:00Z') }), msg('A', { files: 2, at: D('2026-12-17T12:00:00Z') })] },
      { archivedAt: D('2026-12-18T00:00:00Z'), messages: [msg('B', { content: 'https://youtu.be/x', at: D('2026-12-16T10:00:00Z') }), msg('BOT', { files: 3, bot: true, at: D('2026-12-16T11:00:00Z') })] },
    ], 1);
    g.add({ id: '700000000000000002', name: 'below', type: ChannelType.GuildText, rawPosition: 2, messages: { fetch: msgs([]) } });
    const c = client(g);
    const r = await mr.rotateRoom(c, { id: R2a, everyDays: 2 });
    assert.strictEqual(r.media, 4);
    assert.deepStrictEqual(g.deletes, [R2a]);
    const o = g.creates[0];
    assert.strictEqual(o.type, ChannelType.GuildForum);
    assert.strictEqual(o.topic, 'rules');
    assert.strictEqual(o.availableTags[0].name, 'art');
    assert.strictEqual(o.permissionOverwrites.length, 1);
    assert.strictEqual(mr.currentId(R2a), r.channelId);
    assert.deepStrictEqual(g.positions.map(p => p.channel), ['700000000000000001', r.channelId, '700000000000000002']);
    const top = mr.topPosters('2026-12');
    assert.deepStrictEqual(top.map(u => [u.userId, u.total]), [['A', 3], ['B', 1]]);
    // second rotation uses the new channel
    await mr.rotateRoom(c, { id: R2a, everyDays: 2 });
    assert.deepStrictEqual(g.deletes, [R2a, r.channelId]);
  });

  await t('if the old room cannot be deleted, the copy is removed and nothing is counted', async () => {
    const g = makeGuild();
    forum(g, R3a, [{ messages: [msg('A', { files: 1, at: D('2026-12-17T10:00:00Z') })] }], 0);
    g.failDelete.add(R3a);
    await assert.rejects(mr.rotateRoom(client(g), { id: R3a, everyDays: 3 }));
    assert.strictEqual(g.channels.cache.size, 1);
    assert.strictEqual(mr.currentId(R3a), R3a);
    assert.deepStrictEqual(mr.topPosters('2026-12'), []);
  });

  await t('cumulative across all rooms and the daily chat; posts land in the month they were sent', async () => {
    const g = makeGuild();
    forum(g, R2b, [{ messages: [msg('A', { files: 1, at: D('2026-11-30T20:59:00Z') }), msg('A', { files: 1, at: D('2026-11-30T21:01:00Z') })] }], 0); // 23:59 / 00:01 Riyadh
    forum(g, R3b, [{ messages: [msg('B', { files: 5, at: D('2026-12-02T10:00:00Z') }), msg('A', { files: 1, at: D('2026-12-02T10:00:00Z') })] }], 1);
    const c = client(g);
    await mr.rotateRoom(c, { id: R2b, everyDays: 2 });
    await mr.rotateRoom(c, { id: R3b, everyDays: 3 });
    const daily = g.add({ id: nid(), name: config.rotation.targetChannelName, type: ChannelType.GuildText, rawPosition: 5, messages: { fetch: msgs([msg('C', { files: 1, at: D('2026-12-03T10:00:00Z') }), msg('C', { content: 'hi', at: D('2026-12-03T10:00:00Z') })]) } });
    const done = await mr.countBeforeDailyDelete(daily);
    await daily.delete(); done();
    assert.deepStrictEqual(mr.topPosters('2026-11').map(u => [u.userId, u.total]), [['A', 1]]);
    assert.deepStrictEqual(mr.topPosters('2026-12').map(u => [u.userId, u.total]), [['B', 5], ['A', 2], ['C', 1]]);
  });

  await t('top 5 only, highest first', async () => {
    const st = mr.getState();
    st.months['2026-12'] = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((u, i) => [u, { username: u, total: i + 1, rooms: { [R2a]: i + 1 } }]));
    assert.deepStrictEqual(mr.topPosters('2026-12').map(u => u.userId), ['g', 'f', 'e', 'd', 'c']);
  });

  await t('monthly: on the 1st at 1 AM it counts the rooms still up, DMs the top 5 once, then resets', async () => {
    const saved = config.mediaRooms.rooms.map(r => r.everyDays);
    config.mediaRooms.rooms.forEach(r => { r.everyDays = 2; });
    try {
    const g = makeGuild();
    forum(g, R2a, [{ messages: [msg('X', { files: 2, at: D('2026-12-30T10:00:00Z') }), msg('Y', { files: 1, at: D('2026-12-31T22:00:00Z') })] }], 0); // Y = Jan 1 Riyadh
    for (const id of [R2b, R3a, R3b]) forum(g, id, [], 1);
    const dms = [];
    const c = client(g, dms);
    const st = mr.getState();
    st.lastReportMonth = '2026-11';
    st.months['2026-12'] = { Z: { username: 'z', total: 1, rooms: { [R3a]: 1 } } };
    assert.strictEqual(await mr.monthlyReportIfDue(c, D('2026-12-31T21:30:00Z')), false); // 00:30 Riyadh: too early
    assert.strictEqual(await mr.monthlyReportIfDue(c, D('2026-12-31T22:05:00Z')), true);
    assert.strictEqual(dms.length, 1);
    assert.strictEqual(dms[0].id, '1498610562819690616');
    const e = dms[0].m.embeds[0].data;
    assert.match(e.title, /December 2026/);
    assert.match(e.description, /<@X>.*\*\*2\*\*[\s\S]*<@Z>/);
    assert.ok(!e.description.includes('<@Y>'));
    assert.strictEqual(mr.getState().months['2026-12'], undefined); // reset
    assert.deepStrictEqual(mr.topPosters('2027-01').map(u => u.userId), ['Y']); // January keeps counting
    assert.strictEqual(await mr.monthlyReportIfDue(c, D('2026-12-31T23:00:00Z')), false); // only once
    // the same messages are not counted again when the room is wiped later
    await mr.rotateRoom(c, { id: R2a, everyDays: 2 });
    assert.deepStrictEqual(mr.topPosters('2027-01').map(u => [u.userId, u.total]), [['Y', 1]]);
    } finally { config.mediaRooms.rooms.forEach((r, i) => { r.everyDays = saved[i]; }); }
  });

  await t('rooms turned off are not counted at month end', async () => {
    const g = makeGuild();
    forum(g, R2a, [{ messages: [msg('X', { files: 2, at: D('2026-12-30T10:00:00Z') })] }], 0);
    const st = mr.getState();
    st.lastReportMonth = '2026-11';
    await mr.countLiveRooms(client(g), D('2026-12-31T22:05:00Z'));
    assert.deepStrictEqual(mr.topPosters('2026-12'), []);
  });

  await t('monthly: a failed DM keeps the totals and tries again later', async () => {
    const g = makeGuild();
    for (const id of [R2a, R2b, R3a, R3b]) forum(g, id, [], 0);
    const c = client(g);
    c.users.fetch = async () => ({ send: async () => { throw new Error('Cannot send messages to this user'); } });
    const st = mr.getState();
    st.lastReportMonth = '2026-11';
    st.months['2026-12'] = { Z: { username: 'z', total: 1, rooms: {} } };
    assert.strictEqual(await mr.monthlyReportIfDue(c, D('2026-12-31T22:05:00Z')), false);
    assert.ok(mr.getState().months['2026-12']);
    assert.strictEqual(mr.getState().lastReportMonth, '2026-11');
  });

  await t('daily rotation counts the old chat before deleting it', async () => {
    const src = fs.readFileSync(path.join(__dirname, '../utils/rotationSystem.js'), 'utf8');
    assert.ok(src.indexOf('countBeforeDailyDelete') < src.indexOf('await oldChannel.delete('));
    assert.strictEqual(typeof rotation.rotateChannel, 'function');
  });

  await t('daily rotation: duplicates the chat itself (category, place, permissions, topic) and deletes the old one', async () => {
    const g = makeGuild();
    const R = config.rotation;
    const RP_CAT = '900000000000000777';
    g.add({ id: 'A1', name: 'above', type: ChannelType.GuildText, parentId: RP_CAT, rawPosition: 0, messages: { fetch: msgs([]) } });
    const chat = g.add({ id: R.currentChannelId, name: 'roleplay', type: ChannelType.GuildText, parentId: RP_CAT, rawPosition: 1, topic: 'rp rules', messages: { fetch: msgs([msg('C', { files: 1, at: new Date() })]) } });
    chat.rateLimitPerUser = 5;
    g.add({ id: 'B1', name: 'below', type: ChannelType.GuildText, parentId: RP_CAT, rawPosition: 2, messages: { fetch: msgs([]) } });
    const origCreate = g.channels.create;
    g.channels.create = async (o) => { const ch = await origCreate(o); ch.send = async () => {}; return ch; };
    const c = client(g);
    await rotation.rotateChannel(c);
    assert.deepStrictEqual(g.deletes, [R.currentChannelId]);
    const o = g.creates[0];
    assert.strictEqual(o.name, 'roleplay');
    assert.strictEqual(o.parent, RP_CAT);
    assert.strictEqual(o.topic, 'rp rules');
    assert.strictEqual(o.rateLimitPerUser, 5);
    assert.strictEqual(o.permissionOverwrites.length, 1);
    const fresh = rotation.getCurrentChannel(g);
    assert.strictEqual(fresh.name, 'roleplay');
    assert.notStrictEqual(fresh.id, R.currentChannelId);
    assert.deepStrictEqual(g.positions.map(p => p.channel), ['A1', fresh.id, 'B1']);
    assert.deepStrictEqual(mr.topPosters(mr.monthKey(new Date())).map(u => u.userId), ['C']);
    fresh.name = 'roleplay-2'; // renamed again in Discord
    await rotation.rotateChannel(c);
    assert.strictEqual(g.creates[1].name, 'roleplay-2');
    assert.deepStrictEqual(g.deletes, [R.currentChannelId, fresh.id]);
  });

  await t('daily rotation: finds the chat by its current ID, or by a decorated name; skips (no new chat) if it is missing', async () => {
    const R = config.rotation;
    assert.strictEqual(R.currentChannelId, '1584483195301265498');
    let g = makeGuild();
    g.add({ id: '1584483195301265498', name: 'ʀᴏʟᴇᴘʟᴀʏ', type: ChannelType.GuildText, messages: { fetch: msgs([]) } });
    assert.strictEqual(rotation.getCurrentChannel(g).id, '1584483195301265498');
    g = makeGuild();
    g.add({ id: 'X1', name: '🔞 Naughty • Chat', type: ChannelType.GuildText, messages: { fetch: msgs([]) } });
    assert.strictEqual(rotation.getCurrentChannel(g).id, 'X1');
    g = makeGuild();
    g.add({ id: 'X2', name: 'general', type: ChannelType.GuildText, messages: { fetch: msgs([]) } });
    await rotation.rotateChannel(client(g));
    assert.strictEqual(g.creates.length, 0);
    rotation.setCurrentChannel('X2');
    assert.strictEqual(rotation.getCurrentChannel(g).id, 'X2');
  });

  await t('daily rotation: if the old chat cannot be deleted, the copy is removed', async () => {
    const g = makeGuild();
    const R = config.rotation;
    fs.writeFileSync(process.env.BL_DAILY_ROTATION_FILE, JSON.stringify({ channelId: R.currentChannelId }));
    g.add({ id: R.currentChannelId, name: 'roleplay', type: ChannelType.GuildText, messages: { fetch: msgs([]) } });
    g.failDelete.add(R.currentChannelId);
    await rotation.rotateChannel(client(g));
    assert.deepStrictEqual([...g.channels.cache.keys()], [R.currentChannelId]);
    assert.strictEqual(rotation.getCurrentChannel(g).id, R.currentChannelId);
  });

  await t('statp and statsm are gone', async () => {
    const files = [];
    const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); fs.statSync(p).isDirectory() ? walk(p) : files.push(n); } };
    walk(path.join(__dirname, '../commands'));
    assert.ok(!files.includes('statp.js') && !files.includes('statsm.js'));
    assert.ok(!config.statp && !config.attachmentCounter);
  });

  for (const f of [process.env.BL_MEDIA_ROOMS_FILE, process.env.BL_DAILY_ROTATION_FILE]) try { fs.unlinkSync(f); } catch (_) {}
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
