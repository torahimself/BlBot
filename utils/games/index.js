'use strict';
// Entry point of the Arabic party games.
//
//   messageCreate  → handleMessage(message)      (never throws)
//   interactionCreate (customId "pg:…") → handleInteraction(interaction)
//
// Trigger: <sign><word> [bet]   —   .علم   .عاصمة   .مافيا   .ريبليكا   .علم 500

const cfg = require('./config.js');
const { foldLetters } = require('./arabic.js');
const session = require('./session.js');
const dbx = require('../economy/engine/dbx.js');
const i18n = require('../i18n.js');

const GAMES = {
  guess:      () => require('./guess.js'),
  capital:    () => require('./guess.js'),
  mafia:      () => require('./mafia.js'),
  categories: () => require('./categories.js'),
  roulette:   () => require('./roulette.js'),
  geo:        () => require('./geo.js'),
  typing:     () => require('./typing.js'),
  chain:      () => require('./chain.js'),
  math:       () => require('./math.js'),
};

const casino = require('./casino/index.js');
const fold = (w) => foldLetters(String(w || '').toLowerCase()).replace(/\s+/g, '_');
const WORDS = new Map();
for (const [type, words] of Object.entries(cfg.trigger.words)) for (const w of words) WORDS.set(fold(w), type);
for (const [type, words] of Object.entries(cfg.trigger.casino)) for (const w of words) WORDS.set(fold(w), type);

/**
 * → { type, bet[, wordLang] } | { type, error } | null (not a trigger).
 * Casino games: { type, casino: true, args[, wordLang] }, args = the words after the game's name.
 * wordLang 'en' when the game word was English («.flag»). `lang` picks the language of an error.
 */
function parseTrigger(content, lang) {
  const sign = cfg.trigger.sign;
  if (typeof content !== 'string' || !content.startsWith(sign)) return null;
  const parts = content.slice(sign.length).trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  let type, rest;
  for (let n = Math.min(3, parts.length); n > 0 && !type; n--) {   // the longest name first: ".روليت روسية" is not ".روليت"
    type = WORDS.get(fold(parts.slice(0, n).join('_')));
    rest = parts.slice(n);
  }
  if (!type) return null;
  const wordLang = /^[a-z_]+$/i.test(parts[0]) ? 'en' : null;
  if (type === 'roulette' && rest.some(casino.colorOf)) type = 'redblack';          // ".روليت احمر 500"
  if (casino.has(type)) return { type, casino: true, args: type === 'redblack' && casino.colorOf(parts[0]) ? parts : rest, ...(wordLang ? { wordLang } : {}) };
  const L = lang || wordLang || i18n.DEFAULT;
  const withLang = (o) => (wordLang ? { ...o, wordLang } : o);
  // ".انسان حيوان نبات جماد بلاد 200" — the category words are decoration.
  if (type === 'categories') while (rest.length && ['حيوان', 'نبات', 'جماد', 'بلاد'].includes(fold(rest[0]))) rest.shift();
  let bet = 0;
  // The bet is the first number after the game word, so extra words in front of it are fine:
  // ".سلسلة كلمات 500" (the game's full name), ".علم يلا 500". No number at all → a free game.
  const amountWord = rest.find(w => parseAmount(w) !== null);
  if (amountWord !== undefined) {
    const n = parseAmount(amountWord);
    if (!(n >= cfg.trigger.minBet)) {
      return withLang({ type, error: i18n.tr(L, `❌ The smallest bet is **${cfg.trigger.minBet}** coins (or leave it out for a free game).`, `❌ أقل رهان هو **${cfg.trigger.minBet}** عملة (أو اتركه فارغًا للعب المجاني).`) });
    }
    if (!Number.isSafeInteger(n)) return withLang({ type, error: i18n.tr(L, '❌ That number is too big.', '❌ هذا الرقم كبير جدًا.') });
    bet = n;
  }
  return withLang({ type, bet });
}

