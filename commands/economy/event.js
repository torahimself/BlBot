const { SlashCommandBuilder } = require('discord.js');
const events = require('../../utils/economy/engine/events.js');
const views = require('../../utils/economy/engine/views.js');

// Delete this file (or set events.current to null in
// utils/economy/engine/settings.js) once the event is over.
module.exports = {
  // The command only exists while an event is running (settings.events.current). Loader skips it otherwise.
  isEnabled: () => !!events.current(),
  data: new SlashCommandBuilder()
    .setName('event')
    .setDescription(`Show the current server event: your ${events.current() ? events.unitOf().name : 'points'} ${events.current() ? events.unitOf().emoji : ''} and the community progress`.replace(/\s+/g, ' ').trim()),

  async execute(interaction) {
    const lang = require('../../utils/i18n.js').of(interaction);
    const summary = await events.summary(interaction.user.id);
    if (!summary) return interaction.editReply(lang === 'ar' ? 'لا توجد فعالية الآن.' : 'There is no event right now.');
    await interaction.editReply({ embeds: [views.eventEmbed(summary, lang)], allowedMentions: { parse: [] } });
  },
};
