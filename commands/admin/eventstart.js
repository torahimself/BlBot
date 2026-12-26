// /eventstart — staff start an event that is set to start by hand (settings: startAt: 'manual').
// It runs durationDays from that moment; the shop set to 'event:<id>' opens (and closes) with it.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const events = require('../../utils/economy/engine/events.js');
const eventStart = require('../../utils/economy/engine/eventStart.js');
const staff = require('../../utils/staffText.js');

module.exports = {
  pictures: false,
  data: new SlashCommandBuilder()
    .setName('eventstart')
    .setDescription('Start the postponed event now (admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    if (!interaction.member.permissions.has('Administrator')) return interaction.editReply(staff.fail('Only admins can start the event.'));
    const ev = events.current();
    if (!ev) return interaction.editReply(staff.fail('No event is set up.'));
    if (!events.isManual(ev)) return interaction.editReply(staff.fail(`${ev.name} has a fixed date in the settings, so it starts by itself.`));
    const at = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
    if (events.startKnown(ev)) {
      const { startAt, endAt } = events.window(ev);
      return interaction.editReply(`ℹ️ ${ev.name} already started ${at(startAt, 'R')} and ends ${at(endAt, 'F')}.`);
    }
    eventStart.set(ev.id, Date.now());
    await events.getState(ev).catch(() => {});
    const { endAt } = events.window(ev);
    console.log(`[Event] ${ev.id} started by ${interaction.user.id}`);
    await interaction.editReply(staff.reply({
      title: `${ev.emoji} ${ev.name} has started`,
      color: staff.COLORS.green,
      lines: [['Runs for', `${ev.durationDays} days`], ['Ends', at(endAt, 'F')]],
    }));
  },
};
