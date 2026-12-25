const { ButtonStyle } = require('discord.js');
const { runLMS } = require('../../economy/gameManager.js');
const { startLobby } = require('../../economy/lobbyStart.js');

module.exports = {
  async execute(interaction) {
    await startLobby(interaction, {
      type: 'lms', buttonId: 'lms_join', buttonLabel: ['Join game', 'انضم'], buttonStyle: ButtonStyle.Primary,
      onStart: (g, client) => runLMS(g, client),
    });
  },
};
