const { SlashCommandBuilder } = require('discord.js');
const { getBalance, spendCoins } = require('../../utils/economy/shopManager.js');
const { isBet, canBet, settleBet, capRefusal } = require('../../utils/economy/stakes.js');

const i18n = require('../../utils/i18n.js');
const GAME_CHANNELS = require('../../utils/gameChannels.js');
const allowedChannels = GAME_CHANNELS.IDS;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('dice')
    .setDescription('Guess the number 1–4 (wins ×4) / خمّن الرقم من 1 إلى 4 (الربح ×4)')
    .addIntegerOption(option =>
      option.setName('guess')
        .setDescription('Your guess / تخمينك')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(4))
    .addIntegerOption(option =>
      option.setName('bet')
        .setDescription('Bet (empty = free game) / الرهان (فارغ = مجاني)')
        .setRequired(false)
        .setMinValue(1)),

  async execute(interaction) {
    const lang = i18n.of(interaction), T = i18n.T(lang);
    if (!allowedChannels.includes(interaction.channelId)) {
      return interaction.editReply(i18n.gamesOnlyIn(lang));
    }

    const userId = interaction.user.id;
    const bet = interaction.options.getInteger('bet') || 0; // 0 = free game
    const guess = interaction.options.getInteger('guess');

    if (isBet(bet)) {
      const cap = await canBet([userId], bet, 'house');
      if (!cap.ok) return interaction.editReply(capRefusal(userId, false, lang, 'house'));

      // Take the bet up front, atomically. (Checking the balance first and
      // deducting afterwards let two quick /dice commands spend the same coins.)
      const paid = await spendCoins(userId, bet);
      if (!paid) {
        const balance = await getBalance(userId);
        return interaction.editReply(T(`❌ You only have ${balance} coins. You cannot bet ${bet}.`, `❌ لديك ${balance} عملة فقط، لا يمكنك المراهنة بـ ${bet}.`));
      }
    }

    // Roll 1-4 for a 25% win chance
    const roll = Math.floor(Math.random() * 4) + 1;
    const isWin = guess === roll;

    if (!isBet(bet)) {
      return interaction.editReply(T(`🎲 The number was **${roll}**. You guessed **${guess}** — ${isWin ? 'you won! 🎉' : 'better luck next time.'}\n*(Free game — no coins at stake.)*`,
        `🎲 الرقم كان **${roll}**. خمّنت **${guess}** — ${isWin ? 'فزت! 🎉' : 'حظًا أوفر المرة القادمة.'}\n*(لعبة مجانية — بدون عملات.)*`));
    }

    // Win pays 3× profit (stake back + 3× bet). The weekly net-profit cap may trim it.
    const res = await settleBet({
      kind: 'house',
      stakes: { [userId]: bet },
      payouts: isWin ? { [userId]: bet * 4 } : {},
      lang,
    });
    const newBalance = await getBalance(userId);
    if (isWin) {
      const won = (res.nets[userId] || 0);
      await interaction.editReply(T(`🎲 The number was **${roll}**. You guessed **${guess}** — you won **${won}** coins!${res.note}\nBalance: ${newBalance} coins.`,
        `🎲 الرقم كان **${roll}**. خمّنت **${guess}** — ربحت **${won}** عملة!${res.note}\nرصيدك: ${newBalance} عملة.`));
    } else {
      await interaction.editReply(T(`🎲 The number was **${roll}**. You guessed **${guess}** — you lost **${bet}** coins.\nBalance: ${newBalance} coins.`,
        `🎲 الرقم كان **${roll}**. خمّنت **${guess}** — خسرت **${bet}** عملة.\nرصيدك: ${newBalance} عملة.`));
    }
  },
};
