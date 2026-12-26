'use strict';
// The shared start of the three duel commands (.coinflip, .numberduel, .blackjack):
// channel check, target checks, balances, the weekly cap, then the Accept / Decline message.
// The public message is in the challenger's language; it is stored on the duel (duel.lang).

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { createDuel, isInDuel } = require('./duelManager.js');
const { getBalance } = require('./shopManager.js');
const { isBet, canBet, capRefusal } = require('./stakes.js');
const GAME_CHANNELS = require('../gameChannels.js');
const i18n = require('../i18n.js');

/** Is this member busy in any other game (lobby game, party game or duel)? */
function busyElsewhere(userId) {
  if (isInDuel(userId)) return true;
  try { if (require('./gameManager.js').isInGame(userId)) return true; } catch (_) { /* optional */ }
  try { if (require('../games/session.js').byUser.has(userId)) return true; } catch (_) { /* optional */ }
  return false;
}

/** The challenger's way out while the duel hasn't started (customId "<prefix>_cancel_<duelId>", handlers/gameHandler.js). */
const cancelButton = (prefix, duel) => new ButtonBuilder().setCustomId(`${prefix}_cancel_${duel.id}`)
  .setLabel(i18n.tr(duel.lang, 'Cancel', 'إلغاء')).setStyle(ButtonStyle.Secondary);

/**
 * @param interaction  the command (utils/games/casino/index.js builds it from the chat message)
 * @param type         'coinflip' | 'numberduel' | 'blackjack'
 * @param prefix       button prefix: 'coinflip' | 'numberduel' | 'bj'
 * @param extra        initial duel fields
 * @param text(T, ctx) → the challenge line (ctx: { a, b, betText })
 */
async function startDuel(interaction, { type, prefix, extra = {}, text, setup }) {
  const lang = interaction.lang || i18n.of(interaction);
  const T = i18n.T(lang);
  if (!GAME_CHANNELS.IDS.includes(interaction.channelId)) return interaction.editReply(i18n.gamesOnlyIn(lang));

  const initiator = interaction.user;
  const target = interaction.options.getUser('user');
  const bet = interaction.options.getInteger('bet') || 0;   // 0 = free game

  if (!target) return interaction.editReply(T('❌ Pick a member to challenge.', '❌ اختر عضوًا لتتحداه.'));
  if (target.id === initiator.id) return interaction.editReply(T('❌ You cannot challenge yourself.', '❌ لا يمكنك تحدي نفسك.'));
  if (target.bot) return interaction.editReply(T('❌ You cannot challenge a bot.', '❌ لا يمكنك تحدي بوت.'));
  if (busyElsewhere(initiator.id)) return interaction.editReply(T('❌ You are already in a game or duel.', '❌ أنت في لعبة أو تحدٍّ آخر بالفعل.'));
  if (busyElsewhere(target.id)) return interaction.editReply({ content: T(`❌ <@${target.id}> is already in a game or duel.`, `❌ <@${target.id}> في لعبة أو تحدٍّ آخر بالفعل.`), allowedMentions: { parse: [] } });
  try {
    if (require('../blocklist.js').isBlocked(target.id)) return interaction.editReply(T('❌ You can\'t do that with this user.', '❌ لا يمكنك فعل ذلك مع هذا العضو.'));
  } catch (_) { /* optional */ }

  if (isBet(bet)) {
    const balance = await getBalance(initiator.id);
    if (bet > balance) return interaction.editReply(T(`❌ You only have ${balance} coins.`, `❌ لديك ${balance} عملة فقط.`));
    const targetBalance = await getBalance(target.id);
    if (bet > targetBalance) return interaction.editReply({ content: T(`❌ <@${target.id}> only has ${targetBalance} coins.`, `❌ لدى <@${target.id}> ${targetBalance} عملة فقط.`), allowedMentions: { parse: [] } });
    const cap = await canBet([initiator.id, target.id], bet);
    if (!cap.ok) return interaction.editReply({ content: capRefusal(cap, cap.userId !== initiator.id, lang), allowedMentions: { parse: [] } });
  }

  const duel = createDuel(type, initiator.id, target.id, bet, extra);
  duel.lang = lang;
  if (setup) setup(duel);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${prefix}_accept_${duel.id}`).setLabel(T('Accept', 'قبول')).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`${prefix}_decline_${duel.id}`).setLabel(T('Decline', 'رفض')).setStyle(ButtonStyle.Danger),
    cancelButton(prefix, duel),
  );
  const betText = isBet(bet) ? T(`for **${bet}** coins`, `على **${bet}** عملة`) : T('(free game, no bet)', '(لعبة مجانية بدون رهان)');
  const expires = `<t:${Math.floor((Date.now() + 180000) / 1000)}:R>`;
  let msg;
  try {
    msg = await interaction.editReply({
      content: `${text(T, { a: `<@${initiator.id}>`, b: `<@${target.id}>`, betText })}\n<@${target.id}>, ${T('do you accept?', 'هل تقبل؟')} *(${T('expires', 'ينتهي')} ${expires})*`,
      components: [row],
      allowedMentions: { users: [target.id] },
    });
  } catch (err) {
    require('./duelManager.js').deleteDuel(duel.id);
    throw err;
  }
  duel.messageId = msg.id;
  duel.channelId = interaction.channelId;
  // An unanswered challenge used to stay on screen with live buttons after it expired.
  duel.onExpire = duel.onExpire || (async (d) => {
    const ch = interaction.client.channels.cache.get(d.channelId);
    const m = ch ? await ch.messages.fetch(d.messageId).catch(() => null) : null;
    if (m) await m.edit({ content: `${m.content}\n⌛ ${i18n.tr(d.lang, 'The challenge expired.', 'انتهى وقت التحدي.')}`, components: [], allowedMentions: { parse: [] } }).catch(() => {});
  });
  return duel;
}

module.exports = { startDuel, cancelButton, busyElsewhere };
