const { SlashCommandBuilder } = require('discord.js');
const { unjailUser } = require('../../utils/jail/jailManager.js');
const staff = require('../../utils/staffText.js');
const config = require('../../config.js');

module.exports = {
    pictures: false,
    data: new SlashCommandBuilder()
        .setName('unjail')
        .setDescription('Unjail a user — restores their previous roles (admin/staff only)')
        .addUserOption(option => option.setName('user').setDescription('User to unjail').setRequired(true))
        .addStringOption(option => option.setName('reason').setDescription('Reason for unjailing').setRequired(true).setMaxLength(900))
        .addAttachmentOption(option => option.setName('evidence').setDescription('Optional: image or video evidence').setRequired(false)),
    async execute(interaction) {
        const isAdmin = interaction.member.permissions.has('Administrator');
        const hasStaffRole = (config.jail.staffRoleIds || []).some(id => interaction.member.roles.cache.has(id));
        if (!isAdmin && !hasStaffRole) {
            return interaction.editReply(staff.fail('You do not have permission to use this command.'));
        }

        const targetUser = interaction.options.getUser('user');
        const reason = interaction.options.getString('reason');
        const evidence = interaction.options.getAttachment('evidence');

        const result = await unjailUser(interaction.client, interaction.guild, targetUser.id, interaction.user, reason, evidence, false);

        if (!result.success) {
            return interaction.editReply(staff.fail(result.message));
        }

        await interaction.editReply(staff.reply({
            title: '🔓 Member unjailed',
            color: staff.COLORS.green,
            lines: [
                ['Member', staff.who(targetUser.id)],
                ['Reason', (reason || '').trim() || 'none'],
                ['Roles', result.rolesNote],
            ],
        }));
    }
};
