'use strict';
// Permanent card cosmetics sold in /buy → 🎨 Cosmetics (always open, unlike the seasonal shop).
//
//   • THEMES       appended to themes.THEMES      (gated by `shop` = the item id, like the seasonal colours)
//   • BACKGROUNDS  appended to backgrounds.all()   (gated by unlock { shop: item id })
//   • FRAMES       a decorative ring drawn around the avatar on the profile card (prefs.frame)
//   • CATALOG      what /buy lists, with prices
//
// Ownership is stored in the same `shop_purchases` table as the seasonal shop (shopId 'cosmetics'), so
// owned items are kept forever and work everywhere the seasonal ones already do (Customize, gifting).
// This file must NOT require themes.js / backgrounds.js (they require it).

const R = require('./render');

const rgba = R.rgba;
const base = (g, W, H, a, b, ang = 0.9) => { const x = Math.cos(ang) * W, y = Math.sin(ang) * H; const gr = g.createLinearGradient(W / 2 - x / 2, H / 2 - y / 2, W / 2 + x / 2, H / 2 + y / 2); gr.addColorStop(0, a); gr.addColorStop(1, b); g.fillStyle = gr; g.fillRect(0, 0, W, H); };
const glow = (g, x, y, r, color, a) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, rgba(color, a)); gr.addColorStop(1, rgba(color, 0)); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };

// ── Card colours (themes) ────────────────────────────────────────────────────
const THEMES = [
  { id: 'cos_neon',  label: 'Neon Arcade', emoji: '🕹️', dark: true,  bg: ['#06010f', '#1d0636'], pattern: 'grid',   accent: '#ff2bd6', shop: 'cos_theme_neon' },
  { id: 'cos_abyss', label: 'Abyss',       emoji: '🫧', dark: true,  bg: ['#000610', '#002a4a'], pattern: 'rings',  accent: '#00c2e0', shop: 'cos_theme_abyss' },
  { id: 'cos_lava',  label: 'Lava Flow',   emoji: '🌋', dark: true,  bg: ['#140000', '#5a1400'], pattern: 'shards', accent: '#ff6a00', shop: 'cos_theme_lava' },
  { id: 'cos_ivory', label: 'Ivory & Gold', emoji: '🤍', dark: false, bg: ['#fbf7ee', '#e6d6b4'], pattern: 'diag',   accent: '#a8780b', shop: 'cos_theme_ivory' },
  { id: 'cos_mint',  label: 'Mint Chip',   emoji: '🍃', dark: false, bg: ['#ebfff6', '#b9eed7'], pattern: 'hex',    accent: '#0d8f62', shop: 'cos_theme_mint' },
];

