'use strict';
// Pictures for /buy, so members see what they are buying:
//   gallery()  every item of a shop in one grid (swatch, name, price)
//   item()     one item on the member's own card / avatar, shown before they pay
// Both return a WebP buffer, or null when pictures are not available or something fails (the menu then stays text only).

const R = require('./render');
const themes = require('./themes');
const backgrounds = require('./backgrounds');
const cosmetics = require('./cosmetics');
const shopText = require('../economy/shopText');

const themeFor = (item) => themes.THEMES.find(t => t.shop === item.id) || null;
const backgroundFor = (item) => backgrounds.all().find(b => b.unlock && b.unlock.shop === item.id) || null;
const frameFor = (item) => cosmetics.FRAMES.find(f => f.shop === item.id) || null;
const stickerSpot = (id) => (/hat/i.test(id) ? 'tl' : 'br');

async function guarded(what, fn) {
  if (!R.available()) return null;
  try { return await fn(); } catch (err) { console.error(`[Shop] ${what} picture failed:`, err.message); return null; }
}

// ── gallery ──────────────────────────────────────────────────────────────────
const SW = 440, SH = 200;                      // a swatch is painted at this size once, then scaled into its tile
const swatches = new Map();

/** The look of one item without any member data. Cached: it never changes while the bot runs. */
async function swatch(item) {
  if (swatches.has(item.id)) return swatches.get(item.id);
  const { c, g } = R.newCanvas(SW, SH);
  const theme = themeFor(item) || themes.themeOf('midnight');
  const accent = theme.accent, P = themes.palette(theme, accent);
  if (item.kind === 'background') {
    const bg = backgroundFor(item);
    const { c: big, g: bigG } = R.newCanvas(1100, 500);         // painted at card size, so its details keep their proportions
    if (!bg || !await backgrounds.paint(bigG, 1100, 500, bg.id, accent)) throw new Error(`no background for ${item.id}`);
    g.drawImage(big, 0, 0, SW, SH);
  } else {
    R.background(g, SW, SH, theme, accent);
    if (item.kind === 'theme') {                                // a tiny card: avatar ring, name line, two tiles
      R.fillRR(g, 18, 18, SW - 36, SH - 36, 18, P.panel, P.faint, 2);
      g.beginPath(); g.arc(80, 78, 36, 0, 7); g.fillStyle = P.track; g.fill(); g.strokeStyle = accent; g.lineWidth = 6; g.stroke();
      R.fillRR(g, 136, 54, 170, 18, 9, P.text); R.fillRR(g, 136, 84, 110, 14, 7, accent);
      R.fillRR(g, 40, 132, 170, 34, 10, P.tile, P.faint, 2); R.fillRR(g, 230, 132, 170, 34, 10, P.tile, P.faint, 2);
      R.fillRR(g, 54, 145, 90, 8, 4, accent); R.fillRR(g, 244, 145, 60, 8, 4, accent);
    } else if (item.kind === 'title') {
      const img = await R.emoji(item.emoji);
      const w = R.chip(g, { x: 0, y: 0, h: 60, label: item.name, img, size: 30, color: '#fff', draw: false });
      R.chip(g, { x: Math.max(8, (SW - w) / 2), y: (SH - 60) / 2, h: 60, label: item.name, img, size: 30, fill: 'rgba(245,197,24,0.18)', stroke: '#f5c518', color: P.text });
    } else if (item.kind === 'extra') {
      R.drawEmoji(g, await R.emoji(item.emoji), (SW - 150) / 2, (SH - 150) / 2, 150);
    } else if (item.kind === 'frame') {
      const f = frameFor(item);
      R.avatar(g, null, SW / 2, SH / 2 + 8, 120, { shape: 'circle', ring: accent, ringW: 4, bg: '#3a4070', label: ' ' });
      if (f) cosmetics.drawFrame(g, f.id, SW / 2, SH / 2 + 8, 120, 'circle', accent);
    }
  }
  swatches.set(item.id, c);
  return c;
}

