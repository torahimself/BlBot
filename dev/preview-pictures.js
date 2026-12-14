// Runs commands against a pretend interaction and saves the picture each reply becomes (dev/out/pics/).
// Preview only: no Discord connection. Usage: node dev/preview-pictures.js [lang] [bg]
process.env.BL_ECONOMY_DB = ':memory:';
const fs = require('fs');
const path = require('path');
const { Collection, PermissionsBitField } = require('discord.js');
const lang = process.argv[2] || 'ar', bg = process.argv[3] || null;
const OUT = path.join(__dirname, 'out', 'pics'); fs.mkdirSync(OUT, { recursive: true });
const card = require('../utils/ui/embedCard.js');
const pr = require('../utils/ui/pictureReplies.js');

const me = { id: '111', username: 'r_user', globalName: 'R', displayAvatarURL: () => null, avatarURL: () => null, bot: false, toString: () => '<@111>' };
const other = { id: '222', username: 'friend', globalName: 'Friend', displayAvatarURL: () => null, avatarURL: () => null, bot: false, toString: () => '<@222>' };
const mem = (u) => ({ id: u.id, user: u, displayName: u.globalName, roles: { cache: new Collection(), highest: { position: 1 }, add: async () => {}, remove: async () => {} }, permissions: new PermissionsBitField(PermissionsBitField.All), displayAvatarURL: () => null, timeout: async () => {}, kick: async () => {}, ban: async () => {}, send: async () => {}, toString: () => `<@${u.id}>` });
const members = new Collection([[me.id, mem(me)], [other.id, mem(other)]]);
members.fetch = async (id) => (typeof id === 'string' ? members.get(id) : members);
const guild = { id: 'g1', name: 'BL', members: { cache: members, fetch: members.fetch, me: mem({ id: '999', globalName: 'BlBot' }) }, roles: { cache: new Collection(), everyone: { id: 'g1' }, create: async () => ({ id: 'r1', name: 'role', setPosition: async () => {} }) }, channels: { cache: new Collection() }, iconURL: () => null };

function fake(cmd, opts = {}) {
  const sent = [];
  const it = {
    commandName: cmd, user: me, member: mem(me), guild, guildId: 'g1', channelId: '1415933682748751923',
    channel: { id: '1415933682748751923', send: async (p) => { sent.push(p); return { edit: async () => {}, createMessageComponentCollector: () => ({ on() {} }) }; }, permissionsFor: () => ({ has: () => true }) },
    client: { users: { cache: new Collection([[me.id, me], [other.id, other]]), fetch: async (id) => (id === other.id ? other : me) }, channels: { cache: new Collection() }, user: { id: '999' } },
    memberPermissions: new PermissionsBitField(PermissionsBitField.All), locale: lang === 'ar' ? 'ar' : 'en-US',
    deferred: true, replied: false,
    options: {
      getUser: (n) => opts[n] === undefined ? null : opts[n], getMember: (n) => opts[n] ? mem(opts[n]) : null,
      getInteger: (n) => opts[n] ?? null, getNumber: (n) => opts[n] ?? null, getString: (n) => opts[n] ?? null,
      getBoolean: (n) => opts[n] ?? null, getChannel: () => null, getRole: () => null, getAttachment: () => null,
      getSubcommand: () => opts._sub || null, getSubcommandGroup: () => null,
    },
    isChatInputCommand: () => true, isAutocomplete: () => false, isButton: () => false, isStringSelectMenu: () => false,
    inGuild: () => true,
    editReply: async (p) => { sent.push(p); return { createMessageComponentCollector: () => ({ on() {} }), edit: async () => {}, id: 'm1' }; },
    reply: async (p) => { sent.push(p); return { createMessageComponentCollector: () => ({ on() {} }) }; },
    followUp: async (p) => { sent.push(p); return {}; }, deferReply: async () => {}, fetchReply: async () => ({ createMessageComponentCollector: () => ({ on() {} }) }),
    showModal: async () => {},
  };
  return { it, sent };
}

const RUNS = [
  ['help', {}], ['balance', {}], ['work', {}], ['event', {}], ['topcoins', {}], ['settings', {}], ['ping', {}],
  ['myrole', {}], ['dice', { amount: 100, number: 2 }], ['roulette', { amount: 100, color: 'red' }],
  ['gift', { user: other }], ['trade', { user: other, amount: 100 }], ['coinflip', { user: other }],
  ['givecoins', { user: other, amount: 500 }], ['removecoins', { user: other, amount: 100 }], ['warn', { user: other, reason: 'spam' }],
  ['userhistory', { user: other }], ['jailhistory', { user: other }], ['econdebug', { user: other }], ['statp', {}], ['statsm', {}],
  ['counter-status', {}], ['rotation-status', {}], ['debugroleexpiry', {}],
];

(async () => {
  await require('../utils/i18n.js').init().catch(() => {});
  try { await require('../utils/i18n.js').setLang?.('111', lang); } catch (_) {}
  const ch = require('../handlers/commandHandler.js');
  const cmds = new Map();
  for (const dir of fs.readdirSync(path.join(__dirname, '..', 'commands'))) for (const f of fs.readdirSync(path.join(__dirname, '..', 'commands', dir))) {
    try { const m = require(path.join(__dirname, '..', 'commands', dir, f)); if (m.data) cmds.set(m.data.name, m); } catch (e) { }
  }
  for (const [name, opts] of RUNS) {
    const cmd = cmds.get(name); if (!cmd) { console.log('-', name, 'not found'); continue; }
    const { it, sent } = fake(name, opts);
    try { await Promise.race([cmd.execute(it), new Promise(r => setTimeout(r, 4000))]); } catch (e) { console.log('!', name, e.message.slice(0, 80)); }
    let k = 0;
    for (let p of sent) {
      if (pr.textConvertible(p)) { const c = typeof p === 'string' ? p : p.content; p = { embeds: [{ description: c, color: /^\s*❌/u.test(c) ? 0xef4444 : /^\s*✅/u.test(c) ? 0x22c55e : 0x8b5cf6 }] }; }
      if (!p || typeof p !== 'object' || !pr.convertible(p)) { console.log('·', name, 'text/own picture:', typeof p === 'string' ? p.slice(0, 60) : (p && p.content || '').slice(0, 60)); continue; }
      for (const e of p.embeds) {
        const buf = await card.render(e, { lang, bg, resolve: { user: (id) => (id === '222' ? 'Friend' : 'R'), role: () => 'Staff', channel: () => 'general' } });
        const f = path.join(OUT, `${name}-${lang}${bg ? '-' + bg : ''}-${++k}.png`); fs.writeFileSync(f, buf); console.log('✓', f);
      }
    }
  }
  process.exit(0);
})();