// ── Card backgrounds (drawn by code, no files) ───────────────────────────────
const BACKGROUNDS = [
  { id: 'cos_aurora', label: 'Northern Lights', emoji: '🌌', unlock: { shop: 'cos_bg_aurora' }, draw(g, W, H, rnd) {
    base(g, W, H, '#020814', '#0a1f33', 1.4);
    for (let band = 0; band < 4; band++) {
      const col = ['#3dffa8', '#29d3ff', '#9b6bff', '#3dffa8'][band];
      for (let x = 0; x < W; x += 6) {
        const y = H * (0.18 + band * 0.09) + Math.sin(x / 140 + band * 1.3) * 40 + Math.sin(x / 47 + band) * 10;
        const gr = g.createLinearGradient(x, y - 10, x, y + 150);
        gr.addColorStop(0, rgba(col, 0)); gr.addColorStop(0.15, rgba(col, 0.20 - band * 0.03)); gr.addColorStop(1, rgba(col, 0));
        g.fillStyle = gr; g.fillRect(x, y - 10, 6, 160);
      }
    }
    for (let i = 0; i < 120; i++) { g.fillStyle = rgba('#ffffff', 0.2 + rnd() * 0.6); g.beginPath(); g.arc(rnd() * W, rnd() * H * 0.6, 0.5 + rnd() * 1.6, 0, 7); g.fill(); }
    g.fillStyle = '#01050c'; g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 40) g.lineTo(x, H * 0.84 - Math.abs(Math.sin(x / 210)) * 70 - rnd() * 18);
    g.lineTo(W, H); g.closePath(); g.fill();
  } },
  { id: 'cos_dunes', label: 'Desert Night', emoji: '🏜️', unlock: { shop: 'cos_bg_dunes' }, draw(g, W, H, rnd) {
    base(g, W, H, '#0b0c2a', '#3a2252', 1.57);
    glow(g, W * 0.6, H * 0.2, 140, '#fff2c4', 0.55);
    g.fillStyle = '#fff6d8'; g.beginPath(); g.arc(W * 0.6, H * 0.2, 46, 0, 7); g.fill();
    g.fillStyle = '#2a1f4a'; g.beginPath(); g.arc(W * 0.6 + 18, H * 0.2 - 8, 42, 0, 7); g.fill();
    for (let i = 0; i < 90; i++) { g.fillStyle = rgba('#ffffff', 0.15 + rnd() * 0.6); g.beginPath(); g.arc(rnd() * W, rnd() * H * 0.55, 0.5 + rnd() * 1.4, 0, 7); g.fill(); }
    const dune = (y0, amp, len, c1, c2, ph) => { const gr = g.createLinearGradient(0, y0 - amp, 0, H); gr.addColorStop(0, c1); gr.addColorStop(1, c2); g.fillStyle = gr; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 10) g.lineTo(x, y0 + Math.sin(x / len + ph) * amp); g.lineTo(W, H); g.closePath(); g.fill(); };
    dune(H * 0.62, 30, 160, '#8a5a3c', '#3b2230', 0.4);
    dune(H * 0.74, 36, 120, '#c4845a', '#5a3328', 2.1);
    dune(H * 0.88, 26, 200, '#e0a774', '#7a4630', 4.0);
  } },
  { id: 'cos_circuit', label: 'Circuit Board', emoji: '🔌', unlock: { shop: 'cos_bg_circuit' }, draw(g, W, H, rnd) {
    base(g, W, H, '#021208', '#06301c', 1.0);
    glow(g, W * 0.3, H * 0.4, W * 0.5, '#21ff8a', 0.10);
    g.lineWidth = 3; g.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      let x = Math.round(rnd() * W / 24) * 24, y = Math.round(rnd() * H / 24) * 24;
      g.strokeStyle = rgba(rnd() > 0.85 ? '#ffd23f' : '#3dff9a', 0.18 + rnd() * 0.35);
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { if (rnd() > 0.5) x += (rnd() > 0.5 ? 1 : -1) * 24 * (1 + Math.floor(rnd() * 4)); else y += (rnd() > 0.5 ? 1 : -1) * 24 * (1 + Math.floor(rnd() * 3)); g.lineTo(x, y); }
      g.stroke();
      g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill();
    }
    for (let i = 0; i < 6; i++) { const x = rnd() * (W - 120), y = rnd() * (H - 70); g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(x, y, 110, 60); g.strokeStyle = 'rgba(61,255,154,0.35)'; g.lineWidth = 2; g.strokeRect(x, y, 110, 60); }
  } },
  { id: 'cos_koi', label: 'Koi Pond', emoji: '🐟', unlock: { shop: 'cos_bg_koi' }, draw(g, W, H, rnd) {
    base(g, W, H, '#03222a', '#0a4a4f', 0.6);
    g.strokeStyle = 'rgba(180,255,250,0.10)'; g.lineWidth = 2;
    for (const [cx, cy] of [[0.15, 0.25], [0.6, 0.7], [0.85, 0.3]]) for (let r = 20; r < 260; r += 26) { g.beginPath(); g.arc(W * cx, H * cy, r, 0, 7); g.stroke(); }
    for (let i = 0; i < 7; i++) {
      const x = rnd() * W, y = rnd() * H, a = rnd() * 6.28, s = 28 + rnd() * 18;
      g.save(); g.translate(x, y); g.rotate(a);
      g.fillStyle = rgba(rnd() > 0.5 ? '#ff7a2e' : '#ffffff', 0.75);
      g.beginPath(); g.ellipse(0, 0, s, s * 0.38, 0, 0, 7); g.fill();
      g.beginPath(); g.moveTo(-s * 0.9, 0); g.lineTo(-s * 1.5, -s * 0.35); g.lineTo(-s * 1.4, s * 0.35); g.closePath(); g.fill();
      g.fillStyle = 'rgba(230,60,30,0.7)'; g.beginPath(); g.arc(s * 0.2, -s * 0.05, s * 0.18, 0, 7); g.fill();
      g.restore();
    }
    for (let i = 0; i < 5; i++) { const x = rnd() * W, y = rnd() * H, r = 34 + rnd() * 24; g.fillStyle = 'rgba(60,170,90,0.55)'; g.beginPath(); g.arc(x, y, r, 0.3, 6.0); g.lineTo(x, y); g.closePath(); g.fill(); }
  } },
];

