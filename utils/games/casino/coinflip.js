const { startDuel } = require('../../economy/duelStart.js');

module.exports = {
  async execute(interaction) {
    await startDuel(interaction, {
      type: 'coinflip', prefix: 'coinflip', extra: { initiatorSide: null },
      text: (T, { a, b, betText }) => T(`🪙 ${a} challenges ${b} to a **Coin Flip** ${betText}!`, `🪙 ${a} يتحدى ${b} في **رمي العملة** ${betText}!`),
    });
  },
};
