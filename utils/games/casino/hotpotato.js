const { ButtonStyle } = require('discord.js');
const { startLobby } = require('../../economy/lobbyStart.js');

module.exports = {
  async execute(interaction) {
    await startLobby(interaction, {
      type: 'hotpotato', buttonId: 'hp_join', buttonLabel: ['Join game 🥔', 'انضم 🥔'], buttonStyle: ButtonStyle.Primary,
      onStart: async (g, client) => {
        g._totalPot = g.betAmount * g.players.length;      // fixed: stays right while players are eliminated
        await new Promise(r => setTimeout(r, 1500));
        const { startHotPotato } = require('../../../handlers/gameHandler.js');   // lazy: avoids a circular require
        await startHotPotato(g, client);
      },
    });
  },
};