// ── Avatar frames ────────────────────────────────────────────────────────────
// `price` items are sold in /buy; `level` frames unlock by themselves at that profile level.
const FRAMES = [
  { id: 'silver',  label: 'Silver Ring',  emoji: '⚪', level: 5 },
  { id: 'gold',    label: 'Gold Crown',   emoji: '👑', shop: 'cos_frame_gold' },
  { id: 'neon',    label: 'Neon Glow',    emoji: '💡', shop: 'cos_frame_neon' },
  { id: 'flame',   label: 'Flames',       emoji: '🔥', shop: 'cos_frame_flame' },
  { id: 'frost',   label: 'Frost',        emoji: '❄️', shop: 'cos_frame_frost' },
  { id: 'holo',    label: 'Holographic',  emoji: '🌈', shop: 'cos_frame_holo' },
];
const frameById = (id) => FRAMES.find(f => f.id === id) || null;

/** Is this frame usable? ctx = { level, shopItems:[ids] } */
function frameUnlocked(f, ctx = {}) {
  if (!f) return false;
  if (f.shop) return (ctx.shopItems || []).includes(f.shop);
  if (f.level) return (ctx.level || 0) >= f.level;
  return true;
}
const describeFrame = (f, lang = 'en') => lang === 'ar' ? (f.shop ? 'متجر التجميل (/buy)' : f.level ? `الوصول للمستوى ${f.level}` : 'مجاني') : f.shop ? 'Cosmetics shop (/buy)' : f.level ? `Reach level ${f.level}` : 'Free';

// Same outline as render.avatar(), just a little bigger.
function shapePath(g, shape, cx, cy, r) {
  g.beginPath();
  if (shape === 'rounded') R.rr(g, cx - r, cy - r, r * 2, r * 2, r * 2 * 0.24);
  else if (shape === 'hex') { for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; const px = cx + Math.cos(a) * r * 1.04, py = cy + Math.sin(a) * r * 1.04; if (i) g.lineTo(px, py); else g.moveTo(px, py); } g.closePath(); }
  else g.arc(cx, cy, r, 0, Math.PI * 2);
}

