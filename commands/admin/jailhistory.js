const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getJailHistory, getJailRecord, formatDuration } = require('../../utils/jail/jailManager.js');
const staff = require('../../utils/staffText.js');
const config = require('../../config.js');

const PER_PAGE = 5;
const at = (ms, style = 'f') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const line = (s) => staff.clip(s, 350).replace(/\s*\n\s*/g, ' ');

function hasAccess(member) {
    return member.permissions.has('Administrator') || (config.warn.staffRoleIds || []).some(id => member.roles.cache.has(id));
}
const kind = (roleId) => (roleId === config.jail.jailpRoleId ? ' (identification)' : '');

async function build(userId, page = 0) {
    const current = await getJailRecord(userId);
    const history = await getJailHistory(userId);
    const pages = Math.max(1, Math.ceil(history.length / PER_PAGE));
    page = Math.min(Math.max(0, page), pages - 1);

    const parts = [`**Member** · ${staff.who(userId)}\n**Past jails** · ${history.length}`];
    if (current && page === 0) {
        parts.push([
            `**🔴 Jailed now${kind(current.jailRoleId)}** · since ${at(current.jailedAt)}`,
            `> **Reason** · ${line(current.reason)}`,
            `> **By** · <@${current.jailedBy}>`,
            `> **Ends** · ${current.releaseAt ? at(current.releaseAt, 'R') : 'permanent, until /unjail'}`,
        ].join('\n'));
    }
    for (const r of history.slice(page * PER_PAGE, (page + 1) * PER_PAGE)) {
        parts.push([
            `**🔒 Jail${kind(r.jailRoleId)}** · ${at(r.jailedAt)}`,
            `> **Reason** · ${line(r.jailReason)}`,
            `> **By** · <@${r.jailedBy}>`,
            `> **Time** · ${r.releaseAt ? formatDuration(r.releaseAt - r.jailedAt) : 'permanent'}`,
            `> **Out** · ${at(r.unjailedAt)}, ${r.wasAuto ? 'time was over' : `by <@${r.unjailedBy}>`}`,
            ...(r.wasAuto ? [] : [`> **Unjail reason** · ${line(r.unjailReason)}`]),
        ].join('\n'));
    }
    if (!current && !history.length) parts.push('No jail history.');

    const button = (to, emoji, off) => new ButtonBuilder().setCustomId(`jailhist:${userId}:${to}`).setEmoji(emoji).setStyle(ButtonStyle.Secondary).setDisabled(off);
    return {
        embeds: [staff.card({ title: '🔒 Jail history', color: staff.COLORS.purple, text: parts.join('\n\n'), footer: pages > 1 ? `Page ${page + 1} of ${pages}` : '' })],
        components: pages > 1 ? [new ActionRowBuilder().addComponents(button(page - 1, '◀️', page === 0), button(page + 1, '▶️', page === pages - 1))] : [],
        allowedMentions: { parse: [] },
    };
}

module.exports = {
    pictures: false,
    onlyIn: [config.warn.commandChannelId],
    english: true,
    data: new SlashCommandBuilder()
        .setName('jailhistory')
        .setDescription('View a user\'s full jail history (staff only)')
        .addUserOption(option => option.setName('user').setDescription('User to look up').setRequired(true)),
    async execute(interaction) {
        if (!hasAccess(interaction.member)) return interaction.editReply(staff.fail('You do not have permission to use this command.'));
        await interaction.editReply(await build(interaction.options.getUser('user').id));
    },
    /** ◀ ▶ (customId "jailhist:<userId>:<page>") */
    async handleButton(interaction) {
        if (!hasAccess(interaction.member)) return interaction.reply({ ...staff.fail('You do not have permission to use this.'), flags: 64 });
        const [, userId, page] = interaction.customId.split(':');
        await interaction.update(await build(userId, Number(page) || 0));
    },
    build,
};
