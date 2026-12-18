'use strict';
// Jailed members who rejoin and post get re-jailed and their messages deleted. node dev/test-jail-rejoin.js
process.env.BL_JAIL_DB = ':memory:';
const assert = require('assert');
const path = require('path');
const root = path.join(__dirname, '..');
const config = require(path.join(root, 'config.js'));
const db = require(path.join(root, 'utils/jail/database.js'));
const jm = require(path.join(root, 'utils/jail/jailManager.js'));

const JAIL = config.jail.jailRoleId;
const GUILD = 'G1';
let passed = 0, failed = 0;
async function t(n, f) { try { await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.stack.split('\n').slice(0, 3).join('\n      ')); } }
const run = (q, p = []) => new Promise((res, rej) => db.run(q, p, e => e ? rej(e) : res()));

const deleted = [];
const logs = [];
function mkChannel(id, history = []) {
  return { id, isTextBased: () => true, permissionsFor: () => ({ has: () => true }),
    messages: {
      delete: async (mid) => { deleted.push(mid); },
      fetch: async () => new Map(history.map(m => [m.id, { ...m, delete: async () => { deleted.push(m.id); } }])),
    } };
}
const chA = mkChannel('CA'), chB = mkChannel('CB');
const channels = new Map([['CA', chA], ['CB', chB], [config.jail.logChannelId, { send: async (p) => { logs.push(p); } }]]);
const client = { readyTimestamp: Date.now() - 60 * 60 * 1000, user: { id: 'BOT', tag: 'bot' }, channels: { cache: channels }, guilds: { cache: new Map() } };

function rolesCache(ids) { const m = new Map(ids.map(id => [id, { id, managed: false }])); m.has = Map.prototype.has.bind(m); m.some = (f) => [...m.values()].some(f); m.filter = (f) => { const a = [...m.values()].filter(f); return { map: (g) => a.map(g) }; }; return m; }
function mkMember(id, roles, joinedTimestamp) {
  const guild = { id: GUILD, members: { me: null }, channels: { cache: new Map([['CA', chA], ['CB', chB]]) } };
  guild.channels.cache.filter = (f) => new Map([...guild.channels.cache].filter(([, c]) => f(c)));
  const mem = { id, guild, joinedTimestamp, roles: { cache: rolesCache(roles), set: async (ids) => { mem.roles.cache = rolesCache(ids); mem.setCalls++; } }, setCalls: 0 };
  return mem;
}
let n = 0;
const mkMsg = (member, channelId) => { const id = 'M' + (++n); return { id, delete: async () => { deleted.push(id); }, channelId, createdTimestamp: Date.now(), guild: member.guild, author: { id: member.id, bot: false }, member, client }; };

(async () => {
  await new Promise(r => db.serialize(r));
  const jailedAt = Date.now() - 10 * 60 * 1000;
  await run('INSERT INTO jailed_users (userId, guildId, jailedBy, reason, jailedAt, releaseAt, previousRoles, jailRoleId) VALUES (?,?,?,?,?,?,?,?)', ['U1', GUILD, 'S', 'spam', jailedAt, null, '[]', JAIL]);
  await run('INSERT INTO jailed_users (userId, guildId, jailedBy, reason, jailedAt, releaseAt, previousRoles, jailRoleId) VALUES (?,?,?,?,?,?,?,?)', ['U2', GUILD, 'S', 'spam', jailedAt, null, '[]', JAIL]);
  await jm.loadJailedIds();

  await t('rejoined jailed member posts without the jail role: re-jailed at once, message deleted', async () => {
    const m = mkMember('U1', ['MEMBER_ROLE'], Date.now() - 30 * 1000);
    const msg = mkMsg(m, 'CA');
    const handled = await jm.onMessage(msg);
    assert.strictEqual(handled, true);
    assert(m.roles.cache.has(JAIL) && !m.roles.cache.has('MEMBER_ROLE'));
    assert.deepStrictEqual(deleted, [msg.id]);
    assert(logs.some(l => l.embeds[0].data.title.includes('Re-Jailed')));
  });

  await t('two quick messages in two channels: both deleted', async () => {
    deleted.length = 0;
    const m = mkMember('U2', ['OTHER'], Date.now() - 30 * 1000);
    const a = mkMsg(m, 'CA'), b = mkMsg(m, 'CB');
    // first message triggers an instant re-jail; make the second arrive while it runs
    await Promise.all([jm.onMessage(a), jm.onMessage(b)]);
    assert(deleted.includes(a.id) && deleted.includes(b.id), JSON.stringify(deleted));
    assert(m.roles.cache.has(JAIL));
  });

  await t('message from inside jail (jail role on) is left alone', async () => {
    deleted.length = 0;
    const m = mkMember('U1', [JAIL], Date.now() - 30 * 1000);
    assert.strictEqual(await jm.onMessage(mkMsg(m, 'CA')), false);
    assert.strictEqual(deleted.length, 0);
  });

  await t('jailed member who never left (role restored by hand) keeps old messages', async () => {
    deleted.length = 0;
    const m = mkMember('U1', ['MEMBER_ROLE'], jailedAt - 100000);   // joined before the jail
    await jm.onMessage(mkMsg(m, 'CA'));
    assert(m.roles.cache.has(JAIL));
    assert.strictEqual(deleted.length, 0);
  });

  await t('not jailed: nothing happens', async () => {
    deleted.length = 0;
    const m = mkMember('FREE', ['MEMBER_ROLE'], Date.now());
    assert.strictEqual(await jm.onMessage(mkMsg(m, 'CA')), false);
    assert.strictEqual(m.setCalls, 0);
  });

  await t('rejoined while the bot was offline: channel history searched and their posts deleted', async () => {
    deleted.length = 0;
    const joined = client.readyTimestamp - 5 * 60 * 1000;
    const hist = [
      { id: 'H1', author: { id: 'U1' }, createdTimestamp: joined + 1000 },
      { id: 'H2', author: { id: 'U1' }, createdTimestamp: joined - 5000 },     // before they rejoined: kept
      { id: 'H3', author: { id: 'OTHER' }, createdTimestamp: joined + 2000 },
    ];
    chA.messages.fetch = async () => new Map(hist.map(m => [m.id, { ...m, delete: async () => { deleted.push(m.id); } }]));
    // jailedAt is 10 min ago, joined 65 min ago → that is NOT a rejoin; move the jail earlier for this case
    await run('UPDATE jailed_users SET jailedAt = ? WHERE userId = ?', [joined - 60000, 'U1']);
    const m = mkMember('U1', ['MEMBER_ROLE'], joined);
    await jm.handleRejoin(client, m);
    assert.deepStrictEqual(deleted.sort(), ['H1']);
  });

  await t('unjail clears tracking: a later message is ignored', async () => {
    deleted.length = 0;
    await jm.unjailUser(client, { id: GUILD, members: { cache: new Map(), fetch: async () => null }, roles: { cache: new Map() } }, 'U1', { id: 'S', tag: 's' }, 'done', null);
    const m = mkMember('U1', ['MEMBER_ROLE'], Date.now());
    assert.strictEqual(await jm.onMessage(mkMsg(m, 'CA')), false);
    assert.strictEqual(m.setCalls, 0);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
