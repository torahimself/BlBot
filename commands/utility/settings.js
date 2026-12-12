// /settings — a member's own bot settings: language (English / العربية) and random-drop DMs.
// Only you can see the panel. Every change is saved at once.
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const i18n = require('../../utils/i18n.js');
const drops = require('../../utils/economy/engine/drops.js');

async function panel(userId, note = '') {
  await i18n.init();
  const lang = i18n.of(userId);
  const T = i18n.T(lang);
  const picked = i18n.hasChosen(userId);
  let dm = true;
  try { dm = await drops.getDmPref(userId); } catch (_) { dm = true; }

  const embed = new EmbedBuilder().setColor(0x5865F2)
    .setTitle(T('⚙️ Your settings', '⚙️ إعداداتك'))
    .setDescription(T(
      'Only you can see this. Changes are saved straight away.',
      'هذه اللوحة تظهر لك وحدك، وأي تغيير يُحفظ فورًا.'))
    .addFields(
      {
        name: T('🌐 Language', '🌐 اللغة'),
        value: `**${i18n.NAMES[lang]}**${picked ? '' : T(` *(server default — you have not picked one yet)*`, ` *(لغة السيرفر الافتراضية — لم تختر لغة بعد)*`)}\n` +
          T('-# Used for /help, /profile, /inventory, the shop, the casino and every game you start. Games still accept answers in both languages.',
            '-# تُستخدم في ‎/help و‎/profile و‎/inventory والمتجر والكازينو وكل لعبة تبدأها. الألعاب تقبل الإجابات باللغتين دائمًا.'),
      },
      {
        name: T('🎁 Random-drop DMs', '🎁 رسائل الهدايا العشوائية'),
        value: dm ? T('🔔 **On** — I message you when you find a drop.', '🔔 **مفعّلة** — أرسل لك رسالة خاصة عندما تجد هدية.')
          : T('🔕 **Off** — you still get your drops (see **/inventory**), just no message.', '🔕 **متوقفة** — ستحصل على هداياك (انظر **/inventory**) لكن بدون رسالة.'),
      },
    );

  const langMenu = new StringSelectMenuBuilder().setCustomId(`set:lang:${userId}`).setPlaceholder(T('Choose a language…', 'اختر اللغة…'))
    .addOptions(
      { label: 'English', value: 'en', emoji: '🇬🇧', default: picked && lang === 'en', description: 'Use the bot in English' },
      { label: 'العربية', value: 'ar', emoji: '🇸🇦', default: picked && lang === 'ar', description: 'استخدم البوت بالعربية' },
      { label: T(`Server default (${i18n.NAMES[i18n.DEFAULT]})`, `لغة السيرفر (${i18n.NAMES[i18n.DEFAULT]})`), value: 'auto', emoji: '🌐', default: !picked },
    );
  const dmBtn = new ButtonBuilder().setCustomId(`set:dm:${userId}`)
    .setLabel(dm ? T('Turn drop DMs off', 'إيقاف رسائل الهدايا') : T('Turn drop DMs on', 'تفعيل رسائل الهدايا'))
    .setEmoji(dm ? '🔕' : '🔔').setStyle(ButtonStyle.Secondary);
  const helpBtn = new ButtonBuilder().setCustomId(`help:${lang}:${userId}`).setLabel(T('Open /help', 'فتح ‎/help')).setEmoji('📖').setStyle(ButtonStyle.Primary);

  return {
    content: note || null,
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(langMenu), new ActionRowBuilder().addComponents(dmBtn, helpBtn)],
    allowedMentions: { parse: [] },
  };
}

module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder()
    .setName('settings')
    .setDescription('Your bot settings: language (English / العربية) and drop notifications')
    .addStringOption(o => o.setName('language').setDescription('Switch language right away / غيّر اللغة مباشرة').setRequired(false)
      .addChoices({ name: 'English', value: 'en' }, { name: 'العربية', value: 'ar' }, { name: 'Server default / الافتراضي', value: 'auto' })),

  async execute(interaction) {
    const quick = interaction.options.getString('language');
    let note = '';
    if (quick) {
      const lang = await i18n.set(interaction.user.id, quick === 'auto' ? null : quick);
      note = i18n.tr(lang, `✅ Language set to **${i18n.NAMES[lang]}**.`, `✅ تم تغيير اللغة إلى **${i18n.NAMES[lang]}**.`);
    }
    await interaction.editReply(await panel(interaction.user.id, note));
  },

  /** Panel components: customId "set:<lang|dm>:<userId>". */
  async handle(interaction) {
    const [, action, owner] = String(interaction.customId).split(':');
    const uid = interaction.user.id;
    if (owner !== uid) {
      return interaction.reply({ content: i18n.tr(i18n.of(uid), '❌ This panel is not yours — use **/settings**.', '❌ هذه اللوحة ليست لك — استخدم **/settings**.'), flags: 64 });
    }
    let note = '';
    try {
      if (action === 'lang' && interaction.values) {
        const v = interaction.values[0];
        const lang = await i18n.set(uid, v === 'auto' ? null : v);
        note = i18n.tr(lang, `✅ Language set to **${i18n.NAMES[lang]}**.`, `✅ تم تغيير اللغة إلى **${i18n.NAMES[lang]}**.`);
      } else if (action === 'dm') {
        const on = !(await drops.getDmPref(uid));
        await drops.setDmPref(uid, on);
        note = i18n.tr(i18n.of(uid), on ? '🔔 Drop DMs are on.' : '🔕 Drop DMs are off.', on ? '🔔 تم تفعيل رسائل الهدايا.' : '🔕 تم إيقاف رسائل الهدايا.');
      }
    } catch (err) {
      console.error('[Settings] save failed:', err);
      note = i18n.tr(i18n.of(uid), '⚠️ Could not save that — please try again.', '⚠️ تعذّر الحفظ — حاول مرة أخرى.');
    }
    await interaction.update(await panel(uid, note));
  },
  panel,
};
