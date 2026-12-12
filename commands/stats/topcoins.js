const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../utils/economy/database.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('topcoins')
    .setDescription('Show the top 10 richest players in the server'),

  async execute(interaction) {
    const rows = await new Promise((resolve, reject) => {
      db.all(
        `SELECT userId, balance FROM users WHERE 1=1${require('../../utils/blocklist.js').sqlExclude()} ORDER BY balance DESC LIMIT 10`,
        [],
        (err, rows) => { if (err) reject(err); else resolve(rows); }
      );
    });

    const i18n = require('../../utils/i18n.js');
    const T = i18n.T(i18n.of(interaction));
    if (!rows || rows.length === 0) {
      return interaction.editReply(T('❌ No data yet.', '❌ لا توجد بيانات بعد.'));
    }

    const medals = ['🥇', '🥈', '🥉'];
    const lines = rows.map((row, i) => {
      const medal = medals[i] || `**#${i + 1}**`;
      return `${medal} <@${row.userId}> — **${Number(row.balance || 0).toLocaleString('en-US')}** ${T('coins', 'عملة')}`;
    });

    const embed = new EmbedBuilder()
      .setTitle(T('💰 Top 10 richest members', '💰 أغنى 10 أعضاء'))
      .setDescription(lines.join('\n'))
      .setColor(0xFFD700)
      .setTimestamp();

    await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
  },
};
