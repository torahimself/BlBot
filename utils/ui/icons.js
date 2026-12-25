'use strict';
// BlBot's icon set: free pixel-art packs (assests/icons/src/pack.json, see assests/icons/CREDITS.md), with
// code-drawn sprites (./pixel.js) as the fallback for any icon the packs don't cover.
// Every icon is a 24x24 sprite: dark outline, drop shadow, light/mid/dark shading; rarity adds sparkles.
//
//   • On the picture cards a title's `emoji` can be "ico:<name>"; render.js's emoji() paints it from here.
//   • In plain Discord text (embeds, menus) a custom picture cannot be shown unless it is a real Discord emoji:
//     run `node dev/make-icons.js`, upload the PNGs from assets/icons/ as emojis (Server Settings → Emoji, or the
//     bot's Developer Portal → Emoji), then paste their ids into assets/icons/emoji-ids.json. Until then the text
//     simply has no emoji for that title (never a stock one).

const fs = require('fs');
const path = require('path');

const PREFIX = 'ico:';
const isIcon = (e) => typeof e === 'string' && e.startsWith(PREFIX);
const nameOf = (e) => String(e).slice(PREFIX.length);

const ICONS = {
  // name:       [sprite,     main,      accent,    rarity]
  // seasonal shop titles
  leafwalk:  ['leaf',     '#ff9f2e', '#c2410c', 'bronze'],
  harvest:   ['moon',     '#ffd98a', '#b45309', 'silver'],
  emberkeep: ['flame',    '#ff6a2b', '#b91c1c', 'gold'],
  sovereign: ['crown',    '#fbbf24', '#7c2d12', 'legend'],
  // streak badges
  st_spark:  ['star',     '#ffd166', '#f59e0b', 'bronze'],
  st_flame:  ['flame',    '#ff9f1c', '#d00000', 'bronze'],
  st_comet:  ['comet',    '#6ec8ff', '#4f46e5', 'silver'],
  st_moon:   ['crescent', '#a5b4fc', '#4338ca', 'silver'],
  st_bolt:   ['bolt',     '#ffe14d', '#d97706', 'gold'],
  st_ring:   ['ring',     '#34d399', '#065f46', 'gold'],
  st_wings:  ['wings',    '#fff1d6', '#f59e0b', 'legend'],
  st_sun:    ['sun',      '#ff9a1f', '#dc2626', 'legend'],
  // game badges
  g_medal:   ['medal',    '#ef4444', '#2563eb', 'bronze'],
  g_star:    ['star',     '#7cc4ff', '#1d4ed8', 'silver'],
  g_arena:   ['arena',    '#c4b5fd', '#7c3aed', 'gold'],
  g_trophy:  ['trophy',   '#fde68a', '#b45309', 'legend'],
  g_party:   ['confetti', '#ff6fb5', '#38bdf8', 'bronze'],
  g_pad:     ['pad',      '#34d399', '#047857', 'silver'],
  g_flag:    ['flag',     '#f43f5e', '#9f1239', 'silver'],
  g_compass: ['compass',  '#67e8f9', '#0e7490', 'silver'],
  g_quill:   ['quill',    '#c084fc', '#6b21a8', 'silver'],
  g_wheel:   ['wheel',    '#fdba74', '#c2410c', 'silver'],
  g_masks:   ['masks',    '#f472b6', '#7c3aed', 'silver'],
  g_bolt:    ['bolt',     '#7df9a8', '#0d9488', 'silver'],
  g_chain:   ['chain',    '#a7f3d0', '#0f766e', 'silver'],
  g_beads:   ['beads',    '#38bdf8', '#f472b6', 'silver'],
  g_target:  ['target',   '#ef4444', '#9f1239', 'gold'],
  // shop colours / backgrounds (menu icons)
  s_copper:  ['coin',     '#e08a4e', '#2a8c80', 'silver'],
  s_ink:     ['drop',     '#e11d48', '#4c0519', 'silver'],
  s_slick:   ['slick',    '#a855f7', '#14b8a6', 'silver'],
  s_lantern: ['lantern',  '#fb923c', '#9a3412', 'silver'],
  s_veins:   ['leaf',     '#2dd4bf', '#115e59', 'silver'],
  s_eclipse: ['eclipse',  '#fbbf24', '#451a03', 'gold'],
  s_glass:   ['gem',      '#f472b6', '#4338ca', 'silver'],
  s_season:  ['leaf',     '#ffb347', '#b45309', 'gold'],
  // gothic / cute extras — not used by the bot yet, ready for titles, badges and shop items
  x_heart:   ['heart',    '#ff5fa2', '#c01a63', 'bronze'],
  x_heartd:  ['heartdark', '#4a3560', '#ff5fa2', 'bronze'],
  x_skull:   ['skull',    '#f3e8d2', '#7c3aed', 'silver'],
  x_bat:     ['bat',      '#7c3aed', '#c084fc', 'silver'],
  x_cauldron:['cauldron', '#4ade80', '#166534', 'silver'],
  x_potion:  ['potion',   '#e879f9', '#7e22ce', 'bronze'],
  x_hat:     ['hat',      '#8b5cf6', '#5b21b6', 'silver'],
  x_orb:     ['orb',      '#c084fc', '#4c1d95', 'gold'],
  x_ghost:   ['ghost',    '#ffffff', '#f472b6', 'bronze'],
  x_cat:     ['cat',      '#4b3a63', '#f472b6', 'silver'],
  x_candle:  ['candle',   '#f3e8d2', '#fb923c', 'bronze'],
  x_shroom:  ['shroom',   '#ef4444', '#fff', 'bronze'],
  x_rose:    ['rose',     '#e11d48', '#9f1239', 'silver'],
  x_coffin:  ['coffin',   '#a0602a', '#5b3416', 'silver'],
  x_book:    ['book',     '#7c3aed', '#4c1d95', 'gold'],
  // everyday icons used on the profile / inventory cards (replace stock emoji)
  x_coins:   ['coin',     '#e08a4e', '#2a8c80', 'bronze'],   // money bag (pack)
  x_dagger:  ['dagger',   '#c4cfe2', '#be123c', 'gold'],
  x_coin:    ['coin',     '#ffd24a', '#a3501a', 'bronze'],   // single gold coin (pack)
  x_hourglass:['hourglass','#ffd98a', '#b45309', 'bronze'],
  x_scroll:  ['book',     '#e5d3a3', '#92400e', 'bronze'],
  x_pumpkin: ['pumpkin',  '#ff8a1f', '#c2410c', 'bronze'],
  x_shield:  ['shield',   '#4aa8ff', '#1e3a8a', 'bronze'],
  x_web:     ['web',      '#f3e8d2', '#3b2a4f', 'bronze'],
  x_candy:   ['candy',    '#ff5fa2', '#38bdf8', 'bronze'],
  x_dice:    ['dice',     '#ef4444', '#fff', 'bronze'],
  x_medal1:  ['medal',    '#ef4444', '#2563eb', 'bronze'],
  x_medal2:  ['medal_s',  '#ef4444', '#2563eb', 'bronze'],
  x_medal3:  ['medal_b',  '#ef4444', '#2563eb', 'bronze'],
  // Christmas 2026 — ready for the seasonal shop / event (pictures from Caz's free Festive packs)
  xm_event:  ['star',     '#34d399', '#065f46', 'gold'],     // event icon (decorated tree)
  xm_shop:   ['gem',      '#ef4444', '#991b1b', 'gold'],     // Winter Market shop icon (gift)
  xm_t1:     ['star',     '#e5a15a', '#7a3a1e', 'bronze'],   // title: Gingerbread Pal
  xm_t2:     ['star',     '#ffffff', '#64748b', 'silver'],   // title: Snow Buddy
  xm_t3:     ['ring',     '#34d399', '#065f46', 'gold'],     // title: Wreath Keeper
  xm_t4:     ['star',     '#ffd24a', '#a3501a', 'legend'],   // title: Star of Winter
  xm_th1:    ['star',     '#ef4444', '#ffffff', 'silver'],   // theme: Candy Cane
  xm_th2:    ['coin',     '#b9682f', '#5a2410', 'silver'],   // theme: Hot Cocoa
  xm_th3:    ['orb',      '#62b4ff', '#1b3a8c', 'silver'],   // theme: Frosted Bauble
  xm_th4:    ['leaf',     '#34d399', '#065f46', 'silver'],   // theme: Snowy Pine
  xm_bg1:    ['star',     '#c4803c', '#582c16', 'gold'],     // background: Gingerbread House
  xm_bg2:    ['star',     '#ef4444', '#991b1b', 'gold'],     // background: Midnight Stocking
  xm_hat:    ['hat',      '#ef4444', '#ffffff', 'bronze'],   // extra: Santa hat
  xm_gift:   ['gem',      '#f472b6', '#9f1239', 'bronze'],   // extra: gift
  xm_snow:   ['star',     '#d0f4ff', '#2c70e2', 'bronze'],   // extra: snowflake
  xm_pudding:['coin',     '#7c2d12', '#fff', 'bronze'],      // extra: Christmas pudding
};
const names = () => Object.keys(ICONS);
const has = (e) => isIcon(e) && !!ICONS[nameOf(e)];

