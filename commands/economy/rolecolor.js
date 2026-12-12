const { SlashCommandBuilder } = require('discord.js');
const { getActiveRoleForOwner, setRoleColorStyle, roleColorStyle, guildHasEnhancedColors, intToHex } = require('../../utils/economy/shopManager.js');
const i18n = require('../../utils/i18n.js');
const roleText = require('../../utils/economy/roleText.js');
const allowedChannels = ['1415933682748751923', '1464140979148689550'];

// /rolecolor — switch your custom role between Solid, Gradient and Holographic. Free.
module.exports = {
    ephemeral: true,
    data: new SlashCommandBuilder()
        .setName('rolecolor')
        .setDescription('Change your custom role colour style: solid, gradient or holographic (free)')
        .addStringOption(o => o.setName('style').setDescription('Colour style').setRequired(true).addChoices(
            { name: 'Solid (one colour)', value: 'solid' },
            { name: 'Gradient (two colours)', value: 'gradient' },
            { name: 'Holographic (Discord shimmer)', value: 'holographic' },
        ))
        .addStringOption(o => o.setName('color').setDescription('First colour, like #FF8A1F (empty = keep the current one)').setMinLength(6).setMaxLength(7))
        .addStringOption(o => o.setName('color2').setDescription('Second colour for Gradient, like #FFD36B (empty = a lighter shade)').setMinLength(6).setMaxLength(7)),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(lang, allowedChannels));
        }
        const row = await getActiveRoleForOwner(interaction.user.id).catch(() => null);
        if (!row) return interaction.editReply(T('You do not own a custom role. Buy one with **/buy**.', 'لا تملك رتبة خاصة. اشترِ واحدة من **/buy**.'));

        const style = interaction.options.getString('style');
        const c1 = interaction.options.getString('color');
        const c2 = interaction.options.getString('color2');
        const result = await setRoleColorStyle(interaction, row.roleId, style, c1, c2);
        let msg = roleText.localize(lang, result.message);
        if (result.success && style === 'holographic' && (c1 || c2)) msg += T('\n-# Holographic always uses Discord\'s own shimmer colours, so the colours you typed were not used.', '\n-# الهولوغرافيك يستخدم دائمًا ألوان ديسكورد اللامعة، لذلك لم تُستخدم الألوان التي كتبتها.');
        if (result.success && style === 'solid' && c2) msg += T('\n-# A solid role has one colour, so the second colour was not used.', '\n-# الرتبة بلون واحد، لذلك لم يُستخدم اللون الثاني.');
        return interaction.editReply({ content: msg, allowedMentions: { parse: [] } });
    },
    // exported for /myrole
    describeRole(role, lang = 'en') {
        if (!role) return '—';
        const T = i18n.T(lang);
        const st = roleColorStyle(role), c = role.colors || {};
        if (st === 'holographic') return T('Holographic ✨', 'هولوغرافيك ✨');
        if (st === 'gradient') return `${T('Gradient', 'متدرج')} ${intToHex(c.primaryColor)} → ${intToHex(c.secondaryColor)}`;
        return `${T('Solid', 'لون واحد')} ${intToHex(c.primaryColor || 0)}`;
    },
};