/**
 * "100" · "١٠٠" (Arabic-Indic, what Arabic keyboards type) · "۱۰۰" · "1,000" · "2.5k" · "3ك" → a number.
 * null = not a number at all (so a stray word never turns a free game into an error).
 */
function parseAmount(raw) {
  let t = String(raw || '').trim()
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660))        // ٠-٩
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0))        // ۰-۹ (Persian digits)
    .replace(/[,،_٬]/g, '');                                          // thousands separators
  let mult = 1;
  if (/[kKكک]$/.test(t)) { mult = 1000; t = t.slice(0, -1); }
  else if (/^\d+(\.\d+)?(m|M|م)$/.test(t)) { mult = 1000000; t = t.slice(0, -1); }
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Math.floor(parseFloat(t) * mult);
  return Number.isFinite(n) ? n : null;
}

const STOP_WORDS = new Set((cfg.trigger.stopWords || []).map(fold));
const HELP_WORDS = new Set((cfg.trigger.helpWords || []).map(fold));
function isHelpCommand(content) {
  const sign = cfg.trigger.sign;
  if (typeof content !== 'string' || !content.startsWith(sign)) return false;
  const parts = content.slice(sign.length).trim().split(/\s+/).filter(Boolean);
  return parts.length === 1 && HELP_WORDS.has(fold(parts[0]));
}

