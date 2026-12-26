const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { changeCoins } = require('../../utils/economy/coinLog.js');

module.exports = {
    pictures: false,
    data: new SlashCommandBuilder()
        .setName('removecoins')
        .setDescription('Remove coins from a user (admin only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(option => option.setName('user').setDescription('User to remove coins from').setRequired(true))
        .addIntegerOption(option => option.setName('amount').setDescription('Amount of coins to remove').setRequired(true).setMinValue(1)),
    execute: (interaction) => changeCoins(interaction, -1),
};
