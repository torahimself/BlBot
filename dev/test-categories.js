'use strict';
// Tests for إنسان حيوان نبات جماد بلاد (turn-based). Run: node dev/test-categories.js
// Validation cases come from the owner's bug report (س بطيخ / سفراولة …); the game flow runs the
// real utils/games/categories.js against a mocked session with tiny timers.
process.env.BL_ECONOMY_DB = ':memory:';
const assert = require('assert');
const path = require('path');
const root = path.join(__dirname, '..');
const cfg = require(path.join(root, 'utils/games/config.js'));
const rules = require(path.join(root, 'utils/games/categoryRules.js'));
const cats = require(path.join(root, 'utils/games/categories.js'));

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let passed = 0, failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { failed++; console.log('  ✗', name, '\n     ', e.message); }
}
const v = (text, i, letter, opts) => rules.validate(text, i, letter, opts);

// ── mocks ────────────────────────────────────────────────────────────────────
let mid = 0;
function mkChannel() {
  const sent = [];
  return { id: 'c', sent, send: async (c) => { const m = { id: 'm' + (++mid), ...(typeof c === 'string' ? { content: c } : c), edit: async (x) => { Object.assign(m, x); return m; } }; sent.push(m); return m; } };
}
function fakeSession(ids) {
  const players = new Map(ids.map(id => [id, { id, name: id, active: false }]));
  const s = {
    id: 'cs', type: 'categories', channel: mkChannel(), status: 'running', players, timers: new Set(), options: {}, data: {},
    finishCalls: [],
    get ids() { return [...players.keys()]; },
    mention: (id) => `<@${id}>`, name: (id) => id, lang: 'ar',
    T(en, ar) { return this.lang === 'en' ? en : ar; },
    markActive(id) { players.get(id).active = true; },
    async finish(o) { this.finishCalls.push(o); this.status = 'done'; return { noteText: '' }; },
    async abort(reason) { this.status = 'done'; this.abortReason = reason; cats.cleanup(this); },
  };
  return s;
}
let msgId = 0;
const mkMsg = (uid, content, id) => ({ id: id || 'x' + (++msgId), author: { id: uid }, content });

// Answers that must be valid for the test letters, per category (name, animal, plant, object, country).
const LETTERS = ['س', 'م', 'ب', 'ج', 'ك'];
const BANK = {
  'س': ['سلمان', 'سمك', 'سفرجل', 'سيارة', 'سوريا'],
  'م': ['محمد', 'ماعز', 'موز', 'مفتاح', 'مصر'],
  'ب': ['بدر', 'بقرة', 'بطيخ', 'باب', 'بلجيكا'],
  'ج': ['جابر', 'جمل', 'جزر', 'جرس', 'جيبوتي'],
  'ك': ['كريم', 'كلب', 'كرز', 'كرسي', 'كندا'],
};

const SAVED = JSON.parse(JSON.stringify({ ...cfg.categories, letters: null }));
const SAVED_LETTERS = [...cfg.categories.letters];
function tune(extra = {}) {
  const c = cfg.categories;
  Object.assign(c, { turnMs: 80, introMs: 0, pauseMs: 0, betweenTurnsMs: 0, roundPauseMs: 0, rounds: 5, maxIdleCategories: 99, ...extra });
  c.letters.splice(0, c.letters.length, ...LETTERS);
}
function restore() {
  const c = cfg.categories;
  for (const k of Object.keys(SAVED)) if (k !== 'letters') c[k] = SAVED[k];
  c.letters.splice(0, c.letters.length, ...SAVED_LETTERS);
}

/**
 * Plays a whole game. strategy({uid, ci, letter, letterIdx, attempt, turn, s}) → string (typed answer) | null (silence).
 * `hook(info, s)` runs when a turn becomes active (before the strategy answers).
 */
async function play(ids, strategy, { hook, timeout = 30000 } = {}) {
  const s = fakeSession(ids);
  const seen = new Set();
  const prompts = [];
  const attempts = new Map();
  const timer = setInterval(() => {
    const turn = s.data && s.data.turn;
    if (!turn || !turn.active || turn.resolved || seen.has(turn)) return;
    seen.add(turn);
    const key = `${s.data.letterIdx}:${turn.ci}`;
    const attempt = (attempts.get(key) || 0) + 1; attempts.set(key, attempt);
    const info = { uid: turn.userId, ci: turn.ci, letter: turn.letter, letterIdx: s.data.letterIdx, attempt, turn, s };
    prompts.push({ uid: info.uid, ci: info.ci, letter: info.letter, letterIdx: info.letterIdx, attempt });
    if (hook) hook(info, s);
    const text = strategy(info);
    if (text != null) cats.onMessage(s, mkMsg(info.uid, text));
  }, 2);
  const game = cats.start(s);
  const guard = setTimeout(() => { s.status = 'done'; cats.cleanup(s); }, timeout);
  await game;
  clearTimeout(guard); clearInterval(timer);
  return { s, prompts, finish: s.finishCalls[0] };
}
const good = (info) => BANK[info.letter][info.ci];
const text = (s) => s.channel.sent.map(m => (m.content || '') + ' ' + (m.embeds || []).map(e => JSON.stringify(e.toJSON ? e.toJSON() : e)).join(' ')).join('\n');