function helpEmbed(lang = 'ar') {
  const { EmbedBuilder } = require('discord.js');
  const sg = cfg.trigger.sign;
  const T = i18n.T(lang);
  const n = (d) => (d.min <= 1 ? `1–${d.max}` : `${d.min}–${d.max}`) + T(' players', ' لاعبين');
  const line = (emoji, title, cmd, cmdEn, d, text) => `${emoji} **${title}** — \`${sg}${cmd}\` ${T('or', 'أو')} \`${sg}${cmdEn}\` · ${n(d)}\n${text}`;
  // Casino games: how many play, and how to write the command.
  const solo = T('1 player', 'لاعب واحد'), duo = T('2 players', 'لاعبان'), group = T('2–6 players', '2–6 لاعبين');
  const c = (emoji, title, cmd, cmdEn, who, text) => `${emoji} **${title}** — \`${sg}${cmd}\` ${T('or', 'أو')} \`${sg}${cmdEn}\` · ${who}\n${text}`;
  return new EmbedBuilder().setColor(0x5865F2).setTitle(T('🎮 Games', '🎮 الألعاب'))
    .setDescription([
      line('🌍', T('Flags', 'أعلام'), 'علم', 'flag', cfg.guess, T('Guess the country from its flag — fastest answer wins.', 'خمّن الدولة من علمها، الأسرع يفوز.')),
      line('🏛️', T('Capitals', 'عواصم'), 'عاصمة', 'capital', cfg.guess, T('Guess the country from its capital city.', 'خمّن الدولة من عاصمتها.')),
      line('📍', T('Geo', 'جيو'), 'جيو', 'geo', cfg.geo, T('A photo from a real place — type the country; closer guesses score more.', 'صورة من مكان حقيقي — اكتب اسم الدولة، والأقرب يأخذ نقاط أكثر.')),
      line('🔤', T('Replica (letters)', 'ريبليكا'), 'ريبليكا', 'letters', cfg.categories, T('Human, animal, plant, object, country: one letter, five categories — answer in Arabic within 15 seconds.', 'إنسان حيوان نبات جماد بلاد: حرف وخمس فئات، اكتب كلمة صحيحة بالحرف في 15 ثانية.')),
      line('⚡', T('Typing race', 'أسرع كتابة'), 'كتابة', 'typing', cfg.typing, T('Type the sentence before everyone else (English sentences in English games).', 'اكتب الجملة قبل الجميع.')),
      line('🧮', T('Quick maths', 'حساب سريع'), 'حساب', 'math', cfg.math, T('Sums that get harder — first right answer wins.', 'مسائل حساب تصعب، أول إجابة صحيحة تفوز.')),
      line('🔗', T('Word chain', 'سلسلة كلمات'), 'سلسلة', 'chain', cfg.chain, T(`Each word starts with the last letter of the one before; too slow and you are out. \`${sg}chain\` = English words, \`${sg}سلسلة\` = Arabic words.`, `كلمة تبدأ بآخر حرف من التي قبلها، ومن يتأخر يخرج. \`${sg}سلسلة\` كلمات عربية، و\`${sg}chain\` كلمات إنجليزية.`)),
      line('🎡', T('Elimination wheel', 'روليت الطرد'), 'روليت', 'roulette', cfg.roulette, T('The wheel picks a player who kicks someone out — last one standing wins.', 'العجلة تختار لاعبًا يطرد غيره، آخر من يبقى يفوز.')),
      line('🎭', T('Mafia', 'مافيا'), 'مافيا', 'mafia', cfg.mafia, T('The mafia kills at night, the town votes by day.', 'المافيا تقتل ليلًا والمواطنون يصوّتون نهارًا.')),
      c('🎲', T('Dice', 'نرد'), 'نرد 3', 'dice 3', solo, T('Guess a number from 1 to 4. A win pays ×4.', 'خمّن رقمًا من 1 إلى 4، والفوز يعطيك ×4.')),
      c('🎰', T('Red or black roulette', 'روليت أحمر وأسود'), 'روليت احمر', 'roulette red', solo, T('Pick red or black. A win pays ×2.', 'اختر أحمر أو أسود، والفوز يعطيك ×2.')),
      c('🪙', T('Coin flip', 'رمي العملة'), 'عملة @عضو', 'coinflip @member', duo, T('Challenge a member to heads or tails.', 'تحدَّ عضوًا: وجه أو كتابة.')),
      c('🃏', T('Blackjack', 'بلاك جاك'), 'بلاك @عضو', 'blackjack @member', duo, T('Get closer to 21 than your opponent.', 'اقترب من 21 أكثر من خصمك.')),
      c('🔢', T('Number duel', 'تحدي الأرقام'), 'ارقام @عضو', 'numbers @member', duo, T('You both pick a number, the closest wins.', 'كل لاعب يختار رقمًا سرًا، والأقرب يفوز.')),
      c('🏆', T('Last man standing', 'آخر الناجين'), 'الناجين', 'lms', group, T('Everyone rolls, the lowest is out each round.', 'الكل يرمي النرد، وصاحب أقل رقم يخرج كل جولة.')),
      c('🔫', T('Russian roulette', 'الروليت الروسية'), 'روسية', 'russian', group, T('Pick who to shoot, the last survivor wins.', 'اختر من تطلق عليه، وآخر ناجٍ يفوز.')),
      c('🥔', T('Hot potato', 'البطاطا الساخنة'), 'بطاطا', 'potato', group, T('Pass the potato before it explodes.', 'مرّر البطاطا قبل أن تنفجر.')),
    ].join('\n\n') + T(`\n\n💰 Add a bet at the end: \`${sg}flag 500\` or \`${sg}dice 3 500\` · ⏹️ \`${sg}stop\` stops your game\n🌐 Answers count in Arabic **and** English · language: **/settings**`,
                         `\n\n💰 أضف رهانًا في النهاية: \`${sg}علم 500\` أو \`${sg}نرد 3 500\` · ⏹️ \`${sg}توقف\` يوقف لعبتك\n🌐 الإجابات تُقبل بالعربية **و**الإنجليزية · اللغة: **/settings**`));
}

/** ".توقف" → true (the message is the stop command). */
function isStopCommand(content) {
  const sign = cfg.trigger.sign;
  if (typeof content !== 'string' || !content.startsWith(sign)) return false;
  const parts = content.slice(sign.length).trim().split(/\s+/).filter(Boolean);
  return parts.length === 1 && STOP_WORDS.has(fold(parts[0]));
}

