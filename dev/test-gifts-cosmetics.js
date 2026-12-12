'use strict';
process.env.BL_DEFAULT_LANG = process.env.BL_DEFAULT_LANG || 'en';   // these checks read the English texts
// Tests for: role colour styles (/rolecolor, /editrole), gifting (/gift) and the permanent cosmetics (/buy → Cosmetics,
// avatar frames). Uses an in-memory database — the real economy.db is never touched.
//   node dev/test-gifts-cosmetics.js
process.env.BL_ECONOMY_DB = ':memory:';
const assert = require('assert');
const db = require('../utils/economy/database.js');
const dbx = require('../utils/economy/engine/dbx');
const sm = require('../utils/economy/shopManager');
const gifting = require('../utils/economy/gifting');
const boosts = require('../utils/economy/engine/boosts');
const prefs = require('../utils/ui/prefs');
const themes = require('../utils/ui/themes');
const backgrounds = require('../utils/ui/backgrounds');
const cosmetics = require('../utils/ui/cosmetics');
const customize = require('../utils/ui/customize');
const buyMenu = require('../utils/economy/buyMenu');
const profileCard = require('../utils/ui/profileCard');
const R = require('../utils/ui/render');

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); } catch (err) { fail++; console.log('  ✗ ' + name + '\n      ' + (err && err.stack || err).toString().split('\n').slice(0, 3).join('\n      ')); }
}

// A fake discord.js Role that records setColors calls.
function fakeRole(id, colors) {
  const role = { id, name: 'R', colors: { primaryColor: 0x112233, secondaryColor: null, tertiaryColor: null, ...colors }, calls: [] };
  role.setColors = async (c) => { role.calls.push(c); role.colors = { primaryColor: c.primaryColor, secondaryColor: c.secondaryColor ?? null, tertiaryColor: c.tertiaryColor ?? null }; return role; };
  role.setName = async (n) => { role.name = n; };
  role.setIcon = async () => {};
  return role;
}
function fakeGuild(role, enhanced = true) {
  const cache = new Map([[role.id, role]]);
  return { features: enhanced ? ['ENHANCED_ROLE_COLORS'] : [], roles: { cache, fetch: async (id) => cache.get(id) || null } };
}

