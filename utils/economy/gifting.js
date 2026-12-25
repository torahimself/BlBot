'use strict';
// Gifting — used by /gift. Three ways to give:
//
//   • potion  hand one of your unused boost potions to someone (it keeps its rolled duration)
//   • buy     pay for a shop item (card colour, background, frame, bought title …) and it goes straight to them
//   • give    hand over a shop item you already own (it leaves your account and becomes theirs)
//
// Everything that changes two accounts at once runs as ONE database transaction with guards, so an item or
// potion can never be duplicated or lost, even if two gifts are sent in the same instant. Coins are taken
// atomically first and handed back if anything after fails. Every gift is written to `gift_log` (new table).
//
// Earned titles (milestones, event rewards, streak / game badges) can NOT be given — they are achievements.

const dbx = require('./engine/dbx');
const boosts = require('./engine/boosts');
const shopManager = require('./shopManager');
const seasonal = require('./seasonalShop');
const cosmetics = require('../ui/cosmetics');

let ready = null;
function init() {
  if (!ready) {
    ready = (async () => {
      await seasonal.init();      // makes sure shop_purchases exists
      await dbx.run(`CREATE TABLE IF NOT EXISTS gift_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, fromId TEXT, toId TEXT, kind TEXT, itemId TEXT, detail TEXT, coins INTEGER DEFAULT 0, at INTEGER
      )`);
      await dbx.run('CREATE INDEX IF NOT EXISTS idx_gift_log_to ON gift_log(toId)');
    })().catch((err) => { ready = null; throw err; });
  }
  return ready;
}

const num = (n) => Number(n).toLocaleString('en-US');
const KIND_LABEL = { title: 'title', theme: 'card colour', background: 'card background', frame: 'avatar frame', extra: 'card sticker' };
const KIND_LABEL_AR = { title: 'لقب', theme: 'لون بطاقة', background: 'خلفية بطاقة', frame: 'إطار صورة', extra: 'ملصق بطاقة' };

/**
 * Every shop item that exists, wherever it comes from. → { item, shopId, buyable, why, titleId }
 *   buyable: can it be bought right now (permanent cosmetics: always; seasonal: only while its shop is open)
 */
function findItem(itemId, now = Date.now()) {
  const c = cosmetics.catalogItem(itemId);
  if (c) return { item: c, shopId: 'cosmetics', buyable: true, why: '', titleId: null };
  const s = seasonal.itemById(itemId);
  if (s) {
    const isCurrent = seasonal.current() && seasonal.current().id === s.shop.id;
    const open = isCurrent && seasonal.phase(now, s.shop) === 'open';
    return {
      item: s.item, shopId: s.shop.id, buyable: open,
      why: open ? '' : `**${s.shop.name}** is closed, so this item can't be bought right now — but its owner can still give theirs away.`,
      titleId: s.item.kind === 'title' ? seasonal.titleIdOf(s.shop, s.item) : null,
    };
  }
  return null;
}

/** Items that can be bought right now (for the /gift buy list). */
function buyableItems(now = Date.now()) {
  const out = cosmetics.CATALOG.map(i => ({ ...i, shopId: 'cosmetics' }));
  const s = seasonal.current();
  if (s && seasonal.phase(now, s) === 'open') for (const i of s.items) out.push({ ...i, shopId: s.id });
  return out;
}

async function ownedIds(userId) { await init(); return seasonal.ownedIds(userId); }

