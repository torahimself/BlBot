const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const config = require('../../config.js');
const mediaRooms = require('../../utils/mediaRooms.js');
const { getRiyadhYearMonth, riyadhMonthStartUTC } = require('../../utils/dateHelpers.js');

const ts = (d) => `<t:${Math.floor(d.getTime() / 1000)}:F> (<t:${Math.floor(d.getTime() / 1000)}:R>)`;

module.exports = {
  pictures: false,
  data: new SlashCommandBuilder()
    .setName('counter-status')
    .setDescription('Media rooms: next wipes and this month\'s top posters')
    .addBooleanOption(o => o.setName('preview').setDescription('DM the standings so far (no reset)'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  ephemeral: true,

  async execute(interaction) {
    if (!interaction.member.permissions.has('Administrator')) {
      await interaction.editReply('❌ You do not have permission to use this command!');
      return;
    }
    const cfg = config.mediaRooms;
    if (!cfg || !cfg.enabled) return interaction.editReply('⏸️ Media rooms are off (config.mediaRooms.enabled).');

    const now = new Date();
    const key = mediaRooms.monthKey(now);
    const { year, month } = getRiyadhYearMonth(now);
    const nextReport = new Date(riyadhMonthStartUTC(year, month + 1).getTime() + 60 * 60 * 1000);

    const rooms = mediaRooms.activeRooms().map(r => `<#${mediaRooms.currentId(r.id)}> · every ${r.everyDays} days · next ${ts(mediaRooms.nextRunTime(r, now))}`);
    if (cfg.countDailyRotation) {
      const guild = interaction.client.guilds.cache.get(config.rotation.serverId);
      const daily = guild && require('../../utils/rotationSystem.js').getCurrentChannel(guild);
      rooms.push(`${daily ? `<#${daily.id}>` : 'Daily chat'} · daily rotation (counted too)`);
    }
    const top = mediaRooms.topPosters(key);

    const embed = new EmbedBuilder()
      .setTitle('📸 Media rooms')
      .setColor(0x00AE86)
      .addFields(
        { name: 'Rooms', value: rooms.join('\n') },
        { name: `Top ${cfg.topCount || 5} so far (saved at each wipe)`, value: top.map((u, i) => `${i + 1}. <@${u.userId}> — ${u.total}`).join('\n') || 'Nothing counted yet this month.' },
        { name: 'Monthly report', value: `DM to <@${cfg.reportUserId}> on ${ts(nextReport)}, then totals reset` },
      )
      .setFooter({ text: 'A post counts if it has a picture, video, GIF or link.' })
      .setTimestamp();

    let note = '';
    if (interaction.options.getBoolean('preview')) {
      try {
        await mediaRooms.sendReport(interaction.client, key, { preview: true });
        note = `✅ Preview sent to <@${cfg.reportUserId}>.`;
      } catch (e) {
        note = `❌ Could not DM <@${cfg.reportUserId}>: ${e.message}`;
      }
    }
    await interaction.editReply({ content: note || undefined, embeds: [embed] });
  },
};
