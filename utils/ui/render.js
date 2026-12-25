'use strict';
// Drawing toolkit for the picture cards (/profile, /inventory).
//   • @napi-rs/canvas is OPTIONAL. Without it available() is false and the bot keeps using its text embeds.
//   • The Arabic + Latin font (Cairo, OFL) and the emoji images (Twemoji, CC-BY 4.0) ship inside assets/, so the
//     cards look the same on any host — no system fonts needed.
//   • Everything here is pure drawing: no database, no Discord.

const fs = require('fs');
const path = require('path');

// The folder is «assets», but a misspelt «assests» upload also works.
const ASSETS = ['assets', 'assests']
  .map(n => path.join(__dirname, '..', '..', n))
  .find(d => { try { return require('fs').existsSync(path.join(d, 'fonts')); } catch (_) { return false; } })
  || path.join(__dirname, '..', '..', 'assets');
const FAMILY = 'BLCairo';

let mod;                    // undefined = not tried, null = unavailable
let fontsOk = false;
function canvas() {
  if (mod !== undefined) return mod;
  try { mod = process.env.BL_UI_FORCE_NONE ? null : require('@napi-rs/canvas'); } catch (_) { mod = null; }
  if (mod && !fontsOk) {
    try {
      const a = mod.GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts', 'Cairo-Regular.ttf'), FAMILY);
      const b = mod.GlobalFonts.registerFromPath(path.join(ASSETS, 'fonts', 'Cairo-Bold.ttf'), FAMILY);
      fontsOk = !!(a && b);
    } catch (_) { fontsOk = false; }
    if (!fontsOk) console.warn('[UI] could not load assets/fonts — Arabic text may look wrong. Make sure the assets/ folder was uploaded.');
  }
  return mod;
}
const available = () => !!canvas();

// ── emoji (Twemoji SVG → Image, cached) ──────────────────────────────────────
const emojiCache = new Map();
const cpsOf = (e) => [...String(e)].filter(c => c.codePointAt(0) !== 0xfe0f).map(c => c.codePointAt(0).toString(16)).join('-');
async function emoji(e) {
  e = require('./icons.js').alias(e);                        // stock emoji we have our own icon for
  if (require('./icons.js').isIcon(e)) {                    // BlBot's own drawn icons: "ico:<name>"
    const nm = require('./icons.js').nameOf(e), ck = 'ico:' + nm;
    if (emojiCache.has(ck)) return emojiCache.get(ck);
    const c = canvas() && require('./icons.js').has(e) ? require('./icons.js').smooth(nm) : null;
    emojiCache.set(ck, c);
    return c;
  }
  const key = cpsOf(e);
  if (!key) return null;
  if (emojiCache.has(key)) return emojiCache.get(key);
  let img = null;
  try {
    const file = path.join(ASSETS, 'emoji', key + '.svg');
    if (fs.existsSync(file)) img = await canvas().loadImage(fs.readFileSync(file));
  } catch (_) { img = null; }
  emojiCache.set(key, img);
  return img;
}

// ── avatar download (short timeout; null = draw initials instead) ────────────
// Discord sends a profile picture or emoji at 128 px unless asked for more; the cards draw them at up to 300.
const AVATAR_PX = 512;
function largeUrl(url) {
  try {
    const u = new URL(url);
    if (!/^(cdn|media)\.discordapp\.(com|net)$/.test(u.hostname) || !/^\/(avatars|guilds|icons|emojis)\//.test(u.pathname)) return url;
    if (!(Number(u.searchParams.get('size')) >= AVATAR_PX)) u.searchParams.set('size', String(AVATAR_PX));
    return u.href;
  } catch (_) { return url; }
}
async function loadAvatar(url, fetchImpl = globalThis.fetch) {
  if (!url || !canvas() || typeof fetchImpl !== 'function') return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetchImpl(largeUrl(url), { signal: ctl.signal });
    if (!res || !res.ok) return null;
    return await canvas().loadImage(Buffer.from(await res.arrayBuffer()));
  } catch (_) { return null; } finally { clearTimeout(timer); }
}

