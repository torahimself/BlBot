const { SlashCommandBuilder } = require('discord.js');
const { addMemberToRole, getActiveRoleForOwner } = require('../../utils/economy/shopManager.js');
const i18n = require('../../utils/i18n.js');
const roleText = require('../../utils/economy/roleText.js');
const allowedChannels = ['1415933682748751923', '1464140979148689550'];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('addmember')
        .setDescription('Add a member to your custom role (cost 1000 coins) / أضف عضوًا لرتبتك')
        .addUserOption(option => option.setName('user').setDescription('User to add').setRequired(true)),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(lang, allowedChannels));
        }
        const targetUser = interaction.options.getUser('user');
        const userId = interaction.user.id;

        // The lookup and the action now run inside this function's own
        // try/catch. Before, they ran inside a database callback, where any
        // error (e.g. Discord refusing the role change) was never caught, so
        // the command just hung on "thinking…" and the coins were still taken.
        try {
            const row = await getActiveRoleForOwner(userId);
            if (!row) {
                return interaction.editReply(T('You do not own a custom role. Buy one with **/buy**.', 'لا تملك رتبة خاصة. اشترِ واحدة من **/buy**.'));
            }
            const result = await addMemberToRole(interaction, row.roleId, targetUser);
            await interaction.editReply({ content: roleText.localize(lang, result.message), allowedMentions: { parse: [] } });
        } catch (err) {
            console.error('[addmember] Failed:', err);
            await interaction.editReply(T('❌ Something went wrong. You were not charged — please try again.', '❌ حدث خطأ. لم يُخصم منك شيء — حاول مرة أخرى.')).catch(() => {});
        }
    }
};
