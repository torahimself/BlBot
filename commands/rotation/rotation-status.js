const { SlashCommandBuilder, ChannelType } = require('discord.js');
const config = require('../../config.js');
const staff = require('../../utils/staffText.js');
const rotationSystem = require('../../utils/rotationSystem');

module.exports = {
    ephemeral: true,
    pictures: false,
    data: new SlashCommandBuilder()
        .setName('rotation-status')
        .setDescription('Check channel rotation status and bot information')
        .addChannelOption(o => o.setName('set_channel').setDescription('Admin: the chat to rotate daily (if it was made again by hand)').addChannelTypes(ChannelType.GuildText))
        .addBooleanOption(o => o.setName('rotate_now').setDescription('Admin: duplicate and delete the chat right now')),

    async execute(interaction) {
        try {
            console.log('🔧 Rotation-status command executed');

            const guild = interaction.client.guilds.cache.get(config.rotation.serverId);
            if (!guild) {
                console.log('❌ Guild not found');
                return await interaction.editReply('❌ Server not found!');
            }

            const setChannel = interaction.options.getChannel('set_channel');
            const rotateNow = interaction.options.getBoolean('rotate_now');
            const notes = [];
            if ((setChannel || rotateNow) && !interaction.member.permissions.has('Administrator')) {
                return await interaction.editReply('❌ Only admins can use set_channel or rotate_now.');
            }
            if (setChannel) {
                rotationSystem.setCurrentChannel(setChannel.id);
                notes.push(`✅ The daily rotation now uses <#${setChannel.id}>.`);
            }
            if (rotateNow) {
                const before = await rotationSystem.findCurrentChannel(guild);
                await rotationSystem.rotateChannel(interaction.client);
                const after = await rotationSystem.findCurrentChannel(guild);
                notes.push(before && after && after.id !== before.id
                    ? `✅ Rotated: <#${after.id}> replaced the old chat.`
                    : '❌ The rotation did not go through. The bot needs Manage Channels in that category; the console has the details.');
            }

            const currentChannel = await rotationSystem.findCurrentChannel(guild);

            const nextRotationTime = rotationSystem.getNextRotationTime();
            const lastRotationTime = rotationSystem.getLastRotationTime();

            const t = (d, style) => `<t:${Math.floor(d.getTime() / 1000)}:${style}>`;
            const embed = staff.card({
                title: '🔄 Daily chat rotation',
                color: currentChannel ? staff.COLORS.green : staff.COLORS.red,
                lines: [
                    ['Chat', currentChannel ? `<#${currentChannel.id}>` : '❌ not found, point me at it with `set_channel`'],
                    ['Next', nextRotationTime ? `${t(nextRotationTime, 'F')}, ${t(nextRotationTime, 'R')}` : 'not scheduled'],
                    ['Last', lastRotationTime ? t(lastRotationTime, 'R') : 'not since the last restart'],
                    ['Bot running for', formatUptime(process.uptime())],
                    ['Memory', `${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB`],
                    ['Ping', `${interaction.client.ws.ping} ms`],
                ],
            });

            await interaction.editReply({ content: notes.join('\n') || undefined, embeds: [embed] });
            console.log('✅ Rotation-status command completed successfully');

        } catch (error) {
            console.error('❌ Error in rotation-status command:', error);
            const errorMessage = '❌ There was an error executing the rotation-status command!';
            await interaction.editReply(errorMessage);
        }
    },
};

function formatUptime(seconds) {
    const days = Math.floor(seconds / (24 * 60 * 60));
    const hours = Math.floor((seconds % (24 * 60 * 60)) / (60 * 60));
    const minutes = Math.floor((seconds % (60 * 60)) / 60);
    const secs = Math.floor(seconds % 60);
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
    return parts.join(' ');
}
