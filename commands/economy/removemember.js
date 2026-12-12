const { SlashCommandBuilder } = require('discord.js');
const { removeMemberFromRole, getActiveRoleForOwner } = require('../../utils/economy/shopManager.js');
const i18n = require('../../utils/i18n.js');
const roleText = require('../../utils/economy/roleText.js');
const allowedChannels = ['1415933682748751923', '1464140979148689550'];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('removemember')
        .setDescription('Remove a member from your custom role / أزل عضوًا من رتبتك')
        .addUserOption(option => option.setName('user').setDescription('User to remove').setRequired(true)),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(lang, allowedChannels));
        }
        const targetUser = interaction.options.getUser('user');
        const userId = interaction.user.id;

        // Runs inside this function's own try/catch (it used to run inside a
        // database callback where errors were never caught and the command
        // could hang on "thinking…").
        try {
            const row = await getActiveRoleForOwner(userId);
            if (!row) {
                return interaction.editReply(T('You do not own a custom role. Buy one with **/buy**.', 'لا تملك رتبة خاصة. اشترِ واحدة من **/buy**.'));
            }
            const result = await removeMemberFromRole(interaction, row.roleId, targetUser);
            await interaction.editReply({ content: roleText.localize(lang, result.message), allowedMentions: { parse: [] } });
        } catch (err) {
            console.error('[removemember] Failed:', err);
            await interaction.editReply(T('❌ Something went wrong. Please try again.', '❌ حدث خطأ. حاول مرة أخرى.')).catch(() => {});
        }
    }
};
