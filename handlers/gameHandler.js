const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { getDuel, deleteDuel, setDuelTimeout, ledgerOf: duelLedger } = require('../utils/economy/duelManager.js');
const { getGame, deleteGame, doRRTurn, payWinner, refundGame, winText, noteText, potText, MAX_PLAYERS, ledgerOf: gameLedger } = require('../utils/economy/gameManager.js');
const { getBalance } = require('../utils/economy/shopManager.js');
const { isBet, takeStakes, refundStakes, canBet, settleBet, clearLedger, betLabel, capRefusal } = require('../utils/economy/stakes.js');
const i18n = require('../utils/i18n.js');
const { lobbyText, titleOf } = require('../utils/economy/lobbyStart.js');
const { cancelButton } = require('../utils/economy/duelStart.js');
const { credit } = require('../utils/games/credit.js');
// Public messages follow the language of whoever started the duel/game; private replies the clicker's.
const TD = (d) => i18n.T((d && d.lang) || i18n.DEFAULT);
const TU = (interaction) => i18n.T(i18n.of(interaction));

// Takes the bet from BOTH duel players atomically (each deduction only
// succeeds if that player can afford it right now). If either can't pay, any
// coins already taken are returned and `{ ok: false, brokeId }` says who.
// A free duel (amount 0) takes nothing and is always ok.
async function takeDuelStakes(duel) {
  return takeStakes([duel.initiatorId, duel.targetId], duel.amount, duelLedger(duel));
}

const duelCredit = (duel, winnerId) => credit({ ids: [duel.initiatorId, duel.targetId], winners: winnerId ? [winnerId] : [], lang: duel.lang });

// Pays a finished DUEL. winnerId null = tie/refund. Free duel moves no coins.
async function settleDuel(duel, winnerId) {
  const stakes = { [duel.initiatorId]: duel.amount, [duel.targetId]: duel.amount };
  const payouts = winnerId
    ? { [winnerId]: duel.amount * 2 }
    : { [duel.initiatorId]: duel.amount, [duel.targetId]: duel.amount };
  let res;
  try {
    res = await settleBet({ kind: 'pot', stakes, payouts, lang: duel.lang });
  } catch (err) {
    // Nothing was paid out — give both stakes back rather than lose them.
    await refundStakes([duel.initiatorId, duel.targetId], duel.amount, duelLedger(duel));
    throw err;
  }
  if (!res.free) await clearLedger(duelLedger(duel));
  res.prize = res.free || !winnerId ? 0 : (res.payouts[winnerId] || 0);
  res.note = (res.note || '') + await duelCredit(duel, winnerId);
  return res;
}

const duelWinText = (duel, res) => { const T = TD(duel); return isBet(duel.amount) ? T(` wins **${res.prize}** coins!`, ` يفوز بـ **${res.prize}** عملة!`) : T(' wins!', ' يفوز!'); };

