const { SlashCommandBuilder } = require('discord.js');
const buyMenu = require('../../utils/economy/buyMenu.js');
const i18n = require('../../utils/i18n.js');
const allowedChannels = require('../../utils/cmdChannel.js').IDS;

// /buy replaces /buyrole: one menu for the custom role and the time-limited seasonal shop.
module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder()
    .setName('buy')
    .setDescription('Shop: buy a custom role or browse the seasonal shop'),
  async execute(interaction) {
    if (!allowedChannels.includes(interaction.channelId)) {
      return interaction.editReply(i18n.onlyIn(i18n.of(interaction), allowedChannels));
    }
    await interaction.editReply(await buyMenu.home(interaction.user.id, Date.now(), i18n.of(interaction)));
  },
};
