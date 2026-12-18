'use strict';
// Language settings (English / Arabic). node dev/test-language.js
process.env.BL_ECONOMY_DB = ':memory:';
delete process.env.BL_DEFAULT_LANG;
const assert = require('assert');
const path = require('path');
const root = path.join(__dirname, '..');
const db = require(path.join(root, 'utils/economy/database.js'));
const dbx = require(path.join(root, 'utils/economy/engine/dbx.js'));
const i18n = require(path.join(root, 'utils/i18n.js'));
const games = require(path.join(root, 'utils/games/index.js'));
const countries = require(path.join(root, 'utils/games/countries.js'));
const settingsCmd = require(path.join(root, 'commands/utility/settings.js'));
const help = require(path.join(root, 'commands/utility/help.js'));
const views = require(path.join(root, 'utils/economy/engine/views.js'));
const buyMenu = require(path.join(root, 'utils/economy/buyMenu.js'));
const events = require(path.join(root, 'utils/economy/engine/events.js'));
const badges = require(path.join(root, 'utils/games/badges.js'));

let passed = 0, failed = 0;
async function t(n, f) { try { await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.stack.split('\n').slice(0, 3).join('\n      ')); } }
const json = (x) => JSON.stringify(x);
const hasArabic = (s) => /[؀-ۿ]/.test(s);

function mkInteraction(userId, extra = {}) {
  const it = { user: { id: userId }, calls: [], options: { getString: () => null }, ...extra };
  it.editReply = async (p) => { it.calls.push(['edit', p]); };
  it.update = async (p) => { it.calls.push(['update', p]); };
  it.reply = async (p) => { it.calls.push(['reply', p]); };
  return it;
}

(async () => {
  await db.ready; await i18n.init();

  console.log('Storage');
  await t('default language comes from config (Arabic) until a member picks one', async () => {
    assert.strictEqual(i18n.DEFAULT, 'ar');
    assert.strictEqual(i18n.of('NEW'), 'ar');
    assert.strictEqual(i18n.hasChosen('NEW'), false);
  });
  await t('set → saved in the database and read back; "auto" forgets the choice', async () => {
    assert.strictEqual(await i18n.set('U1', 'en'), 'en');
    assert.strictEqual(i18n.of('U1'), 'en'); assert.strictEqual(i18n.of({ user: { id: 'U1' } }), 'en'); assert.strictEqual(i18n.of({ author: { id: 'U1' } }), 'en');
    const row = await dbx.get('SELECT lang FROM user_settings WHERE userId = ?', ['U1']);
    assert.strictEqual(row.lang, 'en');
    assert.strictEqual(await i18n.set('U1', null), 'ar');
    assert.strictEqual(i18n.hasChosen('U1'), false);
  });
  await t('first-time hint shows once, never after choosing', async () => {
    const a = i18n.firstTimeHint('H1'), b = i18n.firstTimeHint('H1');
    assert(a.includes('/settings')); assert.strictEqual(b, '');
    await i18n.set('H2', 'en'); assert.strictEqual(i18n.firstTimeHint('H2'), '');
  });

  console.log('/settings and /help');
  await t('/settings language:en switches and answers in English', async () => {
    const it = mkInteraction('S1', { options: { getString: () => 'en' } });
    await settingsCmd.execute(it);
    assert.strictEqual(i18n.of('S1'), 'en');
    assert(json(it.calls[0][1]).includes('Language set to'));
  });
  await t('the language menu changes it; somebody else cannot use my panel', async () => {
    const it = mkInteraction('S1', { customId: 'set:lang:S1', values: ['ar'] });
    await settingsCmd.handle(it);
    assert.strictEqual(i18n.of('S1'), 'ar');
    assert(json(it.calls[0][1]).includes('تم تغيير اللغة'));
    const other = mkInteraction('S2', { customId: 'set:lang:S1', values: ['en'] });
    await settingsCmd.handle(other);
    assert.strictEqual(other.calls[0][0], 'reply'); assert.strictEqual(i18n.of('S1'), 'ar');
  });
  await t('/help follows the member language, has no staff commands, and can flip language', async () => {
    await i18n.set('HE', 'en');
    const it = mkInteraction('HE'); await help.execute(it);
    const en = json(it.calls[0][1]);
    assert(!hasArabic(en.replace(/العربية/g, '')), 'English help has Arabic text');
    for (const staff of ['/jail', '/warn', '/givecoins', '/removecoins', '/econdebug', '/counter-status']) assert(!en.includes(staff), staff);
    const b = mkInteraction('HE', { customId: 'help:ar:HE:home' }); await help.handle(b);
    assert(hasArabic(json(b.calls[0][1])));
  });

  console.log('Games');
  await t('Arabic triggers unchanged; English trigger words give an English game', () => {
    const ar = games.parseTrigger('.علم'); assert(ar && !ar.error, json(ar));
    const en = games.parseTrigger('.flag 200');
    assert(en && !en.error, json(en)); assert.strictEqual(en.wordLang, 'en'); assert.strictEqual(en.bet, 200);
    assert.strictEqual(games.parseTrigger('.علم').wordLang, undefined);
  });
  await t('answers match in Arabic, English and common spellings', () => {
    const eg = countries.COUNTRIES.find(c => c.code === 'EG' || c.iso === 'EG' || c.id === 'EG');
    assert(eg, 'Egypt missing');
    for (const a of ['مصر', 'Egypt', 'egypt', 'masr', 'misr']) assert(countries.matches(eg, a), a);
    assert(!countries.matches(eg, 'Sudan'));
  });

  console.log('Screens');
  await t('inventory / event / shop screens are in Arabic or English', async () => {
    const inv = await views.inventoryPayload('V1', { lang: 'ar' });
    assert(json(inv.embeds[0].data).includes('الحقيبة'));
    const invEn = await views.inventoryPayload('V1', { lang: 'en' });
    assert(json(invEn.embeds[0].data).includes('Inventory'));
    const shopAr = await buyMenu.home('V1', Date.now(), 'ar'); assert(json(shopAr.embeds[0].data).includes('المتجر'));
    const shopEn = await buyMenu.home('V1', Date.now(), 'en'); assert(json(shopEn.embeds[0].data).includes('Shop'));
    const ev = require(path.join(root, 'utils/economy/engine/settings.js')).events.list['christmas-2026'];
    assert.strictEqual(events.unitOf(ev, 'ar').name, 'كوكيز'); assert.strictEqual(events.unitOf(ev, 'en').name, 'Cookies');
    assert.strictEqual(badges.nameOf(badges.BADGES[0], 'ar'), 'أول فوز');
  });

  console.log(`\n${failed ? '❌' : '✅'}  ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
