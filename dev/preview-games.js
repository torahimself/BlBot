// Renders the «.» games' messages as pictures into dev/out/games/ (preview only, no Discord).
process.env.BL_ECONOMY_DB = ':memory:';
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, 'out', 'games'); fs.mkdirSync(OUT, { recursive: true });
const pr = require('../utils/ui/pictureReplies.js');
const games = require('../utils/games/index.js');
const session = require('../utils/games/session.js');
const cfg = require('../utils/games/config.js'); cfg.channels = [];
const src = { user: null, guild: null, client: { users: { cache: new Map() }, channels: { cache: new Map() } } };
const save = async (name, payload, ctx = src) => {
  const out = await pr.convert(ctx, payload, false);
  if (!out.files) { console.log('· text:', name); return; }
  const f = path.join(OUT, name + '.webp'); fs.writeFileSync(f, out.files[0].attachment); console.log('✓', f);
};
(async () => {
  await require('../utils/economy/database.js').ready;
  await save('games-list-ar', { embeds: [games.helpEmbed('ar')] });
  await save('games-list-en', { embeds: [games.helpEmbed('en')] });
  const sent = [];
  const ch = { id: 'c', send: async (p) => { sent.push(p); return { id: 'm', edit: async (x) => { sent.push(x); }, react: async () => {} }; }, isTextBased: () => true };
  const GAMES = ['math', 'flag', 'chain', 'typing'];
  for (const g of GAMES) {
    const msg = { author: { id: 'u' + g, bot: false, username: 'R' }, guild: { id: 'g' }, channel: ch, member: { displayName: 'R' }, content: '.' + g, reply: async (p) => sent.push(p), react: async () => {} };
    sent.length = 0;
    await games.handleMessage(msg);
    let k = 0; for (const p of sent) await save(`${g}-${++k}`, p);
  }
  process.exit(0);
})();
