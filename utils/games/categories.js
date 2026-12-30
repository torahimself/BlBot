'use strict';
// إنسان حيوان نبات جماد بلاد — turn-based version (Fizbo style).
//
// 5 rounds, one letter each. In every round the five categories are played one
// after another:
//   • a random player is picked and mentioned; they have `turnMs` (15 s) to TYPE their answer
//     in the channel. Messages that are not a valid answer (chat, «ما أدري», wrong letter, made-up
//     words…) are IGNORED — no reaction, no «wrong» message — and the clock keeps running, so friends
//     can talk while the player thinks;
//   • correct → +10 points and the category is done; out of time (or a vote that says no) → the turn
//     ends and ANOTHER random player gets the SAME category and letter. Every player gets ONE attempt
//     per category; when all have had theirs nobody scores and the game moves on («لم يُجَب»);
//   • a live board shows this letter's categories and the points; after each letter a picture shows
//     the ranks and every word so far.
// Answer rules live in categoryRules.js. A word that is in the category's list counts at once; a
// PLAUSIBLE word that is not listed (a real Arabic word, or a name) goes to a 12 s vote of the OTHER
// players (✅/❌ buttons). The majority decides; with no votes or a tie the dictionary decides.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown } = require('discord.js');
const scoreCard = require('./scoreCard.js');
const cfg = require('./config.js');
const rules = require('./categoryRules.js');

const c = cfg.categories;               // read at call time, so tests can tune it
const CATS = rules.CATS;
const CATS_EN = ['Human (name)', 'Animal', 'Plant', 'Object', 'Country'];
/** A category's name in the game's language: «Animal (حيوان)» in English games. */
const catName = (s, i) => (s && s.lang === 'en' ? `${CATS_EN[i]} (${CATS[i]})` : CATS[i]);
const LETTERS = c.letters;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function shuffle(a) {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; }
  return x;
}

/** Boolean wrapper kept for callers that only need yes/no. */
function validAnswer(text, i, letter, used) { const v = rules.validate(text, i, letter, { used, crossCheck: c.crossCheck }); return v.ok && !v.vote; }

const eligibleIds = (s) => s.ids.filter(id => !s.data.left.has(id));
const num = (n) => (n > 0 ? `+${n}` : String(n));

// ── The board ────────────────────────────────────────────────────────────────
function boardRows(s) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`pg:${s.id}:quit`).setLabel(s.T('Quit', 'انسحاب')).setEmoji('🚪').setStyle(ButtonStyle.Secondary)
  )];
}

// Discord lays every embed line out left-to-right, so Arabic words, names and numbers on one line swap places.
// Each piece is isolated (FSI … PDI) and each line starts with a left-to-right mark, so the order stays as written.
const iso = (x) => `\u2068${x}\u2069`;
const line = (...parts) => '\u200e' + parts.join(' ');
const CAT_ICON = ['🧑', '🐫', '🍃', '📦', '🌍'];

