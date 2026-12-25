'use strict';
// Pictures for the «.» party games. Only two moments get a picture:
//   • the lobby: a small card that explains the game (rulesCard), shown inside the lobby embed
//   • the scores: each player's profile picture with their points (sendScores), after a round and at the end
// Everything else in a game (turns, prompts, «right answer!») is plain chat text.
// Without canvas, or if drawing fails, the same information is sent as a text embed.

const { EmbedBuilder } = require('discord.js');
const R = require('../ui/render');

const C = {
  text: '#f6e3d8', muted: '#b89a8e', faint: 'rgba(255,200,170,0.13)', card: 'rgba(255,170,120,0.07)',
  accent: '#ff8a3d', panel: 'rgba(22,9,18,0.74)', panelLine: 'rgba(255,200,170,0.14)',
  gold: '#f5c542', silver: '#cfd6e0', bronze: '#d98b4a', plus: '#7ee08a',
};
const MEDALS = ['🥇', '🥈', '🥉'];
const RANK_COLOR = [C.gold, C.silver, C.bronze];

const cleanName = (n) => { try { return require('../ui/pictureReplies.js').cleanName(n); } catch (_) { return String(n || ''); } };

async function avatarUrlOf(s, id) {
  try {
    const m = s.channel && s.channel.guild && s.channel.guild.members && s.channel.guild.members.cache.get(id);
    if (m && m.displayAvatarURL) return m.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true });
    const client = s.channel && s.channel.client;
    if (!client || !client.users) return null;
    const u = client.users.cache.get(id) || await client.users.fetch(id);
    return u && u.displayAvatarURL ? u.displayAvatarURL({ extension: 'png', size: 256, forceStatic: true }) : null;
  } catch (_) { return null; }
}

/** list: [{ id, points, delta?, note?, out? }] → rows with the name and the loaded profile picture. */
async function rowsFor(s, list) {
  return Promise.all(list.map(async (r) => ({
    ...r,
    name: cleanName(s.name(r.id)) || cleanName((s.players.get(r.id) || {}).name) || '?',
    avatar: await R.loadAvatar(await avatarUrlOf(s, r.id)).catch(() => null),
  })));
}

// ── drawing ──────────────────────────────────────────────────────────────────
const W = 1000, PAD = 26, IN = 34;

function panel(g, H) {
  require('../ui/embedCard').defaultBackground(g, W, H);
  R.fillRR(g, PAD, PAD, W - PAD * 2, H - PAD * 2, 36, C.panel, C.panelLine, 2);
}

function header(g, { title, subtitle, rtl, emoji, subtitleImg }) {
  const x0 = PAD + IN, innerW = W - PAD * 2 - IN * 2;
  let y = PAD + 30;
  const tx = rtl ? x0 + innerW : x0;
  let shift = 0;
  if (emoji) {
    const ex = rtl ? x0 + innerW - 46 : x0;
    R.drawEmoji(g, emoji, ex, y + 2, 46);
    shift = 60;
  }
  R.text(g, title, rtl ? tx - shift : tx + shift, y + 40, { size: 42, bold: true, color: C.text, align: rtl ? 'right' : 'left', maxW: innerW - shift });
  y += 62;
  const lw = Math.min(innerW, 220), lx = rtl ? x0 + innerW - lw : x0;
  const gr = g.createLinearGradient(rtl ? lx + lw : lx, 0, rtl ? lx : lx + lw, 0);
  gr.addColorStop(0, C.accent); gr.addColorStop(1, R.rgba(C.accent, 0));
  R.fillRR(g, lx, y, lw, 5, 3, gr);
  y += 14;
  if (subtitle) {
    const w = R.text(g, subtitle, tx, y + 30, { size: 26, color: C.muted, align: rtl ? 'right' : 'left', maxW: innerW - (subtitleImg ? 46 : 0) });
    if (subtitleImg) R.drawEmoji(g, subtitleImg, rtl ? tx - w - 12 - 34 : tx + w + 12, y + 4, 34);
    y += 44;
  }
  return y + 10;
}

/**
 * The score picture. rows: [{ name, avatar, points, delta?, note?, out? }] already sorted best first.
 * subtitleEmoji / row.noteEmoji: an emoji (e.g. a country flag) drawn after that text.
 * Returns a PNG/WebP Buffer, or null when canvas is not available.
 */