/** Staff = Administrator / Manage Messages, or one of the bot's configured staff roles (jail / warn). */
function isStaff(message) {
  const m = message.member;
  if (!m) return false;
  const perms = m.permissions;
  if (perms && typeof perms.has === 'function' && (perms.has('ManageMessages') || perms.has('Administrator'))) return true;
  try {
    const config = require('../../config.js');
    const ids = [...((config.jail && config.jail.staffRoleIds) || []), ...((config.warn && config.warn.staffRoleIds) || [])];
    const roles = m.roles && m.roles.cache;
    if (roles && ids.some(id => roles.has(id))) return true;
  } catch (_) { /* config missing: permissions only */ }
  return false;
}

/** The host/starter of the game, or staff, may stop it at any time. */
function canStop(s, message) {
  if (s.hostId === message.author.id || s.starterId === message.author.id) return true;
  return isStaff(message);
}

/** Everything that is running in this channel and can be stopped (party sessions, casino lobby games, duels). */
function stoppables(channelId, s) {
  const out = [];
  if (s && s.status !== 'done') out.push({ kind: 'session', s, owner: s.starterId || s.hostId, hosts: [s.hostId, s.starterId] });
  try {
    const gm = require('../economy/gameManager.js');
    for (const g of gm.games.values()) if (g.channelId === channelId && !g.paidOut) out.push({ kind: 'game', g, owner: g.hostId, hosts: [g.hostId] });
    const dm = require('../economy/duelManager.js');
    for (const d of dm.duels.values()) if (d.channelId === channelId) out.push({ kind: 'duel', d, owner: d.initiatorId, hosts: [d.initiatorId] });
  } catch (_) { /* optional */ }
  return out;
}

async function stopOne(t, message) {
  if (t.kind === 'session') return t.s.abort(t.s.T(`⏹️ Stopped by <@${message.author.id}>.`, `⏹️ أوقفها <@${message.author.id}>.`));
  const client = message.client;
  if (t.kind === 'game') {
    const gm = require('../economy/gameManager.js');
    const g = t.g;
    const ch = message.channel;
    const msg = g.messageId && ch.messages ? await ch.messages.fetch(g.messageId).catch(() => null) : null;
    // Hands every stake back once (paidOut guard), cancels the timers and frees the players.
    await gm.refundGame(g, client, i18n.tr(g.lang || i18n.DEFAULT, `⏹️ Stopped by ${message.author.username}`, `⏹️ أوقفها ${message.author.username}`));
    if (msg) await msg.edit({ components: [] }).catch(() => {});
    return;
  }
  const dm = require('../economy/duelManager.js');
  const stakes = require('../economy/stakes.js');
  const d = t.d;
  const msg = d.messageId && message.channel.messages ? await message.channel.messages.fetch(d.messageId).catch(() => null) : null;
  dm.deleteDuel(d.id);
  if (d.started && d.amount > 0) await stakes.refundStakes([d.initiatorId, d.targetId], d.amount, dm.ledgerOf(d)).catch(e => console.error('[Stop] duel refund failed:', e));
  const DT = i18n.T(d.lang || i18n.DEFAULT);
  if (msg) await msg.edit({ content: DT('⏹️ The game was stopped.', '⏹️ تم إيقاف اللعبة.') + (d.started && d.amount > 0 ? DT(' 💸 Bets refunded.', ' 💸 تم إرجاع الرهانات.') : ''), components: [] }).catch(() => {});
}

/** Stops whatever game is running in this channel. Returns true when the message was a stop command. */
async function handleStop(message, s) {
  const list = stoppables(message.channel.id, s);
  if (!list.length) return true;                                    // nothing to stop: stay quiet
  const staff = isStaff(message);
  const mine = list.filter(t => staff || t.hosts.includes(message.author.id) || (t.kind === 'duel' && t.d.targetId === message.author.id));
  if (!mine.length) {
    const owner = list[0].owner;
    const note = await message.reply({ content: i18n.tr(i18n.of(message), `⛔ Only the member who started the game (<@${owner}>) or a moderator can stop it.`, `⛔ فقط من بدأ اللعبة (<@${owner}>) أو المشرف يستطيع إيقافها.`), allowedMentions: { parse: [] } }).catch(() => null);
    if (note && typeof note.delete === 'function') setTimeout(() => note.delete().catch(() => {}), 6000);
    return true;
  }
  for (const t of mine) {
    try { await stopOne(t, message); } catch (e) { console.error('[Stop] failed:', e); }
  }
  return true;
}

