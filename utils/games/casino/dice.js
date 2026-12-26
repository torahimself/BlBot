const { getBalance } = require('../../economy/shopManager.js');
const { isBet, soloBet } = require('../../economy/stakes.js');

const i18n = require('../../i18n.js');
const { credit } = require('../credit.js');
const GAME_CHANNELS = require('../../gameChannels.js');
const allowedChannels = GAME_CHANNELS.IDS;

module.exports = {
  async execute(interaction) {
    const lang = interaction.lang || i18n.of(interaction), T = i18n.T(lang);
    if (!allowedChannels.includes(interaction.channelId)) {
      return interaction.editReply(i18n.gamesOnlyIn(lang));
    }

    const userId = interaction.user.id;
    const bet = interaction.options.getInteger('bet') || 0; // 0 = free game
    const guess = interaction.options.getInteger('guess');

    // Roll 1-4 for a 25% win chance
    const roll = Math.floor(Math.random() * 4) + 1;
    const isWin = guess === roll;

    const finished = () => credit({ ids: [userId], winners: isWin ? [userId] : [], lang, client: interaction.client });

    if (!isBet(bet)) {
      return interaction.editReply(T(`🎲 The number was **${roll}**. You guessed **${guess}** — ${isWin ? 'you won! 🎉' : 'better luck next time.'}\n*(Free game — no coins at stake.)*`,
        `🎲 الرقم كان **${roll}**. خمّنت **${guess}** — ${isWin ? 'فزت! 🎉' : 'حظًا أوفر المرة القادمة.'}\n*(لعبة مجانية — بدون عملات.)*`) + await finished());
    }

    // Win pays 3× profit (stake back + 3× bet). The weekly limit may refuse the bet or trim the win.
    const res = await soloBet({ userId, bet, payout: isWin ? bet * 4 : 0, lang });
    if (res.refused) return interaction.editReply(res.refused);
    const newBalance = await getBalance(userId);
    if (isWin) {
      const won = (res.nets[userId] || 0);
      await interaction.editReply(T(`🎲 The number was **${roll}**. You guessed **${guess}** — you won **${won}** coins!${res.note}\nBalance: ${newBalance} coins.`,
        `🎲 الرقم كان **${roll}**. خمّنت **${guess}** — ربحت **${won}** عملة!${res.note}\nرصيدك: ${newBalance} عملة.`) + await finished());
    } else {
      await interaction.editReply(T(`🎲 The number was **${roll}**. You guessed **${guess}** — you lost **${bet}** coins.\nBalance: ${newBalance} coins.`,
        `🎲 الرقم كان **${roll}**. خمّنت **${guess}** — خسرت **${bet}** عملة.\nرصيدك: ${newBalance} عملة.`) + await finished());
    }
  },
};
