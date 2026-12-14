'use strict';
// Turns a Discord embed (title, description, fields, footer, colour) into a picture in the /profile style:
// the member's own card background (or the default dark-purple → blue-purple gradient), a glass panel, and the
// text laid out with real emoji, Arabic right-to-left, inline fields as a grid of small cards.
//
//   await render(embedJson, { lang, bg, resolve })  →  PNG Buffer (null when canvas is unavailable)
//
// Only drawing lives here. utils/ui/pictureReplies.js decides which replies become pictures.

const fs = require('fs');
const path = require('path');
const R = require('./render');
const backgrounds = require('./backgrounds');

const MAX_W = 1000, MIN_W = 560;
const PAD = 26;              // panel margin
const IN = 36;               // text margin inside the panel
const MAX_H = 3000;

const C = {
  text: '#f4f1ff', muted: '#b8b0d9', faint: 'rgba(255,255,255,0.10)', card: 'rgba(255,255,255,0.055)',
  mention: '#c9b8ff', codeBg: 'rgba(167,139,250,0.20)', codeFg: '#ede6ff', quote: 'rgba(196,181,253,0.55)',
};
const SIZE = { title: 38, h1: 34, h2: 30, h3: 27, p: 24, small: 19, fname: 23, fval: 22, footer: 19, author: 21 };

// ── emoji ────────────────────────────────────────────────────────────────────
// Our own assets first; the full Twemoji set (assets/emoji-full) covers everything else.
const FULL = ['assets', 'assests'].map(n => path.join(__dirname, '..', '..', n, 'emoji-full')).find(d => fs.existsSync(d));
const extra = new Map();
async function emojiImg(e) {
  const key = R.cpsOf(e);
  if (extra.has(key)) return extra.get(key);
  let img = null;
  const f = FULL && path.join(FULL, key + '.svg');
  if (f && fs.existsSync(f)) { try { img = await R.canvas().loadImage(fs.readFileSync(f)); } catch (_) { img = null; } }
  if (!img) img = await R.emoji(e);
  extra.set(key, img);
  return img;
}
const customCache = new Map();
async function customEmoji(id, animated) {
  if (customCache.has(id)) return customCache.get(id);
  const img = await R.loadAvatar(`https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}?size=64`);
  if (customCache.size > 200) customCache.delete(customCache.keys().next().value);
  customCache.set(id, img);
  return img;
}