/** A player's name as plain text: a row of blue @mentions is what made the board hard to read. */
function plainName(s, id) {
  const p = s.players.get(id);
  const name = String((p && p.name) || '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  if (!name) return s.mention(id);
  const chars = [...name];
  return iso(escapeMarkdown(chars.length > 20 ? chars.slice(0, 19).join('') + '…' : name));
}

/** Medals for the first three, everybody else together on one short line. Players who quit are crossed out. */
function scoreLines(s) {
  const d = s.data;
  const rows = eligibleSorted(s);
  const one = (r) => { const n = plainName(s, r.id); return `${d.left.has(r.id) ? `~~${n}~~` : n} **${r.pts}**`; };
  const out = rows.slice(0, 3).map((r, i) => line(['🥇', '🥈', '🥉'][i], one(r)));
  if (rows.length > 3) out.push(line(rows.slice(3).map(one).join('  ·  ')));
  return out.join('\n') || '—';
}

function boardEmbed(s) {
  const d = s.data;
  const T = (en, ar) => s.T(en, ar);
  const cur = d.board[d.letterIdx];
  const total = d.letters.length;
  const e = new EmbedBuilder().setColor(0xEB459E)
    .setTitle(cur ? T(`🔤 Replica — letter ${iso(cur.letter)}`, `🔤 ريبليكا — حرف ${cur.letter}`) : T('🔤 Replica', '🔤 ريبليكا'));

  // This round: one line per category. Only the player whose turn it is gets a real @mention.
  if (cur) {
    e.setDescription(cur.cats.map((cell, i) => {
      const head = [CAT_ICON[i], iso(catName(s, i))];
      const live = d.turn && !d.turn.resolved && d.turn.ci === i;
      if (cell.status === 'done') return line(...head, '—', `**${iso(cell.answer)}**`, '·', plainName(s, cell.userId));
      if (cell.status === 'failed') return line(...head, '—', '❌', iso(T('not answered', 'لم يُجَب')));
      if (live) return line(...head, '—', '⏳', s.mention(d.turn.userId));
      return line(...head);
    }).join('\n'));
  }

  e.addFields({ name: T('🏆 Points', '🏆 النقاط'), value: scoreLines(s).slice(0, 1024) });

  const next = d.letters.slice(d.letterIdx + 1);
  const round = Math.min(d.letterIdx + 1, total);
  return e.setFooter({
    text: T(`Round ${round} of ${total}${next.length ? ` · next: ${iso(next.join(' '))}` : ''} · answers in Arabic`,
            `الجولة ${round} من ${total}${next.length ? ` · التالي: ${next.join('، ')}` : ''}`),
  });
}

/** Every letter played so far, for the picture after a round. n = the letter that just finished. */
function wordsTable(s, n) {
  return {
    cols: CATS.map((cat, i) => ({ emoji: CAT_ICON[i], label: s.T(CATS_EN[i].replace(' (name)', ''), cat) })),
    rows: s.data.board.slice(0, n + 1).map((r, k) => ({
      head: r.letter, now: k === n,
      cells: r.cats.map(cell => (cell.status === 'done' ? { text: cell.answer, id: cell.userId } : null)),
    })),
  };
}

function eligibleSorted(s) {
  return s.ids.map(id => ({ id, pts: s.data.totals.get(id) || 0 })).sort((a, b) => b.pts - a.pts);
}

async function postBoard(s) {
  const payload = { embeds: [boardEmbed(s)], components: boardRows(s), allowedMentions: { parse: [] } };
  s.data.boardMsg = await s.channel.send(payload).catch(() => null);
}
async function refreshBoard(s) {
  if (!s.data.boardMsg) return postBoard(s);
  const payload = { embeds: [boardEmbed(s)], components: boardRows(s), allowedMentions: { parse: [] } };
  try { await s.data.boardMsg.edit(payload); } catch (_) { await postBoard(s); }
}

// ── One player's turn ────────────────────────────────────────────────────────
// Resolves to { kind: 'correct'|'wrong'|'timeout'|'left'|'aborted', ... }.
// The first resolution wins; timers, duplicate events and a quit can't double it.
async function takeTurn(s, uid, ci, letter) {
  const d = s.data;
  const turn = { userId: uid, ci, letter, resolved: false, active: false, deadline: 0, seen: new Set(), timer: null, done: null };
  const finished = new Promise(res => { turn.done = res; });
  turn.settle = (result) => {
    if (turn.resolved) return false;
    turn.resolved = true;
    if (turn.timer) { clearTimeout(turn.timer); s.timers.delete(turn.timer); }
    turn.done(result);
    return true;
  };
  d.turn = turn;

  const shown = Date.now() + c.turnMs;
  await s.channel.send({
    content: s.T(`🎯 ${s.mention(uid)} your turn!\nCategory: **${catName(s, ci)}** · letter: **${letter}**\n⏱️ You have ${Math.round(c.turnMs / 1000)} seconds — type your answer (in Arabic) in the chat <t:${Math.floor(shown / 1000)}:R>`,
                 `🎯 ${s.mention(uid)} دورك!\nالفئة: **${CATS[ci]}** · الحرف: **${letter}**\n⏱️ لديك ${Math.round(c.turnMs / 1000)} ثانية — اكتب إجابتك في الشات <t:${Math.floor(shown / 1000)}:R>`),
    allowedMentions: { users: [uid] },
  }).catch(() => {});

  if (s.status !== 'running') turn.settle({ kind: 'aborted' });
  else if (!eligibleIds(s).includes(uid)) turn.settle({ kind: 'left' });
  else {
    // The clock starts only now: the prompt is on screen.
    turn.deadline = Date.now() + c.turnMs;
    turn.active = true;
    turn.timer = setTimeout(() => turn.settle({ kind: 'timeout' }), c.turnMs);
    s.timers.add(turn.timer);
    refreshBoard(s).catch(() => {});
  }
  const result = await finished;
  d.turn = null;
  return result;
}

/** Called for every message in the game's channel while it runs (see index.js). Synchronous on purpose. */
function onMessage(s, message) {
  const turn = s.data && s.data.turn;
  if (!turn || turn.resolved || !turn.active) return;
  if (!message.author || message.author.id !== turn.userId) return;
  if (turn.seen.has(message.id)) return;                       // the same event delivered twice
  turn.seen.add(message.id);
  const content = typeof message.content === 'string' ? message.content.trim() : '';
  if (!content) return;                                         // attachment / sticker only
  if (Date.now() > turn.deadline) return;                       // too late (the timer is about to fire)

  const v = rules.validate(content, turn.ci, turn.letter, { used: s.data.used, crossCheck: c.crossCheck });
  if (!v.ok) return;                                            // chat / not an answer: ignored, the clock keeps running
  s.markActive(turn.userId);
  s.data.used.add(v.key);                                       // reserved immediately: nobody can reuse it
  if (v.vote) turn.settle({ kind: 'unverified', answer: v.answer, key: v.key, dict: v.dict, suggestion: v.suggestion });
  else turn.settle({ kind: 'correct', answer: v.answer, key: v.key });
}

/** A player gives up the game (button or leaving the server). Safe to call twice. */
function leave(s, uid) {
  if (!s.players.has(uid) || s.data.left.has(uid)) return false;
  s.data.left.add(uid);
  if (s.data.turn && s.data.turn.userId === uid) s.data.turn.settle({ kind: 'left' });   // skipped at once
  return true;
}

const U = (interaction) => require('../i18n.js').T(require('../i18n.js').of(interaction));   // private replies: the clicker's language

async function onComponent(s, interaction, action) {
  const uid = interaction.user.id;
  const T = U(interaction);
  if (action === 'vy' || action === 'vn') return castVote(s, interaction, uid, action === 'vy');
  if (action !== 'quit') return interaction.reply({ content: T('⌛ This button is no longer active.', '⌛ هذا الزر لم يعد متاحًا.'), flags: 64 });
  if (!s.players.has(uid)) return interaction.reply({ content: T('❌ You are not one of the players.', '❌ أنت لست من اللاعبين.'), flags: 64 });
  if (!leave(s, uid)) return interaction.reply({ content: T('You already quit.', 'لقد انسحبت بالفعل.'), flags: 64 });
  await interaction.reply({ content: T('🚪 You quit the game — you can no longer win.', '🚪 انسحبت من اللعبة — لا يمكنك الفوز الآن.'), flags: 64 });
  await s.channel.send({ content: s.T(`🚪 ${s.mention(uid)} quit the game.`, `🚪 ${s.mention(uid)} انسحب من اللعبة.`), allowedMentions: { parse: [] } }).catch(() => {});
}

// ── Vote on a word that is not in the category's list ───────────────────────
function castVote(s, interaction, uid, yes) {
  const vote = s.data && s.data.vote;
  const T = U(interaction);
  if (!vote || vote.resolved) return interaction.reply({ content: T('⌛ The vote is over.', '⌛ انتهى التصويت.'), flags: 64 });
  if (!s.players.has(uid)) return interaction.reply({ content: T('❌ You are not one of the players.', '❌ أنت لست من اللاعبين.'), flags: 64 });
  if (uid === vote.author) return interaction.reply({ content: T('🙅 You cannot vote on your own answer.', '🙅 لا يمكنك التصويت على إجابتك.'), flags: 64 });
  if (!vote.voters.has(uid)) return interaction.reply({ content: T('⌛ You cannot vote right now.', '⌛ لا يمكنك التصويت الآن.'), flags: 64 });
  s.markActive(uid);
  vote.yes.delete(uid); vote.no.delete(uid);
  (yes ? vote.yes : vote.no).add(uid);
  const everyone = vote.yes.size + vote.no.size >= vote.voters.size;
  const p = interaction.reply({ content: yes ? T('✅ Vote saved: correct', '✅ تم تسجيل صوتك: صحيحة') : T('❌ Vote saved: wrong', '❌ تم تسجيل صوتك: خاطئة'), flags: 64 });
  if (everyone) vote.finish();
  return p;
}

/**
 * Asks the other players whether `answer` fits the category. Resolves to true (accepted) / false.
 * Majority of the votes cast decides; no votes or a tie → the dictionary (real Arabic word) decides.
 */
async function voteOnWord(s, uid, r, ci, letter) {
  const d = s.data;
  const fallback = r.dict === true;
  const voters = new Set(eligibleIds(s).filter(id => id !== uid));
  if (!voters.size) return fallback;

  const ms = c.voteMs;
  const vote = { author: uid, voters, yes: new Set(), no: new Set(), resolved: false, finish: null };
  const done = new Promise(res => { vote.finish = () => { if (!vote.resolved) { vote.resolved = true; res(); } }; });
  d.vote = vote;
  const end = Date.now() + ms;
  const hint = r.suggestion ? s.T(`\n💡 Did you mean «${r.suggestion}»?`, `\n💡 ربما تقصد «${r.suggestion}»؟`) : '';
  const msg = await s.channel.send({
    content: s.T(`🗳️ ${s.mention(uid)} wrote **${r.answer}** — is it a right answer for **${catName(s, ci)}** with **${letter}**?${hint}\nVote <t:${Math.floor(end / 1000)}:R> (everyone except the author) — the majority decides.`,
                 `🗳️ ${s.mention(uid)} كتب **${r.answer}** — هل هي إجابة صحيحة لفئة **${CATS[ci]}** بحرف **${letter}**؟${hint}\nصوّتوا <t:${Math.floor(end / 1000)}:R> (غير صاحب الإجابة) — الأغلبية تقرر.`),
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`pg:${s.id}:vy`).setLabel(s.T('Correct', 'صحيحة')).setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`pg:${s.id}:vn`).setLabel(s.T('Wrong', 'خاطئة')).setEmoji('❌').setStyle(ButtonStyle.Danger),
    )],
    allowedMentions: { users: [uid] },
  }).catch(() => null);
  if (!msg) { d.vote = null; return fallback; }

  const timer = setTimeout(() => vote.finish(), ms);
  s.timers.add(timer);
  await done;
  clearTimeout(timer); s.timers.delete(timer);
  d.vote = null;

  const y = vote.yes.size, n = vote.no.size;
  const accepted = y > n ? true : n > y ? false : fallback;
  const tail = y + n === 0 ? s.T('nobody voted', 'لم يصوّت أحد') : `✅ ${y} · ❌ ${n}`;
  const dictNote = y === n ? (r.dict ? s.T(', and it is an Arabic word in the dictionary', '، وهي كلمة عربية موجودة في القاموس') : s.T(', and it is not in the dictionary', '، وليست في القاموس')) : '';
  await msg.edit({ content: `🗳️ **${r.answer}** — ${accepted ? s.T('accepted', 'تم قبولها') : s.T('rejected', 'تم رفضها')} (${tail}${dictNote})`, components: [] }).catch(() => {});
  return accepted;
}

