const { SlashCommandBuilder } = require('discord.js');
const shopManager = require('../../utils/economy/shopManager.js');
const { extendRole, getBalance, ROLE_PRICE } = shopManager;
const db = require('../../utils/economy/database.js');

const i18n = require('../../utils/i18n.js');
const roleText = require('../../utils/economy/roleText.js');
const allowedChannels = require('../../utils/cmdChannel.js').IDS;
const EXPIRATION_WARNING_MS = 24 * 60 * 60 * 1000; // matches shopManager's warning window

module.exports = {
    data: new SlashCommandBuilder()
        .setName('extendrole')
        .setDescription(`Extend your custom role for 30 more days (${ROLE_PRICE} coins) when it's close to expiring`),
    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(lang, allowedChannels));
        }

        const userId = interaction.user.id;

        const roleData = await new Promise((resolve, reject) => {
            db.get('SELECT roleId, expirationDate FROM purchased_roles WHERE ownerId = ?', [userId], (err, row) => {
                if (err) reject(err); else resolve(row);
            });
        });

        if (!roleData) {
            return interaction.editReply(T('❌ You do not own a custom role.', '❌ لا تملك رتبة خاصة.'));
        }

        const timeLeft = roleData.expirationDate - Date.now();

        if (timeLeft <= 0) {
            return interaction.editReply(T('❌ Your role has already expired. Buy a new one with `/buy`.', '❌ انتهت رتبتك بالفعل. اشترِ واحدة جديدة من `/buy`.'));
        }

        if (timeLeft > EXPIRATION_WARNING_MS) {
            const hoursLeft = Math.ceil(timeLeft / (60 * 60 * 1000));
            return interaction.editReply(T(`❌ Your role isn't close to expiring yet (**${hoursLeft}h** left). You can only extend it in its last 24 hours.`, `❌ رتبتك لم تقترب من الانتهاء بعد (باقي **${hoursLeft} ساعة**). يمكنك التمديد فقط في آخر 24 ساعة.`));
        }

        const balance = await getBalance(userId);
        if (balance < ROLE_PRICE) {
            return interaction.editReply(T(`❌ You need **${ROLE_PRICE}** coins to extend. You have **${balance}**.`, `❌ تحتاج **${ROLE_PRICE}** عملة للتمديد، ولديك **${balance}**.`));
        }

        const result = await extendRole(roleData.roleId, userId);
        if (result.success) {
            const newExpiry = Date.now() + (30 * 24 * 60 * 60 * 1000);
            await interaction.editReply({ content: T(`✅ Your role <@&${roleData.roleId}> has been extended for 30 days! New expiry: <t:${Math.floor(newExpiry / 1000)}:R>`, `✅ تم تمديد رتبتك <@&${roleData.roleId}> 30 يومًا! تنتهي الآن <t:${Math.floor(newExpiry / 1000)}:R>`), allowedMentions: { parse: [] } });
        } else {
            await interaction.editReply(`❌ ${roleText.localize(lang, result.message)}`);
        }
    }
};
