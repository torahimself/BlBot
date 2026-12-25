const { startDuel } = require('../../economy/duelStart.js');

module.exports = {
  async execute(interaction) {
    await startDuel(interaction, {
      type: 'numberduel', prefix: 'numberduel', extra: { initiatorNumber: null, targetNumber: null },
      text: (T, { a, b, betText }) => T(
        `🔢 ${a} challenges ${b} to a **Number Duel** ${betText}!\nBoth players secretly pick a number 1–10. Closest to the bot's number wins!`,
        `🔢 ${a} يتحدى ${b} في **تحدي الأرقام** ${betText}!\nكل لاعب يختار رقمًا سرًا من 1 إلى 10، والأقرب لرقم البوت يفوز!`),
    });
  },
};