const DUEL_NAMES = { coinflip: ['Coin flip', 'رمي العملة'], numberduel: ['Number duel', 'تحدي الأرقام'], blackjack: ['Blackjack duel', 'تحدي البلاك جاك'] };
async function cancelDuelNoFunds(interaction, duel, brokeId) {
  deleteDuel(duel.id);
  const T = TD(duel), U = TU(interaction);
  const name = DUEL_NAMES[duel.type] || DUEL_NAMES.coinflip;
  const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
  if (msg) {
    await msg.edit({ content: T(`❌ ${name[0]} cancelled — <@${brokeId}> no longer has enough coins. Nobody was charged.`, `❌ أُلغي ${name[1]} — لم يعد لدى <@${brokeId}> عملات كافية. لم يُخصم من أحد.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
  }
  const p = { content: U(`❌ ${name[0]} cancelled — <@${brokeId}> no longer has enough coins.`, `❌ أُلغي ${name[1]} — لم يعد لدى <@${brokeId}> عملات كافية.`), flags: 64 };
  return interaction.replied || interaction.deferred ? interaction.followUp(p) : interaction.reply(p);
}

// Shared "Join Game" logic for the lobby games (Last Man Standing, Russian
// Roulette, Hot Potato). The stake is taken atomically FIRST; everything is
// then re-checked, because the lobby can change while the payment is in
// flight (double-click, lobby closing, lobby filling up). If the join can't
// go ahead after all, the stake is handed straight back.
const joining = new Set();   // userIds with a join being paid right now (double-click guard)
async function handleLobbyJoin(interaction, gameId) {
  const game = getGame(gameId);
  const uid = interaction.user.id;
  const U = TU(interaction);

  if (!game || game.status !== 'lobby') return interaction.reply({ content: U('❌ This game is no longer accepting players.', '❌ هذه اللعبة لم تعد تقبل لاعبين.'), flags: 64 });
  if (game.players.includes(uid)) return interaction.reply({ content: U('❌ You already joined.', '❌ أنت منضم بالفعل.'), flags: 64 });
  if (game.players.length >= MAX_PLAYERS) return interaction.reply({ content: U('❌ The lobby is full.', '❌ اللوبي ممتلئ.'), flags: 64 });
  // Joining two lobbies (or a lobby while in a party game / duel) used to be possible.
  if (require('../utils/economy/duelStart.js').busyElsewhere(uid)) return interaction.reply({ content: U('❌ You are already in another game or duel.', '❌ أنت في لعبة أو تحدٍّ آخر بالفعل.'), flags: 64 });
  if (joining.has(uid)) return interaction.reply({ content: U('⏳ One moment…', '⏳ لحظة…'), flags: 64 });
  joining.add(uid);
  try {
    if (isBet(game.betAmount)) {
      const cap = await canBet([uid], game.betAmount);
      if (!cap.ok) return interaction.reply({ content: capRefusal(cap, false, i18n.of(interaction)), flags: 64 });
    }
    const taken = await takeStakes([uid], game.betAmount, gameLedger(game));
    if (!taken.ok) return interaction.reply({ content: U(`❌ You need **${game.betAmount}** coins to join.`, `❌ تحتاج **${game.betAmount}** عملة للانضمام.`), flags: 64 });

    if (!getGame(game.id) || game.status !== 'lobby' || game.players.includes(uid) || game.players.length >= MAX_PLAYERS) {
      await refundStakes([uid], game.betAmount, gameLedger(game));
      return interaction.reply({ content: U('❌ Could not join (the lobby closed, filled up, or you were already in). You were not charged.', '❌ تعذّر الانضمام (أُغلق اللوبي أو امتلأ أو كنت منضمًا). لم يُخصم منك شيء.'), flags: 64 });
    }
    game.players.push(uid);
  } finally {
    joining.delete(uid);
  }

  const msg = await interaction.channel.messages.fetch(game.messageId).catch(() => null);
  if (msg) await msg.edit({ content: lobbyText(game), components: msg.components, allowedMentions: { parse: [] } }).catch(() => {});

  return interaction.reply({ content: isBet(game.betAmount) ? U(`✅ You joined! **${game.betAmount}** coins were taken as your bet.`, `✅ انضممت! تم سحب **${game.betAmount}** عملة كرهان.`) : U('✅ You joined!', '✅ انضممت!'), flags: 64 });
}

// ─── Blackjack helpers ────────────────────────────────────────────────────────

function handValue(hand) {
  let total = hand.reduce((sum, c) => sum + c.value, 0);
  let aces = hand.filter(c => c.display[0] === 'A').length;
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return total;
}

function drawCard(duel) { return duel.deck.pop(); }

function buildBJPublicContent(duel) {
  const T = TD(duel);
  const iId = duel.initiatorId;
  const tId = duel.targetId;
  const st = (id) => (duel.busted[id] ? T('💀 Bust', '💀 تجاوز 21') : duel.standing[id] ? T('🛑 Stand', '🛑 اكتفى') : T('🃏 Playing', '🃏 يلعب'));
  const cards = (n) => T(`${n} card${n !== 1 ? 's' : ''}`, `${n} ${n === 1 ? 'ورقة' : 'أوراق'}`);
  return [
    `🃏 ${T('**Blackjack duel**', '**تحدي البلاك جاك**')} — ${isBet(duel.amount) ? T(`Bet: **${duel.amount}** coins each`, `الرهان: **${duel.amount}** عملة لكل لاعب`) : T('Free game', 'لعبة مجانية')}`,
    `<@${iId}>: 🂠 ${cards(duel.hands[iId].length)} — ${st(iId)}`,
    `<@${tId}>: 🂠 ${cards(duel.hands[tId].length)} — ${st(tId)}`,
    T('-# Press **Hit** to draw a card or **Stand** to stop. Your cards are shown only to you.', '-# اضغط **سحب** لتأخذ ورقة أو **اكتفاء** لتتوقف. أوراقك تظهر لك وحدك.'),
  ].join('\n');
}

function buildBJPrivateContent(duel, playerId, lang = duel.lang) {
  const T = i18n.T(lang);
  const hand = duel.hands[playerId];
  const val = handValue(hand);
  const cards = hand.map(c => c.display).join(' ');
  const busted = duel.busted[playerId];
  const standing = duel.standing[playerId];
  const status = busted ? T(`💀 You busted with **${val}**!`, `💀 تجاوزت 21 بـ **${val}**!`) : standing ? T(`🛑 You are standing on **${val}**.`, `🛑 اكتفيت على **${val}**.`) : T(`Your total: **${val}**`, `مجموعك: **${val}**`);
  return `🃏 ${T('Your hand', 'أوراقك')}: **${cards}**\n${status}`;
}

// Each player's buttons carry their name: before, both rows just said "Hit / Stand" and nobody knew which was theirs.
const nameOf = (duel, id) => (duel.names && duel.names[id]) || (id === duel.initiatorId ? '1' : '2');
function buildBJRows(duel) {
  const rows = [];
  for (const playerId of [duel.initiatorId, duel.targetId]) {
    if (!duel.standing[playerId] && !duel.busted[playerId]) {
      rows.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`bj_hit_${duel.id}_${playerId}`).setLabel(`${TD(duel)('Hit', 'سحب')} — ${nameOf(duel, playerId)}`.slice(0, 80)).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`bj_stand_${duel.id}_${playerId}`).setLabel(`${TD(duel)('Stand', 'اكتفاء')} — ${nameOf(duel, playerId)}`.slice(0, 80)).setStyle(ButtonStyle.Secondary),
      ));
    }
  }
  return rows;
}

async function resolveBJ(duel, channel) {
  // Resolve exactly once, and remove the duel BEFORE paying out so its
  // expiry timer can never fire a refund on top of the payout.
  if (duel.resolving) return;
  duel.resolving = true;
  deleteDuel(duel.id);

  const iId = duel.initiatorId;
  const tId = duel.targetId;
  const iVal = handValue(duel.hands[iId]);
  const tVal = handValue(duel.hands[tId]);
  const iBust = duel.busted[iId];
  const tBust = duel.busted[tId];
  const iCards = duel.hands[iId].map(c => c.display).join(' ');
  const tCards = duel.hands[tId].map(c => c.display).join(' ');

  const T = TD(duel);
  let winnerId = null;
  let why;
  // A natural blackjack (21 with the first two cards) beats a 21 made with more cards.
  const iBJ = !iBust && iVal === 21 && duel.hands[iId].length === 2;
  const tBJ = !tBust && tVal === 21 && duel.hands[tId].length === 2;
  if (iBust && tBust) why = T('Both players busted!', 'كلا اللاعبين تجاوز 21!');
  else if (iBust) { winnerId = tId; why = T(`<@${iId}> busted!`, `<@${iId}> تجاوز 21!`); }
  else if (tBust) { winnerId = iId; why = T(`<@${tId}> busted!`, `<@${tId}> تجاوز 21!`); }
  else if (iBJ && !tBJ) { winnerId = iId; why = T('🂡 **Blackjack!**', '🂡 **بلاك جاك!**'); }
  else if (tBJ && !iBJ) { winnerId = tId; why = T('🂡 **Blackjack!**', '🂡 **بلاك جاك!**'); }
  else if (iVal > tVal) { winnerId = iId; why = `**${iVal}** vs **${tVal}**`; }
  else if (tVal > iVal) { winnerId = tId; why = `**${tVal}** vs **${iVal}**`; }
  else why = T(`Tie! Both had **${iVal}**.`, `تعادل! كلاهما حصل على **${iVal}**.`);

  const res = await settleDuel(duel, winnerId);
  let resultLine;
  if (winnerId) {
    resultLine = `${why} <@${winnerId}>${duelWinText(duel, res)}${res.note}`;
  } else {
    resultLine = `${why}${isBet(duel.amount) ? T(' Bets refunded.', ' تم إرجاع الرهانات.') : ''}${res.note}`;
  }

  const bust = T(' 💀 Bust', ' 💀 تجاوز');
  const finalContent = [
    T('🃏 **Blackjack duel — results**', '🃏 **تحدي البلاك جاك — النتيجة**'),
    `<@${iId}>: ${iCards} **(${iVal})**${iBust ? bust : ''}`,
    `<@${tId}>: ${tCards} **(${tVal})**${tBust ? bust : ''}`,
    ``,
    `✅ ${resultLine}`,
  ].join('\n');

  const msg = await channel.messages.fetch(duel.messageId).catch(() => null);
  if (msg) await msg.edit({ content: finalContent, components: [], allowedMentions: { parse: [] } }).catch(() => {});
  else await channel.send({ content: finalContent, allowedMentions: { parse: [] } }).catch(() => {});
}

// ─── Hot Potato helpers ───────────────────────────────────────────────────────

async function startHotPotato(game, client) {
  // The game may have been stopped during the pause between two holders.
  const gone = () => !getGame(game.id) || game.paidOut;
  if (gone()) return;
  const channel = client.channels.cache.get(game.channelId);
  if (!channel) return refundGame(game, client);

  game.status = 'active';
  game.exploded = false;
  // Remember everyone who paid in (the first round only) so a crash can refund them all.
  if (!game.allPlayers.length) game.allPlayers = [...game.players];
  game.potatoHolder = game.players[Math.floor(Math.random() * game.players.length)];

  const explodeIn = Math.floor(Math.random() * 25000) + 20000;
  const pot = game._totalPot;

  const T = TD(game);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`hp_pass_${game.id}`).setLabel(T('Pass 🥔', 'مرّر 🥔')).setStyle(ButtonStyle.Primary),
  );

  const msg = await channel.messages.fetch(game.messageId).catch(() => null);
  if (gone()) return;
  if (msg) {
    await msg.edit({
      content: `${T('🥔 **Hot Potato!**', '🥔 **البطاطا الساخنة!**')}${potText(game, pot)}\n` + T(`<@${game.potatoHolder}> is holding the potato — pass it before it explodes!`, `<@${game.potatoHolder}> يحمل البطاطا — مرّرها قبل أن تنفجر!`) + `\n${T('Remaining', 'المتبقون')}: ${game.players.map(p => `<@${p}>`).join(', ')}`,
      components: [row],
      allowedMentions: { users: [game.potatoHolder] },
    });
  } else {
    return refundGame(game, client, T('The game message was deleted', 'حُذفت رسالة اللعبة'));
  }

  if (gone()) return void await msg.edit({ components: [] }).catch(() => {});
  game.potatoTimeout = setTimeout(async () => {
    try {
      const g = getGame(game.id);
      if (!g || g.exploded) return;

      g.exploded = true;

      const loserId = g.potatoHolder;
      g.players = g.players.filter(p => p !== loserId);

      const ch = client.channels.cache.get(g.channelId);
      if (!ch) return refundGame(g, client);

      if (g.players.length === 1) {
        const winnerId = g.players[0];
        const res = await payWinner(g, winnerId, g._totalPot);
        const finalMsg = await ch.messages.fetch(g.messageId).catch(() => null);
        if (finalMsg) {
          await finalMsg.edit({
            content: T(`💥 **BOOM!** <@${loserId}> was holding the potato and is eliminated!\n\n🏆 <@${winnerId}> is the last one standing and`, `💥 **بووم!** <@${loserId}> كان يحمل البطاطا وخرج من اللعبة!\n\n🏆 <@${winnerId}> هو آخر الناجين و`) + `${winText(g, res, g._totalPot)}${noteText(res)}`,
            components: [],
            allowedMentions: { parse: [] },
          });
        }
        deleteGame(g.id);
        return;
      }

      const elimMsg = await ch.messages.fetch(g.messageId).catch(() => null);
      if (elimMsg) {
        await elimMsg.edit({
          content: T(`💥 **BOOM!** <@${loserId}> was holding the potato and is eliminated!`, `💥 **بووم!** <@${loserId}> كان يحمل البطاطا وخرج من اللعبة!`) + `\n${T('Remaining', 'المتبقون')}: ${g.players.map(p => `<@${p}>`).join(', ')}\n\n` + T('🥔 Picking a new holder…', '🥔 نختار حاملًا جديدًا…'),
          components: [],
          allowedMentions: { parse: [] },
        });
      }

      await new Promise(r => setTimeout(r, 2500));
      await startHotPotato(g, client);
    } catch (err) {
      // Without this, a failed message edit left the game stuck forever with
      // everyone's stake gone and everyone blocked by "already in a game".
      console.error('[Games] Hot Potato crashed:', err);
      await refundGame(game, client, T('Hot Potato hit an error', 'حدث خطأ في البطاطا الساخنة'));
    }
  }, explodeIn);
}

// ─── Russian Roulette: resolve one shot ───────────────────────────────────────
// Called by the button handler once the click has been validated.
async function handleRRShot(interaction, game, targetId) {
  // Clear AFK timeout since shooter acted
  if (game.rrTurnTimeout) { clearTimeout(game.rrTurnTimeout); game.rrTurnTimeout = null; }

  const pot = game.betAmount * game.players.length;
  const T = TD(game), U = TU(interaction);
  const isSelf = targetId === game.rrShooter;
  // Answer Discord at once: a slow edit below must not make this reply too late (that used to cancel the game).
  await interaction.deferReply({ flags: 64 }).catch(() => {});
  const tell = (content) => interaction.editReply({ content }).catch(() => {});
  const shot = Math.random() < (game.rrBullets / 6);

  if (shot) {
    // 💥 HIT — target is eliminated
    game.rrActive = game.rrActive.filter(p => p !== targetId);

    if (game.rrActive.length === 1) {
      const winnerId = game.rrActive[0];
      const res = await payWinner(game, winnerId, pot);

      const msg = await interaction.channel.messages.fetch(game.messageId).catch(() => null);
      const finalContent = [
        T('🔫 **Russian Roulette — Game Over!**', '🔫 **الروليت الروسية — انتهت اللعبة!**'),
        ``,
        isSelf ? T(`💥 **BANG!** <@${game.rrShooter}> shot themselves!`, `💥 **بانغ!** <@${game.rrShooter}> أطلق على نفسه!`)
               : T(`💥 **BANG!** <@${game.rrShooter}> shot <@${targetId}> — and it connected!`, `💥 **بانغ!** <@${game.rrShooter}> أطلق على <@${targetId}> — وأصابه!`),
        ``,
        `🏆 <@${winnerId}>` + T(' is the last survivor and', ' هو آخر الناجين و') + `${winText(game, res, pot)}${noteText(res)}`,
      ].join('\n');
      if (msg) await msg.edit({ content: finalContent, components: [], allowedMentions: { parse: [] } }).catch(() => {});
      deleteGame(game.id);
      return tell(isSelf ? U('💀 You shot yourself — eliminated!', '💀 أطلقت على نفسك — خرجت من اللعبة!') : U(`💥 You eliminated <@${targetId}> and won the game!`, `💥 أخرجت <@${targetId}> وفزت باللعبة!`));
    }

    // New random turn — reset bullets
    await doRRTurn(game, interaction.client, isSelf
      ? T(`💥 **BANG!** <@${game.rrShooter}> shot themselves — eliminated!`, `💥 **بانغ!** <@${game.rrShooter}> أطلق على نفسه — خرج من اللعبة!`)
      : T(`💥 **BANG!** <@${game.rrShooter}> shot <@${targetId}> — eliminated!`, `💥 **بانغ!** <@${game.rrShooter}> أطلق على <@${targetId}> — خرج من اللعبة!`));
    return tell(isSelf ? U('💀 You shot yourself and were eliminated!', '💀 أطلقت على نفسك وخرجت من اللعبة!') : U(`💥 <@${targetId}> was eliminated!`, `💥 خرج <@${targetId}> من اللعبة!`));
  }

  // *click* — miss
  if (!isSelf) {
    // Shooting someone else and missing → new random turn (reset bullets)
    await doRRTurn(game, interaction.client, T(`*click* — <@${game.rrShooter}> shot at <@${targetId}> and missed!`, `*تك* — <@${game.rrShooter}> أطلق على <@${targetId}> وأخطأ!`));
    return tell(U(`*click* — empty! <@${targetId}> survived.`, `*تك* — فارغة! نجا <@${targetId}>.`));
  }

  // Shooting yourself and surviving → increment bullets, keep same shooter
  game.rrBullets = Math.min(game.rrBullets + 1, 5);
  const guild = interaction.client.guilds.cache.get(game.guildId);
  const bullets = game.rrBullets;

  // Rebuild shoot buttons for same shooter
  const buttons = [];
  for (const pid of game.rrActive) {
    let label = pid;
    if (guild) {
      try {
        const member = await guild.members.fetch(pid);
        label = (member.nickname || member.user.username).slice(0, 20);
      } catch (_) {}
    }
    const isSelfBtn = pid === game.rrShooter;
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`rr_shoot_${game.id}_${pid}`)
        .setLabel(isSelfBtn ? `🎯 ${label} ${T('(me)', '(أنا)')}` : label)
        .setStyle(isSelfBtn ? ButtonStyle.Danger : ButtonStyle.Secondary),
    );
  }
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(...buttons.slice(i, i + 5)));
  }

  const survivors = game.rrActive.map(p => `<@${p}>`).join(', ');
  const content = [
    `${T('🔫 **Russian Roulette**', '🔫 **الروليت الروسية**')}${potText(game, pot)}`,
    `${T('Survivors', 'الناجون')}: ${survivors}`,
    ``,
    T(`*click* — <@${game.rrShooter}> shot themselves and survived! Bullets in the chamber: **${bullets}/6**`, `*تك* — <@${game.rrShooter}> أطلق على نفسه ونجا! الرصاصات في المسدس: **${bullets}/6**`),
    ``,
    T(`<@${game.rrShooter}> — pick again! *(15s to decide)*`, `<@${game.rrShooter}> — اختر مرة أخرى! *(لديك 15 ثانية)*`),
  ].join('\n');

  const msg = await interaction.channel.messages.fetch(game.messageId).catch(() => null);
  if (!getGame(game.id) || game.paidOut) return tell(U('⏹️ The game was stopped.', '⏹️ تم إيقاف اللعبة.'));
  if (msg) await msg.edit({ content, components: rows, allowedMentions: { parse: [] } }).catch((err) => console.error('[Games] Russian Roulette message edit failed:', err.message));

  // Reset 15s AFK timer for same shooter
  const client = interaction.client;
  if (game.rrTurnTimeout) clearTimeout(game.rrTurnTimeout);
  game.rrTurnTimeout = setTimeout(async () => {
    try {
      const g = getGame(game.id);
      if (!g || g.status !== 'active' || g.rrShooter !== game.rrShooter) return;
      const afkId = g.rrShooter;
      g.rrActive = g.rrActive.filter(p => p !== afkId);
      if (g.rrActive.length === 1) {
        const winnerId = g.rrActive[0];
        const res = await payWinner(g, winnerId, pot);
        const afkMsg = await interaction.channel.messages.fetch(g.messageId).catch(() => null);
        if (afkMsg) await afkMsg.edit({ content: T(`🔫 **Russian Roulette — Game Over!**\n\n⏱️ <@${afkId}> didn't respond and is eliminated!`, `🔫 **الروليت الروسية — انتهت اللعبة!**\n\n⏱️ <@${afkId}> لم يرد وخرج من اللعبة!`) + `\n\n🏆 <@${winnerId}>${winText(g, res, pot)}${noteText(res)}`, components: [], allowedMentions: { parse: [] } });
        deleteGame(g.id);
        return;
      }
      await doRRTurn(g, client, T(`⏱️ <@${afkId}> took too long and has been kicked!`, `⏱️ <@${afkId}> تأخر كثيرًا وتم طرده!`));
    } catch (err) {
      console.error('[Games] Russian Roulette AFK handler crashed:', err);
      await refundGame(game, client, T('Russian Roulette hit an error', 'حدث خطأ في الروليت الروسية'));
    }
  }, 15000);

  return tell(U(`😅 *click* — empty! You survived. Bullets raised to **${bullets}/6** — pick again.`, `😅 *تك* — فارغة! نجوت. الرصاصات الآن **${bullets}/6** — اختر مرة أخرى.`));
}

