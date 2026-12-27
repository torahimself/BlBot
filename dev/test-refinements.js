'use strict';
// /daily, /quest, /trade, /topcoins, renewing a streak, the weekly summary, cleaning old records, refunds after a
// restart, the /commands themselves. Everything in memory.
//   node dev/test-refinements.js
process.env.BL_ECONOMY_DB = ':memory:';
const sqlite3 = require('sqlite3'), RealDb = sqlite3.Database;
sqlite3.Database = function (_file, ...rest) { return new RealDb(':memory:', ...rest); };   // never the real jail / warning files
const assert = require('assert'), fs = require('fs'), path = require('path');
const u = (p) => require(path.join(__dirname, '..', p));
const db = u('utils/economy/database.js'), dbx = u('utils/economy/engine/dbx.js'), time = u('utils/economy/engine/time.js');
const daily = u('utils/economy/daily.js'), trades = u('utils/economy/trades.js');
const quests = u('utils/economy/engine/quests.js'), { timeLeft } = u('utils/timeLeft.js');

let passed = 0, failed = 0;
const t = async (name, fn) => { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n     ', e.stack.split('\n').slice(0, 4).join('\n      ')); } };
const setBal = (id, v) => dbx.run('INSERT INTO users (userId,balance) VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET balance=excluded.balance, lastWorkTime=0', [id, v]);
const bal = async (id) => { const r = await dbx.get('SELECT balance FROM users WHERE userId=?', [id]); return r ? r.balance : 0; };
const press = (userId, customId) => { const out = []; return { customId, user: { id: userId }, member: {}, out, locale: 'en-US',
  reply: async (x) => out.push(['reply', x]), deferUpdate: async () => {}, update: async (x) => out.push(['edit', x]), editReply: async (x) => out.push(['edit', x]) }; };
const DAY = 86400000;

(async () => {
  await db.ready;
  console.log('/daily');
  await t('at least 300 scenarios, 5 choices each, every button fits', () => {
    const all = daily.scenarios(); assert(all.length >= 300, String(all.length));
    for (const s of all) { assert.strictEqual(s.options.length, 5, s.en); for (const o of s.options) assert(o.en && o.ar && o.outEn && o.outAr && o.en.length <= 80 && o.ar.length <= 80, o.en); }
  });
  await t('no scenario repeats for a member before all were seen', () => {
    const n = daily.scenarios().length; assert.strictEqual(new Set(Array.from({ length: n }, (_, i) => daily.pick('123456789', i))).size, n);
  });
  await t('best pays 2,000 and worst 50, once; the next one from midnight (Riyadh); administrators do not wait', async () => {
    for (const [rank, prize] of [[0, 2000], [4, 50]]) {
      await setBal('D', 0); await dbx.run('DELETE FROM daily_state').catch(() => {});
      const midnight = time.startOfDayTs(time.addDays(time.dayKey(Date.now()), 1)), now = midnight - 3600000, q = await daily.begin('D', { now });
      assert.deepStrictEqual(await daily.begin('D', { now: now + 1000 }), q, 'asking again shows the same scenario');
      const slot = q.ord.indexOf(String(rank));
      const both = await Promise.all([daily.answer('D', q.scenario, slot), daily.answer('D', q.scenario, slot)]);
      assert.strictEqual(both.filter(Boolean).length, 1, 'a double click pays once'); assert.strictEqual(await bal('D'), prize);
      assert.deepStrictEqual(await daily.begin('D', { now: midnight - 1000 }), { state: 'wait', until: midnight });
      assert.strictEqual((await daily.begin('D', { now: midnight + 1000 })).state, 'play');
    }
    await setBal('Adm', 0); const a = await daily.begin('Adm', { noWait: true }); await daily.answer('Adm', a.scenario, 0);
    assert.strictEqual((await daily.begin('Adm', { noWait: true })).state, 'play');
  });
  await t('only the member who asked can press', async () => {
    await setBal('E', 0); const q = await daily.begin('E'); const it = press('Other', `daily:E:${q.scenario}:0`);
    await daily.handleButton(it); assert.strictEqual(it.out[0][0], 'reply'); assert.strictEqual(await bal('E'), 0);
  });

  console.log('/trade');
  const offer = (give, want) => trades.open({ from: 'A', to: 'B', give, want, lang: 'en' });
  await t('accept moves both sides once; the sender and strangers cannot accept', async () => {
    await setBal('A', 1000); await setBal('B', 1000);
    const o = offer(300, 100);
    for (const who of ['A', 'X']) { const it = press(who, `trade:yes:${o.id}`); await trades.handleButton(it); assert.strictEqual(it.out[0][0], 'reply'); }
    await Promise.all([trades.handleButton(press('B', `trade:yes:${o.id}`)), trades.handleButton(press('B', `trade:yes:${o.id}`))]);
    assert.deepStrictEqual([await bal('A'), await bal('B')], [800, 1200]);
  });
  await t('either side can cancel and nothing moves', async () => {
    for (const who of ['A', 'B']) { const o = offer(100, 0), it = press(who, `trade:no:${o.id}`); await trades.handleButton(it); assert(/Cancelled/.test(it.out[0][1].content)); await trades.handleButton(press('B', `trade:yes:${o.id}`)); }
    assert.deepStrictEqual([await bal('A'), await bal('B')], [800, 1200]);
  });
  await t('50,000 a week, also when several are accepted at once; new week, new limit', async () => {
    await setBal('A', 200000); await setBal('B', 0);
    const now = Date.now() + 14 * DAY, tr = { from: 'A', to: 'B', give: 30000, want: 0 };
    const r = await Promise.all([trades.settle(tr, now), trades.settle(tr, now)]);
    assert.strictEqual(r.filter((x) => x === null).length, 1); assert.strictEqual(r.find(Boolean).left, 20000);
    assert.deepStrictEqual([await bal('A'), await bal('B')], [170000, 30000]);
    assert.strictEqual(await trades.settle(tr, now + 7 * DAY), null);
  });
  await t('not enough coins → nothing moves', async () => {
    await setBal('A', 100); await setBal('B', 5); const p = await trades.settle({ from: 'A', to: 'B', give: 50, want: 10 }, Date.now() + 40 * DAY);
    assert.strictEqual(p.id, 'B'); assert.deepStrictEqual([await bal('A'), await bal('B')], [100, 5]);
  });

  console.log('/quest and streak');
  await t('a quest pays once, only for its own kind', async () => {
    const now = Date.now(), q = quests.questOf('Q', time.dayKey(now)); await setBal('Q', 0);
    const wrong = q.kind === 'chars' ? 'voice' : 'chars'; await quests.add('Q', wrong, 9999, { now }); assert.strictEqual(await bal('Q'), 0);
    await quests.add('Q', q.kind, q.goal, { now }); await quests.add('Q', q.kind, q.goal, { now }); assert.strictEqual(await bal('Q'), quests.REWARD);
    assert((await quests.today('Q', now)).done);
  });

  await t('a lost streak can be renewed in /buy for 5,000: once, after one missed day, on the next day only', async () => {
    const st = u('utils/economy/engine/streaks.js'), d0 = Date.now(), at = (n) => d0 + n * DAY, days = async (id, to) => { for (let i = 0; i <= to; i++) await st.touch(id, at(i)); };
    await days('L', 9); await setBal('L', 12000); assert.strictEqual(await st.lost('L', at(10)), null, 'nothing lost yet');
    assert.strictEqual((await st.lost('L', at(11))).count, 10, 'known before they are back');
    await st.touch('L', at(11)); assert.deepStrictEqual([(await st.lost('L', at(11))).count, (await st.lost('L', at(11))).after], [10, 11]);
    const r = await Promise.all([st.renew('L', at(11)), st.renew('L', at(11))]);
    assert.strictEqual(r.filter((x) => x.ok).length, 1); assert.strictEqual(await bal('L'), 7000);
    await st.touch('L', at(12)); assert.strictEqual((await st.get('L', at(12))).current, 12, 'and it goes on');
    await days('M', 4); await setBal('M', 9000); await st.touch('M', at(6)); assert.strictEqual((await st.renew('M', at(7))).why, 'none', 'one day later is too late');
    await days('N', 4); await setBal('N', 9000); assert.strictEqual((await st.renew('N', at(7))).why, 'none', 'two missed days');
    await days('O', 4); await setBal('O', 4999); assert.strictEqual((await st.renew('O', at(6))).why, 'coins'); assert.deepStrictEqual([await bal('M'), await bal('N'), await bal('O')], [9000, 9000, 4999]);
    const menu = u('utils/economy/buyMenu.js'); st._forget(); await dbx.run("UPDATE streaks SET lastDay=?, current=8, lostCount=0 WHERE userId='M'", [time.dayKey(at(-2))]);
    const json = (p) => JSON.stringify(p.components.map((c) => c.toJSON())); assert(json(await menu.home('M', d0, 'en')).includes('shop:streak:M')); assert(!json(await menu.home('Z9', d0, 'ar')).includes('shop:streak'));
    const it = press('M', 'shop:renew:M'); await menu.handle(it); assert(/9 (days|أيام)/.test(it.out[0][1].content), it.out[0][1].content); assert.strictEqual(await bal('M'), 4000);
  });

  console.log('other');
  await t('/topcoins hides members who left and shows your own rank', async () => {
    await dbx.run('DELETE FROM users'); for (let i = 1; i <= 14; i++) await setBal(String(i), 1000 - i);
    let out; await u('commands/stats/topcoins.js').execute({ user: { id: '14' }, member: {}, locale: 'en-US',
      guild: { members: { fetch: async () => {}, cache: { has: (id) => id !== '1' } } }, editReply: async (x) => { out = x.embeds[0].data.description; } });
    assert(!out.includes('<@1>') && out.includes('🥇 <@2>') && /#13\*\*.* 13 /.test(out), out);
  });
  await t('time left: days, hours, minutes, seconds, in both languages', () => {
    assert.deepStrictEqual([3 * DAY + 5, 5 * 3600000, 60000, 9000].map((x) => timeLeft(x, 'en')), ['3 days', '5 hours', '1 minute', '9 seconds']);
    assert.deepStrictEqual([3 * DAY, 2 * 3600000, 12 * 60000].map((x) => timeLeft(x, 'ar')), ['3 أيام', 'ساعتين', '12 دقيقة']);
  });
  await t('stakes of games cut off by a restart come back once', async () => {
    const st = u('utils/economy/stakes.js'), session = u('utils/games/session.js'); await setBal('R', 1000); await setBal('R2', 1000);
    await st.takeStakes(['R'], 400, 'd:999999'); await st.takeStakes(['R2'], 300, 'g:999999'); assert.strictEqual(await bal('R'), 600);
    await session.init(); await session.init(); assert.deepStrictEqual([await bal('R'), await bal('R2')], [1000, 1000]);
  });
  await t('cleaning removes past weeks only and leaves balances alone', async () => {
    const now = Date.now(), old = time.weekStartKey(now - 14 * DAY), cur = time.weekStartKey(now);
    for (const w of [old, cur]) await dbx.run('INSERT OR REPLACE INTO trade_weekly (userId, week, sent) VALUES (?,?,1)', ['P', w]);
    const before = await dbx.all('SELECT userId, balance FROM users ORDER BY userId'); await u('utils/economy/engine/activity.js').pruneOld(now);
    assert.deepStrictEqual((await dbx.all("SELECT week FROM trade_weekly WHERE userId='P'")).map((r) => r.week), [cur]);
    assert.deepStrictEqual(await dbx.all('SELECT userId, balance FROM users ORDER BY userId'), before);
  });
  await t('weekly summary: Sunday from 10:00, once', async () => {
    const ws = u('utils/weeklySummary.js'), warnDb = u('utils/warn/database.js'), sent = []; u('utils/jail/database.js');
    const client = { channels: { fetch: async (id) => ({ id, guildId: 'G', send: async (x) => sent.push([id, x]) }) } };
    const sun = time.startOfDayTs(time.addDays(time.weekStartKey(Date.now()), 7)), H = 3600000; await new Promise((r) => setTimeout(r, 200));
    const cols = await new Promise((r) => warnDb.all('PRAGMA table_info(warnings)', (e, x) => r(x)));
    const row = { userId: '11111111', guildId: 'G', issuedBy: '22222222', issuedAt: sun - DAY, removed: 0 };
    const need = cols.filter((c) => !c.pk && (c.name in row || (c.notnull && c.dflt_value === null)));
    await new Promise((res, rej) => warnDb.run(`INSERT INTO warnings (${need.map((c) => c.name)}) VALUES (${need.map(() => '?')})`, need.map((c) => row[c.name] ?? 1), (e) => (e ? rej(e) : res())));
    assert.strictEqual(await ws.tick(client, sun - 3 * DAY), false); assert.strictEqual(await ws.tick(client, sun + 9 * H), false);
    assert.strictEqual(await ws.tick(client, sun + 10 * H), true); assert.strictEqual(await ws.tick(client, sun + 11 * H), false);
    assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0][0], '1449813798146932874'); assert(/Given: \*\*1\*\*/.test(sent[0][1].embeds[0].data.description), JSON.stringify(sent[0][1]));
  });
  await t('attachments next to a link are copied, or the original message stays', async () => {
    const { ownFiles } = u('utils/linkEmbedder.js')._test;
    assert.deepStrictEqual(await ownFiles({ attachments: new Map() }, 1e7, []), { files: [] });
    assert.strictEqual(await ownFiles({ attachments: new Map([['1', { size: 2e7, name: 'a.png', url: 'x' }]]) }, 1e7, []), null);
  });
  await t('X names: @name, name and links; anything else is refused', () => {
    const c = u('utils/twitterTracker.js').cleanUsername;
    assert.deepStrictEqual(['@abc', 'https://x.com/abc?s=1', 'a b', ''].map(c), ['abc', 'abc', null, null]);
  });
  await t('every slash command loads, has a unique name and is translated', () => {
    const names = new Set(), texts = u('utils/commandText.js'), root = path.join(__dirname, '..', 'commands');
    for (const dir of fs.readdirSync(root)) for (const f of fs.readdirSync(path.join(root, dir)).filter((x) => x.endsWith('.js'))) {
      const c = require(path.join(root, dir, f)); if (!c.data) continue;
      if (texts.apply) texts.apply(c.data); const j = c.data.toJSON(); assert(!names.has(j.name), 'twice: ' + j.name); names.add(j.name);
    }
    for (const gone of ['drop', 'work', 'jailp', 'debugroleexpiry']) assert(!names.has(gone), gone);
    for (const have of ['daily', 'quest', 'trade', 'jail', 'xaccounts']) assert(names.has(have), have);
  });
  await t('registering: the full list is sent, old server copies go, and a list changed by another copy is sent again', async () => {
    const { register } = u('utils/registerCommands.js'), jail = u('commands/admin/jail.js').data.toJSON(), old = { name: 'jail', options: [{ type: 3, name: 'duration' }] };
    const store = { '/applications/9/commands': [], '/applications/9/guilds/g/commands': [old] };
    const rest = { get: async (r) => store[r], put: async (r, { body }) => (store[r] = JSON.parse(JSON.stringify(body))) };
    const log = console.log, error = console.error; console.log = console.error = () => {};
    try {
      const { check } = await register({ user: { id: '9' }, guilds: { cache: new Map([['g', {}]]) } }, [jail], { rest });
      assert.deepStrictEqual(store['/applications/9/guilds/g/commands'], []); assert.strictEqual(await check(), false);
      store['/applications/9/commands'] = [old]; assert.strictEqual(await check(), true);
      assert(store['/applications/9/commands'][0].options.some((o) => o.name === 'identification')); assert.strictEqual(await check(), false);
    } finally { console.log = log; console.error = error; }
  });
  console.log(`\n${failed ? '❌' : '✅'}  ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
