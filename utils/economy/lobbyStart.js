'use strict';
// The shared start of the three group games (.lastmanstanding, .russianroulette, .hotpotato):
// channel check, the host's stake, the 30-second lobby and what happens when it closes.
// Public messages use the host's language (game.lang).

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const gm = require('./gameManager.js');
const { getBalance } = require('./shopManager.js');
const { takeStakes, refundStakes, canBet, betLabel, capRefusal, isBet } = require('./stakes.js');
const GAME_CHANNELS = require('../gameChannels.js');
const i18n = require('../i18n.js');

const LOBBY_MS = 30000;

/** Title of a group game in a language. */
const TITLES = {
  lms: ['🎲 **Last Man Standing**', '🎲 **آخر الناجين**'],
  rr: ['🔫 **Russian Roulette**', '🔫 **الروليت الروسية**'],
  hotpotato: ['🥔 **Hot Potato**', '🥔 **البطاطا الساخنة**'],
};
const titleOf = (type, lang) => (TITLES[type] || TITLES.lms)[lang === 'ar' ? 1 : 0];

/** The lobby text (also used by the join button). */
function lobbyText(game) {
  const T = i18n.T(game.lang);
  const list = game.players.map(p => `<@${p}>`).join(', ');
  const ends = game.lobbyEndsAt ? `<t:${Math.floor(game.lobbyEndsAt / 1000)}:R>` : T('soon', 'قريبًا');
  return `${titleOf(game.type, game.lang)} — ${T(`<@${game.hostId}> started a game!`, `<@${game.hostId}> بدأ لعبة!`)}\n` +
    `${betLabel(game.betAmount, game.lang)} | ${T('Players', 'اللاعبون')} (${game.players.length}/${gm.MAX_PLAYERS}): ${list}\n\n` +
    `${T('The game starts', 'تبدأ اللعبة')} ${ends}! ${T(`(at least ${gm.MIN_PLAYERS} players)`, `(لاعبان على الأقل)`)}`;
}

async function startLobby(interaction, { type, buttonId, buttonLabel, buttonStyle, onStart }) {
  const lang = interaction.lang || i18n.of(interaction);
  const T = i18n.T(lang);
  if (!GAME_CHANNELS.IDS.includes(interaction.channelId)) return interaction.editReply(i18n.gamesOnlyIn(lang));

  const hostId = interaction.user.id;
  const bet = interaction.options.getInteger('bet') || 0;   // 0 = free game
  if (require('./duelStart.js').busyElsewhere(hostId)) return interaction.editReply(T('❌ You are already in a game or duel.', '❌ أنت في لعبة أو تحدٍّ آخر بالفعل.'));

  if (isBet(bet)) {
    const cap = await canBet([hostId], bet);
    if (!cap.ok) return interaction.editReply(capRefusal(cap, false, lang));
  }
  const game = gm.createGame(type, hostId, bet);
  const paid = await takeStakes([hostId], bet, gm.ledgerOf(game)).catch((err) => { gm.deleteGame(game.id); throw err; });
  if (!paid.ok) {
    gm.deleteGame(game.id);
    const balance = await getBalance(hostId);
    return interaction.editReply(T(`❌ You only have ${balance} coins.`, `❌ لديك ${balance} عملة فقط.`));
  }
  game.channelId = interaction.channelId;
  game.guildId = interaction.guildId;
  game.lang = lang;
  game.lobbyEndsAt = Date.now() + LOBBY_MS;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${buttonId}_${game.id}`).setLabel(T(...buttonLabel)).setStyle(buttonStyle),
    new ButtonBuilder().setCustomId(`${buttonId.replace('_join', '_cancel')}_${game.id}`).setLabel(T('Cancel', 'إلغاء')).setStyle(ButtonStyle.Danger),
  );

  let msg;
  try {
    msg = await interaction.editReply({ content: lobbyText(game), components: [row], allowedMentions: { parse: [] } });
  } catch (err) {
    console.error(`[Games] ${type} lobby post failed:`, err);
    await gm.refundGame(game, interaction.client, T('Could not open the lobby', 'تعذّر فتح اللوبي'));
    return;
  }
  game.messageId = msg.id;

  game._lobbyTimeout = setTimeout(async () => {
    try {
      const g = gm.getGame(game.id);
      if (!g || g.status !== 'lobby') return;
      // Close the lobby at once: everything below awaits, and a join in that window must not slip in.
      g.status = 'starting';
      const channel = interaction.client.channels.cache.get(g.channelId);
      const origMsg = await channel?.messages.fetch(g.messageId).catch(() => null);

      if (g.players.length < gm.MIN_PLAYERS) {
        if (!g.paidOut) { g.paidOut = true; await refundStakes(g.players, bet, gm.ledgerOf(g)); }
        if (origMsg) await origMsg.edit({ content: `❌ ${titleOf(type, lang)} ${T('cancelled — not enough players joined.', 'أُلغيت — لم ينضم عدد كافٍ من اللاعبين.')}${isBet(bet) ? T(' Your bet was refunded.', ' تم إرجاع رهانك.') : ''}`, components: [], allowedMentions: { parse: [] } }).catch(() => {});
        gm.deleteGame(g.id);
        return;
      }
      if (origMsg) await origMsg.edit({ content: `${titleOf(type, lang)} — ${T(`Lobby closed! Starting with **${g.players.length}** players…`, `أُغلق اللوبي! تبدأ اللعبة بـ **${g.players.length}** لاعبين…`)}`, components: [], allowedMentions: { parse: [] } }).catch(() => {});
      await onStart(g, interaction.client);
    } catch (err) {
      console.error(`[Games] ${type} lobby crashed:`, err);
      await gm.refundGame(game, interaction.client, i18n.tr(lang, 'The game hit an error', 'حدث خطأ في اللعبة'));
    }
  }, LOBBY_MS);
  return game;
}

module.exports = { startLobby, lobbyText, titleOf, LOBBY_MS };
