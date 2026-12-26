const { SlashCommandBuilder } = require('discord.js');
const { addWarning, describePunishment } = require('../../utils/warn/warnManager.js');
const staff = require('../../utils/staffText.js');
const config = require('../../config.js');

module.exports = {
    pictures: false,
    onlyIn: [config.warn.commandChannelId],
    english: true,
    data: new SlashCommandBuilder()
        .setName('warn')
        .setDescription('Issue a warning to a user (staff only)')
        .addUserOption(option => option.setName('user').setDescription('User to warn').setRequired(true))
        .addStringOption(option => option.setName('reason').setDescription('Reason for the warning').setRequired(true).setMaxLength(900))
        .addAttachmentOption(option => option.setName('evidence').setDescription('Optional: evidence for this warning').setRequired(false)),
    async execute(interaction) {
        const isAdmin = interaction.member.permissions.has('Administrator');
        const hasStaffRole = (config.warn.staffRoleIds || []).some(id => interaction.member.roles.cache.has(id));
        if (!isAdmin && !hasStaffRole) {
            return interaction.editReply(staff.fail('You do not have permission to use this command.'));
        }

        const targetUser = interaction.options.getUser('user');
        const reason = interaction.options.getString('reason');
        const evidence = interaction.options.getAttachment('evidence');

        if (targetUser.id === interaction.client.user.id) {
            return interaction.editReply(staff.fail('I cannot warn myself.'));
        }
        if (targetUser.bot) {
            return interaction.editReply(staff.fail('Cannot warn a bot.'));
        }

        const guild = interaction.guild;
        const member = guild.members.cache.get(targetUser.id) || await guild.members.fetch(targetUser.id).catch(() => null);
        if (!member) {
            return interaction.editReply(staff.fail('That user is not in this server.'));
        }

        // Same rule as /jail: warnings escalate to jail/ban, so staff
        // can't warn someone ranked equal to or above them.
        if (member.roles.highest.position >= interaction.member.roles.highest.position && guild.ownerId !== interaction.user.id) {
            return interaction.editReply(staff.fail('You cannot warn someone with an equal or higher role than you.'));
        }

        const result = await addWarning(interaction.client, guild, member, interaction.user, reason, evidence);

        await interaction.editReply(staff.reply({
            title: '⚠️ Member warned',
            color: staff.COLORS.orange,
            lines: [
                ['Member', staff.who(targetUser.id)],
                ['Reason', (reason || '').trim() || 'none'],
                ['Active warnings', result.activeCount],
                ['Punishment', describePunishment(result.applied, result.punishment)],
                ['Warning ID', result.warningId],
            ],
        }));
    }
};