(async () => {
  await db.ready;

  console.log('Role colour styles');
  await dbx.run("INSERT INTO purchased_roles (roleId, ownerId, purchaseDate, expirationDate) VALUES ('role1', 'owner', 1, 9999999999999)");
  const role = fakeRole('role1');
  const it = (guild, uid = 'owner') => ({ user: { id: uid, tag: 'o#1' }, guild });

  await t('solid → gradient with two colours', async () => {
    const r = await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'gradient', '#ff0000', '#0000ff');
    assert(r.success, r.message);
    assert.deepStrictEqual(role.calls.at(-1), { primaryColor: 0xff0000, secondaryColor: 0x0000ff, tertiaryColor: null });
    assert.strictEqual(sm.roleColorStyle(role), 'gradient');
  });
  await t('gradient with no second colour keeps the old second colour', async () => {
    await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'gradient', '#00ff00', null);
    assert.deepStrictEqual(role.calls.at(-1), { primaryColor: 0x00ff00, secondaryColor: 0x0000ff, tertiaryColor: null });
  });
  await t('holographic uses Discord\'s fixed shimmer colours', async () => {
    await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'holographic');
    assert.deepStrictEqual(role.calls.at(-1), { primaryColor: 11127295, secondaryColor: 16759788, tertiaryColor: 16761760 });
    assert.strictEqual(sm.roleColorStyle(role), 'holographic');
  });
  await t('holographic → solid clears the 2nd/3rd colour and does not keep the shimmer colour', async () => {
    await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'solid');
    assert.deepStrictEqual(role.calls.at(-1), { primaryColor: 0x00ff00, secondaryColor: null, tertiaryColor: null });
  });
  await t('gradient without boost level 2 is refused politely, solid still works', async () => {
    const n = role.calls.length;
    const r = await sm.setRoleColorStyle(it(fakeGuild(role, false)), 'role1', 'gradient', '#ff0000', '#00ff00');
    assert(!r.success && /boost level 2/.test(r.message)); assert.strictEqual(role.calls.length, n);
    assert((await sm.setRoleColorStyle(it(fakeGuild(role, false)), 'role1', 'solid', '#123456')).success);
  });
  await t('someone else\'s role and bad colours are refused', async () => {
    assert(!(await sm.setRoleColorStyle(it(fakeGuild(role), 'stranger'), 'role1', 'solid', '#123456')).success);
    assert(!(await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'solid', 'red')).success);
  });
  await t('/editrole: one colour keeps a gradient a gradient; two colours make one', async () => {
    await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'gradient', '#ff0000', '#0000ff');
    let r = await sm.editRole(it(fakeGuild(role)), 'role1', null, null, '#00ff00');
    assert(r.success, r.message); assert.strictEqual(role.colors.secondaryColor, 0x0000ff);
    await sm.setRoleColorStyle(it(fakeGuild(role)), 'role1', 'solid');
    r = await sm.editRole(it(fakeGuild(role)), 'role1', 'New', null, '#111111', '#222222');
    assert(r.success, r.message); assert.strictEqual(role.name, 'New'); assert.deepStrictEqual([role.colors.primaryColor, role.colors.secondaryColor], [0x111111, 0x222222]);
  });
  await t('a Discord error gives a readable reason instead of "Failed"', async () => {
    const bad = fakeRole('role1'); bad.setColors = async () => { const e = new Error('Missing Permissions'); e.code = 50013; throw e; };
    const r = await sm.setRoleColorStyle(it(fakeGuild(bad)), 'role1', 'solid', '#123456');
    assert(!r.success && /ABOVE/.test(r.message));
  });

  console.log('Gifting');
  const A = { id: 'A' }, B = { id: 'B' }, C = { id: 'C' };
  await sm.updateBalance('A', 60000);
  await t('potions: give one, it moves with its duration; cannot give twice / to self / to a bot', async () => {
    await boosts.grantPotion('A', 'text', 4); await boosts.grantPotion('A', 'voice', 5);
    const pots = await gifting.myPotions('A');
    const r = await gifting.giftPotion('A', B, pots[0].id); assert(r.ok, r.error);
    assert(!(await gifting.giftPotion('A', B, pots[0].id)).ok);
    assert(!(await gifting.giftPotion('A', A, pots[1].id)).ok);
    assert(!(await gifting.giftPotion('A', { id: 'bot', bot: true }, pots[1].id)).ok);
    const got = await gifting.myPotions('B'); assert.strictEqual(got.length, 1); assert.strictEqual(got[0].hours, pots[0].hours);
  });
  await t('buy for someone: giver pays, receiver owns; never twice; closed seasonal items refused', async () => {
    let r = await gifting.buyFor('A', B, 'cos_theme_neon'); assert(r.ok, r.error);
    assert.strictEqual(await sm.getBalance('A'), 52500);
    r = await gifting.buyFor('A', B, 'cos_theme_neon'); assert(!r.ok); assert.strictEqual(await sm.getBalance('A'), 52500);
    r = await gifting.buyFor('A', B, 'theme_amber'); assert(!r.ok, 'autumn shop is closed');
    r = await gifting.buyFor('B', A, 'cos_frame_holo'); assert(!r.ok && /You need/.test(r.error));
  });
  await t('two gifts of the same item at the same instant: only one is charged', async () => {
    const rs = await Promise.all([gifting.buyFor('A', C, 'cos_bg_koi'), gifting.buyFor('A', C, 'cos_bg_koi')]);
    assert.strictEqual(rs.filter(x => x.ok).length, 1); assert.strictEqual(await sm.getBalance('A'), 52500 - 18000);
  });
  await t('give an owned item: it moves, the giver stops wearing it', async () => {
    await prefs.set('B', { theme: 'cos_neon' });
    const r = await gifting.giveOwned('B', C, 'cos_theme_neon'); assert(r.ok, r.error);
    assert(!(await gifting.giftableOwned('B')).some(i => i.id === 'cos_theme_neon'));
    assert((await gifting.giftableOwned('C')).some(i => i.id === 'cos_theme_neon'));
    assert.strictEqual((await prefs.get('B')).theme, themes.DEFAULTS.theme);
  });
  await t('a bought seasonal title moves with its title row; racing gives cannot duplicate it', async () => {
    await dbx.run("INSERT INTO shop_purchases VALUES ('A','title_leaf','autumn-2026',4000,1)");
    await dbx.run("INSERT INTO titles VALUES ('A','ss_autumn-2026_title_leaf','event',1)");
    const rs = await Promise.all([gifting.giveOwned('A', B, 'title_leaf'), gifting.giveOwned('A', C, 'title_leaf')]);
    assert.strictEqual(rs.filter(x => x.ok).length, 1);
    const owners = await dbx.all("SELECT userId FROM shop_purchases WHERE itemId = 'title_leaf'");
    const titled = await dbx.all("SELECT userId FROM titles WHERE titleId = 'ss_autumn-2026_title_leaf'");
    assert.strictEqual(owners.length, 1); assert.deepStrictEqual(titled.map(r => r.userId), owners.map(r => r.userId));
  });
  await t('earned titles can not be given (not a shop item)', async () => {
    await dbx.run("INSERT INTO titles VALUES ('A','ms_voice_1','milestone',1)");
    assert(!(await gifting.giveOwned('A', B, 'ms_voice_1')).ok);
  });
  await t('every gift is logged', async () => {
    const n = (await dbx.get('SELECT COUNT(*) AS n FROM gift_log')).n; assert(n >= 5, String(n));
  });
  await t('/gift autocomplete lists the giver\'s own potions and items', async () => {
    const cmd = require('../commands/economy/gift.js');
    const mk = (sub, uid) => { const out = {}; return { out, user: { id: uid }, options: { getSubcommand: () => sub, getFocused: () => '' }, respond: async (c) => { out.c = c; } }; };
    let x = mk('potion', 'A'); await cmd.autocomplete(x); assert(x.out.c.length === 1 && /Boost/.test(x.out.c[0].name));
    x = mk('buy', 'A'); await cmd.autocomplete(x); assert(x.out.c.some(c => c.value === 'cos_frame_gold'));
    x = mk('give', 'C'); await cmd.autocomplete(x); assert(x.out.c.some(c => c.value === 'cos_theme_neon'));
  });

  console.log('Cosmetics');
  await t('catalog items all point at something that exists, ids are unique', () => {
    const ids = cosmetics.CATALOG.map(i => i.id); assert.strictEqual(new Set(ids).size, ids.length);
    for (const i of cosmetics.CATALOG) {
      const ok = i.kind === 'theme' ? themes.THEMES.some(t => t.shop === i.id) : i.kind === 'background' ? backgrounds.all().some(b => b.unlock && b.unlock.shop === i.id) : cosmetics.FRAMES.some(f => f.shop === i.id);
      assert(ok, i.id);
    }
    assert(themes.THEMES.length <= 25, 'theme menu fits'); assert(new Set(themes.THEMES.map(t => t.id)).size === themes.THEMES.length);
  });
  await t('/buy → Cosmetics: page, confirm and buy through handle()', async () => {
    await sm.updateBalance('D', 20000);
    const calls = [];
    const mk = (customId, values) => ({ customId, values, user: { id: 'D' }, deferUpdate: async () => {}, editReply: async (o) => calls.push(o), replied: false, deferred: true });
    await buyMenu.handle(mk('shop:cos:D')); assert(calls.at(-1).embeds[0].data.title.includes('Cosmetics'));
    await buyMenu.handle(mk('shop:cpick:D', ['cos_frame_gold'])); assert(calls.at(-1).components[0].components[0].data.custom_id === 'shop:cbuy:D:cos_frame_gold');
    await buyMenu.handle(mk('shop:cbuy:D:cos_frame_gold')); assert(/You bought/.test(calls.at(-1).content), calls.at(-1).content);
    assert.strictEqual(await sm.getBalance('D'), 8000);
    await buyMenu.handle(mk('shop:cbuy:D:cos_frame_gold')); assert(/already own/.test(calls.at(-1).content)); assert.strictEqual(await sm.getBalance('D'), 8000);
  });
  if (R.available()) {
    const mkI = (userId, customId, extra = {}) => { const calls = []; const it = { customId, user: { id: userId, username: 'u', globalName: 'U', displayAvatarURL: () => null }, member: null, calls, deferred: false, replied: false,
      isModalSubmit: () => false, isStringSelectMenu: () => !!extra.values, isMessageComponent: () => true, values: extra.values,
      reply: async (x) => calls.push(['reply', x]), deferReply: async () => {}, deferUpdate: async () => { it.deferred = true; }, editReply: async (x) => calls.push(['editReply', x]), followUp: async (x) => calls.push(['followUp', x]), showModal: async () => {} }; return it; };
    await t('Customize → Avatar & frame page: owned frame equips, locked frame is refused, Back returns', async () => {
      let it = mkI('D', 'ui:b:avatar:D'); await customize.handle(it);
      const page = it.calls.find(c => c[0] === 'editReply')[1];
      assert(/Avatar & frame/.test(page.content)); assert.strictEqual(page.components[0].components[0].data.custom_id, 'ui:fr:D');
      it = mkI('D', 'ui:fr:D', { values: ['gold'] }); await customize.handle(it); assert.strictEqual((await prefs.get('D')).frame, 'gold');
      it = mkI('D', 'ui:fr:D', { values: ['holo'] }); await customize.handle(it); assert.strictEqual((await prefs.get('D')).frame, 'gold');
      assert(it.calls.some(c => c[0] === 'followUp' && /locked/.test(c[1].content)));
      it = mkI('D', 'ui:sh:D', { values: ['hex'] }); await customize.handle(it); assert.strictEqual((await prefs.get('D')).shape, 'hex');
      it = mkI('D', 'ui:b:back:D'); await customize.handle(it); assert(/Customize your card/.test(it.calls.find(c => c[0] === 'editReply')[1].content));
    });
    await t('every frame, colour and background draws on the profile card', async () => {
      for (const f of cosmetics.FRAMES) for (const shape of ['circle', 'rounded', 'hex']) await profileCard.render({ name: 'T', avatar: null, data: { balance: 1, chars: 1, voiceMinutes: 1, titles: [] }, prefs: { ...themes.DEFAULTS, frame: f.id, shape } });
      for (const th of cosmetics.THEMES) await profileCard.render({ name: 'T', avatar: null, data: { balance: 1, chars: 1, voiceMinutes: 1, titles: [] }, prefs: { ...themes.DEFAULTS, theme: th.id } });
      for (const b of cosmetics.BACKGROUNDS) await profileCard.render({ name: 'T', avatar: null, data: { balance: 1, chars: 1, voiceMinutes: 1, titles: [] }, prefs: { ...themes.DEFAULTS, bg: b.id } });
    });
  }
  await t('prefs: frame is saved, unknown frames fall back to none, old rows without the column still load', async () => {
    await prefs.set('E', { frame: 'neon' }); assert.strictEqual((await prefs.get('E')).frame, 'neon');
    await prefs.set('E', { frame: 'nope' }); assert.strictEqual((await prefs.get('E')).frame, null);
    await dbx.run("INSERT INTO ui_prefs (userId, theme) VALUES ('OLD', 'rose')"); const p = await prefs.get('OLD'); assert.strictEqual(p.theme, 'rose'); assert.strictEqual(p.frame, null);
  });

  console.log(`\n${fail ? '❌' : '✅'}  ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