const channelAllowed = (id) => !cfg.channels || !cfg.channels.length || cfg.channels.includes(id);

const langFor = (message, wordLang) => (i18n.hasChosen(message.author.id) ? i18n.of(message.author.id) : (wordLang || i18n.of(message.author.id)));

async function startFromMessage(message, trig) {
  const def = GAMES[trig.type]();
  if (def.precheck) {                                       // e.g. the street-photo game needs its API token
    const problem = def.precheck(i18n.of(message.author.id, trig.wordLang));
    if (problem) { await message.reply({ content: problem, allowedMentions: { parse: [] } }).catch(() => {}); return { ok: false, silent: true }; }
  }
  const adapter = {
    channel: message.channel,
    user: message.author,
    member: message.member,
    editReply: (payload) => message.channel.send(payload),
  };
  const options = trig.type === 'capital' ? { mode: 'capital' }
    : trig.type === 'chain' ? { words: trig.wordLang === 'en' ? 'en' : 'ar' }      // .chain = English words, .سلسلة = Arabic
    : {};
  // The game's language: the starter's /settings choice; without one, an English game word («.flag») means English.
  const lang = langFor(message, trig.wordLang);
  const r = await session.create({ type: def.type, def, interaction: adapter, bet: trig.bet, options, lang });
  if (!r.ok && !r.silent) await message.reply({ content: r.error, allowedMentions: { parse: [] } }).catch(() => {});
  return r;
}

async function handleMessage(message) {
  require('../ui/pictureReplies.js').installChannelPictures(require('../gameChannels.js').IDS);   // game messages as pictures
  try {
    if (!message || !message.author || message.author.bot || !message.guild) return false;

    // Answers for a running game in this channel.
    const s = session.sessionInChannel(message.channel.id);
    if (s && s.status === 'running' && s.def.onMessage) {
      try { s.def.onMessage(s, message); } catch (e) { console.error('[Party] onMessage failed:', e); }
    }

    if (isStopCommand(message.content)) return await handleStop(message, s);

    const whereGames = (lang) => i18n.tr(lang, '🎮 Games only work in: ', '🎮 الألعاب فقط في: ') + require('../gameChannels.js').IDS.map(id => `<#${id}>`).join(' • ');
    if (isHelpCommand(message.content)) {
      const word = message.content.slice(cfg.trigger.sign.length).trim();
      const lang = i18n.hasChosen(message.author.id) ? i18n.of(message.author.id) : (/^[a-z]+$/i.test(word) ? 'en' : i18n.of(message.author.id));
      if (!channelAllowed(message.channel.id)) {
        const note = await message.reply({ content: whereGames(lang), allowedMentions: { parse: [] } }).catch(() => null);
        if (note) setTimeout(() => note.delete().catch(() => {}), 8000);
        return true;
      }
      await message.reply({ embeds: [helpEmbed(lang)], allowedMentions: { parse: [] }, pictures: true }).catch(() => {});
      return true;
    }

    const first = parseTrigger(message.content);
    if (!first) return false;
    const trig = i18n.hasChosen(message.author.id) ? parseTrigger(message.content, i18n.of(message.author.id)) : first;
    if (!channelAllowed(message.channel.id)) {
      // Tell them where games live (the notice removes itself so the channel stays clean).
      const note = await message.reply({ content: whereGames(i18n.of(message.author.id, trig.wordLang)), allowedMentions: { parse: [] } }).catch(() => null);
      if (note) setTimeout(() => note.delete().catch(() => {}), 8000);
      return true;
    }
    if (trig.error) { await message.reply({ content: trig.error, allowedMentions: { parse: [] } }).catch(() => {}); return true; }
    if (trig.casino) await casino.run(message, trig, langFor(message, trig.wordLang));
    else await startFromMessage(message, trig);
    return true;
  } catch (err) {
    console.error('[Party] message handler failed:', err);
    return false;
  }
}