// Stock emoji that appear in data (titles, badges, card labels) → BlBot's own icons. render.js paints the icon instead.
// A target that is not in ICONS (e.g. x_headset, switched off for now) falls back to the stock emoji (Twemoji), so a badge is never empty.
const STOCK = {
  '💰': 'x_coins', '🪙': 'x_coin', '🎧': 'x_headset', '🔊': 'x_headset', '🎙': 'x_mic', '⌨': 'x_keys', '🔥': 'st_flame', '🎮': 'g_pad',
  '📅': 'x_calendar', '🏅': 'g_medal', '⚡': 'st_bolt', '🎃': 'x_pumpkin', '🛡': 'x_shield', '🕸': 'x_web', '🛋': 'x_couch',
  '📻': 'x_radio', '🍬': 'x_candy', '🎲': 'x_dice', '⏳': 'x_hourglass', '👑': 'x_crown', '🥇': 'x_medal1', '🥈': 'x_medal2',
  '🥉': 'x_medal3', '🔷': 'x_gem_b', '🔶': 'x_gem_o', '🟢': 'x_gem_g', '💎': 'g_star', '👻': 'x_ghost', '🏆': 'g_trophy',
  '🏛': 'g_arena', '🌌': 'st_moon', '🌋': 'emberkeep', '🗡': 'x_dagger', '⚔': 'x_dagger', '✒': 'g_quill', '🖋': 'g_quill',
  '🪶': 'g_quill', '📝': 'g_quill', '📜': 'x_scroll', '📖': 'x_book', '🎉': 'g_party', '✨': 'st_spark', '🎄': 'xm_event',
};
/** "ico:<name>" for a stock emoji we have our own icon for, else the emoji unchanged. */
function alias(e) {
  const k = String(e || '').replace(/\uFE0F/g, '');
  return STOCK[k] && ICONS[STOCK[k]] ? PREFIX + STOCK[k] : e;
}

