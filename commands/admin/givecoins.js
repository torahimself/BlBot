const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { changeCoins } = require('../../utils/economy/coinLog.js');

module.exports = {
    pictures: false,
    data: new SlashCommandBuilder()
        .setName('givecoins')
        .setDescription('Give coins to a user (admin only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addUserOption(option => option.setName('user').setDescription('User to give coins to').setRequired(true))
        .addIntegerOption(option => option.setName('amount').setDescription('Amount of coins to give').setRequired(true).setMinValue(1)),
    execute: (interaction) => changeCoins(interaction, 1),
};