// ─── Main button handler ──────────────────────────────────────────────────────

function numberModal(duel, role, U) {
  return new ModalBuilder()
    .setCustomId(`numberduel_pick_${duel.id}_${role}`)
    .setTitle(U('Pick your number', 'اختر رقمك'))
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('number').setLabel(U('Pick a number (1–10)', 'اختر رقمًا (1–10)')).setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(2)
    ));
}

async function handleButton(interaction) {
  const id = interaction.customId;
  const U = TU(interaction);
  const expired = () => interaction.reply({ content: U('❌ This duel has expired.', '❌ انتهى وقت هذا التحدي.'), flags: 64 });
  const notYours = () => interaction.reply({ content: U('❌ This duel is not for you.', '❌ هذا التحدي ليس لك.'), flags: 64 });

  // ── Cancel: the challenger calls the duel off before it starts ─────────────
  const cancelDuel = /^(?:coinflip|numberduel|bj)_cancel_(\d+)$/.exec(id);
  if (cancelDuel) {
    const duel = getDuel(cancelDuel[1]);
    if (!duel) return expired();
    if (interaction.user.id !== duel.initiatorId) return interaction.reply({ content: U('❌ Only the challenger can cancel.', '❌ المتحدي فقط يستطيع الإلغاء.'), flags: 64 });
    if (duel.started || duel.resolving) return interaction.reply({ content: U('⏳ This game already started.', '⏳ بدأت اللعبة بالفعل.'), flags: 64 });
    deleteDuel(duel.id);                 // no coins were taken yet
    return interaction.update({ content: TD(duel)(`🚫 <@${duel.initiatorId}> cancelled the challenge.`, `🚫 ألغى <@${duel.initiatorId}> التحدي.`), components: [], allowedMentions: { parse: [] } });
  }

  // ── Cancel: the host closes a group game's lobby ───────────────────────────
  const cancelLobby = /^(?:lms|rr|hp)_cancel_(\d+)$/.exec(id);
  if (cancelLobby) {
    const game = getGame(cancelLobby[1]);
    if (!game || game.status !== 'lobby') return interaction.reply({ content: U('⏳ This lobby is already closed.', '⏳ هذا اللوبي مغلق بالفعل.'), flags: 64 });
    if (interaction.user.id !== game.hostId) return interaction.reply({ content: U('❌ Only the host can cancel.', '❌ المضيف فقط يستطيع الإلغاء.'), flags: 64 });
    game.status = 'cancelled';           // closes it before anything waits, so nobody can join any more
    game.paidOut = true;
    await refundStakes(game.players, game.betAmount, gameLedger(game));
    deleteGame(game.id);
    const T = TD(game);
    return interaction.update({ content: `🚫 ${titleOf(game.type, game.lang)} ${T('was cancelled by the host.', 'ألغاها المضيف.')}${isBet(game.betAmount) ? T(' All bets were refunded.', ' تم إرجاع كل الرهانات.') : ''}`, components: [], allowedMentions: { parse: [] } });
  }

  // ── Coin Flip: Accept / Decline ───────────────────────────────────────────
  if (id.startsWith('coinflip_accept_') || id.startsWith('coinflip_decline_')) {
    const isAccept = id.startsWith('coinflip_accept_');
    const duel = getDuel(id.slice(isAccept ? 'coinflip_accept_'.length : 'coinflip_decline_'.length));
    if (!duel) return expired();
    if (interaction.user.id !== duel.targetId) return notYours();
    const T = TD(duel);

    if (!isAccept) {
      if (duel.resolving) return interaction.reply({ content: U('⏳ Already flipping…', '⏳ العملة تدور بالفعل…'), flags: 64 });
      deleteDuel(duel.id);
      const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
      if (msg) await msg.edit({ content: T(`❌ <@${duel.targetId}> declined the coin flip.`, `❌ رفض <@${duel.targetId}> تحدي رمي العملة.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
      return interaction.reply({ content: U('✅ You declined.', '✅ رفضت.'), flags: 64 });
    }
    if (duel.accepted) return interaction.reply({ content: U('⏳ You already accepted.', '⏳ لقد قبلت بالفعل.'), flags: 64 });

    const targetBalance = isBet(duel.amount) ? await getBalance(duel.targetId) : 0;
    if (isBet(duel.amount) && duel.amount > targetBalance) {
      deleteDuel(duel.id);
      const m = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
      if (m) await m.edit({ content: T(`❌ Coin flip cancelled — <@${duel.targetId}> no longer has enough coins.`, `❌ أُلغي رمي العملة — لم يعد لدى <@${duel.targetId}> عملات كافية.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
      return interaction.reply({ content: U('❌ You no longer have enough coins.', '❌ لم يعد لديك عملات كافية.'), flags: 64 });
    }
    duel.accepted = true;

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`coinflip_heads_${duel.id}`).setLabel(T('Heads', 'وجه')).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`coinflip_tails_${duel.id}`).setLabel(T('Tails', 'كتابة')).setStyle(ButtonStyle.Secondary),
      cancelButton('coinflip', duel),
    );
    const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
    if (msg) await msg.edit({
      content: T(`🪙 <@${duel.targetId}> accepted! <@${duel.initiatorId}>, choose your side:`, `🪙 قبل <@${duel.targetId}>! <@${duel.initiatorId}>، اختر الوجه:`),
      components: [row],
      allowedMentions: { users: [duel.initiatorId] },
    }).catch(() => {});
    return interaction.reply({ content: U('✅ You accepted! Waiting for the challenger to pick.', '✅ قبلت! بانتظار المتحدي ليختار.'), flags: 64 });
  }

  // ── Coin Flip: Pick Heads / Tails ─────────────────────────────────────────
  if (id.startsWith('coinflip_heads_') || id.startsWith('coinflip_tails_')) {
    const isHeads = id.startsWith('coinflip_heads_');
    const duel = getDuel(id.slice(isHeads ? 'coinflip_heads_'.length : 'coinflip_tails_'.length));
    if (!duel) return expired();
    if (interaction.user.id !== duel.initiatorId) return interaction.reply({ content: U('❌ Only the challenger picks the side.', '❌ المتحدي فقط يختار الوجه.'), flags: 64 });
    // A second click while the first is still being processed must not flip (and pay out) again.
    if (duel.resolving) return interaction.reply({ content: U('⏳ Already flipping…', '⏳ العملة تدور بالفعل…'), flags: 64 });
    duel.resolving = true;
    duel.initiatorSide = isHeads ? 'heads' : 'tails';

    // Both stakes are taken only if BOTH players can still afford it right now.
    const stakes = await takeDuelStakes(duel);
    if (!stakes.ok) return cancelDuelNoFunds(interaction, duel, stakes.brokeId);

    const flipResult = Math.random() < 0.5 ? 'heads' : 'tails';
    const winnerId = duel.initiatorSide === flipResult ? duel.initiatorId : duel.targetId;
    deleteDuel(duel.id);
    const res = await settleDuel(duel, winnerId);

    const T = TD(duel);
    const side = (x) => (x === 'heads' ? T('Heads', 'وجه') : T('Tails', 'كتابة'));
    const result = [
      T(`🪙 <@${duel.initiatorId}> called **${side(duel.initiatorSide)}** — the coin landed on **${side(flipResult)}**!`, `🪙 اختار <@${duel.initiatorId}> **${side(duel.initiatorSide)}** — ووقعت العملة على **${side(flipResult)}**!`),
      `🏆 <@${winnerId}>${duelWinText(duel, res)}${res.note}`,
    ].join('\n');
    const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
    if (msg) await msg.edit({ content: result, components: [], allowedMentions: { parse: [] } }).catch(() => {});
    else await interaction.channel.send({ content: result, allowedMentions: { parse: [] } }).catch(() => {});
    return interaction.reply({ content: U('✅ Flipped!', '✅ تم الرمي!'), flags: 64 });
  }

  // ── Number Duel: Accept / Decline ─────────────────────────────────────────
  if (id.startsWith('numberduel_accept_') || id.startsWith('numberduel_decline_')) {
    const isAccept = id.startsWith('numberduel_accept_');
    const duel = getDuel(id.slice(isAccept ? 'numberduel_accept_'.length : 'numberduel_decline_'.length));
    if (!duel) return expired();
    if (interaction.user.id !== duel.targetId) return notYours();

    if (!isAccept) {
      if (duel.resolving) return interaction.reply({ content: U('⏳ Already revealing…', '⏳ يتم الكشف بالفعل…'), flags: 64 });
      deleteDuel(duel.id);
      const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
      if (msg) await msg.edit({ content: TD(duel)(`❌ <@${duel.targetId}> declined the number duel.`, `❌ رفض <@${duel.targetId}> تحدي الأرقام.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
      return interaction.reply({ content: U('✅ You declined.', '✅ رفضت.'), flags: 64 });
    }
    if (duel.targetNumber != null) return interaction.reply({ content: U('✅ Your number is already locked in.', '✅ رقمك مسجّل بالفعل.'), flags: 64 });
    return interaction.showModal(numberModal(duel, 'target', U));
  }

  if (id.startsWith('numberduel_initpick_')) {
    const duel = getDuel(id.slice('numberduel_initpick_'.length));
    if (!duel) return expired();
    if (interaction.user.id !== duel.initiatorId) return interaction.reply({ content: U('❌ This button is not for you.', '❌ هذا الزر ليس لك.'), flags: 64 });
    return interaction.showModal(numberModal(duel, 'initiator', U));
  }

  // ── Blackjack: Accept / Decline ───────────────────────────────────────────
  if (id.startsWith('bj_accept_') || id.startsWith('bj_decline_')) {
    const isAccept = id.startsWith('bj_accept_');
    const duel = getDuel(id.slice(isAccept ? 'bj_accept_'.length : 'bj_decline_'.length));
    if (!duel) return expired();
    if (interaction.user.id !== duel.targetId) return notYours();

    if (!isAccept) {
      // Once Accept has been pressed the stakes are being taken — declining now would lose both stakes.
      if (duel.started) return interaction.reply({ content: U('⏳ This game already started.', '⏳ بدأت اللعبة بالفعل.'), flags: 64 });
      deleteDuel(duel.id);
      const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
      if (msg) await msg.edit({ content: TD(duel)(`❌ <@${duel.targetId}> declined the blackjack duel.`, `❌ رفض <@${duel.targetId}> تحدي البلاك جاك.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
      return interaction.reply({ content: U('✅ You declined.', '✅ رفضت.'), flags: 64 });
    }

    // A second click on Accept must not start (and charge) the game twice.
    if (duel.started) return interaction.reply({ content: U('⏳ This game already started.', '⏳ بدأت اللعبة بالفعل.'), flags: 64 });
    duel.started = true;

    const stakes = await takeDuelStakes(duel);
    if (!stakes.ok) return cancelDuelNoFunds(interaction, duel, stakes.brokeId);

    // Names on the Hit / Stand buttons so each player can tell which row is theirs.
    duel.names = {};
    for (const pid of [duel.initiatorId, duel.targetId]) {
      const m = interaction.guild ? (interaction.guild.members.cache.get(pid) || await interaction.guild.members.fetch(pid).catch(() => null)) : null;
      duel.names[pid] = (m && (m.displayName || m.user.username)) || (pid === duel.initiatorId ? '1' : '2');
    }

    // The stakes are now held by the game: give it a longer clock, and refund both stakes if it STILL times out.
    const client = interaction.client;
    setDuelTimeout(duel, 15 * 60 * 1000);
    duel.onExpire = async (d) => {
      await refundStakes([d.initiatorId, d.targetId], d.amount, duelLedger(d));
      const ch = client.channels.cache.get(d.channelId);
      const m = ch ? await ch.messages.fetch(d.messageId).catch(() => null) : null;
      const T = TD(d);
      if (m) await m.edit({ content: isBet(d.amount) ? T('⏱️ **Blackjack duel** timed out — both stakes have been refunded.', '⏱️ انتهى وقت **تحدي البلاك جاك** — تم إرجاع الرهانين.') : T('⏱️ **Blackjack duel** timed out.', '⏱️ انتهى وقت **تحدي البلاك جاك**.'), components: [] }).catch(() => {});
    };

    duel.hands[duel.initiatorId].push(drawCard(duel), drawCard(duel));
    duel.hands[duel.targetId].push(drawCard(duel), drawCard(duel));
    // A natural 21 can't improve: that player stands at once.
    for (const pid of [duel.initiatorId, duel.targetId]) if (handValue(duel.hands[pid]) === 21) duel.standing[pid] = true;

    const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
    if (msg) await msg.edit({ content: buildBJPublicContent(duel), components: buildBJRows(duel), allowedMentions: { parse: [] } }).catch(() => {});
    await interaction.reply({ content: buildBJPrivateContent(duel, duel.targetId, i18n.of(duel.targetId)), flags: 64 });

    try {
      const ilang = i18n.of(duel.initiatorId);
      const initiator = await interaction.client.users.fetch(duel.initiatorId);
      await initiator.send(buildBJPrivateContent(duel, duel.initiatorId, ilang) + i18n.tr(ilang,
        `\n\n*(Use your Hit / Stand buttons in <#${duel.channelId}> — each press also shows your cards again.)*`,
        `\n\n*(استخدم أزرار السحب / الاكتفاء الخاصة بك في <#${duel.channelId}> — كل ضغطة تعرض أوراقك أيضًا.)*`));
    } catch (_) { /* DMs closed: the first button press shows the cards */ }

    if (duel.standing[duel.initiatorId] && duel.standing[duel.targetId]) await resolveBJ(duel, interaction.channel);
    return;
  }

  // ── Blackjack: Hit / Stand ────────────────────────────────────────────────
  if (id.startsWith('bj_hit_') || id.startsWith('bj_stand_')) {
    const isHit = id.startsWith('bj_hit_');
    const rest = id.slice(isHit ? 'bj_hit_'.length : 'bj_stand_'.length);
    const underscoreIdx = rest.indexOf('_');
    const duelId = rest.slice(0, underscoreIdx);
    const playerId = rest.slice(underscoreIdx + 1);

    const duel = getDuel(duelId);
    if (!duel) return interaction.reply({ content: U('❌ This game has ended.', '❌ انتهت هذه اللعبة.'), flags: 64 });
    if (interaction.user.id !== playerId) return interaction.reply({ content: U('❌ These buttons are not yours — yours have your name on them.', '❌ هذه الأزرار ليست لك — أزرارك عليها اسمك.'), flags: 64 });
    if (duel.standing[playerId] || duel.busted[playerId]) return interaction.reply({ content: U('❌ You already finished your turn.', '❌ أنهيت دورك بالفعل.'), flags: 64 });
    if (duel.resolving) return interaction.reply({ content: U('⏳ The duel is ending…', '⏳ التحدي ينتهي…'), flags: 64 });

    if (isHit) {
      duel.hands[playerId].push(drawCard(duel));
      const v = handValue(duel.hands[playerId]);
      if (v > 21) duel.busted[playerId] = true;
      else if (v === 21) duel.standing[playerId] = true;      // 21 can't improve: stand automatically
    } else {
      duel.standing[playerId] = true;
    }

    const bothDone = (duel.standing[duel.initiatorId] || duel.busted[duel.initiatorId]) &&
                     (duel.standing[duel.targetId] || duel.busted[duel.targetId]);

    const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
    if (msg && !bothDone) await msg.edit({ content: buildBJPublicContent(duel), components: buildBJRows(duel), allowedMentions: { parse: [] } }).catch(() => {});
    await interaction.reply({ content: buildBJPrivateContent(duel, playerId, i18n.of(interaction)), flags: 64 });

    if (bothDone) await resolveBJ(duel, interaction.channel);
    return;
  }

  // ── Group games: Join ─────────────────────────────────────────────────────
  if (id.startsWith('lms_join_')) return handleLobbyJoin(interaction, id.slice('lms_join_'.length));
  if (id.startsWith('rr_join_')) return handleLobbyJoin(interaction, id.slice('rr_join_'.length));
  if (id.startsWith('hp_join_')) return handleLobbyJoin(interaction, id.slice('hp_join_'.length));

  // ── Russian Roulette: Shoot ───────────────────────────────────────────────
  if (id.startsWith('rr_shoot_')) {
    const rest = id.slice('rr_shoot_'.length);
    const underscoreIdx = rest.indexOf('_');
    const game = getGame(rest.slice(0, underscoreIdx));
    const targetId = rest.slice(underscoreIdx + 1);

    if (!game || game.status !== 'active') return interaction.reply({ content: U('❌ This game is no longer active.', '❌ هذه اللعبة لم تعد نشطة.'), flags: 64 });
    if (interaction.user.id !== game.rrShooter) {
      return interaction.reply({ content: U(`❌ It's not your turn! <@${game.rrShooter}> is shooting.`, `❌ ليس دورك! الدور على <@${game.rrShooter}>.`), flags: 64 });
    }
    if (!game.rrActive.includes(targetId)) return interaction.reply({ content: U('❌ That player is no longer in the game.', '❌ هذا اللاعب لم يعد في اللعبة.'), flags: 64 });
    // Double-clicking a shoot button used to fire two shots in one turn.
    if (game.busy) return interaction.reply({ content: U('⏳ Hold on — the last shot is still being resolved.', '⏳ لحظة — الطلقة السابقة قيد التنفيذ.'), flags: 64 });
    game.busy = true;
    try {
      return await handleRRShot(interaction, game, targetId);
    } catch (err) {
      console.error('[Games] Russian Roulette shot crashed:', err);
      await refundGame(game, interaction.client, TD(game)('Russian Roulette hit an error', 'حدث خطأ في الروليت الروسية'));
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: U('❌ The game hit an error — all bets were refunded.', '❌ حدث خطأ في اللعبة — تم إرجاع كل الرهانات.'), flags: 64 }).catch(() => {});
      }
      return;
    } finally {
      game.busy = false;
    }
  }

  // ── Hot Potato: Pass ──────────────────────────────────────────────────────
  if (id.startsWith('hp_pass_')) {
    const game = getGame(id.slice('hp_pass_'.length));
    if (!game || game.status !== 'active' || game.exploded) return interaction.reply({ content: U('💥 The potato already exploded!', '💥 البطاطا انفجرت بالفعل!'), flags: 64 });
    if (interaction.user.id !== game.potatoHolder) return interaction.reply({ content: U('❌ You are not holding the potato!', '❌ أنت لا تحمل البطاطا!'), flags: 64 });

    const others = game.players.filter(p => p !== game.potatoHolder);
    if (!others.length) return interaction.reply({ content: U('❌ Nobody to pass to.', '❌ لا يوجد من تمرر له.'), flags: 64 });
    game.potatoHolder = others[Math.floor(Math.random() * others.length)];

    const T = TD(game);
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`hp_pass_${game.id}`).setLabel(T('Pass 🥔', 'مرّر 🥔')).setStyle(ButtonStyle.Primary),
    );
    const msg = await interaction.channel.messages.fetch(game.messageId).catch(() => null);
    if (msg) {
      await msg.edit({
        content: `${T('🥔 **Hot Potato!**', '🥔 **البطاطا الساخنة!**')}${potText(game, game._totalPot)}\n` + T(`<@${game.potatoHolder}> now has the potato!`, `البطاطا الآن مع <@${game.potatoHolder}>!`) + `\n${T('Remaining', 'المتبقون')}: ${game.players.map(p => `<@${p}>`).join(', ')}`,
        components: [row],
        allowedMentions: { users: [game.potatoHolder] },
      }).catch(() => {});
    }
    return interaction.reply({ content: U(`✅ You passed the potato to <@${game.potatoHolder}>!`, `✅ مرّرت البطاطا إلى <@${game.potatoHolder}>!`), flags: 64 });
  }
}

