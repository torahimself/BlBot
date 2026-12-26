const { isBet, settleBet, refundStakes, clearLedger } = require('./stakes.js');
const { credit } = require('../games/credit.js');
const i18n = require('../i18n.js');
const TG = (game) => i18n.T((game && game.lang) || i18n.DEFAULT);   // a group game speaks its host's language

const games = new Map();
const MAX_PLAYERS = 6;
const MIN_PLAYERS = 2;

function createGame(type, hostId, betAmount) {
  const id = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const game = {
    id, type, hostId, betAmount,
    players: [hostId],
    allPlayers: [],      // everyone who paid in — fixed when the game starts (used for refunds)
    status: 'lobby',
    paidOut: false,      // true once the pot was paid out OR refunded — prevents any double payment
    busy: false,         // re-entrancy guard for button handlers
    messageId: null, channelId: null, guildId: null,
    round: 0,
    // Russian Roulette
    rrActive: [],        // surviving player IDs
    rrShooter: null,     // current shooter ID (random each round)
    rrBullets: 1,        // bullet count, increments on miss, resets on kill
    rrTurnTimeout: null, // 15s AFK timeout for current shooter
    // Hot Potato
    potatoHolder: null,
    potatoTimeout: null,
    exploded: false,
    _lobbyTimeout: null,
    _totalPot: 0,
  };
  games.set(id, game);
  return game;
}

const ledgerOf = (game) => `g:${game.id}`;       // where this game's stakes are written down (stakes.js)

function getGame(id) { return games.get(id); }

function deleteGame(id) {
  const g = games.get(id);
  if (g) {
    if (g.potatoTimeout) clearTimeout(g.potatoTimeout);
    if (g._lobbyTimeout) clearTimeout(g._lobbyTimeout);
    if (g.rrTurnTimeout) clearTimeout(g.rrTurnTimeout);
    games.delete(id);
  }
}

function isInGame(userId) {
  for (const g of games.values()) {
    if (g.players.includes(userId)) return true;
  }
  return false;
}

// Pays the pot to the winner — at most once per game, no matter how many
// code paths (a click, the AFK timer, ...) race to finish it.
// Real bets go through engine/betting.settle (no tax; the winner's weekly NET
// profit is capped and anything cut is handed back to the losers). A free game
// (betAmount 0) moves no coins at all.
// Returns the settle result (with .prize = what the winner really got) or null
// if the game was already paid.
async function payWinner(game, winnerId, pot) {
  if (game.paidOut) return null;
  game.paidOut = true;
  try {
    const list = game.allPlayers && game.allPlayers.length ? game.allPlayers : game.players;
    const stakes = {};
    for (const pid of list) stakes[pid] = game.betAmount;
    const res = await settleBet({ kind: 'pot', stakes, payouts: { [winnerId]: pot }, lang: game.lang });
    res.prize = res.free ? 0 : (res.payouts[winnerId] || 0);
    if (!res.free) await clearLedger(ledgerOf(game));
    res.note = (res.note || '') + await credit({ ids: list, winners: [winnerId], lang: game.lang });
    return res;
  } catch (err) {
    game.paidOut = false; // nothing was paid — let refundGame hand the stakes back
    throw err;
  }
}

// " wins **N** coins!" for a bet game, " wins!" for a free one.
function winText(game, res, pot) {
  const T = TG(game);
  if (!isBet(game.betAmount)) return T(' wins!', ' يفوز!');
  return T(` wins **${res ? res.prize : pot}** coins!`, ` يفوز بـ **${res ? res.prize : pot}** عملة!`);
}
const noteText = (res) => (res && res.note) || '';
const potText = (game, pot) => { const T = TG(game); return isBet(game.betAmount) ? T(` — Pot: **${pot}** coins`, ` — الجائزة: **${pot}** عملة`) : T(' — free game', ' — لعبة مجانية'); };

