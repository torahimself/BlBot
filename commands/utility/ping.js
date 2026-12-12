const { SlashCommandBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Check bot latency'),

    async execute(interaction) {
        // interaction is already deferred by interactionCreate
        const apiLatency = Math.round(interaction.client.ws.ping);

        // Calculate round-trip latency
        const startTime = Date.now();
        await interaction.editReply('🏓 …');
        const endTime = Date.now();
        const roundTripLatency = endTime - startTime;

        await interaction.editReply({
            content: require('../../utils/i18n.js').of(interaction) === 'ar'
                ? `🏓 البوت يعمل!\n📡 زمن الرد: ${roundTripLatency}ms\n🔧 زمن الاتصال: ${apiLatency}ms`
                : `🏓 Pong!\n📡 Round-trip: ${roundTripLatency}ms\n🔧 API latency: ${apiLatency}ms`
        });
    },
};