// ── small helpers ────────────────────────────────────────────────────────────
const ARABIC = /[؀-ۿݐ-ݿ]/;
const isArabic = (s) => { const a = (String(s).match(/[؀-ۿݐ-ݿ]/g) || []).length; const l = (String(s).match(/\p{L}/gu) || []).length; return l > 0 && a / l > 0.5; };
// Cairo has no emoji: an emoji typed in a name / about-me would show as an empty box, so it is left out.
// (The card's own icons are drawn as pictures by drawEmoji().)
const PICTO = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f\u20e3]/gu;
const plain = (str) => String(str == null ? '' : str).replace(PICTO, '').replace(/[ \t]{2,}/g, ' ').trim();
const font = (size, bold) => `${bold ? 'bold ' : ''}${Math.round(size)}px ${FAMILY}`;

function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
function mix(a, b, t) {
  const x = hexToRgb(a), y = hexToRgb(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
/** Readable text colour on top of a fill. */
function onColor(hex) { const [r, g, b] = hexToRgb(hex); return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#12141f' : '#ffffff'; }

function rr(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.arcTo(x + w, y, x + w, y + r, r);
  g.lineTo(x + w, y + h - r); g.arcTo(x + w, y + h, x + w - r, y + h, r);
  g.lineTo(x + r, y + h); g.arcTo(x, y + h, x, y + h - r, r);
  g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r); g.closePath();
}
function fillRR(g, x, y, w, h, r, fill, stroke, lw = 2) {
  rr(g, x, y, w, h, r);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
}

/**
 * Draws one line of text. opts: size, bold, color, align ('left'|'right'|'center'), maxW (shrinks, then «…»),
 * minSize, baseline ('alphabetic'|'middle'|'top'). Returns the drawn width.
 */
// Smallest type the picture cards use. Discord shows a ~1000 px card at about half size, so anything under ~22 px
// becomes unreadable in the chat; the cards' small labels are raised to this.
let MIN_SIZE = 22;
const sz = (n) => Math.max(n, MIN_SIZE);
function text(g, str, x, y, o = {}) {
  str = plain(str);
  let size = sz(o.size || 24);
  const min = o.minSize || Math.max(12, size * 0.6);
  g.textBaseline = o.baseline || 'alphabetic';
  g.direction = isArabic(str) ? 'rtl' : 'ltr';
  g.font = font(size, o.bold);
  let w = g.measureText(str).width;
  if (o.maxW) {
    while (w > o.maxW && size > min) { size -= 1; g.font = font(size, o.bold); w = g.measureText(str).width; }
    if (w > o.maxW) {
      const chars = [...str];
      while (chars.length > 1 && g.measureText(chars.join('') + '…').width > o.maxW) chars.pop();
      str = chars.join('').trimEnd() + '…'; w = g.measureText(str).width;
    }
  }
  const align = o.align || 'left';
  g.textAlign = 'left';
  const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
  g.fillStyle = o.color || '#fff';
  if (!fadedArabic(g, str, left, y, w, size, g.fillStyle)) g.fillText(str, left, y);
  g.direction = 'ltr';
  return w;
}
// Joined Arabic letters overlap a little, and with a see-through colour each overlap showed as a bright mark along the
// line. Such text is painted solid on a layer of its own, and the whole layer is then made see-through.
function fadedArabic(g, str, x, y, w, size, color) {
  const m = ARABIC.test(str) && /^rgba\((.+),\s*([\d.]+)\)$/.exec(String(color)), t = m && Number(m[2]) < 1 && g.getTransform();
  if (!t || t.b || t.c || t.a <= 0) return false;
  const x0 = Math.floor((x - size) * t.a + t.e), y0 = Math.floor((y - size * 2) * t.d + t.f);
  const { c, g: l } = newCanvas(Math.ceil((w + size * 2) * t.a) + 1, Math.ceil(size * 4 * t.d) + 1);
  l.setTransform(t.a, 0, 0, t.d, t.e - x0, t.f - y0);
  l.font = g.font; l.textBaseline = g.textBaseline; l.textAlign = 'left'; l.direction = g.direction;
  l.fillStyle = `rgb(${m[1]})`; l.fillText(str, x, y);
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha *= Number(m[2]); g.drawImage(c, x0, y0); g.restore();
  return true;
}
/** How far a line's ink reaches above and below its alphabetic baseline, at the size text() would draw it. */
function inkBox(g, str, size, bold) { str = plain(str); g.textBaseline = 'alphabetic'; g.direction = isArabic(str) ? 'rtl' : 'ltr'; g.font = font(sz(size), bold); const m = g.measureText(String(str)); g.direction = 'ltr'; return { asc: m.actualBoundingBoxAscent, desc: m.actualBoundingBoxDescent }; }
function measure(g, str, size, bold) { size = sz(size); str = plain(str); g.direction = isArabic(str) ? 'rtl' : 'ltr'; g.font = font(size, bold); const w = g.measureText(String(str)).width; g.direction = 'ltr'; return w; }

/** Word-wraps to at most maxLines lines (the last one gets «…»). */
function wrap(g, str, maxW, size, maxLines, bold) {
  const words = plain(str).split(/\s+/).filter(Boolean);
  const lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (measure(g, t, size, bold) <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (last.length > 1 && measure(g, last + '…', size, bold) > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = last.trimEnd() + '…';
  }
  return lines;
}

function drawEmoji(g, img, x, y, size) { if (img) g.drawImage(img, x, y, size, size); }

function bar(g, x, y, w, h, frac, color, track) {
  frac = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
  fillRR(g, x, y, w, h, h / 2, track);
  if (frac > 0) {
    const fw = Math.max(h, w * frac);
    const grad = g.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, mix(color, '#ffffff', 0.18)); grad.addColorStop(1, color);
    fillRR(g, x, y, Math.min(w, fw), h, h / 2, grad);
  }
}

/** A pill with an optional emoji and a label. Returns its width (0 when it does not fit in maxRight). */
function chip(g, { x, y, h = 40, label, img, size = 20, fill, stroke, color, bold = true, maxRight, draw = true }) {
  const pad = 14, ico = img ? h - 16 : 0;
  const tw = measure(g, label, size, bold);
  const w = pad + (ico ? ico + 8 : 0) + tw + pad;
  if (maxRight != null && x + w > maxRight) return 0;
  if (draw) {
    fillRR(g, x, y, w, h, h / 2, fill, stroke, 2);
    let cx = x + pad;
    if (ico) { drawEmoji(g, img, cx, y + 8, ico); cx += ico + 8; }
    text(g, label, cx, y + h / 2, { size, bold, color, baseline: 'middle' });
  }
  return w;
}

/** Avatar inside a shape ('circle' | 'rounded' | 'hex') with a ring; without an image: the initial. */
function avatar(g, img, cx, cy, size, { shape = 'circle', ring = '#fff', ringW = 6, bg = '#2b2f4a', label = '?', labelColor = '#ffffffcc' } = {}) {
  const r = size / 2;
  const path = () => {
    g.beginPath();
    if (shape === 'rounded') { rr(g, cx - r, cy - r, size, size, size * 0.24); }
    else if (shape === 'hex') { for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; const px = cx + Math.cos(a) * r * 1.04, py = cy + Math.sin(a) * r * 1.04; if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.closePath(); }
    else g.arc(cx, cy, r, 0, Math.PI * 2);
  };
  g.save();
  path(); g.fillStyle = bg; g.fill();
  g.save(); path(); g.clip();
  if (img) g.drawImage(img, cx - r, cy - r, size, size);
  else text(g, [...String(label)][0] || '?', cx, cy + size * 0.02, { size: size * 0.5, bold: true, color: labelColor, align: 'center', baseline: 'middle' });
  g.restore();
  path(); g.strokeStyle = ring; g.lineWidth = ringW; g.stroke();
  g.restore();
}

// ── backgrounds ──────────────────────────────────────────────────────────────
function seeded(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function background(g, W, H, theme, accent) {
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.bg[0]); if (theme.bg[2]) grad.addColorStop(0.55, theme.bg[2]); grad.addColorStop(1, theme.bg[1]);
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.85, H * 0.1, 10, W * 0.85, H * 0.1, W * 0.7);
  glow.addColorStop(0, rgba(accent, theme.dark ? 0.28 : 0.22)); glow.addColorStop(1, rgba(accent, 0));
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  const rnd = seeded(7);
  g.save();
  g.strokeStyle = rgba(theme.dark ? '#ffffff' : '#000000', 0.06); g.fillStyle = rgba(theme.dark ? '#ffffff' : '#000000', 0.07); g.lineWidth = 2;
  switch (theme.pattern) {
    case 'grid':
      for (let x = 0; x < W; x += 48) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
      for (let y = 0; y < H; y += 48) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      break;
    case 'waves':
      for (let k = 0; k < 7; k++) { g.beginPath(); for (let x = 0; x <= W; x += 8) { const y = H * (0.2 + k * 0.12) + Math.sin(x / 70 + k) * 16; if (x) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); }
      break;
    case 'stars':
      for (let i = 0; i < 70; i++) { const x = rnd() * W, y = rnd() * H, r = 1 + rnd() * 2.6; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
      break;
    case 'web':    // cobweb corner (Halloween)
      for (let a = 0; a <= 6; a++) { const ang = (a / 6) * (Math.PI / 2); g.beginPath(); g.moveTo(W, 0); g.lineTo(W - Math.cos(ang) * 420, Math.sin(ang) * 420); g.stroke(); }
      for (let r = 70; r <= 420; r += 70) { g.beginPath(); for (let a = 0; a <= 6; a++) { const ang = (a / 6) * (Math.PI / 2); const px = W - Math.cos(ang) * r * (a % 2 ? 0.93 : 1), py = Math.sin(ang) * r * (a % 2 ? 0.93 : 1); if (a) g.lineTo(px, py); else g.moveTo(px, py); } g.stroke(); }
      break;
    case 'scales': {            // overlapping fish / dragon scales
      const r = 30;
      for (let row = 0; row * r * 0.55 < H + r; row++) for (let col = -1; col * r * 2 < W + r * 2; col++) {
        const cx = col * r * 2 + (row % 2 ? r : 0), cy = row * r * 0.55;
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI); g.stroke();
      }
      break;
    }
    case 'shards':              // cracked glass: lines radiating from a point, joined by jagged rings
      for (let a = 0; a < 13; a++) { const ang = Math.PI * 2 * a / 13 + rnd() * 0.2; g.beginPath(); g.moveTo(W * 0.78, H * 0.3); g.lineTo(W * 0.78 + Math.cos(ang) * 900, H * 0.3 + Math.sin(ang) * 900); g.stroke(); }
      for (let r = 60; r < 700; r += 80 + rnd() * 30) { g.beginPath(); for (let a = 0; a <= 13; a++) { const ang = Math.PI * 2 * a / 13, rr = r * (0.9 + rnd() * 0.2); const px = W * 0.78 + Math.cos(ang) * rr, py = H * 0.3 + Math.sin(ang) * rr; if (a) g.lineTo(px, py); else g.moveTo(px, py); } g.stroke(); }
      break;
    case 'rings':               // ripples from a few drops
      for (const [cx, cy] of [[0.2, 0.3], [0.7, 0.75], [0.9, 0.2]]) for (let r = 24; r < 360; r += 30) { g.beginPath(); g.arc(W * cx, H * cy, r, 0, Math.PI * 2); g.stroke(); }
      break;
    case 'topo':                // contour-map lines
      for (let k = 0; k < 16; k++) { g.beginPath(); for (let x = 0; x <= W; x += 10) { const y = H * (0.05 + k * 0.065) + Math.sin(x / 90 + k * 0.7) * 18 + Math.sin(x / 33 + k) * 6; if (x) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); }
      break;
    case 'stripes':             // candy-cane diagonal bands
      g.fillStyle = rgba('#ffffff', 0.07);
      for (let x = -H; x < W; x += 90) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + 40, H); g.lineTo(x + 40 + H, 0); g.lineTo(x + H, 0); g.closePath(); g.fill(); }
      break;
    case 'snow':                // falling snow, a few bigger flakes
      g.fillStyle = rgba('#ffffff', 0.16);
      for (let i = 0; i < 110; i++) { const x = rnd() * W, y = rnd() * H, r = 1 + rnd() * 2.8; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = rgba('#ffffff', 0.12);
      for (let i = 0; i < 9; i++) { const x = rnd() * W, y = rnd() * H, r = 10 + rnd() * 14; for (let a = 0; a < 3; a++) { const ang = a * Math.PI / 3; g.beginPath(); g.moveTo(x - Math.cos(ang) * r, y - Math.sin(ang) * r); g.lineTo(x + Math.cos(ang) * r, y + Math.sin(ang) * r); g.stroke(); } }
      break;
    case 'bl': {               // BlBot's own: diagonal double lines + soft specks
      g.strokeStyle = 'rgba(255,255,255,0.07)'; g.lineWidth = 10;
      for (const off of [-0.15, 0.55]) { g.beginPath(); g.moveTo(W * off, H); g.lineTo(W * off + H, 0); g.stroke(); }
      g.strokeStyle = 'rgba(255,90,60,0.16)'; g.lineWidth = 3;
      for (const off of [-0.12, 0.58]) { g.beginPath(); g.moveTo(W * off + 18, H); g.lineTo(W * off + H + 18, 0); g.stroke(); }
      g.fillStyle = 'rgba(255,230,210,0.10)';
      for (let i = 0; i < 70; i++) { g.beginPath(); g.arc(rnd() * W, rnd() * H, 0.8 + rnd() * 1.8, 0, Math.PI * 2); g.fill(); }
      break;
    }
    case 'diag':
      for (let x = -H; x < W; x += 36) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.stroke(); }
      break;
    case 'hex': {
      const s = 34, h = s * Math.sqrt(3);
      for (let row = -1; row < H / h + 1; row++) for (let col = -1; col < W / (s * 3) + 1; col++) {
        const cx = col * s * 3 + (row % 2 ? s * 1.5 : 0), cy = row * h / 2 * 1;
        g.beginPath(); for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i; const px = cx + Math.cos(a) * s, py = cy + Math.sin(a) * s; if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.closePath(); g.stroke();
      }
      break;
    }
    default:       // 'dots'
      for (let x = 24; x < W; x += 36) for (let y = 24; y < H; y += 36) { g.beginPath(); g.arc(x, y, 1.8, 0, Math.PI * 2); g.fill(); }
  }
  g.restore();
}

