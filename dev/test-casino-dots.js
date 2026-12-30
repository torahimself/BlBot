'use strict';
// The casino games as «.» commands: words in both languages, options, bets, no slash commands left.
//   node dev/test-casino-dots.js
process.env.BL_ECONOMY_DB = ':memory:';
process.env.BL_ROULETTE_SPIN_MS = '0';
const assert = require('assert');
const path = require('path');
const root = path.join(__dirname, '..');
const db = require(path.join(root, 'utils/economy/database.js'));
const dbx = require(path.join(root, 'utils/economy/engine/dbx.js'));
require(path.join(root, 'utils/economy/engine/quests.js')).onGame = async () => {};   // the daily quest's coins are not part of this test
const { getBalance } = require(path.join(root, 'utils/economy/shopManager.js'));
const games = require(path.join(root, 'utils/games/index.js'));
const cfg = require(path.join(root, 'utils/games/config.js'));
const gm = require(path.join(root, 'utils/economy/gameManager.js'));
const dm = require(path.join(root, 'utils/economy/duelManager.js'));
const commandHandler = require(path.join(root, 'handlers/commandHandler.js'));
const CH = require(path.join(root, 'utils/gameChannels.js')).IDS[2];

const USERS = new Map(['100', '200'].map(id => [id, { id, bot: false, username: 'u' + id }]));
let n = 0;
function world(channelId = CH) {
  const msgs = new Map(), out = [];
  const mk = (p) => { const m = { id: 'm' + (++n), ...(typeof p === 'string' ? { content: p } : p), edit: async (x) => Object.assign(m, typeof x === 'string' ? { content: x } : x), delete: async () => {} }; msgs.set(m.id, m); out.push(m); return m; };
  const channel = { id: channelId, messages: { fetch: async (id) => msgs.get(id) || null }, send: async (p) => mk(p) };
  const client = { channels: { cache: new Map([[channelId, channel]]) }, guilds: { cache: new Map() }, users: { fetch: async (id) => { if (!USERS.has(id)) throw new Error('unknown'); return USERS.get(id); } } };
  channel.client = client;
  const say = async (uid, content, extra = {}) => {
    const ids = [...content.matchAll(/<@!?(\d+)>/g)].map(m => m[1]);
    await games.handleMessage({ author: USERS.get(uid), member: null, guild: { id: 'g' }, channel, client, content, mentions: { users: new Map(ids.filter(i => USERS.has(i)).map(i => [i, USERS.get(i)])), repliedUser: null }, reply: async (p) => mk(p), react: async () => {}, ...extra });
    return out[out.length - 1];
  };
  return { say, out, channel, client };
}
const setBal = (id, v) => dbx.run('INSERT INTO users (userId, balance) VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET balance = ?', [id, v, v]);
async function rnd(v, fn) { const r = Math.random; Math.random = () => v; try { return await fn(); } finally { Math.random = r; } }
const clear = () => { for (const id of [...gm.games.keys()]) gm.deleteGame(id); for (const id of [...dm.duels.keys()]) dm.deleteDuel(id); };

let passed = 0, failed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('  ✓', name); } catch (e) { failed++; console.log('  ✗', name, '\n     ', e.stack.split('\n').slice(0, 3).join('\n      ')); } finally { clear(); } }