// ── the painter: a pixel sprite scaled up with no smoothing ───────────────────────────────────────────────
const pixel = require('./pixel.js');
let cv = null;
const lib = () => cv || (cv = require('@napi-rs/canvas'));
const small = new Map();
const pathMod = require('path');
// the folder is «assets», but a misspelt «assests» upload also works (same as render.js)
const SRC_DIRS = ['assets', 'assests'].map(d => pathMod.join(__dirname, '..', '..', d, 'icons', 'src'));
/** A pack sprite (assests/icons/src/pack.json, raw RGBA, any square size) with rarity sparkles, or null if there is none. */
let packRaw = null;
function fromPack(name, tier) {
  if (!packRaw) {
    packRaw = {};
    for (const d of SRC_DIRS) { try { packRaw = JSON.parse(fs.readFileSync(pathMod.join(d, 'pack.json'), 'utf8')); break; } catch { /* try the next folder */ } }
  }
  if (!packRaw[name]) return null;
  const buf = Buffer.from(packRaw[name], 'base64');
  const n = Math.round(Math.sqrt(buf.length / 4));           // 32 (Caz) or 34 (7Soul)
  if (n * n * 4 !== buf.length) return null;
  const cv = lib(), c = cv.createCanvas(n, n), g = c.getContext('2d');
  const im = g.createImageData(n, n); im.data.set(buf); g.putImageData(im, 0, 0);
  const spark = (cx, cy) => { g.fillStyle = '#fff6c4'; for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) g.fillRect(cx + dx, cy + dy, 1, 1); g.fillStyle = '#ffffff'; g.fillRect(cx, cy, 1, 1); };
  const e = n - 3;
  if (tier === 'silver' || tier === 'gold' || tier === 'legend') spark(e, 2);
  if (tier === 'gold' || tier === 'legend') spark(2, e);
  if (tier === 'legend') spark(2, 2);
  return c;
}
function sprite(name) {
  if (small.has(name)) return small.get(name);
  const def = ICONS[name]; let c = null;
  if (def) {
    c = fromPack(name, def[3]);
    if (!c) {
      const px = pixel.sprite(def[0], def[1], def[2], def[3]);
      if (px) { c = lib().createCanvas(pixel.N, pixel.N); const g = c.getContext('2d'); const im = g.createImageData(pixel.N, pixel.N); for (let y = 0; y < pixel.N; y++) for (let x = 0; x < pixel.N; x++) { const p = px[y][x]; if (!p) continue; const i = (y * pixel.N + x) * 4; im.data[i] = p[0]; im.data[i + 1] = p[1]; im.data[i + 2] = p[2]; im.data[i + 3] = p[3]; } g.putImageData(im, 0, 0); }
    }
  }
  small.set(name, c); return c;
}
/** Paints icon `name` onto canvas context g inside the square (x, y, size), crisp (nearest-neighbour). */
function paint(g, name, x, y, size) {
  const c = sprite(name); if (!c) return false;
  const was = g.imageSmoothingEnabled; g.imageSmoothingEnabled = false;
  g.drawImage(c, x, y, size, size);
  g.imageSmoothingEnabled = was;
  return true;
}

