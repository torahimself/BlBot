const { SlashCommandBuilder, ChannelType } = require('discord.js');
const config = require('../../config.js');
const rotationSystem = require('../../utils/rotationSystem');

module.exports = {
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

            const rotationCount = rotationSystem.getRotationCount();
            const nextRotationTime = rotationSystem.getNextRotationTime();
            const lastRotationTime = rotationSystem.getLastRotationTime();
            const uptime = process.uptime();

            const statusEmbed = {
                title: "🤖 Automated Channel Management Status",
                fields: [
                    { name: "Bot Status", value: "Operational ✅", inline: true },
                    { name: "Uptime", value: formatUptime(uptime), inline: true },
                    { name: "Rotation Count", value: rotationCount.toString(), inline: true },
                    { name: "Channel Name", value: currentChannel ? currentChannel.name : config.rotation.targetChannelName, inline: true },
                    { name: "Channel Type", value: "text", inline: true },
                    { name: "Channel Status", value: currentChannel ? "Active ✅" : "Missing ❌", inline: true },
                    {
                        name: "Next Rotation",
                        value: nextRotationTime
                            ? `<t:${Math.floor(nextRotationTime.getTime() / 1000)}:F> (<t:${Math.floor(nextRotationTime.getTime() / 1000)}:R>)`
                            : "Not scheduled",
                        inline: false,
                    },
                    {
                        name: "Last Rotation",
                        value: lastRotationTime
                            ? `<t:${Math.floor(lastRotationTime.getTime() / 1000)}:R>`
                            : "Never",
                        inline: true,
                    },
                    { name: "Category", value: currentChannel && currentChannel.parentId ? `<#${currentChannel.parentId}>` : "N/A", inline: true },
                    { name: "Chat", value: currentChannel ? `<#${currentChannel.id}>` : "Not found ❌ (use set_channel)", inline: true },
                    {
                        name: "Current Position",
                        value: currentChannel ? `Position ${currentChannel.position}` : "N/A",
                        inline: true,
                    },
                    {
                        name: "Bot Health",
                        value: `Memory: ${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)}MB\nPing: ${interaction.client.ws.ping}ms`,
                        inline: true,
                    },
                ],
                color: 0x00ff00,
                timestamp: new Date().toISOString(),
                footer: { text: `Bot ID: ${interaction.client.user.id}` }
            };

            await interaction.editReply({ content: notes.join('\n') || undefined, embeds: [statusEmbed] });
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
