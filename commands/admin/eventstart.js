// /eventstart — staff start an event that is set to start by hand (settings: startAt: 'manual').
// It runs durationDays from that moment; the shop set to 'event:<id>' opens (and closes) with it.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const events = require('../../utils/economy/engine/events.js');
const eventStart = require('../../utils/economy/engine/eventStart.js');
const i18n = require('../../utils/i18n.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('eventstart')
    .setDescription('Start the postponed event now (admin) / ابدأ الفعالية المؤجلة الآن (للإدارة)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    const T = i18n.T(i18n.of(interaction));
    if (!interaction.member.permissions.has('Administrator')) return interaction.editReply(T('❌ Only admins can start the event.', '❌ فقط الإدارة تستطيع بدء الفعالية.'));
    const ev = events.current();
    if (!ev) return interaction.editReply(T('❌ No event is set up.', '❌ لا توجد فعالية مُعدّة.'));
    const name = (i18n.of(interaction) === 'ar' && ev.nameAr) || ev.name;
    if (!events.isManual(ev)) return interaction.editReply(T(`❌ ${name} has a fixed date in the settings, so it starts by itself.`, `❌ ${name} لها موعد ثابت في الإعدادات، فتبدأ تلقائيًا.`));
    if (events.startKnown(ev)) {
      const { startAt, endAt } = events.window(ev);
      return interaction.editReply(T(`ℹ️ ${name} already started <t:${Math.floor(startAt / 1000)}:R> and ends <t:${Math.floor(endAt / 1000)}:F>.`,
        `ℹ️ ${name} بدأت <t:${Math.floor(startAt / 1000)}:R> وتنتهي <t:${Math.floor(endAt / 1000)}:F>.`));
    }
    eventStart.set(ev.id, Date.now());
    await events.getState(ev).catch(() => {});
    const { endAt } = events.window(ev);
    console.log(`[Event] ${ev.id} started by ${interaction.user.id}`);
    await interaction.editReply(T(`✅ ${ev.emoji} ${name} has started! It runs ${ev.durationDays} days and ends <t:${Math.floor(endAt / 1000)}:F>.`,
      `✅ ${ev.emoji} بدأت ${name}! تستمر ${ev.durationDays} أيام وتنتهي <t:${Math.floor(endAt / 1000)}:F>.`));
  },
};
