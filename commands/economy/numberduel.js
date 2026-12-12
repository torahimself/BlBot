const { SlashCommandBuilder } = require('discord.js');
const { startDuel } = require('../../utils/economy/duelStart.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('numberduel')
    .setDescription('Challenge someone to a number guessing duel / تحدَّ عضوًا في تخمين الرقم')
    .addUserOption(o => o.setName('user').setDescription('Who to challenge / من تتحدى').setRequired(true))
    .addIntegerOption(o => o.setName('bet').setDescription('Bet (empty = free game) / الرهان (فارغ = مجاني)').setRequired(false).setMinValue(1)),

  async execute(interaction) {
    await startDuel(interaction, {
      type: 'numberduel', prefix: 'numberduel', extra: { initiatorNumber: null, targetNumber: null },
      text: (T, { a, b, betText }) => T(
        `🔢 ${a} challenges ${b} to a **Number Duel** ${betText}!\nBoth players secretly pick a number 1–10. Closest to the bot's number wins!`,
        `🔢 ${a} يتحدى ${b} في **تحدي الأرقام** ${betText}!\nكل لاعب يختار رقمًا سرًا من 1 إلى 10، والأقرب لرقم البوت يفوز!`),
    });
  },
};