function newCanvas(W, H) { const c = canvas().createCanvas(W, H); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; return { c, g }; }
// The cards are laid out in the same units as always (about 1000 wide) but painted with SCALE× as many pixels, so text
// and icons stay sharp on phones, high-DPI screens and when a member opens the picture.
const SCALE = Math.min(3, Math.max(1, Number(process.env.BL_PICTURE_SCALE) || 2));
/** A canvas for a W×H card. Draw in card units; put it on another card with drawImage(c, 0, 0, W, H). */
function newCard(W, H) {
  const { c, g } = newCanvas(Math.round(W * SCALE), Math.round(H * SCALE));
  g.scale(SCALE, SCALE);
  // Shadows ignore the canvas scale (that is how canvas works), so they are enlarged here.
  for (const prop of ['shadowBlur', 'shadowOffsetX', 'shadowOffsetY']) {
    let proto = g; while (proto && !Object.getOwnPropertyDescriptor(proto, prop)) proto = Object.getPrototypeOf(proto);
    const d = proto && Object.getOwnPropertyDescriptor(proto, prop);
    if (d && d.set) Object.defineProperty(g, prop, { configurable: true, get() { return d.get.call(g) / SCALE; }, set(v) { d.set.call(g, v * SCALE); } });
  }
  return { c, g };
}
function toPng(c) { return c.toBuffer('image/png'); }

/** The file to upload. WebP looks the same and is about 8× smaller than PNG, so big pictures still post quickly. */
function encode(c, format) { return format === 'webp' ? c.toBuffer('image/webp', 92) : toPng(c); }

module.exports = {
  available, canvas, FAMILY, plain, emoji, cpsOf, loadAvatar, isArabic, font, hexToRgb, rgba, mix, onColor,
  rr, fillRR, text, measure, inkBox, wrap, drawEmoji, bar, chip, avatar, background, newCanvas, newCard, SCALE, toPng, encode,
};
