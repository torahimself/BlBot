const { ButtonStyle } = require('discord.js');
const { startRussianRoulette } = require('../../economy/gameManager.js');
const { startLobby } = require('../../economy/lobbyStart.js');

module.exports = {
  async execute(interaction) {
    await startLobby(interaction, {
      type: 'rr', buttonId: 'rr_join', buttonLabel: ['Join game', 'انضم'], buttonStyle: ButtonStyle.Danger,
      onStart: async (g, client) => { await new Promise(r => setTimeout(r, 1500)); await startRussianRoulette(g, client); },
    });
  },
};
