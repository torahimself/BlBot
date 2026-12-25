const { SlashCommandBuilder } = require('discord.js');
const gifting = require('../../utils/economy/gifting.js');
const allowedChannels = require('../../utils/cmdChannel.js').IDS;

const num = (n) => Number(n).toLocaleString('en-US');
const HOW = {
    title: 'It now shows next to their name.',
    theme: 'They can equip it in **/profile → Customize → Theme**.',
    background: 'They can equip it in **/profile → Customize → Background**.',
    frame: 'They can equip it in **/profile → Customize → Avatar & frame**.',
    extra: 'They can wear it in **/profile → Customize → Sticker**.',
};
const HOW_AR = {
    title: 'يظهر الآن بجانب اسمه.',
    theme: 'يمكنه استخدامه من **/profile ← تخصيص ← الثيم**.',
    background: 'يمكنه استخدامها من **/profile ← تخصيص ← الخلفية**.',
    frame: 'يمكنه استخدامه من **/profile ← تخصيص ← الصورة والإطار**.',
    extra: 'يمكنه وضعه من **/profile ← تخصيص ← الملصق**.',
};
const i18n = require('../../utils/i18n.js');
const shopText = require('../../utils/economy/shopText.js');
const kindOf = (lang, k) => (lang === 'ar' ? gifting.KIND_LABEL_AR : gifting.KIND_LABEL)[k] || k;
// Arabic for gifting.js's English error lines.
function errAr(lang, m) {
    if (lang !== 'ar' || !m) return m;
    const table = [
        [/^❌ Pick someone to give it to\.$/, '❌ اختر شخصًا لتعطيه الهدية.'],
        [/^❌ Bots can't receive gifts\.$/, '❌ البوتات لا تستقبل الهدايا.'],
        [/^❌ You can't gift yourself\.$/, '❌ لا يمكنك إهداء نفسك.'],
        [/^❌ Pick one of your potions from the list\.$/, '❌ اختر إحدى جرعاتك من القائمة.'],
        [/^❌ That potion is not in your inventory any more\.$/, '❌ هذه الجرعة لم تعد في حقيبتك.'],
        [/^❌ That item does not exist\. Pick one from the list\.$/, '❌ هذا العنصر غير موجود. اختر من القائمة.'],
        [/^✅ (<@\d+>) already owns (.+)\. You were not charged\.$/, '✅ $1 يملك $2 بالفعل. لم يتم خصم شيء.'],
        [/^✅ (<@\d+>) already owns (.+)\.$/, '✅ $1 يملك $2 بالفعل.'],
        [/^❌ You need (\*\*[\d,]+\*\*) coins for (.+)\. You have (\*\*[\d,]+\*\*)\.$/, '❌ تحتاج $1 عملة لشراء $2. لديك $3.'],
        [/^⚠️ Something went wrong — you were not charged\.$/, '⚠️ حدث خطأ — لم يتم خصم أي شيء.'],
        [/^❌ Pick one of your shop items from the list\.$/, '❌ اختر أحد عناصرك من القائمة.'],
        [/^❌ You don't own (.+)\.$/, '❌ أنت لا تملك $1.'],
        [/^🔒 (\*\*.+\*\*) is closed, so this item can't be bought right now — but its owner can still give theirs away\.$/, '🔒 $1 مغلق، فلا يمكن شراء هذا العنصر الآن، لكن من يملكه يستطيع إهداءه.'],
        [/^⚠️ Nothing was moved — please try again\.$/, '⚠️ لم يتم نقل أي شيء — حاول مرة أخرى.'],
    ];
    for (const [re, ar] of table) if (re.test(m)) return m.replace(re, ar);
    return m;
}
const plainEmoji = (e) => (e && !String(e).startsWith('ico:') ? e + ' ' : '');

// /gift — give someone a potion, buy them a shop item, or hand over a shop item you own.
module.exports = {
    data: new SlashCommandBuilder()
        .setName('gift')
        .setDescription('Send someone a gift: a potion, a card colour, background, frame or title')
        .addSubcommand(s => s.setName('potion').setDescription('Give one of your unused boost potions')
            .addUserOption(o => o.setName('user').setDescription('Who gets it').setRequired(true))
            .addStringOption(o => o.setName('potion').setDescription('Which potion').setRequired(true).setAutocomplete(true)))
        .addSubcommand(s => s.setName('buy').setDescription('Buy a shop item as a present (you pay, they get it)')
            .addUserOption(o => o.setName('user').setDescription('Who gets it').setRequired(true))
            .addStringOption(o => o.setName('item').setDescription('Which item').setRequired(true).setAutocomplete(true)))
        .addSubcommand(s => s.setName('give').setDescription('Hand over a shop item you own (it leaves your account)')
            .addUserOption(o => o.setName('user').setDescription('Who gets it').setRequired(true))
            .addStringOption(o => o.setName('item').setDescription('Which of your items').setRequired(true).setAutocomplete(true))),

    async autocomplete(interaction) {
        const sub = interaction.options.getSubcommand(false);
        const q = String(interaction.options.getFocused() || '').toLowerCase();
        const lang = i18n.of(interaction), T = i18n.T(lang);
        let choices = [];
        if (sub === 'potion') {
            const pots = await gifting.myPotions(interaction.user.id);
            choices = pots.map(p => ({ name: `${gifting.potionLabel(p)}`, value: String(p.id) }));
            if (!choices.length) choices = [{ name: T('You have no potions to give', 'ليس لديك جرعات لإهدائها'), value: 'none' }];
        } else if (sub === 'buy') {
            const owned = new Set(await gifting.giftableOwned(interaction.user.id).then(l => l.map(i => i.id)).catch(() => []));
            choices = gifting.buyableItems().map(i => ({ alt: i.name, name: `${shopText.nameOf(i, lang)} — ${num(i.price)} ${T('coins', 'عملة')} (${kindOf(lang, i.kind)})${owned.has(i.id) ? T(' · you own one', ' · تملك واحدًا') : ''}`, value: i.id }));
        } else if (sub === 'give') {
            choices = (await gifting.giftableOwned(interaction.user.id)).map(i => ({ alt: i.name, name: `${shopText.nameOf(i, lang)} (${kindOf(lang, i.kind)})`, value: i.id }));
            if (!choices.length) choices = [{ name: T('You have no shop items to give — try /gift buy', 'ليس لديك عناصر لإهدائها — جرّب /gift buy'), value: 'none' }];
        }
        choices = choices.filter(c => c.value === 'none' || `${c.name} ${c.alt || ''}`.toLowerCase().includes(q)).slice(0, 25).map(c => ({ name: c.name.slice(0, 100), value: c.value }));
        await interaction.respond(choices);
    },

    async execute(interaction) {
        const lang = i18n.of(interaction), T = i18n.T(lang);
        if (!allowedChannels.includes(interaction.channelId)) {
            return interaction.editReply(i18n.onlyIn(i18n.of(interaction), allowedChannels));
        }
        const sub = interaction.options.getSubcommand();
        const to = interaction.options.getUser('user');
        const from = interaction.user;
        const mentions = { users: [to.id] };

        if (sub === 'potion') {
            const r = await gifting.giftPotion(from.id, to, interaction.options.getString('potion'));
            if (!r.ok) return interaction.editReply({ content: errAr(lang, shopText.localise(r.error, r.item, lang)), allowedMentions: { parse: [] } });
            return interaction.editReply({ content: T(`🎁 ${from} gave ${to} a **${r.label}** potion! Use it from **/inventory**.`, `🎁 ${from} أهدى ${to} جرعة **${r.label}**! استخدمها من **/inventory**.`), allowedMentions: mentions });
        }
        if (sub === 'buy') {
            const r = await gifting.buyFor(from.id, to, interaction.options.getString('item'));
            if (!r.ok) return interaction.editReply({ content: errAr(lang, shopText.localise(r.error, r.item, lang)), allowedMentions: { parse: [] } });
            return interaction.editReply({ content: T(`🎁 ${from} bought ${to} ${plainEmoji(r.item.emoji)}**${shopText.nameOf(r.item, lang)}**! ${HOW[r.item.kind] || ''}\n-# ${from.username} paid ${num(r.item.price)} coins · they have ${num(r.balance)} left`, `🎁 ${from} اشترى لـ ${to} ${plainEmoji(r.item.emoji)}**${shopText.nameOf(r.item, lang)}**! ${HOW_AR[r.item.kind] || ''}\n-# دفع ${from.username} ${num(r.item.price)} عملة · تبقّى لديه ${num(r.balance)}`), allowedMentions: mentions });
        }
        if (sub === 'give') {
            const r = await gifting.giveOwned(from.id, to, interaction.options.getString('item'));
            if (!r.ok) return interaction.editReply({ content: errAr(lang, shopText.localise(r.error, r.item, lang)), allowedMentions: { parse: [] } });
            return interaction.editReply({ content: T(`🎁 ${from} gave ${to} their ${plainEmoji(r.item.emoji)}**${shopText.nameOf(r.item, lang)}**! ${HOW[r.item.kind] || ''}`, `🎁 ${from} أعطى ${to} ${plainEmoji(r.item.emoji)}**${shopText.nameOf(r.item, lang)}** الخاص به! ${HOW_AR[r.item.kind] || ''}`), allowedMentions: mentions });
        }
    },
};
