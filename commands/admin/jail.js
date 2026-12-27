const { SlashCommandBuilder } = require('discord.js');
const { jailUser, parseDuration, formatDuration, tellJailed } = require('../../utils/jail/jailManager.js');
const staff = require('../../utils/staffText.js');
const config = require('../../config.js');

// One command for both jails: `identification: True` gives the identification jail role
// (config.jail.jailpRoleId, the old /jailp), otherwise the normal jail role.
module.exports = {
    pictures: false,
    data: new SlashCommandBuilder()
        .setName('jail')
        .setDescription('Jail a user — strips their roles and applies the jail role (admin/staff only)')
        .addUserOption(option => option.setName('user').setDescription('User to jail').setRequired(true))
        .addStringOption(option => option.setName('reason').setDescription('Reason for jailing').setRequired(true).setMaxLength(900))
        .addBooleanOption(option => option.setName('identification').setDescription('True = identification jail (default: False)').setRequired(false))
        .addStringOption(option => option.setName('time').setDescription('Optional: 45m, 3h, 1d, 2w, 1mo (empty = permanent)').setRequired(false))
        .addAttachmentOption(option => option.setName('evidence').setDescription('Optional: image or video evidence').setRequired(false)),
    async execute(interaction) {
        const isAdmin = interaction.member.permissions.has('Administrator');
        const hasStaffRole = (config.jail.staffRoleIds || []).some(id => interaction.member.roles.cache.has(id));
        if (!isAdmin && !hasStaffRole) return interaction.editReply(staff.fail('You do not have permission to use this command.'));

        const targetUser = interaction.options.getUser('user');
        const reason = interaction.options.getString('reason').trim() || 'none';
        const identification = interaction.options.getBoolean('identification') === true;
        const timeInput = interaction.options.getString('time') || interaction.options.getString('duration');   // 'duration': the option's old name, still sent by an old copy of the command
        const evidence = interaction.options.getAttachment('evidence');

        if (targetUser.id === interaction.client.user.id) return interaction.editReply(staff.fail('I cannot jail myself.'));
        if (targetUser.bot) return interaction.editReply(staff.fail('Cannot jail a bot.'));

        const guild = interaction.guild;
        const member = guild.members.cache.get(targetUser.id) || await guild.members.fetch(targetUser.id).catch(() => null);
        if (!member) return interaction.editReply(staff.fail('That user is not in this server.'));

        if (member.roles.highest.position >= interaction.member.roles.highest.position && guild.ownerId !== interaction.user.id) {
            return interaction.editReply(staff.fail('You cannot jail someone with an equal or higher role than you.'));
        }

        let durationMs = null;
        if (timeInput) {
            durationMs = parseDuration(timeInput);
            if (durationMs === null) return interaction.editReply(staff.fail('I could not read that time. Write it like `45m`, `3h`, `1d12h`, `2w` or `1mo`.'));
        }

        const roleId = identification ? config.jail.jailpRoleId : config.jail.jailRoleId;
        const result = await jailUser(interaction.client, guild, member, interaction.user, reason, durationMs, evidence, roleId);
        if (!result.success) return interaction.editReply(staff.fail(result.message));

        const told = await tellJailed(interaction.client, targetUser.id, { reason, durationMs, releaseAt: result.releaseAt });
        await interaction.editReply(staff.reply({
            title: identification ? '🔒 Member jailed (identification)' : '🔒 Member jailed',
            color: staff.COLORS.red,
            lines: [
                ['Member', staff.who(targetUser.id)],
                ['Reason', reason],
                ['Time', durationMs ? `${formatDuration(durationMs)}, ends <t:${Math.floor(result.releaseAt / 1000)}:R>` : 'permanent, until /unjail'],
                ['Roles saved', result.previousRoleCount],
                ['Message to member', told ? 'sent' : 'not delivered (their DMs are closed)'],
            ],
        }));
    }
};