function cleanup(s) {                                          // session ended: free a waiting loop
  if (s.data && s.data.vote) s.data.vote.finish();
  if (s.data && s.data.turn) s.data.turn.settle({ kind: 'aborted' });
}

// ── Who plays next ───────────────────────────────────────────────────────────
// Turns are spread over the WHOLE game, not just one category: the next player is a random one among
// those who have had the FEWEST turns so far. So with 20 players, the first 20 turns go to 20 different
// people (random order), then everyone gets a second turn, and so on. Earlier every category drew from
// all players again, so the same people kept being picked and most never got a turn.
function pickPlayer(d, waiting, last) {
  const fewest = Math.min(...waiting.map(id => d.turnCount.get(id) || 0));
  const pool = shuffle(waiting.filter(id => (d.turnCount.get(id) || 0) === fewest));
  if (pool.length > 1 && pool[0] === last) pool.push(pool.shift());   // not the same player twice in a row
  return pool[0];
}

/** A solo game keeps going with one player; a group game stops when fewer than two are left. */
const minPlayers = (s) => (s.ids.length >= 2 ? 2 : 1);

// ── One category: every player gets ONE attempt ─────────────────────────────
async function playCategory(s, ci, letter) {
  const d = s.data;
  const cell = d.board[d.letterIdx].cats[ci];
  const attempted = new Set();                                 // who has already had their turn for this category
  let last = d.lastPlayer || null;

  for (;;) {
    if (s.status !== 'running') return 'aborted';
    const eligible = eligibleIds(s);
    if (eligible.length < minPlayers(s)) return 'few';
    const waiting = eligible.filter(id => !attempted.has(id));
    if (!waiting.length) break;                                // everybody has tried → nobody scores this category
    const uid = pickPlayer(d, waiting, last);
    attempted.add(uid);
    last = uid;
    d.lastPlayer = uid;
    d.turnCount.set(uid, (d.turnCount.get(uid) || 0) + 1);
    let r = await takeTurn(s, uid, ci, letter);

    if (r.kind === 'unverified') {                             // plausible but not listed: the other players decide
      const ok = await voteOnWord(s, uid, r, ci, letter);
      if (s.status !== 'running') return 'aborted';
      r = ok ? { kind: 'correct', answer: r.answer, key: r.key }
             : (d.used.delete(r.key), { kind: 'wrong', reason: 'vote' });
    }
    if (r.kind === 'aborted') return 'aborted';
    if (r.kind === 'left') {
      await s.channel.send({ content: s.T(`⏭️ ${s.mention(uid)} is not available — moving to the next player.`, `⏭️ ${s.mention(uid)} غير متاح — ننتقل للاعب التالي.`), allowedMentions: { parse: [] } }).catch(() => {});
      continue;                                                // a leaver's turn is skipped (and he is not eligible any more)
    }
    if (r.kind === 'correct') {
      cell.status = 'done'; cell.answer = r.answer; cell.userId = uid; cell.points = c.pointsCorrect;
      d.totals.set(uid, (d.totals.get(uid) || 0) + c.pointsCorrect);
      d.roundPts.set(uid, (d.roundPts.get(uid) || 0) + c.pointsCorrect);
      await s.channel.send({ content: s.T(`✅ ${s.mention(uid)} right answer: **${r.answer}** (+${c.pointsCorrect})`, `✅ ${s.mention(uid)} إجابة صحيحة: **${r.answer}** (+${c.pointsCorrect})`), allowedMentions: { parse: [] } }).catch(() => {});
      return 'done';
    }
    // out of time (or the vote said no): no points, one short line, next player
    const why = r.kind === 'timeout' ? s.T("⌛ time's up", '⌛ انتهى وقتك') : s.T('❌ the players rejected the word', '❌ رفض اللاعبون الكلمة');
    const more = eligibleIds(s).some(id => !attempted.has(id)) && eligibleIds(s).length >= minPlayers(s);
    await s.channel.send({ content: `${s.mention(uid)} ${why}.${more ? s.T(' Another player gets the same category…', ' ننتقل للاعب آخر لنفس الفئة…') : ''}`, allowedMentions: { parse: [] } }).catch(() => {});
    await sleep(c.betweenTurnsMs);
  }
  cell.status = 'failed';
  await s.channel.send(s.T(`⛔ **${catName(s, ci)}** (letter ${letter}): nobody answered — 0 points. Next one.`, `⛔ فئة **${CATS[ci]}** (حرف ${letter}): لم يُجب أحد — 0 نقطة. ننتقل للتالية.`)).catch(() => {});
  return 'failed';
}