/** Draws the frame around an avatar of `size` centred on cx, cy. Unknown / empty id = nothing. */
function drawFrame(g, id, cx, cy, size, shape = 'circle', accent = '#ffffff') {
  const f = frameById(id);
  if (!f) return;
  const r = size / 2 + 7;
  g.save();
  try {
    if (f.id === 'silver') {
      const gr = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      gr.addColorStop(0, '#f5f7fa'); gr.addColorStop(0.5, '#8f99a8'); gr.addColorStop(1, '#e3e8ef');
      shapePath(g, shape, cx, cy, r); g.strokeStyle = gr; g.lineWidth = 8; g.stroke();
    } else if (f.id === 'gold') {
      const gr = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      gr.addColorStop(0, '#fff1a8'); gr.addColorStop(0.45, '#d4a017'); gr.addColorStop(1, '#ffe27a');
      shapePath(g, shape, cx, cy, r); g.strokeStyle = gr; g.lineWidth = 10; g.stroke();
      // a small crown on top
      const w = size * 0.42, h = size * 0.2, x0 = cx - w / 2, y0 = cy - r - h * 0.55;
      g.beginPath(); g.moveTo(x0, y0 + h); g.lineTo(x0, y0 + h * 0.25); g.lineTo(x0 + w * 0.25, y0 + h * 0.6); g.lineTo(cx, y0); g.lineTo(x0 + w * 0.75, y0 + h * 0.6); g.lineTo(x0 + w, y0 + h * 0.25); g.lineTo(x0 + w, y0 + h); g.closePath();
      g.fillStyle = gr; g.fill(); g.strokeStyle = '#7a5600'; g.lineWidth = 2; g.stroke();
      for (const t of [0, 0.5, 1]) { g.fillStyle = '#e8364f'; g.beginPath(); g.arc(x0 + w * t, y0 + (t === 0.5 ? 0 : h * 0.25), 4, 0, 7); g.fill(); }
    } else if (f.id === 'neon') {
      g.shadowColor = accent; g.shadowBlur = 26;
      shapePath(g, shape, cx, cy, r); g.strokeStyle = accent; g.lineWidth = 6; g.stroke();
      g.shadowBlur = 0; shapePath(g, shape, cx, cy, r); g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2; g.stroke();
    } else if (f.id === 'flame') {
      const n = 22;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, len = 16 + ((i * 7) % 5) * 4;
        const bx = cx + Math.cos(a) * (r - 2), by = cy + Math.sin(a) * (r - 2);
        const tx = cx + Math.cos(a - 0.08) * (r + len), ty = cy + Math.sin(a - 0.08) * (r + len);
        const gr = g.createLinearGradient(bx, by, tx, ty); gr.addColorStop(0, '#ffdd55'); gr.addColorStop(0.5, '#ff7a1a'); gr.addColorStop(1, 'rgba(230,40,10,0)');
        g.fillStyle = gr; g.beginPath();
        g.moveTo(cx + Math.cos(a - 0.16) * (r - 2), cy + Math.sin(a - 0.16) * (r - 2));
        g.quadraticCurveTo(tx, ty, cx + Math.cos(a + 0.16) * (r - 2), cy + Math.sin(a + 0.16) * (r - 2));
        g.closePath(); g.fill();
      }
      shapePath(g, shape, cx, cy, r - 2); g.strokeStyle = '#ff9a2a'; g.lineWidth = 5; g.stroke();
    } else if (f.id === 'frost') {
      shapePath(g, shape, cx, cy, r); g.strokeStyle = '#bfefff'; g.lineWidth = 6; g.stroke();
      g.strokeStyle = 'rgba(230,250,255,0.95)'; g.lineWidth = 2.5;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r, s = 11;
        for (let k = 0; k < 3; k++) { const b = k * Math.PI / 3; g.beginPath(); g.moveTo(x - Math.cos(b) * s, y - Math.sin(b) * s); g.lineTo(x + Math.cos(b) * s, y + Math.sin(b) * s); g.stroke(); }
      }
    } else if (f.id === 'holo') {
      const cols = ['#ff5ea8', '#ffb35e', '#fff25e', '#5effa1', '#5ed7ff', '#a65eff', '#ff5ea8'];
      let gr;
      if (typeof g.createConicGradient === 'function') { gr = g.createConicGradient(0, cx, cy); cols.forEach((c, i) => gr.addColorStop(i / (cols.length - 1), c)); }
      else { gr = g.createLinearGradient(cx - r, cy, cx + r, cy); cols.forEach((c, i) => gr.addColorStop(i / (cols.length - 1), c)); }
      g.shadowColor = 'rgba(255,255,255,0.6)'; g.shadowBlur = 12;
      shapePath(g, shape, cx, cy, r); g.strokeStyle = gr; g.lineWidth = 9; g.stroke();
    }
  } finally { g.restore(); }
}

