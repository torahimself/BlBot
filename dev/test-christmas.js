'use strict';
process.env.BL_DEFAULT_LANG = process.env.BL_DEFAULT_LANG || 'en';   // these checks read the English texts
// Christmas 2026: the Winter Wonderland event (Cookies 🍪, cumulative tiers, one-of-a-kind first-to-max title) and the
// Winter Market shop (card colours, backgrounds and card stickers).   Run:  node dev/test-christmas.js
// Writes preview pictures to dev/out/christmas-*.png when the canvas module is installed.
process.env.BL_ECONOMY_DB = ':memory:';
process.env.BL_EVENT_START_FILE = require('path').join(require('os').tmpdir(), `bl-event-start-${process.pid}.json`);
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const db = require(path.join(root, 'utils/economy/database.js'));
const dbx = require(path.join(root, 'utils/economy/engine/dbx.js'));
const settings = require(path.join(root, 'utils/economy/engine/settings.js'));
const events = require(path.join(root, 'utils/economy/engine/events.js'));
const views = require(path.join(root, 'utils/economy/engine/views.js'));
const notify = require(path.join(root, 'utils/economy/engine/notify.js'));
const shop = require(path.join(root, 'utils/economy/seasonalShop.js'));
const menu = require(path.join(root, 'utils/economy/buyMenu.js'));
const themes = require(path.join(root, 'utils/ui/themes.js'));
const backgrounds = require(path.join(root, 'utils/ui/backgrounds.js'));
const icons = require(path.join(root, 'utils/ui/icons.js'));
const prefs = require(path.join(root, 'utils/ui/prefs.js'));
const R = require(path.join(root, 'utils/ui/render.js'));
const profileCard = require(path.join(root, 'utils/ui/profileCard.js'));
const customize = require(path.join(root, 'utils/ui/customize.js'));
const commandHandler = require(path.join(root, 'handlers/commandHandler.js'));
const { getBalance } = require(path.join(root, 'utils/economy/shopManager.js'));

let passed = 0, failed = 0;
const t = async (n, f) => { try { await f(); passed++; console.log('  ✓', n); } catch (e) { failed++; console.log('  ✗', n, '\n     ', e.message); } };
const setBal = (id, v) => dbx.run('INSERT INTO users (userId,balance) VALUES (?,?) ON CONFLICT(userId) DO UPDATE SET balance=?', [id, v, v]);
const setPoints = (id, textChars, voiceMinutes, games) => dbx.run(
  'INSERT INTO event_points (eventId,userId,textChars,voiceMinutes,games) VALUES (?,?,?,?,?) ON CONFLICT(eventId,userId) DO UPDATE SET textChars=?, voiceMinutes=?, games=?',
  ['christmas-2026', id, textChars, voiceMinutes, games, textChars, voiceMinutes, games]);

const ev = settings.events.list['christmas-2026'];
const ws = settings.seasonalShop.list['winter-2026'];
const eventStart = require(path.join(root, 'utils/economy/engine/eventStart.js'));
// Christmas starts by hand (/eventstart). Before that it waits; the tests below then start it at 15 Dec 00:00 Riyadh.
const WAITING = { phase: events.phase(Date.parse('2026-12-20T00:00:00Z')), shop: shop.phase(Date.parse('2026-12-20T00:00:00Z')), known: events.startKnown(ev), shopKnown: shop.startKnown(ws) };
eventStart.set('christmas-2026', Date.parse('2026-12-15T00:00:00+03:00'));
const START = events.window(ev).startAt, END = START + ev.durationDays * 86400000;
const SHOP_END = shop.windowOf(ws).endAt;

