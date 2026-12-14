const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { activeTrades, createTrade, cancelTrade } = require('../../utils/economy/tradeManager.js');
const { getBalance } = require('../../utils/economy/shopManager.js');
const i18n = require('../../utils/i18n.js');
const allowedChannels = ['1415933682748751923', '1464140979148689550'];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('trade')
        .setDescription('Trade coins with another user')
        .addUserOption(option => option.setName('user').setDescription('User to trade with').setRequired(true))
        .addIntegerOption(option => option.setName('offer').setDescription('Amount of coins you offer').setRequired(true).setMinValue(0)),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(lang, allowedChannels));
        }

        const initiator = interaction.user;
        const target = interaction.options.getUser('user');
        if (target.id === initiator.id) {
            return interaction.editReply(T('❌ You cannot trade with yourself.', '❌ لا يمكنك التبادل مع نفسك.'));
        }
        if (target.bot) {
            return interaction.editReply(T('❌ You cannot trade with a bot.', '❌ لا يمكنك التبادل مع بوت.'));
        }

        const initiatorOffer = interaction.options.getInteger('offer');
        const initiatorBalance = await getBalance(initiator.id);
        if (initiatorOffer > initiatorBalance) {
            return interaction.editReply(T(`❌ You only have ${initiatorBalance} coins. You cannot offer ${initiatorOffer}.`, `❌ لديك ${initiatorBalance} عملة فقط، لا يمكنك عرض ${initiatorOffer}.`));
        }

        // Check if either user is already in a trade
        let activeTradeExists = false;
        for (const trade of activeTrades.values()) {
            if (trade.initiatorId === initiator.id || trade.targetId === initiator.id ||
                trade.initiatorId === target.id || trade.targetId === target.id) {
                activeTradeExists = true;
                break;
            }
        }
        if (activeTradeExists) {
            return interaction.editReply(T('❌ One of you is already in a trade. Wait for it to finish first.', '❌ أحدكما في تبادل آخر بالفعل. انتظر حتى ينتهي.'));
        }

        const trade = createTrade(initiator.id, target.id, initiatorOffer);
        trade.lang = lang;   // the public trade message follows the language of whoever started it
        const row = new ActionRowBuilder()
            .addComponents(
                new ButtonBuilder()
                    .setCustomId(`trade_accept_${trade.id}`)
                    .setLabel(T('Accept trade', 'قبول التبادل'))
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(`trade_decline_${trade.id}`)
                    .setLabel(T('Decline', 'رفض'))
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId(`trade_cancel_${trade.id}`)
                    .setLabel(T('Cancel', 'إلغاء'))
                    .setStyle(ButtonStyle.Secondary)
            );

        const msg = await interaction.editReply({
            content: T(`🤝 ${initiator} wants to trade with ${target} and offers **${initiatorOffer}** coins.\n${target}, do you accept? *(expires <t:${Math.floor((Date.now() + 120000) / 1000)}:R>)*`,
                       `🤝 ${initiator} يريد التبادل مع ${target} ويعرض **${initiatorOffer}** عملة.\n${target}، هل تقبل؟ *(ينتهي <t:${Math.floor((Date.now() + 120000) / 1000)}:R>)*`),
            components: [row],
            allowedMentions: { users: [target.id] }
        });

        trade.channelId = interaction.channelId;
        trade.messageId = msg.id;
        // Nobody finished within 2 minutes: say so and take the buttons away.
        trade.onExpire = async () => {
            const m = await interaction.channel.messages.fetch(msg.id).catch(() => null);
            if (m) await m.edit({ content: T(`⌛ Trade expired: ${initiator} and ${target} didn't finish within 2 minutes. No coins were moved.`, `⌛ انتهى وقت التبادل بين ${initiator} و ${target} خلال دقيقتين. لم يُنقل أي شيء.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
        };
    }
};