// ─── Modal handler ────────────────────────────────────────────────────────────

async function handleModal(interaction) {
  const id = interaction.customId;
  const U = TU(interaction);
  if (!id.startsWith('numberduel_pick_')) return;

  const rest = id.slice('numberduel_pick_'.length);
  const underscoreIdx = rest.lastIndexOf('_');
  const duel = getDuel(rest.slice(0, underscoreIdx));
  const role = rest.slice(underscoreIdx + 1);
  if (!duel) return interaction.reply({ content: U('❌ This duel has expired.', '❌ انتهى وقت هذا التحدي.'), flags: 64 });

  const typed = String(interaction.fields.getTextInputValue('number') || '').trim()
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
  const raw = /^\d+$/.test(typed) ? parseInt(typed, 10) : NaN;
  if (isNaN(raw) || raw < 1 || raw > 10) return interaction.reply({ content: U('❌ Please enter a number between 1 and 10.', '❌ اكتب رقمًا من 1 إلى 10.'), flags: 64 });

  // Only the right player may submit each number (never trust the id alone).
  const owner = role === 'target' ? duel.targetId : duel.initiatorId;
  if (interaction.user.id !== owner) return interaction.reply({ content: U('❌ This duel is not for you.', '❌ هذا التحدي ليس لك.'), flags: 64 });
  const T = TD(duel);

  if (role === 'target') {
    // A second form (two open at once) must not change a number that is already locked in.
    if (duel.targetNumber != null) return interaction.reply({ content: U('✅ Your number is already locked in.', '✅ رقمك مسجّل بالفعل.'), flags: 64 });
    duel.targetNumber = raw;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`numberduel_initpick_${duel.id}`).setLabel(T('Pick your number', 'اختر رقمك')).setStyle(ButtonStyle.Primary),
      cancelButton('numberduel', duel),
    );
    const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
    if (msg) await msg.edit({ content: T(`🔢 <@${duel.targetId}> has locked in a number! <@${duel.initiatorId}>, click below to pick yours!`, `🔢 سجّل <@${duel.targetId}> رقمه! <@${duel.initiatorId}>، اضغط بالأسفل لتختار رقمك!`), components: [row], allowedMentions: { users: [duel.initiatorId] } }).catch(() => {});
    return interaction.reply({ content: U(`✅ Your number (**${raw}**) is locked in!`, `✅ تم تسجيل رقمك (**${raw}**)!`), flags: 64 });
  }

  if (role === 'initiator') {
    if (duel.targetNumber == null) return interaction.reply({ content: U('❌ Waiting for the other player to pick their number first.', '❌ بانتظار اللاعب الآخر ليختار رقمه أولًا.'), flags: 64 });
    // Submitting twice must not reveal (and pay out) twice.
    if (duel.resolving) return interaction.reply({ content: U('⏳ Already revealing…', '⏳ يتم الكشف بالفعل…'), flags: 64 });
    duel.resolving = true;

    duel.initiatorNumber = raw;
    const botNumber = Math.floor(Math.random() * 10) + 1;
    const iDiff = Math.abs(duel.initiatorNumber - botNumber);
    const tDiff = Math.abs(duel.targetNumber - botNumber);
    let winnerId = null;
    if (iDiff < tDiff) winnerId = duel.initiatorId;
    else if (tDiff < iDiff) winnerId = duel.targetId;

    // On a tie nothing is taken. With a winner both stakes are taken now — atomically, only if both can still pay.
    let res = null;
    if (winnerId) {
      const stakes = await takeDuelStakes(duel);
      if (!stakes.ok) return cancelDuelNoFunds(interaction, duel, stakes.brokeId);
      deleteDuel(duel.id);
      res = await settleDuel(duel, winnerId);
    } else {
      deleteDuel(duel.id);
    }

    const header = T(`🎯 The bot picked **${botNumber}**!\n<@${duel.initiatorId}> guessed **${duel.initiatorNumber}** (off by ${iDiff})\n<@${duel.targetId}> guessed **${duel.targetNumber}** (off by ${tDiff})\n\n`,
                     `🎯 اختار البوت **${botNumber}**!\n<@${duel.initiatorId}> اختار **${duel.initiatorNumber}** (الفرق ${iDiff})\n<@${duel.targetId}> اختار **${duel.targetNumber}** (الفرق ${tDiff})\n\n`);
    const resultText = winnerId
      ? `${header}🏆 <@${winnerId}>${duelWinText(duel, res)}${res.note}`
      : `${header}🤝 ${T('Tie! Nobody wins this one.', 'تعادل! لا فائز هذه المرة.')}${isBet(duel.amount) ? T(' No coins were taken.', ' لم تُسحب أي عملات.') : ''}${await duelCredit(duel, null)}`;
    const msg = await interaction.channel.messages.fetch(duel.messageId).catch(() => null);
    if (msg) await msg.edit({ content: resultText, components: [], allowedMentions: { parse: [] } }).catch(() => {});
    else await interaction.channel.send({ content: resultText, allowedMentions: { parse: [] } }).catch(() => {});
    return interaction.reply({ content: U('✅ Numbers revealed!', '✅ تم كشف الأرقام!'), flags: 64 });
  }
}

module.exports = { handleButton, handleModal, startHotPotato, handValue };
