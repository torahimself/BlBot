'use strict';
// أسرع كتابة — the sentence appears, the first player to type it correctly takes the round.
const cfg = require('./config.js');
const { foldLetters } = require('./arabic.js');
const PHRASES = require('./data/phrases.js');
const PHRASES_EN = require('./data/phrases-en.js');
const { makeRace } = require('./race.js');

const c = cfg.typing;
const clean = (t) => foldLetters(String(t || '').toLowerCase()).replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim();

function phrases(n, rng = Math.random, lang = 'ar') {
  const a = [...(lang === 'en' ? PHRASES_EN : PHRASES)];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

// The phrases are kept per game (s.data): a module-level list used to be shared, so two typing games
// running at once in two channels overwrote each other's sentences.
// The sentence is shown with an invisible mark (U+034F, which does not break Arabic letter joining)
// between letters, so a copy-paste of the prompt never counts — only real typing does.
const ZW = '\u034f';
const scramble = (t) => [...t].map((ch, k) => (ch !== ' ' && k % 2 ? ch + ZW : ch)).join('');
function makeRound(i, total, s = { data: {}, lang: 'ar' }) {
  if (!s.data.phrases || i === 0) s.data.phrases = phrases(total, Math.random, s.lang);
  const text = s.data.phrases[i % s.data.phrases.length];
  const want = clean(text);
  const en = s.lang === 'en';
  return {
    prompt: `${en ? 'Type this sentence as fast as you can:' : 'اكتب الجملة التالية بأسرع ما يمكن:'}\n\n## ${scramble(text)}`,
    // A human cannot type faster than ~14 characters a second: anything quicker is a paste of a stale message.
    accept: (typed, ms) => !String(typed).includes(ZW) && clean(typed) === want && ms >= [...want].length * c.minMsPerChar,
    reveal: `${en ? 'The sentence' : 'الجملة'}: **${text}**`,
  };
}

module.exports = Object.assign(makeRace({
  type: 'typing', title: 'أسرع كتابة', titleEn: 'Typing race', emoji: '⚡', color: 0xFEE75C, c,
  intro: 'اكتب الجملة كما تظهر، الأسرع يفوز بالنقطة!',
  introEn: 'type the sentence exactly as shown — the fastest takes the point!',
  blurb: 'تظهر جملة عربية وعلى اللاعبين كتابتها بأسرع ما يمكن. الأكثر نقاطًا يفوز!',
  blurbEn: 'A sentence appears (in English for English games) — type it before everyone else. Most points wins!',
  makeRound,
}), { clean, phrases });