async function logGift(fromId, toId, kind, itemId, detail, coins = 0) {
  await dbx.run('INSERT INTO gift_log (fromId, toId, kind, itemId, detail, coins, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [fromId, toId, kind, itemId, detail, coins, Date.now()]).catch((err) => console.error('[Gift] log failed:', err.message));
}

function checkPeople(fromId, toUser) {
  if (!toUser) return '❌ Pick someone to give it to.';
  if (toUser.bot) return '❌ Bots can\'t receive gifts.';
  if (toUser.id === fromId) return '❌ You can\'t gift yourself.';
  return null;
}

// ── Potions ──────────────────────────────────────────────────────────────────
async function myPotions(userId) { return boosts.inventory(userId); }

const potionLabel = (p) => `${(boosts.TYPES[p.type] || { label: p.type }).label} · ${p.hours}h`;

/** Moves one potion (by id) from → to. */
async function giftPotion(fromId, toUser, potionId) {
  await init();
  const bad = checkPeople(fromId, toUser); if (bad) return { ok: false, error: bad };
  const id = Number(potionId);
  if (!Number.isInteger(id)) return { ok: false, error: '❌ Pick one of your potions from the list.' };
  // Same per-user queue as activating a potion, so a potion can't be used and given at the same time.
  return dbx.exclusive('u:' + fromId, async () => {
    const p = await dbx.get('SELECT id, type, hours FROM potions WHERE id = ? AND userId = ?', [id, fromId]);
    if (!p) return { ok: false, error: '❌ That potion is not in your inventory any more.' };
    const r = await dbx.run('UPDATE potions SET userId = ?, source = ? WHERE id = ? AND userId = ?', [toUser.id, `gift:${fromId}`, id, fromId]);
    if (!r.changes) return { ok: false, error: '❌ That potion is not in your inventory any more.' };
    await logGift(fromId, toUser.id, 'potion', p.type, `${p.hours}h`);
    return { ok: true, label: potionLabel(p), potion: p };
  });
}

// ── Shop items ───────────────────────────────────────────────────────────────
/** Buys `itemId` for someone else, paid by `fromId`. */
async function buyFor(fromId, toUser, itemId, now = Date.now()) {
  await init();
  const bad = checkPeople(fromId, toUser); if (bad) return { ok: false, error: bad };
  const f = findItem(itemId, now);
  if (!f) return { ok: false, error: '❌ That item does not exist. Pick one from the list.' };
  if (!f.buyable) return { ok: false, error: '🔒 ' + f.why };
  const { item } = f;
  const toId = toUser.id;
  // Same queue key as the seasonal shop's own buy(), so a gift and a purchase for the same member never race.
  return dbx.exclusive(`shop:${toId}`, async () => {
    if ((await seasonal.ownedIds(toId)).includes(item.id)) return { ok: false, item, error: `✅ <@${toId}> already owns **${item.name}**.` };
    const paid = await shopManager.spendCoins(fromId, item.price);
    if (!paid) return { ok: false, item, error: `❌ You need **${num(item.price)}** coins for **${item.name}**. You have **${num(await shopManager.getBalance(fromId))}**.` };
    try {
      const r = await dbx.run('INSERT OR IGNORE INTO shop_purchases (userId, itemId, shopId, price, boughtAt) VALUES (?, ?, ?, ?, ?)', [toId, item.id, f.shopId, item.price, now]);
      if (!r.changes) { await shopManager.updateBalance(fromId, item.price); return { ok: false, item, error: `✅ <@${toId}> already owns **${item.name}**. You were not charged.` }; }
      if (f.titleId) await dbx.run("INSERT OR IGNORE INTO titles (userId, titleId, category, earnedAt) VALUES (?, ?, 'event', ?)", [toId, f.titleId, now]);
    } catch (err) {
      console.error('[Gift] buy failed, refunding:', err);
      await dbx.run('DELETE FROM shop_purchases WHERE userId = ? AND itemId = ? AND boughtAt = ?', [toId, item.id, now]).catch(() => {});
      await shopManager.updateBalance(fromId, item.price);
      return { ok: false, error: '⚠️ Something went wrong — you were not charged.' };
    }
    await logGift(fromId, toId, 'buy', item.id, item.name, item.price);
    return { ok: true, item, balance: await shopManager.getBalance(fromId) };
  });
}

/** Hands an owned shop item from → to. */
async function giveOwned(fromId, toUser, itemId) {
  await init();
  const bad = checkPeople(fromId, toUser); if (bad) return { ok: false, error: bad };
  const f = findItem(itemId);
  if (!f) return { ok: false, error: '❌ Pick one of your shop items from the list.' };
  const { item } = f;
  const toId = toUser.id;
  const [a, b] = [fromId, toId].sort();
  return dbx.exclusive(`shop:${a}`, () => dbx.exclusive(`shop:${b}`, async () => {
    const mine = await seasonal.ownedIds(fromId);
    if (!mine.includes(item.id)) return { ok: false, item, error: `❌ You don't own **${item.name}**.` };
    if ((await seasonal.ownedIds(toId)).includes(item.id)) return { ok: false, item, error: `✅ <@${toId}> already owns **${item.name}**.` };
    const L = dbx.lit, it = L(item.id), from = L(fromId), to = L(toId);
    // One transaction: the move only happens if the giver still has it AND the receiver doesn't.
    let sql =
      `DELETE FROM shop_purchases WHERE userId = ${from} AND itemId = ${it} AND NOT EXISTS (SELECT 1 FROM shop_purchases WHERE userId = ${to} AND itemId = ${it});\n` +
      `INSERT INTO shop_purchases (userId, itemId, shopId, price, boughtAt) SELECT ${to}, ${it}, ${L(f.shopId)}, 0, ${L(Date.now())} WHERE changes() > 0;\n`;
    if (f.titleId) {
      sql += `DELETE FROM titles WHERE userId = ${from} AND titleId = ${L(f.titleId)} AND EXISTS (SELECT 1 FROM shop_purchases WHERE userId = ${to} AND itemId = ${it});\n` +
             `INSERT OR IGNORE INTO titles (userId, titleId, category, earnedAt) SELECT ${to}, ${L(f.titleId)}, 'event', ${L(Date.now())} WHERE EXISTS (SELECT 1 FROM shop_purchases WHERE userId = ${to} AND itemId = ${it});\n`;
    }
    await dbx.atomic(sql);
    const moved = (await seasonal.ownedIds(toId)).includes(item.id) && !(await seasonal.ownedIds(fromId)).includes(item.id);
    if (!moved) return { ok: false, error: '⚠️ Nothing was moved — please try again.' };
    await unequip(fromId, item, f.titleId).catch((err) => console.error('[Gift] unequip failed:', err.message));
    await logGift(fromId, toId, 'give', item.id, item.name);
    return { ok: true, item };
  }));
}

// After giving an item away, stop using it on the giver's own card.
async function unequip(userId, item, titleId) {
  const prefsStore = require('../ui/prefs');
  const themes = require('../ui/themes');
  const backgrounds = require('../ui/backgrounds');
  const p = await prefsStore.get(userId);
  const patch = {};
  const th = themes.byId(themes.THEMES, p.theme);
  if (th && th.shop === item.id) patch.theme = themes.DEFAULTS.theme;
  const bg = p.bg && backgrounds.byId(p.bg);
  if (bg && bg.unlock && bg.unlock.shop === item.id) patch.bg = null;
  const fr = p.frame && cosmetics.frameById(p.frame);
  if (fr && fr.shop === item.id) patch.frame = null;
  if (p.sticker && p.sticker === item.id) patch.sticker = null;
  if (titleId && (p.chips || []).includes(titleId)) patch.chips = p.chips.filter(c => c !== titleId);
  if (titleId && p.featured === titleId) patch.featured = null;
  if (Object.keys(patch).length) await prefsStore.set(userId, patch);
}

/** Owned items that can be given away (only ones the bot still knows about). */
async function giftableOwned(userId) {
  const ids = await ownedIds(userId);
  return ids.map(id => findItem(id)).filter(Boolean).map(f => ({ ...f.item, shopId: f.shopId }));
}

module.exports = {
  init, findItem, buyableItems, giftableOwned, myPotions, potionLabel,
  giftPotion, buyFor, giveOwned, KIND_LABEL, KIND_LABEL_AR,
};