async function render({ title, subtitle, rows, lang = 'ar', emoji = '🏆', unit = '', subtitleEmoji = null }) {
  if (!R.available()) return null;
  const rtl = lang === 'ar';
  const cols = rows.length > 6 ? 2 : 1;
  const per = Math.ceil(rows.length / cols) || 1;
  const rowH = cols === 2 ? 86 : 96, GAP = 12;
  const { g: mg } = R.newCard(10, 10);
  const headH = header(mg, { title, subtitle, rtl });
  const H = Math.ceil(headH + per * (rowH + GAP) - GAP + 34 + PAD);
  const { c, g } = R.newCard(W, H);
  panel(g, H);
  const em = emoji ? await R.emoji(emoji) : null;
  const { emojiImg } = require('../ui/embedCard');
  header(g, { title, subtitle, rtl, emoji: em, subtitleImg: subtitleEmoji ? await emojiImg(subtitleEmoji) : null });
  const noteImgs = await Promise.all(rows.map(r => (r.noteEmoji ? emojiImg(r.noteEmoji) : null)));
  const medals = await Promise.all(MEDALS.map(m => R.emoji(m)));

  const x0 = PAD + IN, innerW = W - PAD * 2 - IN * 2, CG = 18;
  const cw = (innerW - CG * (cols - 1)) / cols;
  rows.forEach((r, i) => {
    const col = Math.floor(i / per), k = i % per;
    const cx = rtl ? x0 + innerW - (col + 1) * cw - col * CG : x0 + col * (cw + CG);
    const y = headH + k * (rowH + GAP);
    const top3 = i < 3 && !r.out && r.points > 0;
    R.fillRR(g, cx, y, cw, rowH, 22, top3 ? R.rgba(RANK_COLOR[i], 0.10) : C.card, top3 ? R.rgba(RANK_COLOR[i], 0.45) : C.faint, top3 ? 2.5 : 1.5);
    // Layout from the reading side: rank · avatar · name ……… points
    const dir = rtl ? -1 : 1;
    const start = rtl ? cx + cw - 18 : cx + 18;
    const rankS = 44, av = rowH - 22;
    const rankX = rtl ? start - rankS : start;
    if (top3 && medals[i]) R.drawEmoji(g, medals[i], rankX, y + (rowH - rankS) / 2, rankS);
    else R.text(g, String(i + 1), rankX + rankS / 2, y + rowH / 2 + 2, { size: 30, bold: true, color: C.muted, align: 'center', baseline: 'middle' });
    const avCx = start + dir * (rankS + 14 + av / 2);
    R.avatar(g, r.avatar, avCx, y + rowH / 2, av, { ring: top3 ? RANK_COLOR[i] : 'rgba(255,255,255,0.35)', ringW: 4, label: r.name });
    if (r.out) { g.save(); g.globalAlpha = 0.55; R.fillRR(g, avCx - av / 2, y + 11, av, av, av / 2, '#000'); g.restore(); }
    // points (the far end)
    const ptsEnd = rtl ? cx + 22 : cx + cw - 22;
    const ptsStr = `${r.points}${unit ? ' ' + unit : ''}`;
    const pw = R.measure(g, ptsStr, cols === 2 ? 34 : 38, true);
    R.text(g, ptsStr, ptsEnd, y + rowH / 2 + (r.delta != null ? 4 : 13), { size: cols === 2 ? 34 : 38, bold: true, color: top3 ? RANK_COLOR[i] : C.text, align: rtl ? 'left' : 'right' });
    if (r.delta != null) R.text(g, `${r.delta > 0 ? '+' : ''}${r.delta}`, ptsEnd, y + rowH / 2 + 32, { size: 22, bold: true, color: r.delta > 0 ? C.plus : C.muted, align: rtl ? 'left' : 'right' });
    // name (+ a small note under it)
    const nameX = avCx + dir * (av / 2 + 16);
    const nameW = Math.abs(ptsEnd - nameX) - pw - 24;
    const nameY = r.note ? y + rowH / 2 - 4 : y + rowH / 2 + 11;
    R.text(g, r.name + (r.out ? ' 🚪' : ''), nameX, nameY, { size: cols === 2 ? 28 : 31, bold: true, color: r.out ? C.muted : C.text, align: rtl ? 'right' : 'left', maxW: nameW });
    if (r.note) {
      const w = R.text(g, r.note, nameX, y + rowH / 2 + 26, { size: 22, color: C.muted, align: rtl ? 'right' : 'left', maxW: nameW - (noteImgs[i] ? 38 : 0) });
      if (noteImgs[i]) R.drawEmoji(g, noteImgs[i], rtl ? nameX - w - 10 - 28 : nameX + w + 10, y + rowH / 2 + 4, 28);
    }
  });
  return c.toBuffer('image/webp', 92);
}

/** Text version of the same scores (used when the picture can't be drawn). */
function textBoard(s, list) {
  return list.map((r, i) => `${MEDALS[i] || '▫️'} ${s.mention(r.id)} — **${r.points}**${r.delta != null ? ` (+${r.delta})` : ''}${r.note ? ` · ${r.note}${r.noteEmoji ? ` ${r.noteEmoji}` : ''}` : ''}${r.out ? ' 🚪' : ''}`).join('\n') || '—';
}

