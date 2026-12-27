const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const daily = require('../../utils/economy/daily.js');
const i18n = require('../../utils/i18n.js');
const { timeLeft } = require('../../utils/timeLeft.js');
const allowedChannels = require('../../utils/cmdChannel.js').IDS;

module.exports = {
  onlyIn: allowedChannels,
  data: new SlashCommandBuilder()
    .setName('daily')
    .setDescription('A random adventure every day: choose well and win up to 2,000 coins'),

  async execute(interaction) {
    const lang = i18n.of(interaction), T = i18n.T(lang);
    // Administrators never wait. Staff without Administrator wait like everyone else.
    const noWait = interaction.member.permissions.has(PermissionFlagsBits.Administrator);
    const r = await daily.begin(interaction.user.id, { noWait });
    if (r.state === 'wait') {
      const left = timeLeft(r.until - Date.now(), lang), at = `<t:${Math.floor(r.until / 1000)}:t>`;
      return interaction.editReply(T(`⏰ You played today. Your next adventure is in **${left}**.\nA new one every day at ${at}`, `⏰ لعبت اليوم. مغامرتك القادمة بعد **${left}**\nمغامرة جديدة كل يوم الساعة ${at}`));
    }
    await interaction.editReply(daily.question(interaction.user.id, r, lang));
  },
};