// Something went wrong mid-game (message deleted, missing permission, a
// crash...). Give every player's stake back and free them up, instead of
// leaving the coins gone and everyone stuck on "You are already in a game".
async function refundGame(game, client, note) {
  const gameStillThere = games.has(game.id);
  if (!game.paidOut) {
    game.paidOut = true;
    const list = game.allPlayers && game.allPlayers.length ? game.allPlayers : game.players;
    await refundStakes(list, game.betAmount, ledgerOf(game));
    const channel = client && client.channels && client.channels.cache.get(game.channelId);
    if (channel) {
      const T = TG(game);
      const tail = isBet(game.betAmount) ? T(' — all bets have been refunded.', ' — تم إرجاع كل الرهانات.') : T(' — the game was cancelled.', ' — تم إلغاء اللعبة.');
      await channel.send({ content: `⚠️ ${note || T('The game ran into an error', 'حدث خطأ في اللعبة')}${tail}`, allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
  if (gameStillThere) deleteGame(game.id);
}

// Last Man Standing — auto-runs
async function runLMS(game, client) {
  try {
    const channel = client.channels.cache.get(game.channelId);
    if (!channel) return refundGame(game, client);

    game.status = 'active';
    game.allPlayers = [...game.players];

    let active = [...game.players];
    const pot = game.betAmount * active.length;

    if (!games.has(game.id)) return;
    const T = TG(game);
    await channel.send({ content: T(`🎲 **Last Man Standing** begins! **${active.length}** players`, `🎲 بدأت **آخر الناجين**! **${active.length}** لاعبين`) + potText(game, pot), allowedMentions: { parse: [] } });
    await new Promise(r => setTimeout(r, 2000));

    while (active.length > 1) {
      if (!games.has(game.id) || game.paidOut) return;      // stopped (.توقف) or refunded: end quietly
      game.round++;
      const rolls = {};
      for (const pid of active) rolls[pid] = Math.floor(Math.random() * 6) + 1;

      const minRoll = Math.min(...Object.values(rolls));
      const losers = active.filter(pid => rolls[pid] === minRoll);
      const eliminated = losers[Math.floor(Math.random() * losers.length)];

      const lines = active.map(pid => `<@${pid}>: 🎲 **${rolls[pid]}**`);
      const tie = losers.length > 1 ? T(` (a tie on **${minRoll}** — chosen at random)`, ` (تعادل على **${minRoll}** — اختيار عشوائي)`) : '';
      await channel.send({ content: T(`**Round ${game.round}**`, `**الجولة ${game.round}**`) + `\n${lines.join('\n')}\n\n💀 ` + T(`<@${eliminated}> rolled the lowest and is eliminated!`, `<@${eliminated}> حصل على أقل رقم وخرج من اللعبة!`) + tie, allowedMentions: { parse: [] } });

      active = active.filter(p => p !== eliminated);
      if (active.length > 1) await new Promise(r => setTimeout(r, 3000));
    }

    if (!games.has(game.id) || game.paidOut) return;
    const winnerId = active[0];
    const res = await payWinner(game, winnerId, pot);
    await channel.send({ content: `🏆 <@${winnerId}>` + T(' is the last one standing and', ' هو آخر الناجين و') + `${winText(game, res, pot)}${noteText(res)}`, allowedMentions: { parse: [] } });
    deleteGame(game.id);
  } catch (err) {
    console.error('[Games] Last Man Standing crashed:', err);
    await refundGame(game, client, TG(game)('Last Man Standing hit an error', 'حدث خطأ في آخر الناجين'));
  }
}

// Russian Roulette — picks a random shooter and shows shoot buttons
// Called at game start and after each death/AFK kick
async function doRRTurn(game, client, extraLine = null) {
  try {
    const channel = client.channels.cache.get(game.channelId);
    if (!channel) return refundGame(game, client);

    // Pick a random shooter from survivors
    game.rrShooter = game.rrActive[Math.floor(Math.random() * game.rrActive.length)];
    game.rrBullets = 1; // reset on every new turn assignment

    const pot = game.betAmount * game.players.length;
    const guild = client.guilds.cache.get(game.guildId);

    // Build buttons — one per survivor (including self)
    const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
    const buttons = [];
    for (const pid of game.rrActive) {
      let label = pid; // fallback to ID
      if (guild) {
        try {
          const member = await guild.members.fetch(pid);
          label = (member.nickname || member.user.username).slice(0, 20);
        } catch (_) {}
      }
      const isSelf = pid === game.rrShooter;
      buttons.push(
        new ButtonBuilder()
          .setCustomId(`rr_shoot_${game.id}_${pid}`)
          .setLabel(isSelf ? `🎯 ${label} ${TG(game)('(me)', '(أنا)')}` : label)
          .setStyle(isSelf ? ButtonStyle.Danger : ButtonStyle.Secondary),
      );
    }

    // Discord allows max 5 per row, max 5 rows
    const rows = [];
    for (let i = 0; i < buttons.length; i += 5) {
      rows.push(new ActionRowBuilder().addComponents(...buttons.slice(i, i + 5)));
    }

    if (!games.has(game.id) || game.paidOut) return;      // stopped while the names were loading
    const T = TG(game);
    const survivors = game.rrActive.map(p => `<@${p}>`).join(', ');
    const lines = [
      `${T('🔫 **Russian Roulette**', '🔫 **الروليت الروسية**')}${potText(game, pot)}`,
      `${T('Survivors', 'الناجون')}: ${survivors}`,
      ``,
    ];
    if (extraLine) lines.push(extraLine, ``);
    lines.push(T(`<@${game.rrShooter}> — pick who to shoot! *(1 bullet in 6 — 15s to decide)*`, `<@${game.rrShooter}> — اختر من تطلق عليه! *(رصاصة من 6 — لديك 15 ثانية)*`));

    const msg = await channel.messages.fetch(game.messageId).catch(() => null);
    if (msg) await msg.edit({ content: lines.join('\n'), components: rows, allowedMentions: { users: [game.rrShooter] } })
      .catch((err) => console.error('[Games] Russian Roulette message edit failed:', err.message));

    // 15 second AFK timeout — auto-eliminate the shooter if they don't act
    if (game.rrTurnTimeout) clearTimeout(game.rrTurnTimeout);
    game.rrTurnTimeout = setTimeout(async () => {
      try {
        const g = getGame(game.id);
        if (!g || g.status !== 'active') return;
        if (g.rrShooter !== game.rrShooter) return; // turn already moved on

        const afkId = g.rrShooter;
        g.rrActive = g.rrActive.filter(p => p !== afkId);

        if (g.rrActive.length === 1) {
          const winnerId = g.rrActive[0];
          const res = await payWinner(g, winnerId, pot);
          const afkMsg = await channel.messages.fetch(g.messageId).catch(() => null);
          if (afkMsg) await afkMsg.edit({
            content: T(`🔫 **Russian Roulette — Game Over!**\n\n⏱️ <@${afkId}> didn't respond in time and is eliminated!`, `🔫 **الروليت الروسية — انتهت اللعبة!**\n\n⏱️ <@${afkId}> لم يرد في الوقت وخرج من اللعبة!`) + `\n\n🏆 <@${winnerId}>${winText(g, res, pot)}${noteText(res)}`,
            allowedMentions: { parse: [] },
            components: [],
          });
          deleteGame(g.id);
          return;
        }

        await doRRTurn(g, client, T(`⏱️ <@${afkId}> took too long and has been kicked from the game!`, `⏱️ <@${afkId}> تأخر كثيرًا وتم طرده من اللعبة!`));
      } catch (err) {
        console.error('[Games] Russian Roulette AFK handler crashed:', err);
        await refundGame(game, client, TG(game)('Russian Roulette hit an error', 'حدث خطأ في الروليت الروسية'));
      }
    }, 15000);
  } catch (err) {
    console.error('[Games] Russian Roulette turn crashed:', err);
    await refundGame(game, client, TG(game)('Russian Roulette hit an error', 'حدث خطأ في الروليت الروسية'));
  }
}

async function startRussianRoulette(game, client) {
  game.status = 'active';
  game.allPlayers = [...game.players];
  game.rrActive = [...game.players];
  await doRRTurn(game, client);
}

module.exports = {
  TG, ledgerOf,
  createGame, getGame, deleteGame, isInGame,
  runLMS, startRussianRoulette, doRRTurn,
  payWinner, refundGame, winText, noteText, potText,
  games, MAX_PLAYERS, MIN_PLAYERS,
};