/**
 * Posts the scores as a picture: list = [{ id, points, delta?, note?, out? }] sorted best first.
 * content: text shown with it (winners, pot, badges…). files/embeds: extra things for the same message.
 */
async function sendScores(s, { title, subtitle, list, content = '', emoji, subtitleEmoji, embeds, files = [] }) {
  let buf = null;
  try { buf = await render({ title, subtitle, rows: await rowsFor(s, list), lang: s.lang, emoji, subtitleEmoji }); } catch (err) { console.error('[Party] score picture failed:', err.message); }
  const base = { allowedMentions: { parse: [] } };
  if (buf) {
    return s.channel.send({ ...base, content: content || undefined, embeds, files: [{ attachment: buf, name: 'scores.webp' }, ...files] });
  }
  const e = new EmbedBuilder().setColor(0x5865F2).setTitle(title).setDescription(`${subtitle ? `-# ${subtitle}${subtitleEmoji ? ` ${subtitleEmoji}` : ''}\n` : ''}${textBoard(s, list)}`);
  return s.channel.send({ ...base, content: content || undefined, embeds: [e, ...(embeds || [])], files });
}

// A few short rules per game for the lobby picture (the game's blurb comes first).
const RULES = {
  guess: { ar: ['أول إجابة صحيحة تأخذ النقطة', 'يظهر تلميح بعد 10 ثوانٍ', 'الأكثر نقاطًا يفوز'],
           en: ['The first right answer takes the point', 'A hint shows after 10 seconds', 'Most points wins'] },
  geo: { ar: ['اكتب اسم الدولة، أول اختيار نهائي', 'لا يأخذ لاعبان نفس الدولة', 'الأقرب للمكان يأخذ نقاطًا أكثر'],
         en: ['Type the country — your first pick is final', 'No two players can take the same country', 'The closer you are, the more points'] },
  categories: { ar: ['لكل فئة لاعب عشوائي و15 ثانية', 'الإجابة الصحيحة = 10 نقاط', 'الإجابات بالعربية وتبدأ بالحرف'],
                en: ['A random player gets each category and 15 seconds', 'A right answer = 10 points', 'Answers in Arabic, starting with the letter'] },
  typing: { ar: ['اكتب الجملة كما هي بأسرع ما يمكن', 'الأسرع يأخذ النقطة'], en: ['Type the sentence exactly, as fast as you can', 'The fastest takes the point'] },
  math: { ar: ['أول إجابة صحيحة تأخذ النقطة', 'المسائل تصعب مع كل جولة'], en: ['The first right answer takes the point', 'The sums get harder each round'] },
  chain: { ar: ['كلمات عربية من 3 حروف على الأقل، بدون تكرار', 'من يتأخر يخرج، وآخر لاعب يفوز'], en: ['Arabic words of 3+ letters, no repeats', 'Too slow and you are out — the last player wins'] },
  roulette: { ar: ['من تختاره العجلة يطرد لاعبًا أو يطرد عشوائيًا', 'آخر لاعب يبقى يفوز'], en: ['The chosen player kicks someone, or kicks at random', 'The last one standing wins'] },
  mafia: { ar: ['اضغط الزر لتعرف دورك سرًا', 'المافيا تقتل ليلًا، والجميع يصوّت نهارًا'], en: ['Press the button to see your secret role', 'The mafia kills at night, everyone votes by day'] },
};

/** The small picture inside the lobby embed that explains the game. → Buffer | null */
async function rulesCard(s) {
  if (!R.available()) return null;
  try {
    const card = require('../ui/embedCard');
    const d = s.def;
    const r = RULES[d.type] || {};
    const lines = (s.lang === 'en' ? d.rulesEn || r.en : d.rules || r.ar) || [];
    const how = s.T(
      ['Press **Join** to play — the host presses **Start**', 'Answers count in Arabic and English'],
      ['اضغط **انضم** للمشاركة — والمضيف يضغط **ابدأ**', 'الإجابات تُقبل بالعربية والإنجليزية']);
    const desc = [s.blurb, '', ...lines.map(l => `• ${l}`), ...how.map(l => `-# ${l}`)].join('\n');
    return await card.render({ title: `${d.emoji} ${s.title}`, description: desc, color: null }, { lang: s.lang, format: 'webp' });
  } catch (err) { console.error('[Party] rules picture failed:', err.message); return null; }
}

/** "a & b" winners line. */
const winnersLine = (s, winners) => (winners.length ? `🏆 ${winners.map(i => `<@${i}>`).join(s.T(' & ', ' و '))}` : s.T('No winner', 'لا يوجد فائز'));

module.exports = { render, sendScores, rulesCard, rowsFor, textBoard, winnersLine };
