'use strict';
// Anti-nuke guard, offline with a fake server. node dev/test-antinuke.js
const assert = require('assert');
const path = require('path');
const { Collection, PermissionsBitField, AuditLogEvent: A, ChannelType } = require('discord.js');
const root = path.join(__dirname, '..');
const config = require(path.join(root, 'config.js'));
const guard = require(path.join(root, 'utils/antinuke'));
const snapshot = require(path.join(root, 'utils/antinuke/snapshot'));

const W = config.antiNuke.watchedUserIds[0];
const LORD = config.antiNuke.watchedRoleId;
const BOTROLE = config.antiNuke.botRoleId;
const OTHER_LORD = '900000000000000001';
const G = 'G1';
let passed = 0, failed = 0;
async function t(n, f) { try { guard._reset(); build(); await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.stack.split('\n').slice(0, 4).join('\n      ')); } }

let guild, calls, logs, nextId;
function perms(...p) { return new PermissionsBitField(p); }
function mkRole(id, name, pos, p = [], extra = {}) {
  const r = { id, name, rawPosition: pos, get position() { return this.rawPosition; }, managed: false, hoist: false, mentionable: false, color: 0, colors: { primaryColor: 0, secondaryColor: null, tertiaryColor: null }, icon: null, unicodeEmoji: null,
    permissions: perms(...p), guild: null, ...extra };
  r.comparePositionTo = o => r.rawPosition - o.rawPosition;
  r.edit = async o => { calls.push(['roleEdit', id, o]); Object.assign(r, o); return r; };
  r.delete = async () => { calls.push(['roleDelete', id]); guild.roles.cache.delete(id); };
  r.setPosition = async p2 => { calls.push(['rolePos', id, p2]); r.rawPosition = p2; };
  return r;
}
function mkMember(id, roleIds) {
  const m = { id, _roles: [...roleIds] };
  m.roles = {
    get cache() { return new Collection(m._roles.map(r => [r, guild.roles.cache.get(r)]).filter(([, r]) => r)); },
    get highest() { return [...this.cache.values()].sort((a, b) => b.rawPosition - a.rawPosition)[0] || guild.roles.cache.get(G); },
    remove: async (ids, reason) => { calls.push(['memberRolesRemove', id, ids, reason]); m._roles = m._roles.filter(r => !ids.includes(r)); },
  };
  return m;
}
function mkChannel(id, name, type = 0, parentId = null, ows = []) {
  return { id, name, type, parentId, rawPosition: 3, topic: 'hi', nsfw: false, rateLimitPerUser: 5, guild,
    permissionOverwrites: { cache: new Collection(ows.map(o => [o.id, { id: o.id, type: o.type, allow: perms(...o.allow), deny: perms(...o.deny) }])) },
    setPosition: async p => calls.push(['chanPos', id, p]),
    setParent: async (p, o) => { calls.push(['chanParent', id, p, o]); },
    delete: async () => { calls.push(['chanDelete', id]); guild.channels.cache.delete(id); },
    createWebhook: async o => { calls.push(['webhookCreate', id, o]); return { name: o.name }; } };
}
function build() {
  calls = []; logs = []; nextId = 5000;
  const client = { user: { id: 'BOT', tag: 'Bot#0' }, rest: {
      put: async (r, o) => calls.push(['restPut', r, o.body]), patch: async (r, o) => calls.push(['restPatch', r, o.body]), delete: async r => calls.push(['restDelete', r]) },
    channels: { cache: new Collection(), fetch: async () => null } };
  client.channels.cache.set(config.antiNuke.logChannelId, { send: async p => logs.push(p.embeds[0].data) });
  guild = { id: G, ownerId: 'OWNER', client, roles: { cache: new Collection() }, channels: { cache: new Collection() }, members: { cache: new Collection() }, bans: {} };
  const roles = [mkRole(G, '@everyone', 0), mkRole('LVL', 'Level 10', 1), mkRole('MOD', 'ᴍᴏᴅᴇʀᴀᴛᴏʀ 🛡️', 5, ['BanMembers']),
    mkRole('ADM2', 'Admins', 8, ['Administrator']), mkRole(LORD, 'Lord', 10, ['Administrator']), mkRole(BOTROLE, 'BL Bot', 20, ['Administrator'])];
  for (const r of roles) { r.guild = guild; guild.roles.cache.set(r.id, r); }
  guild.roles.create = async o => { const r = mkRole(String(nextId++), o.name, 2, [], {}); r.permissions = new PermissionsBitField(o.permissions); r.guild = guild; guild.roles.cache.set(r.id, r); calls.push(['roleCreate', o]); return r; };
  for (const m of [mkMember(W, [LORD, 'ADM2', 'LVL']), mkMember(OTHER_LORD, [LORD]), mkMember('U1', ['LVL']), mkMember('U2', ['LVL']), mkMember('STAFF', ['MOD']), mkMember('BOT', [BOTROLE])]) guild.members.cache.set(m.id, m);
  guild.members.fetch = async id => guild.members.cache.get(id);
  guild.members.addRole = async o => { calls.push(['addRole', o.user, o.role]); };
  guild.members.removeRole = async o => { calls.push(['removeRole', o.user, o.role]); };
  guild.members.kick = async id => calls.push(['kick', id]);
  guild.members.edit = async (id, o) => calls.push(['memberEdit', id, o]);
  guild.bans.remove = async id => calls.push(['unban', id]);
  guild.edit = async o => calls.push(['guildEdit', o]);
  const cat = mkChannel('CAT', 'Info', ChannelType.GuildCategory);
  const gen = mkChannel('GEN', 'general', 0, 'CAT', [{ id: 'LVL', type: 0, allow: ['ViewChannel'], deny: ['SendMessages'] }, { id: G, type: 0, allow: [], deny: ['ViewChannel'] }]);
  for (const c of [cat, gen]) guild.channels.cache.set(c.id, c);
  guild.channels.create = async o => { const c = mkChannel(String(nextId++), o.name, o.type, o.parent); guild.channels.cache.set(c.id, c); calls.push(['chanCreate', o]); return c; };
  snapshot.refresh(guild);
}
const entry = (action, targetId, changes = [], executorId = W, extra = null) => ({ action, targetId, changes, executorId, extra });
const lastLog = () => logs[logs.length - 1];
const field = (log, name) => log.fields.find(f => f.name === name)?.value || '';
const has = (name, pred = () => true) => calls.some(c => c[0] === name && pred(c));
const lordRemoved = () => has('memberRolesRemove', c => c[1] === W && c[2].includes(LORD));