// ── Discord side: a real custom emoji, if the owner uploaded one and listed its id ─
let idMap = null;
function ids() {
  if (idMap) return idMap;
  idMap = {};
  for (const dir of ['assets', 'assests']) {
    try { idMap = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', dir, 'icons', 'emoji-ids.json'), 'utf8')); break; } catch (_) { /* try the other spelling */ }
  }
  return idMap;
}
/** For plain Discord text: "<:name:id>" when mapped, '' when not. Stock emoji pass through unchanged. */
function text(e) {
  if (!isIcon(e)) return e || '';
  const id = ids()[nameOf(e)];
  return id ? `<:bl_${nameOf(e).replace(/[^a-z0-9_]/gi, '_')}:${id}>` : '';
}
/** For a select-menu / button .setEmoji(): { id, name } when mapped, undefined when not (so nothing is shown). */
function component(e) {
  if (!isIcon(e)) return e || undefined;
  const id = ids()[nameOf(e)];
  return id ? { id: String(id), name: `bl_${nameOf(e).replace(/[^a-z0-9_]/gi, '_')}` } : undefined;
}
const _resetIds = () => { idMap = null; };

// The picture cards show an icon at 40-190 px, so they use a smooth 8× enlargement; paint() keeps the blocky look for
// the emoji files made by dev/make-icons.js.
const large = new Map();
/** Icon `name` as a large canvas with smooth edges, or null. */
function smooth(name) {
  if (large.has(name)) return large.get(name);
  const s = sprite(name); let c = null;
  if (s) {
    const big = require('./smoothPixels.js').enlarge(s.getContext('2d').getImageData(0, 0, s.width, s.height).data, s.width);
    c = lib().createCanvas(big.size, big.size); const g = c.getContext('2d');
    const im = g.createImageData(big.size, big.size); im.data.set(big.data); g.putImageData(im, 0, 0);
  }
  large.set(name, c); return c;
}

module.exports = { smooth, alias, isIcon, nameOf, has, names, paint, text, component, ICONS, PREFIX, _resetIds };
