'use strict';
// The casino games as «.» commands (they used to be slash commands):
//   .نرد 3 500 · .روليت احمر 500 · .عملة @member 500 · .بلاك @member · .ارقام @member · .الناجين · .روسية · .بطاطا
// The words that start them are in ../config.js (trigger.casino). Each game file has execute(ctx), where ctx is
// built here from the chat message: the member, the options they typed and editReply() for the game's own message.

const { foldLetters } = require('../arabic.js');
const i18n = require('../../i18n.js');

const GAMES = {
  dice:            { run: () => require('./dice.js'),            args: 'dice' },
  redblack:        { run: () => require('./roulette.js'),        args: 'color' },
  coinflip:        { run: () => require('./coinflip.js'),        args: 'member' },
  blackjack:       { run: () => require('./blackjack.js'),       args: 'member' },
  numberduel:      { run: () => require('./numberduel.js'),      args: 'member' },
  lastmanstanding: { run: () => require('./lastmanstanding.js'), args: 'bet' },
  russianroulette: { run: () => require('./russianroulette.js'), args: 'bet' },
  hotpotato:       { run: () => require('./hotpotato.js'),       args: 'bet' },
};
const has = (type) => Object.prototype.hasOwnProperty.call(GAMES, type);

const COLORS = new Map([['احمر', 'red'], ['الاحمر', 'red'], ['red', 'red'], ['🔴', 'red'], ['اسود', 'black'], ['الاسود', 'black'], ['black', 'black'], ['⚫', 'black']]);
/** "أحمر" / "red" / 🔴 → 'red' … | null */
const colorOf = (word) => COLORS.get(foldLetters(String(word || '').toLowerCase())) || null;

/** How to write the command, shown when something is missing. */
function usage(type, lang) {
  const T = i18n.T(lang), sg = require('../config.js').trigger.sign;
  const both = (en, ar) => T(`\`${sg}${en}\``, `\`${sg}${ar}\``);
  const lines = {
    dice: [T('🎲 Write your guess from 1 to 4 after the command.', '🎲 اكتب تخمينك من 1 إلى 4 بعد الأمر.'), both('dice 3', 'نرد 3'), both('dice 3 500', 'نرد 3 500')],
    redblack: [T('🎰 Pick red or black.', '🎰 اختر أحمر أو أسود.'), both('roulette red', 'روليت احمر'), both('roulette red 500', 'روليت احمر 500')],
    coinflip: [T('🪙 Mention the member you want to challenge.', '🪙 اذكر العضو الذي تريد تحديه.'), both('coinflip @member', 'عملة @عضو'), both('coinflip @member 500', 'عملة @عضو 500')],
    blackjack: [T('🃏 Mention the member you want to challenge.', '🃏 اذكر العضو الذي تريد تحديه.'), both('blackjack @member', 'بلاك @عضو'), both('blackjack @member 500', 'بلاك @عضو 500')],
    numberduel: [T('🔢 Mention the member you want to challenge.', '🔢 اذكر العضو الذي تريد تحديه.'), both('numbers @member', 'ارقام @عضو'), both('numbers @member 500', 'ارقام @عضو 500')],
  }[type];
  return `${lines[0]}\n${T('Free', 'مجانًا')}: ${lines[1]} · ${T('With a bet', 'برهان')}: ${lines[2]}`;
}

/** The challenged member: the one mentioned after the command, else the author of the message being replied to. */
async function memberOf(message, args) {
  const m = args.map(a => /^<@!?(\d+)>$/.exec(a)).find(Boolean);
  const users = message.mentions && message.mentions.users;
  if (m) {
    return (users && users.get(m[1])) || await message.client.users.fetch(m[1]).catch(() => null);
  }
  return (message.mentions && message.mentions.repliedUser) || null;
}

/** The typed words → the game's options, or null when something is missing. */
async function read(type, message, args) {
  const { parseAmount } = require('../index.js');            // lazy: index.js loads this file
  const numbers = args.map(parseAmount).filter(n => n !== null);
  const kind = GAMES[type].args;
  if (kind === 'dice') {
    const guess = numbers[0];
    return guess >= 1 && guess <= 4 ? { guess, bet: numbers[1] || 0 } : null;
  }
  const opts = { bet: numbers[0] || 0 };
  if (kind === 'color') { opts.color = args.map(colorOf).find(Boolean); return opts.color ? opts : null; }
  if (kind === 'member') { opts.user = await memberOf(message, args); return opts.user ? opts : null; }
  return opts;
}

/** The object the game files work with: the first editReply() answers the message, the next ones edit that answer. */
function context(message, opts, lang) {
  let sent = null;
  return {
    lang, user: message.author, member: message.member, guild: message.guild, guildId: message.guild.id,
    channel: message.channel, channelId: message.channel.id, client: message.client,
    options: {
      getInteger: (k) => opts[k] ?? null,
      getString: (k) => opts[k] ?? null,
      getUser: (k) => opts[k] ?? null,
    },
    async editReply(payload) {
      const p = typeof payload === 'string' ? { content: payload } : { ...payload };
      if (sent) return sent.edit(p);
      const { allowedMentions } = p;
      p.allowedMentions = { ...(allowedMentions || { parse: [] }), repliedUser: false };
      sent = await message.reply(p).catch(() => message.channel.send(p));     // the command message may be gone already
      return sent;
    },
  };
}

async function run(message, trig, lang) {
  const T = i18n.T(lang);
  const say = (content) => message.reply({ content, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  try {
    const opts = await read(trig.type, message, trig.args);
    if (!opts) return void await say(usage(trig.type, lang));
    if (!Number.isSafeInteger(opts.bet)) return void await say(T('❌ That number is too big.', '❌ هذا الرقم كبير جدًا.'));
    await GAMES[trig.type].run().execute(context(message, opts, lang));
  } catch (err) {
    console.error(`[Casino] ${trig.type} failed:`, err);
    await say(T('❌ Something went wrong with this game. Please try again.', '❌ حدث خطأ في اللعبة. حاول مرة أخرى.'));
  }
}

module.exports = { run, has, colorOf, usage };