(async () => {
  // ═══════════════════════ validation ═══════════════════════
  console.log('Validation (bug report §3)');
  await t('the test bank itself is valid for every letter and category', () => {
    for (const L of LETTERS) BANK[L].forEach((a, i) => assert(v(a, i, L).ok, `${a} / ${rules.CATS[i]} / ${L}: ${JSON.stringify(v(a, i, L))}`));
  });
  await t('«س بطيخ» (the letter alone, then a word) is rejected', () => {
    assert.strictEqual(v('س بطيخ', 2, 'س').ok, false);
    assert.strictEqual(v('س بطيخ', 2, 'س').reason, 'single');
  });
  await t('a misspelling that is not a real word is ignored (دماي); a real word that is merely unlisted (صرار) goes to a vote', () => {
    const a = v('دماي', 4, 'د'); assert(!a.ok && a.reason === 'implausible', JSON.stringify(a));
    const b = v('صرار', 1, 'ص'); assert(b.ok && b.vote, 'a real word is never refused by the typo rule'); assert.strictEqual(b.dict, true, 'the dictionary knows صرار');
    assert.strictEqual(b.suggestion, 'صرصار', 'the hint is a word of the SAME category');
    assert(v('دمام', 4, 'د').ok && !v('دمام', 4, 'د').vote, 'a listed word needs no vote');
  });
  await t('dictionary: real Arabic words are marked dict:true, made-up ones dict:false (صالا / صروق / صزرافة)', () => {
    assert.strictEqual(rules.isRealAnswer('صروق'), false, 'صروق is not a word');
    assert(!v('صروق', 1, 'ص').ok && v('صروق', 1, 'ص').reason === 'implausible', 'a made-up animal is ignored, no vote');
    assert.strictEqual(v('صالا', 0, 'ص').dict, true, 'صالا is in the dictionary (the players still vote)');
    assert(!v('سروق', 1, 'س').ok);
    assert.strictEqual(v('سطح', 3, 'س').dict, true);
    assert(!v('صزرافة', 0, 'ص').ok, 'letter glued onto a real word is still refused outright');
    assert.strictEqual(rules.isRealAnswer('سيارات'), true, 'plural forms are known');
    assert.strictEqual(rules.isRealAnswer('وكلب'), true, 'one proclitic is stripped');
  });
  await t('a 2-letter word that is not in the list («دي») is rejected', () => {
    assert.strictEqual(v('دي', 0, 'د').ok, false);
  });
  await t('«سفراولة» (the letter glued onto a real word) is rejected as fabricated', () => {
    const r = v('سفراولة', 2, 'س');
    assert(!r.ok && r.reason === 'fabricated', JSON.stringify(r));
    assert(!v('سبطيخ', 2, 'س').ok, 'سبطيخ');
    assert(!v('سرمان', 2, 'س').ok, 'سرمان');
  });
  await t('real answers: سمك (animal), سفرجل (plant), سيارة (object), سلمان (name)', () => {
    assert(v('سمك', 1, 'س').ok); assert(v('سفرجل', 2, 'س').ok); assert(v('سيارة', 3, 'س').ok); assert(v('سلمان', 0, 'س').ok);
  });
  await t('countries: سعودية and السعودية (with ال) both start with س', () => {
    assert(v('سعودية', 4, 'س').ok); assert(v('السعودية', 4, 'س').ok);
    assert.strictEqual(v('السعودية', 4, 'س').key, v('سعودية', 4, 'س').key, 'same key → counted as the same answer');
  });
  await t('أ / إ / آ / ا fold to the same letter, both ways', () => {
    for (const L of ['ا', 'أ', 'إ', 'آ']) { assert(v('أحمد', 0, L).ok, 'أحمد/' + L); assert(v('احمد', 0, L).ok); assert(v('إيمان', 0, L).ok); assert(v('آدم', 0, L).ok); }
    assert(v('الأسد', 1, 'ا').ok, 'ال is ignored: الأسد starts with ا');
  });
  await t('harakat, punctuation and extra spaces do not break a valid answer', () => {
    assert(v('سَلْمَان', 0, 'س').ok); assert(v('سلمان!', 0, 'س').ok); assert(v('  سلمان   ', 0, 'س').ok);
    assert(v('«سمك»', 1, 'س').ok); assert(v('سلـــمان', 0, 'س').ok, 'tatweel');
    assert.strictEqual(v('سَلْمَان!', 0, 'س').answer, 'سلمان', 'the stored answer is the cleaned text');
  });
  await t('Latin letters and digits are rejected', () => {
    assert.strictEqual(v('Salman', 0, 'س').reason, 'format'); assert.strictEqual(v('سلمان2', 0, 'س').reason, 'format');
    assert(!v('sمك', 1, 'س').ok); assert(!v('123', 3, 'س').ok);
  });
  await t('a wrong first letter is rejected', () => {
    assert.strictEqual(v('محمد', 0, 'س').reason, 'letter'); assert.strictEqual(v('جمل', 1, 'س').reason, 'letter');
  });
  await t('a duplicate in the same game is rejected (even with ال / hamza / harakat variants)', () => {
    const used = new Set([v('سعودية', 4, 'س').key]);
    assert.strictEqual(v('السعودية', 4, 'س', { used }).reason, 'dup');
    assert.strictEqual(v('سَعودية', 4, 'س', { used }).reason, 'dup');
    assert(v('سوريا', 4, 'س', { used }).ok);
  });
  await t('empty / one letter / keyboard mashing / repeated letters are rejected', () => {
    assert(!v('', 0, 'س').ok); assert(!v('س', 0, 'س').ok); assert(!v('سسسسسس', 0, 'س').ok); assert(!v('ضصثقفغعه', 3, 'ض').ok);
  });
  await t('plausible words that are not in the word list still pass (the game is not dictionary-limited)', () => {
    assert(v('سنجاب', 1, 'س').ok, 'سنجاب'); assert(v('سبانخ', 2, 'س').ok, 'سبانخ'); assert(v('سبورة', 3, 'س').ok, 'سبورة');   // (ok:true, but unlisted ones are voted on)
    assert(v('سفيان', 0, 'س').ok, 'a rare name'); assert(v('فارنا', 4, 'ف').ok, 'unknown words are not rejected as «not a place»');
  });
  await t('a real word from ANOTHER category is wrong (a car is not an animal)', () => {
    assert.strictEqual(v('سيارة', 1, 'س').reason, 'category');
  });

  // ═══════════════════════ game flow ═══════════════════════
  console.log('Game flow (bug report §4)');
  await t('prompt: random player is MENTIONED with category, letter and the 15 s (production value)', async () => {
    tune({ turnMs: 15000 });
    const s = fakeSession(['A', 'B', 'C']);
    const p = cats.start(s);
    for (let i = 0; i < 200 && !(s.data.turn && s.data.turn.active); i++) await sleep(5);
    const turn = s.data.turn;
    assert(turn && turn.active, 'a turn is running');
    const prompt = s.channel.sent.find(m => /دورك/.test(m.content || ''));
    assert(prompt.content.includes(`<@${turn.userId}>`), 'mentions the player');
    assert(prompt.content.includes(rules.CATS[0]) && prompt.content.includes(turn.letter), 'category + letter');
    assert(/15 ثانية/.test(prompt.content), 'time limit shown');
    assert.deepStrictEqual(prompt.allowedMentions.users, [turn.userId], 'only that player is pinged');
    assert(['A', 'B', 'C'].includes(turn.userId));
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('everyone answers right: +10 each, 5 letters × 5 categories, letters in the announced order', async () => {
    tune();
    const { s, prompts, finish } = await play(['A', 'B', 'C'], good);
    restore();
    assert.strictEqual(prompts.length, 25, '25 turns, one per category');
    const order = s.data.letters;
    assert.strictEqual(new Set(order).size, 5, 'five different letters');
    prompts.forEach((p, i) => { assert.strictEqual(p.letterIdx, Math.floor(i / 5)); assert.strictEqual(p.ci, i % 5); assert.strictEqual(p.letter, order[Math.floor(i / 5)]); });
    const total = [...s.data.totals.values()].reduce((a, b) => a + b, 0);
    assert.strictEqual(total, 250, '25 × 10 points');
    assert(finish && finish.winners.length >= 1);
    assert.strictEqual(prompts.filter(p => p.attempt > 1).length, 0, 'no retries needed');
  });
  await t('timeout or a wrong answer → ANOTHER player gets the SAME category and letter (never skipped)', async () => {
    tune();
    const { s, prompts } = await play(['A', 'B', 'C'], (i) => {
      if (i.attempt === 1) return i.ci % 2 ? null : 'Hello';     // silence on odd categories, a wrong answer on even ones
      return good(i);
    });
    restore();
    const by = new Map();
    for (const p of prompts) { const k = `${p.letterIdx}:${p.ci}`; (by.get(k) || by.set(k, []).get(k)).push(p); }
    assert.strictEqual(by.size, 25, 'every category was played');
    for (const [k, list] of by) {
      assert.strictEqual(list.length, 2, `${k}: first player failed, second answered`);
      assert.notStrictEqual(list[0].uid, list[1].uid, `${k}: a different player`);
      assert.strictEqual(list[0].letter, list[1].letter, 'same letter');
    }
    assert.strictEqual([...s.data.totals.values()].reduce((a, b) => a + b, 0), 250, 'the failed player scored nothing, the category was still won');
    const out = text(s);
    assert(/انتهى وقتك/.test(out), 'timeout message'); assert(!/إجابة غير صحيحة/.test(out), 'a wrong message is ignored, never announced as wrong');
    assert(!/لم يُجَب/.test(out), 'nothing was given up');
  });
  await t('nobody can answer one category → after the attempts «لم يُجَب» and the game moves on', async () => {
    tune();
    const { s, prompts } = await play(['A', 'B', 'C'], (i) => (i.letterIdx === 0 && i.ci === 0 ? null : good(i)));
    restore();
    const first = prompts.filter(p => p.letterIdx === 0 && p.ci === 0);
    assert.strictEqual(first.length, 3, 'exactly one try per player');
    assert.strictEqual(new Set(first.map(p => p.uid)).size, 3, 'each player got one chance before anyone repeats');
    assert(prompts.some(p => p.letterIdx === 0 && p.ci === 1), 'then the next category');
    assert.strictEqual(s.data.board[0].cats[0].status, 'failed');
    assert(/لم يُجَب/.test(text(s)));
    assert.strictEqual([...s.data.totals.values()].reduce((a, b) => a + b, 0), 240, '24 answered categories');
    assert(s.finishCalls.length === 1, 'game still completes');
  });
  await t('nobody answers anything: the game stops after maxIdleCategories and nobody wins', async () => {
    tune({ maxIdleCategories: 3 });
    const { s, prompts, finish } = await play(['A', 'B'], () => null);
    restore();
    assert.strictEqual(prompts.length, 6, '3 categories × 2 attempts, then it stops');
    assert.deepStrictEqual(finish.winners, [], 'no winner');
    assert(/لم يتفاعل أحد/.test(text(s)));
  });
  await t('only the active player\'s message counts; others are ignored', async () => {
    tune({ turnMs: 400 });
    const s = fakeSession(['A', 'B', 'C']);
    const p = cats.start(s);
    for (let i = 0; i < 200 && !(s.data.turn && s.data.turn.active); i++) await sleep(5);
    const turn = s.data.turn; const other = ['A', 'B', 'C'].find(x => x !== turn.userId);
    cats.onMessage(s, mkMsg(other, BANK[turn.letter][turn.ci]));
    assert.strictEqual(turn.resolved, false, 'another player\'s correct word does not resolve the turn');
    assert.strictEqual(s.data.totals.get(other), 0);
    cats.onMessage(s, mkMsg(turn.userId, BANK[turn.letter][turn.ci]));
    assert.strictEqual(turn.resolved, true);
    await sleep(40);                                                   // the game loop books the points right after
    assert.strictEqual(s.data.totals.get(turn.userId), 10);
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('a late answer after the timer expired is ignored (no points)', async () => {
    tune({ turnMs: 60 });
    const s = fakeSession(['A', 'B']);
    const p = cats.start(s);
    for (let i = 0; i < 200 && !(s.data.turn && s.data.turn.active); i++) await sleep(5);
    const turn = s.data.turn; const ans = BANK[turn.letter][turn.ci];
    await sleep(90);                                                   // timer fired
    assert.strictEqual(turn.resolved, true); assert.strictEqual(turn.done !== null, true);
    cats.onMessage(s, mkMsg(turn.userId, ans));
    assert.strictEqual(s.data.totals.get(turn.userId), 0, 'late answer scored nothing');
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('the same message delivered twice (or two answers) scores only once', async () => {
    tune({ turnMs: 400 });
    const s = fakeSession(['A', 'B', 'C']);
    const p = cats.start(s);
    for (let i = 0; i < 200 && !(s.data.turn && s.data.turn.active); i++) await sleep(5);
    const turn = s.data.turn; const ans = BANK[turn.letter][turn.ci];
    const m = mkMsg(turn.userId, ans, 'same-id');
    cats.onMessage(s, m); cats.onMessage(s, m); cats.onMessage(s, mkMsg(turn.userId, ans));
    await sleep(40);
    assert.strictEqual(s.data.totals.get(turn.userId), 10, 'exactly +10');
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('an answer already used in the game cannot be reused by the next player', async () => {
    tune({ maxAttempts: 2 });
    const used = [];
    const { s } = await play(['A', 'B'], (i) => {
      if (i.letterIdx === 0 && i.ci === 0) { if (i.attempt === 1) { used.push(i.uid); return good(i); } }
      return good(i);
    });
    restore();
    assert.strictEqual(s.data.board[0].cats[0].answer, BANK[s.data.letters[0]][0]);
    const again = rules.validate(BANK[s.data.letters[0]][0], 0, s.data.letters[0], { used: s.data.used });
    assert.strictEqual(again.reason, 'dup');
  });
  await t('a player who leaves while it is their turn is skipped at once and never asked again', async () => {
    tune({ turnMs: 2000 });
    let left = false;
    const { s, prompts, finish } = await play(['A', 'B', 'C'], (i) => {
      if (!left && i.letterIdx === 0 && i.ci === 1) { left = true; cats.leave(i.s, i.uid); return null; }
      return good(i);
    });
    restore();
    const quitter = prompts.find(p => p.letterIdx === 0 && p.ci === 1).uid;
    const after = prompts.filter(p => !(p.letterIdx === 0 && p.ci <= 1));
    assert(after.every(p => p.uid !== quitter), 'the leaver is never picked again');
    assert(prompts.filter(p => p.letterIdx === 0 && p.ci === 1).length === 2, 'same category was handed to someone else');
    assert(/غير متاح/.test(text(s)), 'skip message');
    assert(finish && !finish.winners.includes(quitter), 'a leaver cannot win');
  });
  await t('the leaver may have the most points but still cannot win', async () => {
    tune({ maxIdleCategories: 3, maxAttempts: 4 });
    let quit = false;
    const { s, finish } = await play(['A', 'B', 'C'], (i) => {
      if (i.letterIdx === 0) return i.uid === 'A' ? good(i) : null;               // only A scores in round 1 (50 points)
      if (!quit) { quit = true; cats.leave(i.s, 'A'); }
      return i.uid === 'B' && i.ci === 0 ? good(i) : null;                        // afterwards B scores a single category
    });
    restore();
    assert(s.data.totals.get('A') > s.data.totals.get('B'), 'A has the most points: ' + JSON.stringify([...s.data.totals]));
    assert.deepStrictEqual(finish.winners, ['B'], 'the winner is someone who stayed');
  });
  await t('fewer than 2 players left → the game ends with a clear message', async () => {
    tune({ turnMs: 2000 });
    const { s, finish } = await play(['A', 'B'], (i) => { if (i.letterIdx === 0 && i.ci === 1) { cats.leave(i.s, 'B'); return null; } return good(i); });
    restore();
    assert(/لم يبقَ لاعبون كافون/.test(text(s)), 'stop note');
    assert(finish && finish.winners.length <= 1 && !finish.winners.includes('B'));
  });
  await t('board: shows letters, finished categories with answer + player + points, past rounds, scores', async () => {
    tune({ turnMs: 2000 });
    let snap = null;
    await play(['A', 'B', 'C'], good, { hook: (i, s) => { if (i.letterIdx === 1 && i.ci === 2 && !snap) snap = cats.boardEmbed(s).toJSON(); } });
    restore();
    assert(snap, 'board captured in round 2');
    const d = snap.description, [points] = snap.fields;
    assert(/حرف [سمبجك]$/.test(snap.title), 'the letter is in the title');
    const rows = d.split('\n');
    assert.strictEqual(rows.length, 5, 'one line per category');
    assert(/\*\*.+\*\* · \u2068[ABC]\u2069$/.test(rows[0]) && !/<@/.test(rows[0]), 'finished: answer + plain name');
    assert(/⏳ <@[ABC]>$/.test(rows[2]), 'the live turn is the only mention'); assert.strictEqual((JSON.stringify(snap).match(/<@/g) || []).length, 1);
    assert(!/—/.test(rows[3] + rows[4]), 'upcoming categories are bare');
    assert.strictEqual(points.value.split('\n').length, 3, 'one line per medal'); assert(/🥇.*\*\*\d+\*\*/.test(points.value));
    assert.strictEqual(snap.fields.length, 1, 'earlier letters are in the round picture, not here');
    assert(/الجولة 2 من 5 · التالي/.test(snap.footer.text), 'round and coming letters');
  });
  await t('board: 20 players with long / markdown names fit Discord limits, quitters are crossed out', () => {
    const s = fakeSession(Array.from({ length: 20 }, (_, i) => 'u' + i));
    for (const [id, p] of s.players) p.name = `**_x_** ${id} `.repeat(4);
    const letters = [...LETTERS];
    s.data = { letters, letterIdx: 4, left: new Set(['u19']), turn: null, totals: new Map(s.ids.map(id => [id, 250])),
      board: letters.map(letter => ({ letter, cats: rules.CATS.map((_, i) => (i ? { status: 'done', answer: 'كوالالمبور', userId: 'u1', points: 10 } : { status: 'failed' })) })) };
    for (const lang of ['ar', 'en']) {
      s.lang = lang;
      const e = cats.boardEmbed(s).toJSON();
      e.fields.forEach(f => assert(f.value.length < 1024, `${f.name}: ${f.value.length}`));
      assert(/~~.*u19|~~/.test(e.fields[0].value), 'the quitter is crossed out'); assert(/❌/.test(e.description));
      assert(/\\\*/.test(e.fields[0].value), 'markdown in names is escaped');
    }
  });
  await t('end of each letter: round summary + running totals; end of game: final board and winner', async () => {
    tune();
    // The summaries are score pictures now (utils/games/scoreCard.js): watch what they are asked to draw.
    const scoreCard = require('../utils/games/scoreCard.js');
    const calls = []; const real = scoreCard.sendScores;
    scoreCard.sendScores = (s, o) => { calls.push(o); return real(s, o); };
    let s, finish;
    try { ({ s, finish } = await play(['A', 'B', 'C'], good)); } finally { scoreCard.sendScores = real; }
    restore();
    const summaries = calls.filter(o => /نتائج حرف/.test(o.title));
    assert.strictEqual(summaries.length, 5, 'one summary per letter');
    assert(summaries.every(o => o.list.every(r => r.delta != null)), 'each row shows this round\'s points');
    summaries.forEach(o => assert.strictEqual(o.list.reduce((a, r) => a + r.delta, 0), 50, 'each letter hands out 5 × 10'));
    summaries.forEach((o, n) => {
      assert.strictEqual(o.table.rows.length, n + 1, 'every letter so far'); assert(o.table.rows[n].now && o.table.rows.filter(r => r.now).length === 1);
      o.table.rows.forEach((r, k) => r.cells.forEach((x, i) => { assert.strictEqual(x.text, BANK[s.data.letters[k]][i]); assert(s.players.has(x.id)); }));
    });
    const last = summaries[4].list;
    assert(last.every((r, i) => !i || last[i - 1].points >= r.points), 'sorted by total');
    assert(s.channel.sent.some(m => m.files && m.files.some(f => f.name === 'scores.webp')) || s.channel.sent.some(m => (m.embeds || []).some(e => /نتائج حرف/.test((e.toJSON ? e.toJSON() : e).title || ''))), 'posted');
    const top = Math.max(...s.data.totals.values());
    assert(finish.winners.every(id => s.data.totals.get(id) === top), 'winners = highest total');
    assert(calls.some(o => /انتهت اللعبة/.test(o.title)), 'final board');
  });
  await t('no stale timers: after the game ends nothing is left running', async () => {
    tune();
    const { s } = await play(['A', 'B', 'C'], good);
    restore();
    assert.strictEqual(s.timers.size, 0, 'all turn timers cleared');
    assert.strictEqual(s.data.turn, null);
  });


  // ═══════════════════════ voting on unlisted words ═══════════════════════
  console.log('Voting on words that are not in the list');
  const firstTurn = async (s) => { for (let i = 0; i < 300 && !(s.data.turn && s.data.turn.active); i++) await sleep(5); return s.data.turn; };
  const waitVote = async (s) => { for (let i = 0; i < 300 && !(s.data.vote && !s.data.vote.resolved); i++) await sleep(5); return s.data.vote; };
  const click = (s, uid, yes) => { const out = []; return cats.onComponent(s, { user: { id: uid }, reply: async (r) => out.push(r) }, yes ? 'vy' : 'vn').then(() => out); };
  const only = (L) => { tune({ turnMs: 400, voteMs: 120, rounds: 1 }); cfg.categories.letters.splice(0, cfg.categories.letters.length, L); };

  await t('unlisted REAL word + nobody votes → accepted by the dictionary (+10)', async () => {
    only('س');
    const s = fakeSession(['A', 'B', 'C']); const p = cats.start(s);
    const turn = await firstTurn(s); assert.strictEqual(turn.ci, 0);
    cats.onMessage(s, mkMsg(turn.userId, 'سطح'));
    const vote = await waitVote(s); assert(vote, 'a vote opened');
    const msg = s.channel.sent.find(m => /🗳️/.test(m.content || '') && m.components && m.components.length);
    assert(msg && msg.content.includes('سطح') && msg.content.includes(`<@${turn.userId}>`), 'vote prompt names the word and the author');
    await sleep(200);
    assert.strictEqual(s.data.totals.get(turn.userId), 10); assert(/تم قبولها/.test(text(s)));
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('made-up word (صروق) + nobody votes → refused, another player gets the same category', async () => {
    only('ص');
    const s = fakeSession(['A', 'B']); const p = cats.start(s);
    const t1 = await firstTurn(s);
    cats.onMessage(s, mkMsg(t1.userId, 'صروق'));
    await waitVote(s); await sleep(260);
    assert.strictEqual(s.data.totals.get(t1.userId), 0); assert(/تم رفضها/.test(text(s)));
    assert(/رفض اللاعبون/.test(text(s)), 'the turn ends with a short «refused» line');
    assert(!s.data.used.has('صروق'), 'a refused word is not reserved');
    const t2 = await (async () => { for (let i = 0; i < 300; i++) { const x = s.data.turn; if (x && x !== t1 && x.active) return x; await sleep(5); } })();
    assert(t2 && t2.userId !== t1.userId && t2.ci === 0 && t2.letter === 'ص', 'next player, same category and letter');
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('players vote: majority ❌ refuses a real word, majority ✅ accepts a made-up one', async () => {
    only('ص');
    let s = fakeSession(['A', 'B', 'C', 'D']); let p = cats.start(s);
    let turn = await firstTurn(s);
    cats.onMessage(s, mkMsg(turn.userId, 'صالا'));
    let vote = await waitVote(s); const others = [...vote.voters];
    assert.strictEqual(others.length, 3); assert(!vote.voters.has(turn.userId), 'the author is not a voter');
    await click(s, others[0], false); await click(s, others[1], false); await click(s, others[2], true);   // all voted → closes at once
    await sleep(40);
    assert.strictEqual(s.data.totals.get(turn.userId), 0, 'refused: 2 ❌ vs 1 ✅'); assert(/تم رفضها/.test(text(s)));
    s.status = 'done'; cats.cleanup(s); await p;

    s = fakeSession(['A', 'B', 'C']); p = cats.start(s);
    turn = await firstTurn(s);
    cats.onMessage(s, mkMsg(turn.userId, 'صروق'));
    vote = await waitVote(s);
    for (const id of vote.voters) await click(s, id, true);
    await sleep(40);
    assert.strictEqual(s.data.totals.get(turn.userId), 10, 'accepted by vote'); assert(/تم قبولها/.test(text(s)));
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('the author, non-players and double votes do not count; voting can change but not stuff the box', async () => {
    only('ص');
    const s = fakeSession(['A', 'B', 'C']); const p = cats.start(s);
    const turn = await firstTurn(s);
    cats.onMessage(s, mkMsg(turn.userId, 'صروق'));
    const vote = await waitVote(s); const [v1] = [...vote.voters];
    const mine = await click(s, turn.userId, true); assert(/لا يمكنك التصويت على إجابتك/.test(mine[0].content));
    const out = await click(s, 'stranger', true); assert(/لست من اللاعبين/.test(out[0].content));
    await click(s, v1, true); await click(s, v1, true); await click(s, v1, false);
    assert.strictEqual(vote.yes.size + vote.no.size, 1, 'one vote per player');
    assert.strictEqual(vote.no.size, 1, 'last click wins');
    await sleep(220);
    assert.strictEqual(s.data.totals.get(turn.userId), 0, '1 ❌ vs 0 ✅');
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('a vote that nobody can cast (only one other player has left) falls back to the dictionary; the game ending closes it', async () => {
    only('س');
    const s = fakeSession(['A', 'B']); const p = cats.start(s);
    const turn = await firstTurn(s);
    cats.onMessage(s, mkMsg(turn.userId, 'سطح'));
    await waitVote(s);
    s.status = 'done'; cats.cleanup(s);                     // game aborted during the vote
    await p; restore();
    assert.strictEqual(s.timers.size, 0, 'no stale timers'); assert.strictEqual(s.data.vote, null);
  });
  // ═══════════════════════ spec: ألمانيا, chat is not an answer, one attempt per player ═══════════════════════
  console.log('Arabic names, chat and one attempt per player');
  await t('ألمانيا is accepted for an Alif country prompt — with or without the hamza, and not for another letter', () => {
    for (const w of ['ألمانيا', 'المانيا', 'ألمانيا.', ' ألمانيا ', 'الْأَلْمانيا']) { const r = v(w, 4, 'ا'); assert(r.ok && !r.vote, `${w}: ${JSON.stringify(r)}`); }
    for (const L of ['أ', 'إ', 'آ', 'ا']) assert(v('ألمانيا', 4, L).ok, 'any alef form of the prompt: ' + L);
    assert(!v('ألمانيا', 4, 'م').ok && v('ألمانيا', 4, 'م').reason === 'letter', 'the «ال» of ألمانيا is part of the word, not an article');
    assert(!v('المانيا', 4, 'م').ok, 'without the hamza it is still not a «م» word');
  });
  await t('real article words still work: الأردن / الاردن / الكويت / اليمن start with ا / ك / ي', () => {
    assert(v('الأردن', 4, 'ا').ok); assert(v('الاردن', 4, 'ا').ok); assert(v('الكويت', 4, 'ك').ok); assert(v('اليمن', 4, 'ي').ok);
    assert(v('الأسد', 1, 'ا').ok && v('السمك', 1, 'س').ok && !v('السمك', 1, 'ا').ok);
  });
  await t('«ما أدري» / «ما ادري» / «مدري» / «لا اعرف» are never answers and never start a vote', () => {
    for (const w of ['ما أدري', 'ما ادري', 'ماادري', 'مدري', 'مادري', 'لا اعرف', 'ما اعرف', 'نسيت', 'ايش اكتب', 'مو عارف']) {
      for (const [i, L] of [[1, 'م'], [0, 'م'], [3, 'م'], [4, 'م'], [2, 'ل'], [1, 'ن']]) {
        const r = v(w, i, L); assert(!r.ok && !r.vote, `${w} / ${rules.CATS[i]} / ${L}: ${JSON.stringify(r)}`);
      }
    }
    assert(rules.isNonAnswer('ما أدري') && rules.isNonAnswer('مدري') && !rules.isNonAnswer('ماعز') && !rules.isNonAnswer('مدريد'));
  });
  await t('Madrid is not an animal (not accepted, no vote, no «did you mean»)', () => {
    const r = v('مدريد', 1, 'م'); assert(!r.ok && !r.vote && !r.suggestion, JSON.stringify(r));
    assert(v('مدريد', 4, 'م').ok, 'but it is fine as a place');
  });
  await t('votes are only for plausible words: real unlisted words and names yes; made-up, chat, foreign words no', () => {
    assert(v('صرار', 1, 'ص').vote, 'real word, unlisted'); assert(v('سطح', 3, 'س').vote); assert(v('صالا', 0, 'ص').vote, 'a name players may judge');
    for (const [w, i, L] of [['صروق', 1, 'ص'], ['صزرافة', 1, 'ص'], ['ما أدري', 1, 'م'], ['سفراولة', 2, 'س'], ['سرمان', 2, 'س'], ['Hello', 1, 'س'], ['هههههه', 1, 'ه']]) {
      const r = v(w, i, L); assert(!r.ok && !r.vote, `${w}: ${JSON.stringify(r)}`);
    }
  });
  await t('a hint «هل تقصد» is only ever a word of the SAME category', () => {
    const r = v('صرار', 1, 'ص'); assert.strictEqual(r.suggestion, 'صرصار');
    for (const w of ['مدريد', 'ما أدري', 'مادري']) assert.strictEqual(v(w, 1, 'م').suggestion, undefined, w);
  });

  await t('during a turn, chat and wrong messages are ignored: no reply, no «wrong», the clock keeps running, the correct answer still scores', async () => {
    tune({ turnMs: 600 });
    const s = fakeSession(['A', 'B', 'C']);
    const p = cats.start(s);
    for (let i = 0; i < 200 && !(s.data.turn && s.data.turn.active); i++) await sleep(5);
    const turn = s.data.turn; const before = s.channel.sent.length;
    for (const talk of ['ما أدري', 'مدري', 'هههه', 'ايش نكتب', 'Hello', 'مدريد', 'شكلها حيوان', 'xxxxxx', turn.letter + ' بطيخ', 'صروقق']) cats.onMessage(s, mkMsg(turn.userId, talk));
    assert.strictEqual(turn.resolved, false, 'the turn is still open');
    assert.strictEqual(s.channel.sent.length, before, 'the bot said nothing');
    assert.strictEqual(s.data.vote, null, 'and opened no vote');
    cats.onMessage(s, mkMsg(turn.userId, BANK[turn.letter][turn.ci]));
    assert.strictEqual(turn.resolved, true); await sleep(40);
    assert.strictEqual(s.data.totals.get(turn.userId), 10);
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });
  await t('a turn with only chat simply times out: one short line, next player, no «wrong answer» messages', async () => {
    tune({ turnMs: 80 });
    const { s } = await play(['A', 'B'], (i) => (i.letterIdx === 0 && i.ci === 0 ? 'ما أدري' : good(i)));
    restore();
    const out = text(s);
    assert(/انتهى وقتك/.test(out)); assert(!/إجابة غير صحيحة|غير صحيحة/.test(out), 'nothing is called wrong');
  });
  await t('two players: each gets exactly ONE attempt per category, nobody is asked twice, then «لم يُجب أحد» and on to the next', async () => {
    tune();
    const { s, prompts } = await play(['A', 'B'], (i) => (i.ci === 1 ? null : good(i)));
    restore();
    for (let L = 0; L < 5; L++) {
      const list = prompts.filter(p => p.letterIdx === L && p.ci === 1);
      assert.strictEqual(list.length, 2, `letter ${L}: two attempts, no more`);
      assert.notStrictEqual(list[0].uid, list[1].uid, 'the second attempt is the OTHER player');
      assert.strictEqual(s.data.board[L].cats[1].status, 'failed');
      assert(prompts.some(p => p.letterIdx === L && p.ci === 2), 'then the next category');
    }
    assert(/لم يُجب أحد — 0 نقطة/.test(text(s)));
    assert.strictEqual([...s.data.totals.values()].reduce((a, b) => a + b, 0), 200, '5 letters × 4 answered categories × 10');
  });
  await t('more players: still one attempt each (4 players, 4 attempts), never the same player twice', async () => {
    tune();
    const { prompts } = await play(['A', 'B', 'C', 'D'], (i) => (i.letterIdx === 0 && i.ci === 0 ? null : good(i)));
    restore();
    const first = prompts.filter(p => p.letterIdx === 0 && p.ci === 0);
    assert.strictEqual(first.length, 4); assert.strictEqual(new Set(first.map(p => p.uid)).size, 4);
  });
  await t('a vote that says no uses up that player\'s attempt too (no second chance)', async () => {
    only('ص');
    const s = fakeSession(['A', 'B']); const p = cats.start(s);
    const t1 = await firstTurn(s);
    cats.onMessage(s, mkMsg(t1.userId, 'صالا')); await waitVote(s);
    const other = ['A', 'B'].find(x => x !== t1.userId); await click(s, other, false);
    for (let i = 0; i < 300 && !(s.data.turn && s.data.turn !== t1 && s.data.turn.active); i++) await sleep(5);
    const t2 = s.data.turn; assert(t2 && t2.userId === other && t2.ci === 0, 'the other player is next');
    await sleep(500);                                                  // other times out → both have tried → category failed, moves on
    for (let i = 0; i < 300 && !(s.data.turn && s.data.turn.ci === 1); i++) await sleep(5);
    assert.strictEqual(s.data.board[0].cats[0].status, 'failed'); assert(s.data.turn && s.data.turn.ci === 1, 'moved to the next category');
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });

  await t('a listed word needs no vote and is scored at once', async () => {
    only('س');
    const s = fakeSession(['A', 'B']); const p = cats.start(s);
    const turn = await firstTurn(s);
    cats.onMessage(s, mkMsg(turn.userId, 'سلمان'));
    await sleep(40);
    assert.strictEqual(s.data.totals.get(turn.userId), 10); assert(!/🗳️/.test(text(s)));
    s.status = 'done'; cats.cleanup(s); await p; restore();
  });

  await t('20 players: everyone gets a turn before anyone gets a second one (bug report: 17 turns, 60% never played)', async () => {
    tune({ turnMs: 2000 });                                          // answers come at once; a long clock just avoids timing flakes
    const ids = Array.from({ length: 20 }, (_, i) => 'P' + i);
    const { prompts } = await play(ids, good);                       // every turn is answered → 25 turns, one per category
    restore();
    assert.strictEqual(prompts.length, 25);
    assert.strictEqual(new Set(prompts.slice(0, 20).map(p => p.uid)).size, 20, 'the first 20 turns go to 20 different players');
    const counts = {}; for (const p of prompts) counts[p.uid] = (counts[p.uid] || 0) + 1;
    assert(Object.values(counts).every(n => n === 1 || n === 2), 'nobody gets a third turn before others had a second: ' + JSON.stringify(counts));
    for (let k = 1; k < prompts.length; k++) assert.notStrictEqual(prompts[k].uid, prompts[k - 1].uid, 'never the same player twice in a row');
  });
  await t('turns stay fair when categories fail: 6 players, nobody silent, missed turns count too', async () => {
    tune();
    const ids = ['A', 'B', 'C', 'D', 'E', 'F'];
    const { prompts } = await play(ids, (i) => (i.attempt === 2 ? good(i) : null));   // first try times out, second scores
    restore();
    const counts = {}; for (const p of prompts) counts[p.uid] = (counts[p.uid] || 0) + 1;
    const vals = ids.map(id => counts[id] || 0);
    assert(Math.max(...vals) - Math.min(...vals) <= 1, 'turns differ by at most one: ' + JSON.stringify(counts));
  });
  await t('solo game (min is 1): it is played, not stopped at once for «not enough players»', async () => {
    tune({ rounds: 1 });
    const { s, prompts, finish } = await play(['A'], good);
    restore();
    assert(!/لم يبقَ لاعبون كافون/.test(text(s)), 'no early stop');
    assert.strictEqual(prompts.length, 5, 'five categories played');
    assert.deepStrictEqual(finish.winners, ['A']);
  });

  restore();
  console.log(`\n${failed ? '❌' : '✅'}  ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