/** items in shop order · owned = Set of item ids */
function gallery(items, owned, lang) {
  return guarded('gallery', async () => {
    const ar = lang === 'ar', cols = items.length > 12 ? 5 : 4, rows = Math.ceil(items.length / cols);
    const W = 1000, GAP = 12, tw = (W - GAP * (cols - 1)) / cols, sh = cols === 5 ? 72 : 80, th = sh + 68;
    const { c, g } = R.newCard(W, rows * th + (rows - 1) * GAP);
    for (let i = 0; i < items.length; i++) {
      const it = items[i], col = i % cols, x = (ar ? cols - 1 - col : col) * (tw + GAP), y = Math.floor(i / cols) * (th + GAP);
      const mine = owned.has(it.id), mid = x + tw / 2;
      R.fillRR(g, x, y, tw, th, 16, 'rgba(8,10,24,0.72)', mine ? '#57f287' : 'rgba(255,255,255,0.16)', 2);
      const sw = await swatch(it), k = Math.max(tw / SW, sh / SH), cw = tw / k, ch = sh / k;       // "cover"
      g.save(); R.rr(g, x + 1, y + 1, tw - 2, th - 2, 15); g.clip();
      g.drawImage(sw, (SW - cw) / 2, (SH - ch) / 2, cw, ch, x, y, tw, sh);
      g.restore();
      R.text(g, shopText.nameOf(it, lang), mid, y + sh + 28, { size: 25, minSize: 18, bold: true, align: 'center', maxW: tw - 14 });
      R.text(g, mine ? (ar ? 'مملوك' : 'Owned') : `${Number(it.price).toLocaleString('en-US')} ${ar ? 'عملة' : 'coins'}`, mid, y + sh + 55, { size: 23, align: 'center', maxW: tw - 14, color: mine ? '#57f287' : '#ffd166' });
    }
    return R.encode(c, 'webp');
  });
}

// ── one item, on the member ──────────────────────────────────────────────────
/** who = { name, avatar: loaded image | null } · data = views.profileData() · prefs = the member's own look */
function item(it, { who, data, prefs, lang }) {
  return guarded('item', async () => {
    const theme = themeFor(it), bg = backgroundFor(it), frame = frameFor(it);
    if (it.kind === 'extra' || it.kind === 'frame') {           // a close-up of the avatar, on the member's own background
      const W = 1100, H = 378, S = 236, cx = it.kind === 'extra' ? W * 0.34 : W / 2, cy = H / 2 + (it.id === 'cos_frame_gold' ? 12 : 4);
      const mine = themes.themeOf(prefs.theme), accent = themes.accentOf(prefs), P = themes.palette(mine, accent);
      const { c, g } = R.newCard(W, H);
      if (!(prefs.bg && await backgrounds.paint(g, W, H, prefs.bg, accent))) R.background(g, W, H, mine, accent);
      R.avatar(g, who.avatar, cx, cy, S, { shape: prefs.shape, ring: accent, ringW: 8, bg: P.track, label: who.name, labelColor: P.sub });
      if (frame) cosmetics.drawFrame(g, frame.id, cx, cy, S, prefs.shape, accent);
      else {
        await require('./profileCard').stickers(g, { stickers: { [stickerSpot(it.id)]: it.id, size: 'm' } }, cx, cy, S);
        R.fillRR(g, W * 0.68 - 110, H / 2 - 110, 220, 220, 32, 'rgba(8,10,24,0.6)', 'rgba(255,255,255,0.18)', 2);
        R.drawEmoji(g, await R.emoji(it.emoji), W * 0.68 - 75, H / 2 - 75, 150);
      }
      return R.encode(c, 'webp');
    }
    const look = { ...prefs, layout: 'header' };
    let shown = data;
    if (theme) Object.assign(look, { theme: theme.id, accent: null, bg: null });       // the colours alone, nothing of the member's on top
    else if (bg) look.bg = bg.id;
    else if (it.kind === 'title') {
      const shop = require('../economy/seasonalShop'), hit = shop.itemById(it.id), titleId = shop.titleIdOf(hit.shop, hit.item);
      shown = { ...data, titles: [...data.titles.filter(t => t.titleId !== titleId), { titleId, earnedAt: Date.now() }] };
      look.chips = [titleId];
    } else return null;
    return require('./profileCard').render({ name: who.name, avatar: who.avatar, data: shown, prefs: look, lang, format: 'webp' });
  });
}

module.exports = { gallery, item, swatch };