(async () => {
  await t('other Lord members and other users are never touched', async () => {
    await guard.onAuditEntry(entry(A.ChannelDelete, 'GEN', [], OTHER_LORD), guild);
    await guard.onAuditEntry(entry(A.GuildUpdate, null, [{ key: 'name', old: 'A', new: 'B' }], 'U1'), guild);
    assert.strictEqual(calls.length, 0); assert.strictEqual(logs.length, 0);
  });

  await t('channel delete: Lord (+ other admin role) removed, channel recreated with overwrites, category and position', async () => {
    const ch = guild.channels.cache.get('GEN');
    guild.channels.cache.delete('GEN'); snapshot.onChannelDelete(ch);
    await guard.onAuditEntry(entry(A.ChannelDelete, 'GEN', [{ key: 'name', old: 'general' }]), guild);
    const rm = calls.find(c => c[0] === 'memberRolesRemove');
    assert.deepStrictEqual(rm[2].sort(), ['ADM2', LORD].sort());
    const cr = calls.find(c => c[0] === 'chanCreate')[1];
    assert.strictEqual(cr.name, 'general'); assert.strictEqual(cr.parent, 'CAT'); assert.strictEqual(cr.topic, 'hi'); assert.strictEqual(cr.rateLimitPerUser, 5);
    assert.strictEqual(cr.permissionOverwrites.length, 2);
    assert(has('chanPos', c => c[2] === 3));
    const log = lastLog();
    assert(log.title.includes('rule fired')); assert(field(log, 'Done by').includes(W)); assert(field(log, 'Action taken').includes('Recreated'));
  });

  await t('deleted category comes back and its channels move back in', async () => {
    const cat = guild.channels.cache.get('CAT');
    guild.channels.cache.delete('CAT'); snapshot.onChannelDelete(cat);
    guild.channels.cache.get('GEN').parentId = null; snapshot.onChannelUpsert(guild.channels.cache.get('GEN'));
    await guard.onAuditEntry(entry(A.ChannelDelete, 'CAT', [{ key: 'name', old: 'Info' }]), guild);
    assert(has('chanParent', c => c[1] === 'GEN' && c[3].lockPermissions === false));
  });

  await t('role deletes: 1st and 2nd recreated without punishment, 3rd in 3 min fires', async () => {
    for (const [i, id] of ['LVL', 'MOD', 'ADM2'].entries()) {
      const role = guild.roles.cache.get(id);
      guild.roles.cache.delete(id); snapshot.onRoleDelete(role);
      await guard.onAuditEntry(entry(A.RoleDelete, id, [{ key: 'name', old: role.name }]), guild);
      if (i < 2) assert(!lordRemoved(), 'punished too early');
    }
    assert(lordRemoved());
    const creates = calls.filter(c => c[0] === 'roleCreate');
    assert.strictEqual(creates.length, 3);
    assert(creates[1][1].permissions === PermissionsBitField.Flags.BanMembers);
    // Level 10 given back to U1, U2 and W; its channel overwrite on #general restored
    assert.strictEqual(calls.filter(c => c[0] === 'addRole' && ['U1', 'U2', W].includes(c[1])).length >= 3, true);
    assert(has('restPut', c => c[1].startsWith('/channels/GEN/permissions/')));
    assert(field(lastLog(), 'Count').includes('3 in 3 min'));
  });

  await t("deleting the bot's role fires at once", async () => {
    const role = guild.roles.cache.get(BOTROLE);
    guild.roles.cache.delete(BOTROLE); snapshot.onRoleDelete(role);
    await guard.onAuditEntry(entry(A.RoleDelete, BOTROLE, [{ key: 'name', old: 'BL Bot' }]), guild);
    assert(lordRemoved()); assert(lastLog().title.includes("bot's role"));
  });

  await t('6 creations in 2 min fire and all six are deleted', async () => {
    for (let i = 0; i < 6; i++) {
      const c = mkChannel(`NEW${i}`, `spam${i}`); guild.channels.cache.set(c.id, c);
      await guard.onAuditEntry(entry(A.ChannelCreate, c.id, [{ key: 'name', new: c.name }]), guild);
      if (i < 5) assert(!lordRemoved());
    }
    assert(lordRemoved());
    assert.strictEqual(calls.filter(c => c[0] === 'chanDelete').length, 6);
  });

  await t('server name, icon and vanity are reverted', async () => {
    await guard.onAuditEntry(entry(A.GuildUpdate, G, [{ key: 'name', old: 'Old', new: 'New' }, { key: 'icon_hash', old: 'abc', new: 'def' }, { key: 'vanity_url_code', old: 'blserver', new: 'x' }]), guild);
    assert(lordRemoved());
    const e = calls.find(c => c[0] === 'guildEdit')[1];
    assert.strictEqual(e.name, 'Old'); assert(e.icon.includes('/icons/G1/abc.png'));
    assert(has('restPatch', c => c[1] === '/guilds/G1/vanity-url' && c[2].code === 'blserver'));
  });

  await t('role edit giving Administrator is reverted and fires', async () => {
    await guard.onAuditEntry(entry(A.RoleUpdate, 'LVL', [{ key: 'permissions', old: '0', new: String(PermissionsBitField.Flags.Administrator) }, { key: 'name', old: 'Level 10', new: 'x' }]), guild);
    assert(lordRemoved());
    const e = calls.find(c => c[0] === 'roleEdit')[2];
    assert.strictEqual(e.permissions, 0n); assert.strictEqual(e.name, 'Level 10');
    assert(lastLog().title.includes('dangerous'));
  });

  await t('giving a normal role to someone is reverted and fires; staff role named in rule', async () => {
    await guard.onAuditEntry(entry(A.MemberRoleUpdate, 'U1', [{ key: '$add', new: [{ id: 'MOD', name: 'ᴍᴏᴅᴇʀᴀᴛᴏʀ 🛡️' }] }, { key: '$remove', new: [{ id: 'LVL', name: 'Level 10' }] }]), guild);
    assert(lordRemoved());
    assert(has('removeRole', c => c[1] === 'U1' && c[2] === 'MOD')); assert(has('addRole', c => c[1] === 'U1' && c[2] === 'LVL'));
    assert(lastLog().title.includes('staff role'));
  });

  await t('removing Lord from themselves is not given back', async () => {
    await guard.onAuditEntry(entry(A.MemberRoleUpdate, W, [{ key: '$remove', new: [{ id: LORD, name: 'Lord' }] }]), guild);
    assert(!has('addRole', c => c[1] === W && c[2] === LORD));
  });

  await t('bot add → kicked; webhook create → deleted; webhook delete → recreated', async () => {
    await guard.onAuditEntry(entry(A.BotAdd, 'EVILBOT'), guild);
    await guard.onAuditEntry(entry(A.WebhookCreate, 'WH1', [{ key: 'name', new: 'x' }]), guild);
    await guard.onAuditEntry(entry(A.WebhookDelete, 'WH2', [{ key: 'name', old: 'Logs' }, { key: 'channel_id', old: 'GEN' }]), guild);
    assert(has('kick', c => c[1] === 'EVILBOT')); assert(has('restDelete', c => c[1] === '/webhooks/WH1')); assert(has('webhookCreate', c => c[1] === 'GEN'));
  });

  await t('2 bans allowed and logged, 3rd fires and all 3 are unbanned', async () => {
    for (const id of ['X1', 'X2']) await guard.onAuditEntry(entry(A.MemberBanAdd, id), guild);
    assert(!lordRemoved()); assert.strictEqual(logs.length, 2); assert(field(lastLog(), 'Count').includes('2 in 5 min'));
    await guard.onAuditEntry(entry(A.MemberBanAdd, 'X3'), guild);
    assert(lordRemoved()); assert.strictEqual(calls.filter(c => c[0] === 'unban').length, 3);
  });

  await t('banning a staff member or the owner fires at once', async () => {
    await guard.onAuditEntry(entry(A.MemberBanAdd, 'STAFF'), guild);
    assert(lordRemoved()); assert(has('unban', c => c[1] === 'STAFF')); assert(lastLog().title.includes('staff member'));
  });

  await t('5 timeouts allowed, 6th fires and removes all six timeouts; kicks fire on the 3rd', async () => {
    for (let i = 0; i < 6; i++) await guard.onAuditEntry(entry(A.MemberUpdate, `T${i}`, [{ key: 'communication_disabled_until', old: null, new: '2030-01-01' }]), guild);
    assert(lordRemoved()); assert.strictEqual(calls.filter(c => c[0] === 'memberEdit').length, 6);
    guard._reset(); build();
    for (let i = 0; i < 3; i++) await guard.onAuditEntry(entry(A.MemberKick, `K${i}`), guild);
    assert(lordRemoved());
  });

  await t('@everyone: 3 allowed, 4th fires and the message is deleted', async () => {
    let deleted = 0;
    const msg = id => ({ id, guild, author: { id: W }, mentions: { everyone: true }, channel: { id: 'GEN' }, delete: async () => { deleted++; } });
    for (let i = 0; i < 3; i++) await guard.onMessage(msg(`M${i}`));
    assert(!lordRemoved());
    await guard.onMessage(msg('M3'));
    assert(lordRemoved()); assert.strictEqual(deleted, 1);
    await guard.onMessage({ ...msg('M9'), author: { id: OTHER_LORD } });
  });

  await t('staff names match through fancy fonts and emojis', async () => {
    assert(guard.isStaffRole({ id: '1', name: '・ꜱᴛᴏʀᴇ ᴍᴀɴᴀɢᴇʀ 💎' }));
    assert(guard.isStaffRole({ id: '2', name: 'لجنة توثيق ✦' }));
    assert(guard.isStaffRole({ id: '3', name: '𝐇𝐞𝐥𝐩𝐞𝐫' }));
    assert(!guard.isStaffRole({ id: '4', name: 'Level 10' }));
    assert(!guard.isStaffRole({ id: '5', name: 'Badminton' }));
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
