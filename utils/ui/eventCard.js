'use strict';
// Picture for /event: the server's progress toward the reward tiers (one bar with a marker per tier) and the
// member's own points. Pure drawing — takes events.summary() output. Returns a PNG buffer, or null when the
// canvas library isn't available (then /event shows only its embed).

const R = require('./render.js');

const W = 1000;

function nf(n, lang) { return Math.floor(Number(n) || 0).toLocaleString('en-US'); }

async function eventCard(s, lang = 'ar', format = null) {
  if (!R.available() || !s) return null;
  const T = (en, ar) => (lang === 'ar' ? ar : en);
  const ev = s.ev, p = ev.points;
  const unit = lang === 'ar' ? (ev.unit && ev.unit.nameAr) || ev.unit.name : ev.unit.name;
  const showMe = s.phase !== 'upcoming';
  const H = showMe ? 610 : 350;
  const { c, g } = R.newCard(W, H);
  const accent = '#e8b04a', red = '#c0392b', green = '#2ecc71';

  // background: deep green → dark red, with soft "snow" dots
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#0f2a1f'); bg.addColorStop(1, '#2a0f14');
  R.fillRR(g, 0, 0, W, H, 28, bg);
  const rnd = (() => { let x = 7; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296); })();
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(255,255,255,${0.04 + rnd() * 0.1})`; g.beginPath(); g.arc(rnd() * W, rnd() * H, 1 + rnd() * 2.5, 0, Math.PI * 2); g.fill(); }

  // header
  const tree = await R.emoji(ev.emoji && ev.emoji.startsWith('ico:') ? ev.emoji : 'ico:xm_event');
  R.drawEmoji(g, tree, 36, 26, 54);
  R.text(g, (lang === 'ar' && ev.nameAr) || ev.name, 104, 66, { size: 36, bold: true, maxW: 520 });
  const left = (() => { const m = Math.max(0, Math.ceil(((s.endAt || 0) - Date.now()) / 60000)); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    return d ? T(`${d}d ${h}h`, `${d}ي ${h}س`) : T(`${h}h ${m % 60}m`, `${h}س ${m % 60}د`); })();
  const when = s.phase === 'upcoming' ? T('Starts soon', 'تبدأ قريبًا') : s.phase === 'ended' ? T('Ended', 'انتهت') : s.endAt ? T(`Ends in ${left}`, `تنتهي بعد ${left}`) : T('Live now', 'جارية الآن');
  const pillW = R.measure(g, when, 22, true) + 40;
  R.fillRR(g, W - 36 - pillW, 30, pillW, 44, 22, s.phase === 'active' ? 'rgba(46,204,113,0.22)' : 'rgba(255,255,255,0.10)', s.phase === 'active' ? green : 'rgba(255,255,255,0.25)');
  R.text(g, when, W - 36 - pillW / 2, 60, { size: 22, bold: true, align: 'center', color: s.phase === 'active' ? '#b8f5cf' : '#e5e7eb' });

  // ── server progress ──
  const tiers = [...ev.tiers].sort((a, b) => a.target - b.target);
  const goal = tiers[tiers.length - 1].target;
  const total = Math.floor(s.community.total || 0);
  const frac = Math.min(1, total / goal);
  let y = 120;
  R.text(g, T('Server progress', 'تقدّم السيرفر'), 40, y, { size: 24, bold: true, color: accent });
  R.text(g, `${nf(total)} / ${nf(goal)}`, W - 40, y, { size: 22, bold: true, align: 'right', color: '#f3f4f6' });
  y += 22;
  const bx = 40, bw = W - 80, bh = 34;
  R.bar(g, bx, y, bw, bh, frac, red, 'rgba(255,255,255,0.12)');
  R.text(g, `${(frac * 100).toFixed(1)}%`, bx + 14, y + bh / 2 + 1, { size: 20, bold: true, baseline: 'middle', color: '#ffffff' });
  // tier markers
  for (const t of tiers) {
    const mx = bx + bw * (t.target / goal);
    const reached = total >= t.target;
    g.fillStyle = reached ? '#ffffff' : 'rgba(255,255,255,0.55)';
    g.fillRect(Math.min(mx, bx + bw - 3) - 1.5, y - 6, 3, bh + 12);
    const img = await R.emoji(t.emoji);
    const ix = Math.max(bx, Math.min(mx - 22, bx + bw - 44));
    R.drawEmoji(g, img, ix, y + bh + 12, 44);
    const label = (lang === 'ar' ? { bronze: 'برونزي', silver: 'فضي', gold: 'ذهبي' }[t.key] : t.label) || t.label;
    const align = mx > bx + bw - 60 ? 'right' : mx < bx + 60 ? 'left' : 'center';
    const tx = align === 'right' ? bx + bw : align === 'left' ? bx : mx;
    R.text(g, `${label} · ${nf(t.target)}`, tx, y + bh + 82, { size: 19, bold: true, align, color: reached ? '#b8f5cf' : '#e5e7eb' });
    R.text(g, `${Math.round((t.target / goal) * 100)}%`, tx, y + bh + 110, { size: 16, align, color: '#9ca3af' });
  }
  y += bh + 146;
  R.text(g, T(`${nf(s.community.participants)} members taking part · ${nf(s.community.qualified)} qualified (${p.qualifyAt}+ ${unit})`,
    `${nf(s.community.participants)} عضو مشارك · ${nf(s.community.qualified)} مؤهل (${p.qualifyAt}+ ${unit})`), W / 2, y, { size: 19, align: 'center', color: '#cbd5e1', maxW: W - 80 });

  // ── your points ──
  if (showMe) {
    y += 34;
    R.fillRR(g, 30, y, W - 60, H - y - 26, 20, 'rgba(0,0,0,0.25)', 'rgba(255,255,255,0.08)');
    const me = s.me, max = p.voiceMax + p.textMax + (p.gamesMax || 0);
    y += 44;
    R.text(g, T('Your points', 'نقاطك'), 56, y, { size: 24, bold: true, color: accent });
    R.text(g, `${me.total} / ${max}`, W - 56, y, { size: 24, bold: true, align: 'right' });
    y += 16;
    // total bar with the qualify marker
    const qx = 56 + (W - 112) * (p.qualifyAt / max);
    R.bar(g, 56, y, W - 112, 22, me.total / max, me.qualified ? green : accent, 'rgba(255,255,255,0.12)');
    g.fillStyle = '#ffffff'; g.fillRect(qx - 1.5, y - 5, 3, 32);
    R.text(g, T(`qualify at ${p.qualifyAt}`, `التأهل عند ${p.qualifyAt}`), qx, y + 48, { size: 16, align: 'center', color: '#cbd5e1' });
    y += 104;
    const rows = [
      ['🎧', T('Voice', 'الصوت'), me.voice, p.voiceMax],
      ['⌨️', T('Typing', 'الكتابة'), me.text, p.textMax],
      ...(p.gamesMax ? [['🎮', T('Games', 'الألعاب'), me.games, p.gamesMax]] : []),
    ];
    const cw = (W - 112 - 2 * 24) / 3;
    for (const [i, [e, label, v, m]] of rows.entries()) {
      const x = 56 + i * (cw + 24);
      R.drawEmoji(g, await R.emoji(e), x, y - 26, 30);
      R.text(g, label, x + 38, y - 4, { size: 20, bold: true, maxW: cw - 120 });
      R.text(g, `${v} / ${m}`, x + cw, y - 4, { size: 20, bold: true, align: 'right', color: v >= m ? '#b8f5cf' : '#f3f4f6' });
      R.bar(g, x, y + 10, cw, 14, v / m, v >= m ? green : '#5dade2', 'rgba(255,255,255,0.12)');
    }
  }
  return R.encode(c, format);
}

module.exports = { eventCard };