(async () => {
  await db.ready; await shop.init();

  console.log('Settings');
  await t('Christmas is the current event and the Winter Market the current shop; settings validate', () => {
    assert.strictEqual(settings.events.current, 'christmas-2026'); assert.strictEqual(settings.seasonalShop.current, 'winter-2026');
    settings.validate();
    assert.strictEqual(events.unitOf().name, 'Cookies'); assert.strictEqual(events.unitOf().emoji, '🍪'); assert.strictEqual(events.maxPoints(), 100);
    assert.strictEqual(events.unitOf(settings.events.list['halloween-2026']).name, 'Candy', 'Halloween keeps Candy');
  });
  await t('the event is postponed: it waits (no date) until staff run /eventstart, and the shop waits with it', () => {
    assert.strictEqual(ev.startAt, 'manual'); assert.strictEqual(ws.startAt, 'event:christmas-2026');
    assert.deepStrictEqual(WAITING, { phase: 'upcoming', shop: 'upcoming', known: false, shopKnown: false });
    assert(fs.existsSync(path.join(root, 'commands/admin/eventstart.js')));
  });
  await t('dates: event 15 → 23 Dec (8 days), shop opens and closes together with it', () => {
    assert.strictEqual(new Date(START).toISOString(), '2026-12-14T21:00:00.000Z');
    assert.strictEqual(new Date(END).toISOString(), '2026-12-22T21:00:00.000Z');
    assert.strictEqual(shop.windowOf(ws).startAt, START); assert.strictEqual(SHOP_END, END);
    assert.strictEqual(shop.phase(START - 1), 'upcoming'); assert.strictEqual(shop.phase(START), 'open'); assert.strictEqual(shop.phase(END - 1), 'open'); assert.strictEqual(shop.phase(END), 'closed');
    assert.strictEqual(shop.windowOf({ ...ws, durationDays: 11 }).endAt - START, 11 * 86400000, 'an own durationDays still wins');
    assert.strictEqual(events.phase(START - 1), 'upcoming'); assert.strictEqual(events.phase(START), 'active'); assert.strictEqual(events.phase(END), 'ended');
  });
  await t('the Christmas pictures are loaded from assests/backgrounds/ with the right unlocks', () => {
    for (const id of ['c_xm_pixelsnow', 'c_xm_neonsnow', 'c_xm_night']) assert(backgrounds.byId(id) && backgrounds.byId(id).file, id);
    assert.strictEqual(backgrounds.byId('c_xm_pixelsnow').unlock.shop, 'xm_bg_pixelsnow'); assert.strictEqual(backgrounds.byId('c_xm_neonsnow').unlock.shop, 'xm_bg_neonsnow'); assert.strictEqual(backgrounds.byId('c_xm_night').unlock.title, 'event_christmas2026');
  });
  await t('every shop item is wired up: unique ids (also vs. autumn), a theme / background for each, valid prices', () => {
    const all = Object.values(settings.seasonalShop.list).flatMap(s => s.items.map(i => i.id));
    assert.strictEqual(new Set(all).size, all.length, 'item ids are unique across every season');
    for (const i of ws.items) {
      assert(i.price > 0 && Number.isInteger(i.price), 'price ' + i.id);
      if (i.kind === 'theme') assert(themes.THEMES.find(x => x.shop === i.id), 'theme for ' + i.id);
      if (i.kind === 'background') assert(backgrounds.all().find(x => x.unlock && x.unlock.shop === i.id), 'background for ' + i.id);
    }
    assert.deepStrictEqual(ws.items.filter(i => i.kind === 'extra').map(i => i.name), ['Festive Hat', 'Gift Box', 'Snowflake', 'Christmas Pudding']);
  });
  await t('every Christmas icon exists and paints', async () => {
    const refs = [ws.emoji, ...ws.items.map(i => i.emoji), ...ev.tiers.map(x => x.title.emoji), ev.firstTo100Title.emoji,
      ...Object.values(settings.eventTitles).map(x => x.emoji), ...themes.THEMES.map(x => x.emoji), ...backgrounds.all().map(b => b.emoji)].filter(icons.isIcon);
    for (const k of ['xm_shop', 'xm_t1', 'xm_t2', 'xm_t3', 'xm_t4', 'xm_th1', 'xm_th2', 'xm_th3', 'xm_th4', 'xm_hat', 'xm_gift', 'xm_snow', 'xm_pudding']) assert(refs.includes('ico:' + k), 'uses ' + k);
    if (R.available()) for (const e of refs) { assert(icons.has(e), 'missing ' + e); assert(await R.emoji(e), 'does not paint ' + e); }
  });

  console.log('Event');
  await t('/event is registered while the event is set', () => {
    commandHandler.loadCommands();
    const cmd = commandHandler.getCommands().find(c => c.name === 'event');
    assert(cmd, '/event'); assert(/event/i.test(cmd.description) && /الفعالية/.test(cmd.description), cmd.description);
  });
  await t('the /event embed talks about Cookies, shows the tiers, the rare title and the Winter Market', async () => {
    const realNow = Date.now; Date.now = () => START + 3600000;
    try {
      await setPoints('A', 1200, 80, 2);                            // 10 typing + 10 voice + 10 games = 30
      const s = await events.summary('A');
      assert.strictEqual(s.me.total, 30);
      const json = JSON.stringify(views.eventEmbed(s).data);
      assert(/Cookies/.test(json) && /🍪/.test(json), 'Cookies'); assert(!/Candy|🍬/.test(json), 'no Candy left: ' + json.match(/.{40}(Candy|🍬).{40}/));
      for (const name of ['Gingerbread Pal', 'Snow Buddy', 'Wreath Keeper', 'Star of Winter', 'Christmas Shop']) assert(json.includes(name), name);
      assert(JSON.stringify(views.communityEmbed(s).data).includes('Cookies'));
      assert.strictEqual(views.eventEmbed(s).data.color, 0xC0392B);
    } finally { Date.now = realNow; }
  });
  await t('first member to 100 Cookies gets "Star of Winter" (once, only them) and a shout-out', async () => {
    const sent = [];
    const client = { channels: { fetch: async () => ({ isTextBased: () => true, send: async (m) => { sent.push(m.content); } }) } };
    const now = START + 7200000;
    await setPoints('B', 3600, 240, 8);                             // 30 + 30 + 40 = 100
    await setPoints('C', 3600, 240, 8);
    await events.checkFirstTo100('B', now, client);
    await events.checkFirstTo100('C', now, client);
    await events.checkFirstTo100('B', now, client);
    const owners = await dbx.all("SELECT userId FROM titles WHERE titleId = 'event_christmas2026_star'");
    assert.deepStrictEqual(owners.map(r => r.userId), ['B']);
    assert.strictEqual(sent.length, 1); assert(/100\/100 Cookies/.test(sent[0]) && /Star of Winter/.test(sent[0]), sent[0]);
    const info = views.titleInfo('event_christmas2026_star'); assert.strictEqual(info.name, 'Star of Winter'); assert.strictEqual(info.kind, 'event');
  });
  await t('leaderboard: best first, own rank, and the /event picture + Top 10 embed render', async () => {
    const rows = await events.leaderboard(undefined, 10);
    assert.deepStrictEqual(rows.slice(0, 2).map(r => r.total), [100, 100]);
    assert(rows.every((r, i) => i === 0 || rows[i - 1].total >= r.total), 'sorted');
    const a = await events.rankOf('A'); assert.strictEqual(a.total, 30); assert.strictEqual(a.rank, 3);
    assert.strictEqual(await events.rankOf('nobody'), null);
    const realNow = Date.now; Date.now = () => START + 3600000;
    try {
      const s = await events.summary('A');
      const top = views.eventTopEmbed(s, rows, a, 'en').data;
      assert(/#3/.test(JSON.stringify(top.fields)), 'own place shown');
      const png = await require('../utils/ui/eventCard.js').eventCard(s, 'ar');
      if (require('../utils/ui/render.js').available()) assert(png && png.length > 5000);
      assert.strictEqual(views.eventEmbed(s, 'en', { withImage: true }).data.image.url, 'attachment://event.png');
    } finally { Date.now = realNow; }
  });
  await t('at the end, qualified members get every reached tier (cumulative) and the Winter Night background unlocks', async () => {
    const realN = notify.dm, dms = []; notify.dm = async (_c, id, p) => { dms.push([id, p.embeds[0].data]); return true; };
    try {
      for (let i = 0; i < 500; i++) await setPoints('m' + i, 3600, 240, 8);  // 500 × 100 = 50,000 → Gold
      await setPoints('low', 120, 0, 0);                                     // 1 Cookie: not qualified
      const r = await events.finalizeIfDue(null, END + 1000);
      assert.deepStrictEqual(r.tiers, ['bronze', 'silver', 'gold']);
      const got = (await dbx.all("SELECT titleId FROM titles WHERE userId = 'm1'")).map(x => x.titleId).sort();
      assert.deepStrictEqual(got, ['event_christmas2026_bronze', 'event_christmas2026_gold', 'event_christmas2026_silver']);
      assert.strictEqual((await dbx.all("SELECT * FROM titles WHERE userId = 'low'")).length, 0, 'unqualified gets nothing');
      assert.strictEqual(await getBalance('m1'), 9500 + 15000 + 30000);
      assert.strictEqual(dms.length, 1, 'one DM in total'); assert.strictEqual(dms[0][0], '1498610562819690616');
      assert(/has ended/.test(dms[0][1].title)); assert(/Christmas Shop/.test(dms[0][1].description));
      const night = backgrounds.byId('c_xm_night');
      assert(backgrounds.isUnlocked(night, { titleIds: got })); assert(!backgrounds.isUnlocked(night, { titleIds: ['event_halloween2026_gold'] }));
    } finally { notify.dm = realN; }
  });

  console.log('Winter Market');
  const realNow = Date.now; Date.now = () => START + 1000;
  await t('buying a sticker: coins taken once, item owned, no title created', async () => {
    await setBal('S', 20000);
    const r = await shop.buy('S', 'xm_x_hat'); assert(r.ok, JSON.stringify(r));
    assert.strictEqual(await getBalance('S'), 15000);
    assert((await shop.ownedIds('S')).includes('xm_x_hat'));
    assert.strictEqual((await dbx.all("SELECT * FROM titles WHERE userId = 'S'")).length, 0);
    const again = await shop.buy('S', 'xm_x_hat'); assert.strictEqual(again.ok, false); assert.strictEqual(await getBalance('S'), 15000);
  });
  await t('the /buy page lists card stickers and the home screen names them', async () => {
    const h = await menu.home('S'); assert(/stickers/.test(JSON.stringify(h.embeds[0].data)), 'home mentions stickers');
    const page = await menu.shopPage('S');
    if (R.available()) { assert.strictEqual(page.files.length, 1); assert.strictEqual(page.embeds[0].data.image.url, 'attachment://shop.webp'); assert(!page.embeds[0].data.fields, 'the gallery replaces the text list'); }
    const real = R.available; R.available = () => false;
    try { const text = await menu.shopPage('S'); const names = text.embeds[0].data.fields.map(f => f.name); assert(names.includes('🎁 Card stickers'), names.join(', ')); assert.strictEqual(text.files.length, 0); } finally { R.available = real; }
    const it = { customId: 'shop:buy:S:xm_x_gift', user: { id: 'S' }, edits: [], deferUpdate: async () => {}, editReply: async (o) => { it.edits.push(o); }, deferred: true };
    await menu.handle(it); assert(/Sticker/.test(it.edits[0].content), it.edits[0].content);
  });
  await t('every shop item of every season and every cosmetic has an Arabic explanation, and an Arabic name unless it is a title', () => {
    const cosmetics = require(path.join(root, 'utils/ui/cosmetics.js'));
    for (const i of [...Object.values(settings.seasonalShop.list).flatMap(s => s.items), ...cosmetics.CATALOG]) {
      assert(/[\u0600-\u06FF]/.test(i.blurbAr || ''), 'blurbAr ' + i.id);
      if (i.kind !== 'title') assert(/[\u0600-\u06FF]/.test(i.nameAr || ''), 'nameAr ' + i.id);
    }
  });
  await t('the shop speaks the member\'s language: menu, item page, result lines, /gift and Customize names', async () => {
    const i18n = require(path.join(root, 'utils/i18n.js')); await i18n.init(); await i18n.set('AR', 'ar'); await setBal('AR', 6000);
    const mk = (customId, values) => { const it = { customId, values, user: { id: 'AR', username: 'ar' }, edits: [], deferUpdate: async () => {}, editReply: async (o) => { it.edits.push(o); }, deferred: true }; return it; };
    const run = async (id, values) => { const it = mk(id, values); await menu.handle(it); return it.edits[0]; };
    const opts = (await run('shop:ss:AR')).components[0].toJSON().components[0].options;
    assert.strictEqual(opts.length, ws.items.length);
    for (const o of opts) assert(!/[a-z]/i.test(o.label + o.description), `English left: ${o.label} / ${o.description}`);
    const page = await run('shop:pick:AR', ['xm_theme_cane']);
    assert.strictEqual(page.embeds[0].data.title, 'عصا الحلوى'); assert(!/[a-z]/i.test(page.embeds[0].data.description), page.embeds[0].data.description);
    if (R.available()) assert.strictEqual(page.embeds[0].data.image.url, 'attachment://item.webp');
    assert(/عصا الحلوى/.test((await run('shop:buy:AR:xm_theme_cane')).content));
    for (const id of ['xm_theme_cane', 'xm_theme_pine']) { const c = (await run('shop:buy:AR:' + id)).content; assert(!/[a-z]/i.test(c), c); }
    const got = []; await require(path.join(root, 'commands/economy/gift.js')).autocomplete({ user: { id: 'AR' }, options: { getSubcommand: () => 'buy', getFocused: () => 'candy' }, respond: async (c) => got.push(...c) });
    assert.strictEqual(got.length, 1, 'the English name still finds it'); assert(/عصا الحلوى/.test(got[0].name));
    assert.strictEqual(require(path.join(root, 'utils/economy/shopText.js')).labelOf(themes.themeOf('xm_cane'), 'en'), 'Candy Cane');
  });
  await t('every item that is on sale can be previewed, and its gallery fits one chat picture', async () => {
    if (!R.available()) return;
    const preview = require(path.join(root, 'utils/ui/shopPreview.js')), cosmetics = require(path.join(root, 'utils/ui/cosmetics.js')), pictures = require(path.join(root, 'utils/ui/pictureReplies.js'));
    const data = await views.profileData('S'), look = await prefs.get('S');
    for (const i of [...settings.seasonalShop.list['autumn-2026'].items, ...ws.items, ...cosmetics.CATALOG]) {
      const buf = await preview.item(i, { who: { name: 'Fox', avatar: null }, data, prefs: look, lang: 'ar' });
      assert(buf && buf.length > 3000, 'no preview for ' + i.id);
    }
    for (const lang of ['ar', 'en']) for (const p of [await menu.shopPage('S', '', Date.now(), lang), await menu.cosmeticsPage('S', '', lang)]) {
      const pages = await pictures.splitPages(p.embeds[0].toJSON(), { lang, image: await R.canvas().loadImage(p.files[0].attachment) });
      assert.strictEqual(pages.length, 1, `${lang}: ${pages.length} pages`);
    }
  });
  await t('Customize → Stickers: pick a spot, put an owned sticker there, change size, remove; strangers cannot', async () => {
    const mk = (customId, values) => { const calls = []; const it = { customId, calls, values, user: { id: 'S', username: 's', displayAvatarURL: () => null }, member: null, isModalSubmit: () => false, isStringSelectMenu: () => !!values,
      reply: async (x) => calls.push(['reply', x]), deferReply: async () => {}, deferUpdate: async () => {}, editReply: async (x) => calls.push(['editReply', x]), followUp: async (x) => calls.push(['followUp', x]), showModal: async () => {} }; return it; };
    if (!R.available()) return;
    let it = mk('ui:b:sticker:S'); await customize.handle(it);
    const page = it.calls.find(c => c[0] === 'editReply')[1];
    const ids = page.components.flatMap(r => r.components.map(c => c.data.custom_id));
    for (const k of ['ui:sp:S', 'ui:sk:tl:S', 'ui:sz:S', 'ui:b:stclear:S', 'ui:b:back:S']) assert(ids.includes(k), k);
    await customize.handle(mk('ui:sk:tl:S', ['xm_x_hat']));
    it = mk('ui:sp:S', ['br']); await customize.handle(it);
    assert(it.calls.find(c => c[0] === 'editReply')[1].components[1].components[0].data.custom_id === 'ui:sk:br:S', 'spot switch');
    await customize.handle(mk('ui:sk:br:S', ['xm_x_gift']));
    await customize.handle(mk('ui:sz:S', ['l']));
    assert.deepStrictEqual((await prefs.get('S')).stickers, { size: 'l', tl: 'xm_x_hat', br: 'xm_x_gift' });
    it = mk('ui:sk:tr:S', ['xm_x_pudding']); await customize.handle(it);             // not owned
    assert.strictEqual((await prefs.get('S')).stickers.tr, undefined); assert(/don't own/.test(JSON.stringify(it.calls)));
    await customize.handle(mk('ui:sk:tl:S', ['none'])); assert.strictEqual((await prefs.get('S')).stickers.tl, undefined, 'removed');
    await customize.handle(mk('ui:b:stclear:S')); assert.deepStrictEqual((await prefs.get('S')).stickers, { size: 'l' });
    it = mk('ui:b:sticker:Z'); it.user.id = 'Z'; await customize.handle(it); assert(/no stickers/.test(JSON.stringify(it.calls)));
    await prefs.set('S', { stickers: { tl: 'not_a_sticker', size: 'huge' } }); assert.deepStrictEqual((await prefs.get('S')).stickers, { size: 'l' }, 'junk refused');
  });
  await t('an older single sticker choice moves into a spot (hat → top left, others → bottom right)', async () => {
    await dbx.run("INSERT INTO ui_prefs (userId, sticker) VALUES ('OLD1', 'xm_x_hat'), ('OLD2', 'xm_x_snow')");
    assert.strictEqual((await prefs.get('OLD1')).stickers.tl, 'xm_x_hat'); assert.strictEqual((await prefs.get('OLD2')).stickers.br, 'xm_x_snow');
  });
  Date.now = realNow;

  if (R.available()) {
    console.log('Pictures');
    await t('profile cards render with each Christmas theme, background and sticker (saved to dev/out/)', async () => {
      const out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true });
      const data = { balance: 54500, chars: 98000, voiceMinutes: 2400, titles: [
        { titleId: 'event_christmas2026_star', earnedAt: 1.8e12 }, { titleId: 'event_christmas2026_gold', earnedAt: 1.79e12 }, { titleId: 'event_christmas2026_silver', earnedAt: 1.79e12 }, { titleId: 'event_christmas2026_bronze', earnedAt: 1.79e12 }] };
      const looks = [
        { theme: 'xm_cane', stickers: { tl: 'xm_x_hat', size: 'm' } }, { theme: 'xm_cocoa', stickers: { br: 'xm_x_pudding', tr: 'xm_x_snow', size: 's' } },
        { theme: 'xm_bauble', stickers: { tr: 'xm_x_hat', bl: 'xm_x_snow', size: 'l' } }, { theme: 'xm_pine', stickers: { tl: 'xm_x_hat', tr: 'xm_x_snow', bl: 'xm_x_pudding', br: 'xm_x_gift', size: 'm' } },
        { theme: 'midnight', bg: 'c_xm_pixelsnow', stickers: { tl: 'xm_x_hat', br: 'xm_x_gift', size: 'm' }, shape: 'rounded' }, { theme: 'midnight', bg: 'c_xm_neonsnow', stickers: { tr: 'xm_x_hat', bl: 'xm_x_snow', size: 'm' } },
        { theme: 'midnight', bg: 'c_xm_night', stickers: { tr: 'xm_x_hat', bl: 'xm_x_snow', size: 'm' }, shape: 'hex' },
      ];
      for (const l of looks) {
        const png = await profileCard.render({ name: 'Snow Fox', avatar: null, data, prefs: { ...themes.DEFAULTS, ...l } });
        assert(png.length > 5000);
        fs.writeFileSync(path.join(out, `christmas-${l.bg || l.theme}.png`), png);
      }
    });
  }

  console.log(`\n${failed ? '❌' : '✅'}  ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