async function handleInteraction(interaction) {
  try {
    const [, id, ...rest] = String(interaction.customId).split(':');
    const action = rest.join(':');
    const s = session.getSession(id);
    const U = i18n.T(i18n.of(interaction));        // private replies: the clicker's language
    const reply = (content) => interaction.reply({ content, flags: 64 }).catch(() => {});
    if (!s || s.status === 'done') return reply(U('⌛ This game has ended.', '⌛ هذه اللعبة انتهت.'));

    if (s.status === 'lobby' && ['join', 'leave', 'start', 'cancel'].includes(action)) {
      const uid = interaction.user.id;
      if (action === 'join') {
        const name = interaction.member?.displayName || interaction.user.username || uid;
        const r = await s.addPlayer(uid, name);
        if (!r.ok) return reply(`❌ ${r.error}`);
        s.checkAutoStart();
        await interaction.deferUpdate().catch(() => {});
        if (s.bet > 0 && typeof interaction.followUp === 'function') {       // proof that the bet was taken
          const bal = await require('../economy/shopManager.js').getBalance(uid).catch(() => null);
          interaction.followUp({ content: U(`💰 **${s.bet}** coins were taken as your bet${bal === null ? '' : ` — your balance is now **${bal}**`}. The winner takes the whole pot.`, `💰 تم سحب **${s.bet}** عملة كرهان${bal === null ? '' : ` — رصيدك الآن **${bal}**`}. الفائز يأخذ الجائزة كاملة.`), flags: 64 }).catch(() => {});
        }
        return s.refreshLobby();
      }
      if (action === 'leave') {
        if (!s.players.has(uid)) return reply(U('❌ You are not in the lobby.', '❌ أنت لست في اللوبي.'));
        await s.removePlayer(uid);
        await interaction.deferUpdate().catch(() => {});
        return s.refreshLobby();
      }
      if (uid !== s.hostId) return reply(U('❌ Only the host can do that.', '❌ فقط المضيف يستطيع ذلك.'));
      if (action === 'cancel') {
        await interaction.deferUpdate().catch(() => {});
        return s.abort(s.T('The host cancelled the game.', 'ألغى المضيف اللعبة.'));
      }
      if (s.players.size < s.def.min) return reply(U(`❌ At least ${s.def.min} players are needed.`, `❌ نحتاج ${s.def.min} لاعبين على الأقل.`));
      await interaction.deferUpdate().catch(() => {});
      return s.start();
    }

    // ⏹️ under "The game has started": the member who started it, the host or staff.
    if (action === 'stop') {
      if (s.status === 'lobby') return reply(U('⌛ This button is no longer active.', '⌛ هذا الزر لم يعد متاحًا.'));
      if (!canStop(s, { member: interaction.member, author: interaction.user })) {
        return reply(U(`⛔ Only the member who started the game (<@${s.starterId}>) or a moderator can stop it.`, `⛔ فقط من بدأ اللعبة (<@${s.starterId}>) أو المشرف يستطيع إيقافها.`));
      }
      await interaction.deferUpdate().catch(() => {});
      return s.abort(s.T(`⏹️ Stopped by <@${interaction.user.id}>.`, `⏹️ أوقفها <@${interaction.user.id}>.`));
    }

    if (s.status !== 'running' || !s.def.onComponent) return reply(U('⌛ This button is no longer active.', '⌛ هذا الزر لم يعد متاحًا.'));
    return await s.def.onComponent(s, interaction, action);
  } catch (err) {
    console.error('[Party] interaction failed:', err);
    if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: i18n.tr(i18n.of(interaction), '❌ Something went wrong.', '❌ حدث خطأ.'), flags: 64 }).catch(() => {});
  }
}

// Hand back stakes of games interrupted by a restart (once, after the DB is ready).
dbx.get('SELECT 1').then(() => session.init()).catch(() => {});

module.exports = {
  parseAmount, parseTrigger, isStopCommand, isHelpCommand, helpEmbed, handleMessage, handleInteraction };
