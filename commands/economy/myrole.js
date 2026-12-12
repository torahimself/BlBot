const { SlashCommandBuilder } = require('discord.js');
const db = require('../../utils/economy/database.js');
const i18n = require('../../utils/i18n.js');
const allowedChannels = ['1415933682748751923', '1464140979148689550'];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('myrole')
        .setDescription('View your custom role info'),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(lang, allowedChannels));
        }
        const userId = interaction.user.id;
        db.get('SELECT roleId, purchaseDate, expirationDate FROM purchased_roles WHERE ownerId = ?', [userId], async (err, row) => {
            if (err || !row) {
                return interaction.editReply(T('You do not own a custom role. Buy one with **/buy**.', 'لا تملك رتبة خاصة. اشترِ واحدة من **/buy**.')).catch(() => {});
            }
            const role = interaction.guild.roles.cache.get(row.roleId);
            const expiration = new Date(row.expirationDate);
            const now = new Date();
            const daysLeft = Math.max(0, Math.floor((row.expirationDate - now) / (1000 * 60 * 60 * 24)));
            await interaction.editReply({
                embeds: [{
                    title: T('Your custom role', 'رتبتك الخاصة'),
                    fields: [
                        { name: T('Role', 'الرتبة'), value: role ? `<@&${row.roleId}>` : T('Deleted', 'محذوفة'), inline: true },
                        { name: T('Expires', 'تنتهي'), value: `<t:${Math.floor(row.expirationDate / 1000)}:R>`, inline: true },
                        { name: T('Days left', 'الأيام المتبقية'), value: T(`${daysLeft} days`, `${daysLeft} يوم`), inline: true },
                        { name: T('Colour', 'اللون'), value: role ? require('./rolecolor.js').describeRole(role, lang) : '—', inline: true }
                    ],
                    footer: { text: T('Change it: /editrole (name, icon, colour) · /rolecolor (solid, gradient, holographic)', 'لتعديلها: ‎/editrole (الاسم والأيقونة واللون) · ‎/rolecolor (لون واحد، متدرج، هولوغرافيك)') }
                }]
            });
        });
    }
};
