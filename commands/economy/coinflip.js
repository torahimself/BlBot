const { SlashCommandBuilder } = require('discord.js');
const { startDuel } = require('../../utils/economy/duelStart.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('coinflip')
    .setDescription('Challenge someone to a coin flip duel / تحدَّ عضوًا في رمي العملة')
    .addUserOption(o => o.setName('user').setDescription('Who to challenge / من تتحدى').setRequired(true))
    .addIntegerOption(o => o.setName('bet').setDescription('Bet (empty = free game) / الرهان (فارغ = مجاني)').setRequired(false).setMinValue(1)),

  async execute(interaction) {
    await startDuel(interaction, {
      type: 'coinflip', prefix: 'coinflip', extra: { initiatorSide: null },
      text: (T, { a, b, betText }) => T(`🪙 ${a} challenges ${b} to a **Coin Flip** ${betText}!`, `🪙 ${a} يتحدى ${b} في **رمي العملة** ${betText}!`),
    });
  },
};
