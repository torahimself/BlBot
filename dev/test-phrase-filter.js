'use strict';
// node dev/test-phrase-filter.js — "بلا حدود" auto-delete + auto-warn (utils/phraseFilter.js).
const assert = require('assert');
const os = require('os');
const path = require('path');
const Module = require('module');
process.env.BL_MEDIA_ROOMS_FILE = path.join(os.tmpdir(), `pf_media_${process.pid}.json`);
process.env.BL_DAILY_ROTATION_FILE = path.join(os.tmpdir(), `pf_daily_${process.pid}.json`);
const fs = require('fs');
const config = require('../config.js');

// Stub the warn system (no database here).
const warns = [], logs = [];
const warnPath = require.resolve('../utils/warn/warnManager.js');
require.cache[warnPath] = { id: warnPath, filename: warnPath, loaded: true, exports: {
  addWarning: async (client, guild, member, by, reason) => { warns.push({ user: member.id, by: by.id, reason }); return { warningId: warns.length, activeCount: 1 }; },
  sendLog: async (client, l) => { logs.push(l); },
} };
const pf = require('../utils/phraseFilter.js');

let passed = 0, failed = 0;
async function t(n, f) { try { warns.length = 0; logs.length = 0; pf._lastWarnAt.clear(); await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.stack.split('\n').slice(0, 3).join('\n      ')); } }

const guild = { id: 'g', channels: { cache: new Map() }, members: { fetch: async (id) => ({ id }) } };
function chan(id, { thread = false, parentId = null, name = '' } = {}) {
  const c = { id, guild, parentId, name, deleted: false, isThread: () => thread, delete: async () => { c.deleted = true; } };
  guild.channels.cache.set(id, c);
  return c;
}
let seq = 1;
function msg(channel, content, { userId = 'u1', bot = false, id } = {}) {
  const m = { id: id || `m${seq++}`, content, guild, channel, channelId: channel.id, author: { id: userId, bot },
    member: { id: userId }, client: { user: { id: 'BOT' } }, deleted: false, delete: async () => { m.deleted = true; } };
  return m;
}

(async () => {
  console.log('Matching');
  const yes = ['بلا حدود', 'ابي بلا حدود الحين', 'بلاحدود', 'بِلَا حُدُود', 'بـلا حـدود', 'ب لا ح د و د', 'وبلا حدود', 'BLA بلا   حدود!!', 'بلا حدودد'];
  const no = ['بلا شي', 'حدود السيرفر', 'طلب لا حدود', 'ممنوع بلا حدود', 'بلا حدود ممنوعه', 'بلا حدود (مَمنوع)', 'hello'];
  await t('phrase found', () => yes.forEach(s => assert.ok(pf.hasPhrase(s), s)));
  await t('not matched / allowed with ممنوع', () => no.forEach(s => assert.ok(!pf.violates(s), s)));

  console.log('Channels');
  const fixed = chan('1562287693533290586');
  const daily = chan(config.rotation.currentChannelId);
  const forum = chan(config.mediaRooms.rooms[0].id);
  const other = chan('111');
  await t('all 6 IDs watched', () => {
    const ids = pf.watchedChannelIds(guild);
    for (const id of ['1562287693533290586', '1584483195301265498', '1583521266101395638', '1583521285374345288', '1583521063550197870', '1583521087197810828']) assert.ok(ids.has(id), id);
  });
  await t('follows a rotated daily chat and a rotated forum', () => {
    fs.writeFileSync(process.env.BL_DAILY_ROTATION_FILE, JSON.stringify({ channelId: 'NEWDAILY' }));
    chan('NEWDAILY');
    require('../utils/mediaRooms.js')._reset({ ids: { [config.mediaRooms.rooms[1].id]: 'NEWFORUM' } });
    const ids = pf.watchedChannelIds(guild);
    assert.ok(ids.has('NEWDAILY'));
    assert.ok(ids.has('NEWFORUM'));
  });

  console.log('Action');
  await t('deleted + warned with the reason, by the bot', async () => {
    const m = msg(fixed, 'ابي بلا حدود');
    assert.strictEqual(await pf.onMessage(m), true);
    assert.ok(m.deleted);
    assert.deepStrictEqual(warns, [{ user: 'u1', by: 'BOT', reason: 'ممنوع طلب بلا حدود يخالف السيرفر' }]);
    assert.strictEqual(logs.length, 1);
  });
  await t('ممنوع in the message: left alone', async () => {
    const m = msg(daily, 'تراه ممنوع بلا حدود');
    assert.strictEqual(await pf.onMessage(m), false);
    assert.ok(!m.deleted); assert.strictEqual(warns.length, 0);
  });
  await t('other channel: left alone', async () => {
    const m = msg(other, 'بلا حدود');
    assert.strictEqual(await pf.onMessage(m), false);
    assert.ok(!m.deleted);
  });
  await t('reply inside a forum post: deleted', async () => {
    const post = chan('p1', { thread: true, parentId: forum.id, name: 'صور' });
    const m = msg(post, 'بلا حدود؟');
    assert.strictEqual(await pf.onMessage(m), true);
    assert.ok(m.deleted); assert.ok(!post.deleted); assert.strictEqual(warns.length, 1);
  });
  await t('forum post with it in the title: whole post deleted', async () => {
    const post = chan('p2', { thread: true, parentId: forum.id, name: 'بلا حدود' });
    const m = msg(post, 'صورة', { id: 'p2' });
    assert.strictEqual(await pf.onMessage(m), true);
    assert.ok(post.deleted); assert.strictEqual(warns.length, 1);
  });
  await t('spam: every message deleted, one warning per minute', async () => {
    const ms = [1, 2, 3].map(() => msg(fixed, 'بلا حدود'));
    for (const m of ms) await pf.onMessage(m);
    assert.ok(ms.every(m => m.deleted)); assert.strictEqual(warns.length, 1);
  });
  await t('bots ignored', async () => {
    const m = msg(fixed, 'بلا حدود', { bot: true });
    assert.strictEqual(await pf.onMessage(m), false);
  });
  await t('edit to add it is caught', async () => {
    const ev = require('../events/messageUpdate.js');
    const m = msg(fixed, 'بلا حدود');
    await ev.execute({ content: 'هلا' }, m);
    assert.ok(m.deleted); assert.strictEqual(warns.length, 1);
  });

  for (const f of [process.env.BL_MEDIA_ROOMS_FILE, process.env.BL_DAILY_ROTATION_FILE]) try { fs.unlinkSync(f); } catch (_) {}
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
