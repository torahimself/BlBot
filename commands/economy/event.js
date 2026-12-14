const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const events = require('../../utils/economy/engine/events.js');
const views = require('../../utils/economy/engine/views.js');
const i18n = require('../../utils/i18n.js');

// Delete this file (or set events.current to null in
// utils/economy/engine/settings.js) once the event is over.

const TOP_ID = 'evt:top';

/** The /event reply: embed + progress picture (when the canvas library is there) + a Top 10 button. */
async function eventPayload(userId, lang) {
  const summary = await events.summary(userId);
  if (!summary) return null;
  let png = null;
  try { png = await require('../../utils/ui/eventCard.js').eventCard(summary, lang); } catch (err) { console.error('[Event] card failed:', err.message); }
  const T = i18n.T(lang);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(TOP_ID).setLabel(T('Top 10', 'أفضل 10')).setEmoji('🏆').setStyle(ButtonStyle.Secondary),
  );
  return {
    embeds: [views.eventEmbed(summary, lang, { withImage: !!png })],
    files: png ? [new AttachmentBuilder(png, { name: 'event.png' })] : [],
    components: summary.phase === 'upcoming' ? [] : [row],
    allowedMentions: { parse: [] },
  };
}

/** The leaderboard, shown only to whoever asked (so it never replaces anyone's /event message). */
async function topPayload(userId, lang) {
  const summary = await events.summary(userId);
  if (!summary) return null;
  const [rows, mine] = await Promise.all([events.leaderboard(summary.ev, 10), events.rankOf(userId, summary.ev)]);
  return { embeds: [views.eventTopEmbed(summary, rows, mine, lang)], allowedMentions: { parse: [] } };
}

module.exports = {
  // The command only exists while an event is running (settings.events.current). Loader skips it otherwise.
  isEnabled: () => !!events.current(),
  data: new SlashCommandBuilder()
    .setName('event')
    .setDescription(`Show the current server event: your ${events.current() ? events.unitOf().name : 'points'} ${events.current() ? events.unitOf().emoji : ''} and the community progress`.replace(/\s+/g, ' ').trim())
    .addStringOption((o) => o.setName('view').setDescription('What to show (default: the event)').setRequired(false)
      .addChoices({ name: 'Event', value: 'event' }, { name: 'Top 10', value: 'top' })),

  async execute(interaction) {
    const lang = i18n.of(interaction);
    const view = interaction.options.getString('view') || 'event';
    const payload = view === 'top' ? await topPayload(interaction.user.id, lang) : await eventPayload(interaction.user.id, lang);
    if (!payload) return interaction.editReply(lang === 'ar' ? 'لا توجد فعالية الآن.' : 'There is no event right now.');
    await interaction.editReply(payload);
  },

  TOP_ID,
  async handleButton(interaction) {
    const lang = i18n.of(interaction);
    const payload = await topPayload(interaction.user.id, lang);
    if (!payload) return interaction.reply({ content: lang === 'ar' ? 'لا توجد فعالية الآن.' : 'There is no event right now.', flags: 64 });
    return interaction.reply({ ...payload, flags: 64 });
  },
};