// ── What /buy sells ──────────────────────────────────────────────────────────
const CATALOG = [
  { id: 'cos_theme_neon',  kind: 'theme', price: 7500, name: 'Neon Arcade',  emoji: '🕹️', blurb: 'Hot pink neon on a dark arcade grid.', nameAr: 'أركيد النيون', blurbAr: 'وردي نيون صارخ على شبكة أركيد داكنة.' },
  { id: 'cos_theme_abyss', kind: 'theme', price: 7500, name: 'Abyss',        emoji: '🫧', blurb: 'Deep-sea blue with soft ripples.', nameAr: 'الأعماق', blurbAr: 'أزرق أعماق البحر مع تموجات ناعمة.' },
  { id: 'cos_theme_lava',  kind: 'theme', price: 7500, name: 'Lava Flow',    emoji: '🌋', blurb: 'Cracked black rock and glowing orange.', nameAr: 'تدفق الحمم', blurbAr: 'صخر أسود متشقق وبرتقالي متوهج.' },
  { id: 'cos_theme_ivory', kind: 'theme', price: 9000, name: 'Ivory & Gold', emoji: '🤍', blurb: 'A light, elegant cream card with gold.', nameAr: 'عاجي وذهبي', blurbAr: 'بطاقة كريمية فاتحة وأنيقة مع الذهبي.' },
  { id: 'cos_theme_mint',  kind: 'theme', price: 9000, name: 'Mint Chip',    emoji: '🍃', blurb: 'A fresh light-green honeycomb card.', nameAr: 'نعناع', blurbAr: 'بطاقة خضراء فاتحة ومنعشة بنقشة خلية النحل.' },
  { id: 'cos_bg_aurora',   kind: 'background', price: 15000, name: 'Northern Lights', emoji: '🌌', blurb: 'Green and violet aurora over the mountains.', nameAr: 'الشفق القطبي', blurbAr: 'شفق أخضر وبنفسجي فوق الجبال.' },
  { id: 'cos_bg_dunes',    kind: 'background', price: 15000, name: 'Desert Night',    emoji: '🏜️', blurb: 'A crescent moon over golden dunes.', nameAr: 'ليل الصحراء', blurbAr: 'هلال فوق كثبان ذهبية.' },
  { id: 'cos_bg_circuit',  kind: 'background', price: 15000, name: 'Circuit Board',   emoji: '🔌', blurb: 'Glowing green traces and chips.', nameAr: 'لوحة إلكترونية', blurbAr: 'مسارات خضراء متوهجة وشرائح إلكترونية.' },
  { id: 'cos_bg_koi',      kind: 'background', price: 18000, name: 'Koi Pond',        emoji: '🐟', blurb: 'Koi fish and lily pads in a calm pond.', nameAr: 'بركة الكوي', blurbAr: 'أسماك كوي وأوراق زنبق في بركة هادئة.' },
  { id: 'cos_frame_gold',  kind: 'frame', price: 12000, name: 'Gold Crown frame',  emoji: '👑', blurb: 'A gold ring around your picture, with a crown.', nameAr: 'إطار التاج الذهبي', blurbAr: 'حلقة ذهبية حول صورتك مع تاج.' },
  { id: 'cos_frame_neon',  kind: 'frame', price: 10000, name: 'Neon Glow frame',   emoji: '💡', blurb: 'A glowing ring in your accent colour.', nameAr: 'إطار النيون', blurbAr: 'حلقة متوهجة بلونك المميز.' },
  { id: 'cos_frame_flame', kind: 'frame', price: 14000, name: 'Flames frame',      emoji: '🔥', blurb: 'Your picture, on fire.', nameAr: 'إطار اللهب', blurbAr: 'صورتك مشتعلة بالنار.' },
  { id: 'cos_frame_frost', kind: 'frame', price: 14000, name: 'Frost frame',       emoji: '❄️', blurb: 'An icy ring with snowflakes.', nameAr: 'إطار الصقيع', blurbAr: 'حلقة جليدية مع ندف ثلج.' },
  { id: 'cos_frame_holo',  kind: 'frame', price: 20000, name: 'Holographic frame', emoji: '🌈', blurb: 'A shimmering rainbow ring — the rarest frame.', nameAr: 'إطار الهولوغرام', blurbAr: 'حلقة لامعة بألوان قوس قزح، أندر إطار.' },
];
const catalogItem = (id) => CATALOG.find(i => i.id === id) || null;

module.exports = { THEMES, BACKGROUNDS, FRAMES, CATALOG, frameById, frameUnlocked, describeFrame, drawFrame, catalogItem };