// ── text → runs ──────────────────────────────────────────────────────────────
const EMOJI = /<a?:\w+:\d+>|\p{Regional_Indicator}{2}|[#*0-9]️?⃣|\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier}|‍\p{Extended_Pictographic}️?)*/gu;

function fmtTime(ts, style, lang) {
  const ar = lang === 'ar';
  const d = new Date(ts * 1000);
  if (style === 'R') {
    const diff = Math.round((d.getTime() - Date.now()) / 60000), m = Math.abs(diff);
    const days = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    const span = ar
      ? (days ? `${days} ي ${h} س` : h ? `${h} س ${mm} د` : `${Math.max(1, mm)} د`)
      : (days ? `${days}d ${h}h` : h ? `${h}h ${mm}m` : `${Math.max(1, mm)}m`);
    return diff >= 0 ? (ar ? `بعد ${span}` : `in ${span}`) : (ar ? `منذ ${span}` : `${span} ago`);
  }
  const opt = { timeZone: 'Asia/Riyadh' };
  if (style === 't' || style === 'T') Object.assign(opt, { hour: '2-digit', minute: '2-digit' });
  else if (style === 'd') Object.assign(opt, { year: 'numeric', month: '2-digit', day: '2-digit' });
  else if (style === 'D') Object.assign(opt, { year: 'numeric', month: 'long', day: 'numeric' });
  else Object.assign(opt, { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  try { return d.toLocaleString(ar ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', opt); } catch (_) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}

/** Discord markup → plain text with mentions, times and links resolved (emoji and **bold** / `code` kept). */
function resolveText(s, ctx) {
  const rs = ctx.resolve || {};
  return String(s == null ? '' : s)
    .replace(/​/g, '')
    .replace(/\[([^\]]+)\]\((?:<)?https?:\/\/[^)\s]+(?:>)?\)/g, '$1')
    .replace(/<https?:\/\/[^>]+>/g, m => m.slice(1, -1))
    .replace(/<@!?(\d+)>/g, (_, id) => '\u0001@' + ((rs.user && rs.user(id)) || 'member') + '\u0002')
    .replace(/<@&(\d+)>/g, (_, id) => '\u0001@' + ((rs.role && rs.role(id)) || 'role') + '\u0002')
    .replace(/<#(\d+)>/g, (_, id) => '\u0001' + ((rs.channel && rs.channel(id)) || (ctx.lang === 'ar' ? 'الروم' : 'channel')) + '\u0002')
    .replace(/<\/([\w\- ]+):\d+>/g, '`/$1`')
    .replace(/<t:(\d+)(?::([tTdDfFR]))?>/g, (_, ts, st) => fmtTime(Number(ts), st || 'f', ctx.lang))
    .replace(/\|\|/g, '').replace(/~~/g, '').replace(/__/g, '');
}

/** One line of text → runs: { s, bold, code, mention } or { emoji, custom?, animated? }. */
function runsOf(line, baseBold) {
  const out = [];
  const re = /(\*\*[^*]+\*\*)|(`[^`]+`)|(\u0001[^\u0002]*\u0002)/g;
  let i = 0, m;
  const pushText = (s, st) => {
    s = s.replace(/(^|\s)[*_](\S[^*_]*?)[*_](?=\s|$)/g, '$1$2');           // *italic* → plain
    let j = 0, e; EMOJI.lastIndex = 0;
    while ((e = EMOJI.exec(s))) {
      if (e.index > j) out.push({ s: s.slice(j, e.index), ...st });
      const cm = /^<(a?):\w+:(\d+)>$/.exec(e[0]);
      out.push(cm ? { emoji: e[0], custom: cm[2], animated: !!cm[1] } : { emoji: e[0] });
      j = e.index + e[0].length;
    }
    if (j < s.length) out.push({ s: s.slice(j), ...st });
  };
  while ((m = re.exec(line))) {
    if (m.index > i) pushText(line.slice(i, m.index), { bold: baseBold });
    if (m[1]) pushText(m[1].slice(2, -2), { bold: true });
    else if (m[2]) out.push({ s: m[2].slice(1, -1), code: true, bold: baseBold });
    else out.push({ s: m[3].slice(1, -1), mention: true, bold: true });
    i = m.index + m[0].length;
  }
  if (i < line.length) pushText(line.slice(i), { bold: baseBold });
  return out.filter(r => r.emoji || r.s);
}

/** Description / field text → blocks: { kind, runs, rtl }. */
function blocksOf(text, ctx, opt = {}) {
  const blocks = [];
  let inCode = false;
  for (let raw of resolveText(text, ctx).split('\n')) {
    if (/^\s*```/.test(raw)) { inCode = !inCode; continue; }
    let kind = opt.kind || 'p', bold = !!opt.bold;
    let m;
    if (inCode) kind = 'code';
    else if ((m = /^(#{1,3})\s+(.*)$/.exec(raw))) { kind = 'h' + m[1].length; raw = m[2]; bold = true; }
    else if ((m = /^-#\s+(.*)$/.exec(raw))) { kind = 'small'; raw = m[1]; }
    else if ((m = /^>{1,3}\s?(.*)$/.exec(raw))) { kind = 'quote'; raw = m[1]; }
    else if ((m = /^\s*[-*•]\s+(.*)$/.exec(raw))) { kind = 'bullet'; raw = m[1]; }
    if (!raw.trim()) { blocks.push({ kind: 'blank' }); continue; }
    const runs = inCode ? [{ s: raw, code: true }] : runsOf(raw, bold);
    const plainText = runs.map(r => r.s || '').join(' ');
    const rtl = R.isArabic(plainText) || (!/\p{L}/u.test(plainText) && ctx.rtl);
    blocks.push({ kind, runs, rtl, alignRight: !rtl && ctx.rtl });
  }
  while (blocks.length && blocks[blocks.length - 1].kind === 'blank') blocks.pop();
  while (blocks.length && blocks[0].kind === 'blank') blocks.shift();
  return blocks;
}

// ── layout ───────────────────────────────────────────────────────────────────
const sizeOf = (kind, base) => (kind === 'p' || kind === 'bullet' || kind === 'quote' || kind === 'code' ? base : kind === 'small' ? Math.min(base, SIZE.small) : SIZE[kind] || base);
const colorOf = (kind) => (kind === 'small' ? C.muted : C.text);

/** Splits runs into word tokens and wraps them into lines of at most maxW. */
function wrapRuns(g, runs, size, maxW) {
  const toks = [];
  for (const r of runs) {
    if (r.emoji) { toks.push({ ...r, w: size * 1.12 }); continue; }
    if (r.code || r.mention) { toks.push({ ...r, w: R.measure(g, r.s, size, r.bold) + (r.code ? 14 : 0) }); continue; }
    const words = r.s.split(/(\s+)/).flatMap(w => (/\s/.test(w) ? [w] : w.split(/(?<=-)/)));   // long-hyphenated-words may break after a «-»
    for (const w of words) {
      if (!w) continue;
      if (/^\s+$/.test(w)) { toks.push({ space: true, w: R.measure(g, 'a a', size) - R.measure(g, 'aa', size) }); continue; }
      toks.push({ s: w, bold: r.bold, w: R.measure(g, w, size, r.bold) });
    }
  }
  const lines = []; let cur = [], cw = 0;
  for (const t of toks) {
    if (t.space) { if (cur.length) { cur.push(t); cw += t.w; } continue; }
    if (cw + t.w > maxW && cur.length && !cur.every(c => c.emoji || c.space)) {
      while (cur.length && cur[cur.length - 1].space) cw -= cur.pop().w;
      lines.push(cur); cur = []; cw = 0;
    }
    cur.push(t); cw += t.w;
  }
  while (cur.length && cur[cur.length - 1].space) cur.pop();
  if (cur.length) lines.push(cur);
  // emoji and words next to each other with no space still need a little gap
  return lines.map(l => {
    const out = [];
    for (const t of l) {
      const prev = out[out.length - 1];
      if (prev && !prev.space && !t.space && (prev.emoji || t.emoji)) out.push({ space: true, w: size * 0.3 });
      out.push(t);
    }
    return out;
  });
}

// ── bidi: Arabic and Latin words on one line ─────────────────────────────────
// Each word is drawn on its own with its own direction, and the words are put in visual order here
// (a simplified Unicode bidi): runs of the "other" direction keep their inner order, neutrals (emoji, «·»)
// follow their neighbours. This keeps «/settings», «.flag 500» and numbers the right way round in Arabic.
const AR_RE = /[\u0600-\u06FF\u0750-\u077F]/;
const strong = (t) => (t.emoji || t.space ? null : AR_RE.test(t.s) ? 'R' : /[\p{L}\p{N}]/u.test(t.s) ? 'L' : null);
function visualOrder(line, D) {
  const n = line.length, dir = line.map(strong);
  const res = new Array(n);
  for (let i = 0; i < n; i++) {
    if (dir[i]) { res[i] = dir[i]; continue; }
    let p = null, q = null;
    for (let j = i - 1; j >= 0; j--) if (dir[j]) { p = dir[j]; break; }
    for (let j = i + 1; j < n; j++) if (dir[j]) { q = dir[j]; break; }
    res[i] = p && p === q ? p : D;
  }
  const groups = [];
  for (let i = 0; i < n; i++) {
    const last = groups[groups.length - 1];
    if (last && last.dir === res[i]) last.items.push(line[i]); else groups.push({ dir: res[i], items: [line[i]] });
  }
  for (const gr of groups) gr.w = gr.items.reduce((a, t) => a + t.w, 0);
  return groups;
}


// Every word is drawn left-to-right: the canvas applies a direction change late (the next word can come out
// mirrored), so we never switch it. An Arabic word is shaped right-to-left by the font engine anyway; only its edge
// punctuation would land on the wrong side, so for an Arabic word that punctuation is swapped round here.
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«', '<': '>', '>': '<' };
const flipEdge = (p) => [...p].reverse().map(ch => MIRROR[ch] || ch).join('');
function drawWord(g, str, x, y, o) {
  str = String(str);
  if (o.rtl) {
    const m = /^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u.exec(str);
    if (m && m[2]) str = flipEdge(m[3]) + m[2] + flipEdge(m[1]);
  }
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.direction = 'ltr';
  g.font = R.font(o.size, o.bold);
  g.fillStyle = o.color;
  g.fillText(str, x, y);
}

async function loadEmoji(runsList) {
  const map = new Map();
  for (const runs of runsList) for (const r of runs) {
    if (!r.emoji || map.has(r.emoji)) continue;
    map.set(r.emoji, r.custom ? await customEmoji(r.custom, r.animated) : await emojiImg(r.emoji));
  }
  return map;
}

/** Draws (or only measures) one block inside [x, x+w]. Returns the height used. */
function drawBlock(g, b, x, y, w, base, draw, em, color) {
  if (b.kind === 'blank') return base * 0.55;
  const size = sizeOf(b.kind, base);
  const lh = Math.round(size * (b.kind === 'small' ? 1.4 : 1.48));
  let indent = 0;
  if (b.kind === 'bullet') indent = size * 1.1;
  if (b.kind === 'quote') indent = 20;
  if (b.kind === 'code') indent = 14;
  const lines = wrapRuns(g, b.runs, size, w - indent);
  const top = y;
  if (b.kind === 'h1' || b.kind === 'h2') y += size * 0.25;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineW = line.reduce((a, t) => a + t.w, 0);
    const base_y = y + size * 1.02;
    if (draw) {
      if (b.kind === 'bullet' && li === 0) {
        g.fillStyle = color; g.beginPath();
        g.arc(b.rtl ? x + w - size * 0.35 : x + size * 0.35, base_y - size * 0.33, size * 0.16, 0, Math.PI * 2); g.fill();
      }
      const D = b.rtl ? 'R' : 'L';
      // A Latin-only line inside an Arabic card still sits on the right edge, like the rest of the card.
      const start = b.rtl ? x + w - indent : b.alignRight ? x + w - indent - lineW : x + indent;
      let cx = b.rtl ? start : start;
      for (const gr of visualOrder(line, D)) {
        let gx = D === 'R' ? cx - gr.w : cx;                     // left edge of this group
        const items = gr.dir === 'R' ? [...gr.items].reverse() : gr.items;
        for (const t of items) {
          if (t.emoji) { const img = em.get(t.emoji); if (img) g.drawImage(img, gx + size * 0.04, base_y - size * 0.92, size * 1.04, size * 1.04); }
          else if (!t.space) {
            if (t.code) R.fillRR(g, gx, base_y - size * 0.98, t.w, size * 1.3, 8, C.codeBg);
            drawWord(g, t.s, t.code ? gx + 7 : gx, base_y, { size, bold: t.bold, color: t.mention ? C.mention : t.code ? C.codeFg : colorOf(b.kind), rtl: strong(t) === 'R' || (!strong(t) && gr.dir === 'R') });
          }
          gx += t.w;
        }
        cx = D === 'R' ? cx - gr.w : cx + gr.w;
      }
    }
    y += lh;
  }
  if (draw && b.kind === 'quote') R.fillRR(g, b.rtl ? x + w - 5 : x, top + 4, 5, y - top - 8, 3, C.quote);
  if (draw && b.kind === 'code') R.fillRR(g, x, top, w, y - top, 10, 'rgba(0,0,0,0.25)');
  return y - top + (b.kind.startsWith('h') ? size * 0.15 : 0);
}

function blocksHeight(g, blocks, w, base) {
  let h = 0; for (const b of blocks) h += drawBlock(g, b, 0, 0, w, base, false); return h;
}

// ── background ───────────────────────────────────────────────────────────────
function defaultBackground(g, W, H) {
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#170b2e'); grad.addColorStop(0.55, '#2a1760'); grad.addColorStop(1, '#22307a');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
  for (const [cx, cy, r, col] of [[0.12, 0.0, 0.75, 'rgba(168,85,247,0.30)'], [0.95, 1.0, 0.8, 'rgba(79,108,255,0.28)'], [0.75, 0.25, 0.45, 'rgba(139,92,246,0.16)']]) {
    const gl = g.createRadialGradient(W * cx, H * cy, 0, W * cx, H * cy, Math.max(W, H) * r);
    gl.addColorStop(0, col); gl.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gl; g.fillRect(0, 0, W, H);
  }
  let s = 99; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = 'rgba(255,255,255,0.22)';
  for (let i = 0; i < Math.round(W * H / 9000); i++) { g.beginPath(); g.arc(rnd() * W, rnd() * H, 0.6 + rnd() * 1.4, 0, Math.PI * 2); g.fill(); }
}

// ── the card ─────────────────────────────────────────────────────────────────
const hex = (n) => (n == null ? '#8b5cf6' : '#' + Number(n).toString(16).padStart(6, '0'));
const isBlank = (s) => !String(s || '').replace(/[​\s]/g, '');

/**
 * embed: an EmbedBuilder or its JSON. ctx: { lang, bg (background id or null), resolve: { user, role, channel },
 * thumb (Image to draw top corner), brand }.
 */
async function render(embed, ctx = {}) {
  if (!R.available()) return null;
  const e = embed && typeof embed.toJSON === 'function' ? embed.toJSON() : (embed || {});
  // The card reads right-to-left when its text is mostly Arabic (a member can flip /help to English).
  const sample = [e.title, e.description, ...(e.fields || []).flatMap(f => [f.name, f.value])].join(' ').replace(/<[^>]+>|`[^`]*`|\/\w+/g, ' ');
  const ar = (sample.match(/[\u0600-\u06FF]/g) || []).length, lat = (sample.match(/[A-Za-z]/g) || []).length;
  ctx = { ...ctx, rtl: ar + lat ? ar / (ar + lat) > 0.35 : ctx.lang === 'ar' };
  const accent = hex(e.color);
  const { g: mg } = R.newCanvas(10, 10);                 // measuring canvas

  // ── collect content ──
  const title = e.title ? blocksOf(e.title, ctx, { kind: 'title', bold: true }) : [];
  const author = e.author && e.author.name ? blocksOf(e.author.name, ctx, { kind: 'author', bold: true }) : [];
  const desc = e.description ? blocksOf(e.description, ctx) : [];
  const fields = (e.fields || []).map(f => ({
    inline: !!f.inline,
    name: isBlank(f.name) ? [] : blocksOf(f.name, ctx, { kind: 'fname', bold: true }),
    value: isBlank(f.value) ? [] : blocksOf(f.value, ctx, { kind: 'fval' }),
  }));
  const footer = e.footer && e.footer.text ? blocksOf(e.footer.text, ctx, { kind: 'small' }) : [];
  const rtl = ctx.rtl || [...title, ...desc].some(b => b.rtl);
  const allRuns = [...title, ...author, ...desc, ...footer, ...fields.flatMap(f => [...f.name, ...f.value])].filter(b => b.runs).map(b => b.runs);
  const em = await loadEmoji(allRuns);
  const thumb = ctx.thumb || null;

  // ── rows of fields: up to 3 inline fields share a row (Discord's rule) ──
  const rows = [];
  for (const f of fields) {
    const last = rows[rows.length - 1];
    if (f.inline && last && last.inline && last.items.length < 3) last.items.push(f);
    else rows.push({ inline: f.inline, items: [f] });
  }
  // Short messages (no fields) get a narrower card instead of a wide empty one.
  let W = MAX_W;
  if (!rows.length && !thumb) {
    const natural = (bl, size) => Math.max(0, ...bl.map(b => (b.runs ? wrapRuns(mg, b.runs, sizeOf(b.kind, size), 1e9)[0] || [] : []).reduce((a, t) => a + t.w, 0)));
    const need = Math.max(natural(title, SIZE.title), natural(desc, SIZE.p), natural(footer, SIZE.footer), natural(author, SIZE.author)) + (PAD + IN) * 2 + 8;
    W = Math.round(Math.max(MIN_W, Math.min(MAX_W, need)));
  }
  const innerW = W - PAD * 2 - IN * 2;
  const GAP = 14, FP = 17;

  // ── measure / draw pass ──
  function pass(g, draw, H) {
    let y = PAD + 34;
    const x0 = PAD + IN;
    const thumbS = thumb ? 120 : 0;
    const headW = innerW - (thumb ? thumbS + 20 : 0);
    const headX = thumb && rtl ? x0 + thumbS + 20 : x0;
    if (draw && thumb) {
      const tx = rtl ? x0 : x0 + innerW - thumbS;
      g.save(); R.fillRR(g, tx, y, thumbS, thumbS, 22, null); g.clip(); g.drawImage(thumb, tx, y, thumbS, thumbS); g.restore();
      R.fillRR(g, tx, y, thumbS, thumbS, 22, null, 'rgba(255,255,255,0.25)', 2);
    }
    const headTop = y;
    for (const b of author) y += drawBlock(g, { ...b, kind: 'small' }, headX, y, headW, SIZE.author, draw, em, accent);
    for (const b of title) y += drawBlock(g, { ...b, kind: 'title' }, headX, y, headW, SIZE.title, draw, em, accent);
    if (title.length) {
      y += 8;
      if (draw) {
        const lw = Math.min(headW, 220);
        const lx = rtl ? headX + headW - lw : headX;
        const gr = g.createLinearGradient(rtl ? lx + lw : lx, 0, rtl ? lx : lx + lw, 0);
        gr.addColorStop(0, accent); gr.addColorStop(1, R.rgba(accent, 0));
        R.fillRR(g, lx, y, lw, 5, 3, gr);
      }
      y += 22;
    }
    for (const b of desc) y += drawBlock(g, b, headX, y, headW, SIZE.p, draw, em, accent);
    if (thumb) y = Math.max(y, headTop + thumbS + 16);
    if (desc.length && rows.length) y += 16;

    for (const row of rows) {
      const n = row.inline ? row.items.length : 1;
      const cols = row.inline ? Math.max(n, rows.some(r => r.inline && r.items.length === 3) ? 3 : n) : 1;
      const cw = (innerW - GAP * (cols - 1)) / cols;
      const hs = row.items.map(f => {
        const inner = cw - FP * 2 - 6;
        let h = 0;
        for (const b of f.name) h += drawBlock(g, b, 0, 0, inner, SIZE.fname, false);
        if (f.name.length && f.value.length) h += 2;
        for (const b of f.value) h += drawBlock(g, b, 0, 0, inner, SIZE.fval, false);
        return h;
      });
      const rowH = Math.max(...hs) + FP * 1.4;
      row.items.forEach((f, i) => {
        if (!f.name.length && !f.value.length) return;          // spacer field
        const cx = rtl ? x0 + innerW - (i + 1) * cw - i * GAP : x0 + i * (cw + GAP);
        if (draw) {
          R.fillRR(g, cx, y, cw, rowH, 18, C.card, C.faint, 1.5);
          R.fillRR(g, rtl ? cx + cw - 5 : cx, y + 14, 5, rowH - 28, 3, accent);
        }
        let fy = y + FP * 0.7;
        const fx = cx + FP + (rtl ? 0 : 6), fw = cw - FP * 2 - 6;
        for (const b of f.name) fy += drawBlock(g, b, fx, fy, fw, SIZE.fname, draw, em, accent);
        if (f.name.length && f.value.length) fy += 2;
        for (const b of f.value) fy += drawBlock(g, b, fx, fy, fw, SIZE.fval, draw, em, accent);
      });
      y += rowH + GAP;
    }
    if (rows.length) y -= GAP;

    if (footer.length) {
      y += 22;
      if (draw) R.fillRR(g, x0, y, innerW, 2, 1, C.faint);
      y += 12;
      for (const b of footer) y += drawBlock(g, { ...b, rtl }, x0, y, innerW, SIZE.footer, draw, em, accent);
    }
    return y + 30 + PAD;
  }

  const H = Math.min(MAX_H, Math.max(150, Math.ceil(pass(mg, false))));
  const { c, g } = R.newCanvas(W, H);
  if (!(ctx.bg && await backgrounds.paint(g, W, H, ctx.bg, accent))) defaultBackground(g, W, H);
  R.fillRR(g, PAD, PAD, W - PAD * 2, H - PAD * 2, 34, 'rgba(10,6,26,0.46)', 'rgba(255,255,255,0.12)', 2);
  pass(g, true, H);
  return ctx.format === 'webp' ? c.toBuffer('image/webp', 92) : R.toPng(c);      // WebP is ~10× smaller to upload
}

module.exports = { render, resolveText, blocksOf, defaultBackground };