(async () => {
  await db.ready;
  await t('no game is a slash command any more; the other commands stay', () => {
    const log = console.log; console.log = () => {};
    try { commandHandler.loadCommands(); } finally { console.log = log; }
    const names = commandHandler.getCommands().map(c => c.name);
    for (const g of ['dice', 'roulette', 'coinflip', 'blackjack', 'numberduel', 'lastmanstanding', 'russianroulette', 'hotpotato']) assert(!names.includes(g), g);
    for (const c of ['help', 'profile', 'daily', 'buy', 'trade', 'gift', 'inventory', 'settings']) assert(names.includes(c), c);
  });
  await t('every word starts its own game, and no word belongs to two games', () => {
    const seen = new Map();
    const all = [...Object.entries(cfg.trigger.words), ...Object.entries(cfg.trigger.casino)];
    for (const [type, words] of all) for (const w of words) {
      const r = games.parseTrigger('.' + w.replace(/_/g, ' '));
      assert(r && r.type === type, `.${w} → ${r && r.type} (wanted ${type})`);
      assert(!seen.has(w), `${w}: ${seen.get(w)} and ${type}`); seen.set(w, type);
      assert(!games.isHelpCommand('.' + w) && !games.isStopCommand('.' + w), w);
    }
  });
  await t('.روليت stays the wheel; with a colour it is red or black; روسية is Russian roulette', () => {
    const ty = (s) => games.parseTrigger(s).type;
    for (const s of ['.روليت', '.روليت 500', '.roulette', '.roulette 500', '.عجلة', '.روليت الطرد']) assert.strictEqual(ty(s), 'roulette', s);
    for (const s of ['.روليت احمر', '.روليت أحمر 500', '.روليت 500 أسود', '.roulette red', '.Roulette BLACK 500', '.احمر 500', '.red']) assert.strictEqual(ty(s), 'redblack', s);
    for (const s of ['.روليت روسية', '.الروليت الروسية 500', '.russian roulette']) assert.strictEqual(ty(s), 'russianroulette', s);
  });
  await t('dice: Arabic and English, free and with a bet', async () => {
    const w = world(); await setBal('100', 1000);
    let m = await rnd(0.3, () => w.say('100', '.نرد 2'));                     // rolls 2
    assert(/فزت/.test(m.content), m.content); assert.strictEqual(await getBalance('100'), 1000);
    m = await rnd(0.3, () => w.say('100', '.نرد ٢ ١٠٠'));
    assert(/ربحت \*\*300\*\*/.test(m.content), m.content); assert.strictEqual(await getBalance('100'), 1300);
    m = await rnd(0.9, () => w.say('100', '.dice 2 100'));
    assert(/you lost \*\*100\*\*/.test(m.content), 'English word → English answer: ' + m.content); assert.strictEqual(await getBalance('100'), 1200);
    assert(!m.files && !m.embeds, 'plain chat text');
  });
  await t('a missing or wrong option shows how to write it and never takes coins', async () => {
    const w = world(); await setBal('100', 1000);
    for (const s of ['.نرد', '.نرد 500', '.نرد 9', '.عملة', '.عملة 500', '.blackjack', '.ارقام', '.عملة <@999>']) {
      const k = w.out.length, m = await w.say('100', s);
      assert.strictEqual(w.out.length, k + 1, s); assert(/`\./.test(m.content), `${s} → ${m.content}`);
    }
    assert.strictEqual(await getBalance('100'), 1000); assert.strictEqual(dm.duels.size, 0);
  });
  await t('red or black: the bet is paid, more than the balance is refused', async () => {
    const w = world(); await setBal('100', 1000);
    let m = await rnd(0.1, () => w.say('100', '.روليت احمر 500'));
    const txt = (x) => x.content || x.embeds[0].data.description;
    assert(/ربحت \*\*500\*\*/.test(txt(m)), txt(m)); assert.strictEqual(await getBalance('100'), 1500);
    m = await rnd(0.9, () => w.say('100', '.black 500'));
    assert(/you lost \*\*500\*\*/.test(txt(m)), txt(m)); assert.strictEqual(await getBalance('100'), 1000);
    m = await w.say('100', '.احمر 5000'); assert(/لديك 1000 عملة فقط/.test(m.content), m.content);
    assert.strictEqual(await getBalance('100'), 1000);
  });
  await t('duels: the mentioned member is challenged with the bet; a reply works too', async () => {
    for (const [word, type] of [['عملة', 'coinflip'], ['بلاك جاك', 'blackjack'], ['ارقام', 'numberduel'], ['coinflip', 'coinflip']]) {
      const w = world(); await setBal('100', 1000); await setBal('200', 1000);
      const m = await w.say('100', `.${word} <@200> 300`);
      const d = [...dm.duels.values()][0];
      assert(d && d.type === type && d.targetId === '200' && d.amount === 300, word);
      assert.strictEqual(d.messageId, m.id); assert.strictEqual(d.channelId, CH);
      assert(m.components.length === 1 && m.allowedMentions.users.includes('200') && m.allowedMentions.repliedUser === false, 'only the challenged member is pinged');
      clear();
    }
    const w = world(); const m = await w.say('100', '.عملة', { mentions: { users: new Map(), repliedUser: USERS.get('200') } });
    assert([...dm.duels.values()][0].targetId === '200' && m.components.length);
  });
  await t('group games open a lobby with the bet, and .توقف refunds it', async () => {
    for (const [word, type] of [['الناجين', 'lms'], ['آخر الناجين', 'lms'], ['روسية', 'rr']]) {
      const w = world(); await setBal('100', 1000);
      const m = await w.say('100', `.${word} 400`);
      const g = [...gm.games.values()][0];
      assert(g && g.type === type && g.betAmount === 400 && g.messageId === m.id, word);
      assert.strictEqual(await getBalance('100'), 600);
      await w.say('100', '.توقف');
      assert.strictEqual(await getBalance('100'), 1000); assert.strictEqual(gm.games.size, 0);
    }
  });
  await t('hot potato is gone: its words start nothing', () => {
    for (const s of ['.بطاطا', '.بطاطا ساخنة 500', '.potato', '.hot potato 500']) assert(!games.parseTrigger(s), s);
  });
  await t('outside the game channels the game does not run', async () => {
    const w = world('some-chat'); await setBal('100', 1000);
    const m = await w.say('100', '.نرد 2 100');
    assert(/الألعاب فقط في/.test(m.content)); assert.strictEqual(await getBalance('100'), 1000);
  });
  await t('.العاب lists every game, as a picture, within Discord\'s limit', async () => {
    const w = world(); const m = await w.say('100', '.العاب');
    assert.strictEqual(m.pictures, true, 'asks for the picture format');
    for (const lang of ['ar', 'en']) {
      const d = games.helpEmbed(lang).data.description;
      assert(d.length < 4096, `${lang}: ${d.length}`);
      const cmds = [...d.matchAll(/`(\.[^`]+)`/g)].map(x => x[1]);
      const types = new Set(cmds.map(c => games.parseTrigger(c)).filter(Boolean).map(r => r.type));
      for (const type of [...Object.keys(cfg.trigger.words), ...Object.keys(cfg.trigger.casino)]) assert(types.has(type), `${lang}: ${type} is not listed`);
    }
  });
  console.log(`\n${failed ? '❌' : '✅'}  ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
