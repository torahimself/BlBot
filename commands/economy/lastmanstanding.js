const { SlashCommandBuilder, ButtonStyle } = require('discord.js');
const { runLMS } = require('../../utils/economy/gameManager.js');
const { startLobby } = require('../../utils/economy/lobbyStart.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lastmanstanding')
    .setDescription('Dice elimination: the lowest roll is out each round / نرد: الأقل يخرج كل جولة')
    .addIntegerOption(o => o.setName('bet').setDescription('Bet (empty = free game) / الرهان (فارغ = مجاني)').setRequired(false).setMinValue(1)),
  async execute(interaction) {
    await startLobby(interaction, {
      type: 'lms', buttonId: 'lms_join', buttonLabel: ['Join game', 'انضم'], buttonStyle: ButtonStyle.Primary,
      onStart: (g, client) => runLMS(g, client),
    });
  },
};