// ── The game ─────────────────────────────────────────────────────────────────
async function start(s) {
  const rounds = Math.min(s.options.rounds || c.rounds, LETTERS.length);
  const d = s.data;
  d.letters = shuffle(LETTERS).slice(0, rounds);
  d.letterIdx = 0;
  d.totals = new Map(s.ids.map(id => [id, 0]));
  d.roundPts = new Map();
  d.board = d.letters.map(letter => ({ letter, cats: CATS.map(() => ({ status: 'pending' })) }));
  d.used = new Set();
  d.left = new Set();
  d.turn = null;
  d.vote = null;
  d.idle = 0;
  d.lastPlayer = null;
  d.turnCount = new Map();                                     // turns each player has had this game
  d.boardMsg = null;
  let stopNote = '';

  await s.channel.send({
    embeds: [new EmbedBuilder().setColor(0xEB459E).setTitle(s.T('🔤 Replica', '🔤 ريبليكا'))
      .setDescription(s.T(
        `**${rounds}** rounds, one letter each, and **5** categories per letter (human name, animal, plant, object, country).\n• A random player gets each category and has **${Math.round(c.turnMs / 1000)} seconds** to type an answer in the chat.\n• A right answer = **${c.pointsCorrect}** points. If time runs out, another player gets the same category (one try per player per category).\n• Answers must be **in Arabic** and start with the letter.`,
        `**${rounds}** جولات، حرف لكل جولة، و**5** فئات لكل حرف.\n• يُختار لاعب عشوائي لكل فئة ولديه **${Math.round(c.turnMs / 1000)} ثانية** ليكتب إجابته في الشات.\n• الإجابة الصحيحة = **${c.pointsCorrect}** نقاط. إن انتهى وقته ينتقل الدور للاعب آخر لنفس الفئة (لكل لاعب محاولة واحدة في الفئة).\n• الإجابات بالعربية فقط وتبدأ بالحرف المطلوب.`))],
    allowedMentions: { parse: [] },
  });
  await sleep(c.introMs);

  outer:
  for (let n = 0; n < d.letters.length; n++) {
    if (s.status !== 'running') return;
    d.letterIdx = n;
    d.roundPts = new Map();
    const letter = d.letters[n];
    await postBoard(s);
    await sleep(c.pauseMs);

    for (let ci = 0; ci < CATS.length; ci++) {
      if (s.status !== 'running') return;
      const res = await playCategory(s, ci, letter);
      if (res === 'aborted') return;
      await refreshBoard(s);
      if (res === 'few') { stopNote = s.T('🚪 Not enough players left — the game is over.', '🚪 لم يبقَ لاعبون كافون — انتهت اللعبة.'); break outer; }
      d.idle = res === 'failed' ? d.idle + 1 : 0;
      if (d.idle >= c.maxIdleCategories) { stopNote = s.T('😴 Nobody was answering — the game was ended.', '😴 لم يتفاعل أحد — تم إنهاء اللعبة.'); break outer; }
      await sleep(c.pauseMs);
    }

    // End of the letter: this round's points, running totals.
    // The round's points as a picture: profile picture, total, and +points this round.
    await scoreCard.sendScores(s, {
      title: s.T(`Results for ${letter}`, `نتائج حرف ${letter}`), subtitle: s.T(`Round ${n + 1}/${d.letters.length}`, `الجولة ${n + 1}/${d.letters.length}`), emoji: '📋',
      list: eligibleSorted(s).map(r => ({ id: r.id, points: r.pts, delta: d.roundPts.get(r.id) || 0, out: d.left.has(r.id) })),
      table: wordsTable(s, n),
    }).catch(() => {});
    if (n + 1 < d.letters.length) d.letterIdx = n + 1;       // so the next board shows the next letter
    else d.letterIdx = d.letters.length;
    if (n + 1 < d.letters.length) await sleep(c.roundPauseMs);
  }
  if (s.status !== 'running') return;

  // Final result. Players who quit keep their points but cannot win.
  const alive = eligibleIds(s);
  if (!alive.length) { await s.abort(s.T('Every player quit.', 'انسحب جميع اللاعبين.')); return; }
  const rows = eligibleSorted(s);
  const top = Math.max(...alive.map(id => d.totals.get(id) || 0));
  const winners = top > 0 ? alive.filter(id => (d.totals.get(id) || 0) === top) : [];
  const list = rows.map(r => ({ id: r.id, points: r.pts, out: d.left.has(r.id) }));
  const fin = await s.finish({ winners, active: s.ids.filter(id => s.players.get(id).active) });
  if (!fin) return;
  await scoreCard.sendScores(s, { title: s.T('Game over', 'انتهت اللعبة'), subtitle: s.title, emoji: '🏁', list, content: `${stopNote ? stopNote + '\n' : ''}${scoreCard.winnersLine(s, winners)}${fin.noteText}` }).catch(() => {});
}

module.exports = {
  type: 'categories', title: 'ريبليكا', titleEn: 'Replica (human, animal, plant…)', emoji: '🔤', min: c.min, max: c.max,
  blurb: 'إنسان حيوان نبات جماد بلاد: خمسة حروف، وخمس فئات لكل حرف. يُختار لاعب عشوائي لكل فئة وعنده 15 ثانية ليكتب إجابته — الصحيحة بـ10 نقاط!',
  blurbEn: 'Human, animal, plant, object, country: five letters, five categories each. A random player gets each category and has 15 seconds to type an Arabic answer — 10 points if right!',
  start, onMessage, onComponent, cleanup, leave, validAnswer, boardEmbed, wordsTable, CATS, LETTERS,
};
