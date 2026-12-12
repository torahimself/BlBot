'use strict';
// Each member's card look (theme, accent colour, avatar shape, layout, featured title, about-me line).
// Stored in SQLite (economy.db → ui_prefs) so it survives restarts like the rest of the economy.

const dbx = require('../economy/engine/dbx');
const themes = require('./themes');
const backgrounds = require('./backgrounds');
const cosmetics = require('./cosmetics');

let ready = null;
function init() {
  if (!ready) {
    ready = dbx.run(`CREATE TABLE IF NOT EXISTS ui_prefs (
      userId TEXT PRIMARY KEY, theme TEXT, accent TEXT, shape TEXT, layout TEXT, featured TEXT, about TEXT, updatedAt INTEGER
    )`).then(() => dbx.run('ALTER TABLE ui_prefs ADD COLUMN bg TEXT').catch((e) => {      // older databases get the new column once
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    })).then(() => dbx.run('ALTER TABLE ui_prefs ADD COLUMN chips TEXT').catch((e) => {
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    })).then(() => dbx.run('ALTER TABLE ui_prefs ADD COLUMN sticker TEXT').catch((e) => {
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    })).then(() => dbx.run('ALTER TABLE ui_prefs ADD COLUMN stickers TEXT').catch((e) => {    // sticker spots + size (JSON)
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    })).then(() => dbx.run('ALTER TABLE ui_prefs ADD COLUMN frame TEXT').catch((e) => {     // avatar frame (cosmetics.js)
      if (!/duplicate column/i.test(String(e && e.message))) throw e;
    })).catch((err) => { ready = null; throw err; });
  }
  return ready;
}

// A sticker is a seasonal-shop item of kind 'extra' (Festive Hat, Gift Box …). Ownership is checked by the caller.
function isSticker(id) {
  if (!id) return false;
  const hit = require('../economy/seasonalShop').itemById(String(id));
  return !!(hit && hit.item.kind === 'extra');
}

/** { tl, tr, bl, br: sticker id, size: 's'|'m'|'l' } with only valid entries kept. */
function cleanStickers(v) {
  let o = v;
  if (typeof o === 'string') { try { o = JSON.parse(o); } catch (_) { o = null; } }
  const out = { size: 'm' };
  if (!o || typeof o !== 'object') return out;
  for (const sp of themes.STICKER_SPOTS) if (isSticker(o[sp.id])) out[sp.id] = String(o[sp.id]);
  if (themes.STICKER_SIZES.some(z => z.id === o.size)) out.size = o.size;
  return out;
}

function normalise(row) {
  const p = { ...themes.DEFAULTS };
  if (!row) return p;
  if (themes.byId(themes.THEMES, row.theme)) p.theme = row.theme;
  p.accent = themes.parseHex(row.accent);
  if (themes.byId(themes.SHAPES, row.shape)) p.shape = row.shape;
  if (themes.byId(themes.LAYOUTS, row.layout)) p.layout = row.layout;
  p.featured = row.featured || null;
  p.chips = String(row.chips || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 3);
  p.bg = row.bg && backgrounds.byId(row.bg) ? row.bg : null;
  p.about = themes.cleanAbout(row.about);
  p.sticker = isSticker(row.sticker) ? row.sticker : null;
  p.stickers = cleanStickers(row.stickers);
  // An older single «sticker» choice (before spots existed): a hat goes top left, anything else bottom right.
  if (p.sticker && !themes.STICKER_SPOTS.some(sp => p.stickers[sp.id]) && row.stickers == null) p.stickers[/hat/i.test(p.sticker) ? 'tl' : 'br'] = p.sticker;
  p.frame = row.frame && cosmetics.frameById(row.frame) ? row.frame : null;
  return p;
}

async function get(userId) {
  try {
    await init();
    return normalise(await dbx.get('SELECT * FROM ui_prefs WHERE userId = ?', [userId]));
  } catch (err) {
    console.error('[UI] prefs read failed:', err.message);
    return { ...themes.DEFAULTS };
  }
}

/** patch: any of theme / accent / shape / layout / featured / about. Invalid values are ignored. */
async function set(userId, patch = {}) {
  await init();
  const cur = await get(userId);
  const next = { ...cur };
  if ('theme' in patch && themes.byId(themes.THEMES, patch.theme)) next.theme = patch.theme;
  if ('accent' in patch) next.accent = patch.accent === null ? null : (themes.parseHex(patch.accent) || cur.accent);
  if ('shape' in patch && themes.byId(themes.SHAPES, patch.shape)) next.shape = patch.shape;
  if ('layout' in patch && themes.byId(themes.LAYOUTS, patch.layout)) next.layout = patch.layout;
  if ('featured' in patch) next.featured = patch.featured || null;
  if ('chips' in patch) next.chips = (Array.isArray(patch.chips) ? patch.chips : []).map(String).filter(s => /^[\w-]{1,60}$/.test(s)).filter((s, i, a) => a.indexOf(s) === i).slice(0, 3);
  if ('bg' in patch) next.bg = patch.bg && backgrounds.byId(patch.bg) ? patch.bg : null;   // (the caller checks the unlock)
  if ('about' in patch) next.about = themes.cleanAbout(patch.about);
  if ('sticker' in patch) next.sticker = isSticker(patch.sticker) ? patch.sticker : null;   // (the caller checks ownership)
  if ('stickers' in patch) {
    const ps = { ...(patch.stickers || {}) };
    if ('size' in ps && !themes.STICKER_SIZES.some(z => z.id === ps.size)) delete ps.size;   // a bad size keeps the current one
    next.stickers = cleanStickers({ ...cur.stickers, ...ps });
  }
  if ('frame' in patch) next.frame = patch.frame && cosmetics.frameById(patch.frame) ? patch.frame : null;   // (the caller checks the unlock)
  await dbx.run(
    `INSERT INTO ui_prefs (userId, theme, accent, shape, layout, featured, about, bg, chips, sticker, stickers, frame, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(userId) DO UPDATE SET theme = excluded.theme, accent = excluded.accent, shape = excluded.shape,
       layout = excluded.layout, featured = excluded.featured, about = excluded.about, bg = excluded.bg, chips = excluded.chips, sticker = excluded.sticker, stickers = excluded.stickers, frame = excluded.frame, updatedAt = excluded.updatedAt`,
    [userId, next.theme, next.accent, next.shape, next.layout, next.featured, next.about, next.bg || null, (next.chips || []).join(',') || null, next.sticker || null, JSON.stringify(next.stickers || { size: 'm' }), next.frame || null, Date.now()]
  );
  return next;
}

async function reset(userId) {
  await init();
  await dbx.run('DELETE FROM ui_prefs WHERE userId = ?', [userId]);
  return { ...themes.DEFAULTS };
}

module.exports = { get, set, reset, init };
