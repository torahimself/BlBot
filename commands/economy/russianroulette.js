const { SlashCommandBuilder, ButtonStyle } = require('discord.js');
const { startRussianRoulette } = require('../../utils/economy/gameManager.js');
const { startLobby } = require('../../utils/economy/lobbyStart.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('russianroulette')
    .setDescription('Russian roulette — last survivor wins the pot / الروليت الروسية — آخر ناجٍ يفوز')
    .addIntegerOption(o => o.setName('bet').setDescription('Bet (empty = free game) / الرهان (فارغ = مجاني)').setRequired(false).setMinValue(1)),
  async execute(interaction) {
    await startLobby(interaction, {
      type: 'rr', buttonId: 'rr_join', buttonLabel: ['Join game', 'انضم'], buttonStyle: ButtonStyle.Danger,
      onStart: async (g, client) => { await new Promise(r => setTimeout(r, 1500)); await startRussianRoulette(g, client); },
    });
  },
};
