const { SlashCommandBuilder, ActionRowBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const db = require('../../utils/economy/database.js');
const i18n = require('../../utils/i18n.js');
const allowedChannels = ['1415933682748751923', '1464140979148689550'];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('editrole')
        .setDescription('Edit your custom role name, icon, or colour (use /rolecolor for gradient / holographic)'),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.reply({ content: i18n.onlyIn(lang, allowedChannels), flags: 64 });
        }
        const userId = interaction.user.id;
        db.get('SELECT roleId FROM purchased_roles WHERE ownerId = ?', [userId], async (err, row) => {
            if (err || !row) {
                return interaction.reply({ content: T('You do not own a custom role. Buy one with **/buy**.', 'لا تملك رتبة خاصة. اشترِ واحدة من **/buy**.'), flags: 64 }).catch(() => {});
            }
            const modal = new ModalBuilder()
                .setCustomId(`editRoleModal_${row.roleId}`)
                .setTitle(T('Edit your custom role', 'تعديل رتبتك الخاصة'));
            const nameInput = new TextInputBuilder()
                .setCustomId('newName')
                .setLabel(T('New name (leave blank to keep)', 'الاسم الجديد (اتركه فارغًا للإبقاء)'))
                .setStyle(TextInputStyle.Short)
                .setRequired(false);
            const iconInput = new TextInputBuilder()
                .setCustomId('newIcon')
                .setLabel(T('New icon link (any image URL)', 'رابط الأيقونة الجديدة (أي رابط صورة)'))
                .setStyle(TextInputStyle.Short)
                .setRequired(false);
            const colorInput = new TextInputBuilder()
                .setCustomId('newColor')
                .setLabel(T('New colour (#RRGGBB, blank = keep)', 'اللون الجديد (#RRGGBB، فارغ = بدون تغيير)'))
                .setStyle(TextInputStyle.Short)
                .setRequired(false);
            // Second colour turns the role into a gradient (needs server boost level 2).
            const color2Input = new TextInputBuilder()
                .setCustomId('newColor2')
                .setLabel(T('Second colour for a gradient (optional)', 'لون ثانٍ للتدرّج (اختياري)'))
                .setPlaceholder(T('#RRGGBB — leave blank for a solid colour', '#RRGGBB — اتركه فارغًا للون واحد'))
                .setStyle(TextInputStyle.Short)
                .setRequired(false);
            modal.addComponents(
                new ActionRowBuilder().addComponents(nameInput),
                new ActionRowBuilder().addComponents(iconInput),
                new ActionRowBuilder().addComponents(colorInput),
                new ActionRowBuilder().addComponents(color2Input)
            );
            await interaction.showModal(modal).catch((e) => console.error('[editrole] modal failed:', e.message));
        });
    }
};
