const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const dbx = require('../../utils/economy/engine/dbx.js');
const blocklist = require('../../utils/blocklist.js');
const i18n = require('../../utils/i18n.js');

// The full member list is asked for at most every 10 minutes; joins and leaves in between keep it right.
const REFRESH_MS = 10 * 60 * 1000;
let fetchedAt = 0;

/** (userId) → is this person still in the server? Everyone counts when Discord won't give the list. */
async function memberCheck(guild) {
  if (Date.now() - fetchedAt > REFRESH_MS) {
    try {
      await guild.members.fetch();
      fetchedAt = Date.now();
    } catch (err) {
      console.error('[TopCoins] could not load the member list:', err.message);
      return () => true;
    }
  }
  return (id) => guild.members.cache.has(id);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('topcoins')
    .setDescription('Show the top 10 richest players in the server'),

  async execute(interaction) {
    const T = i18n.T(i18n.of(interaction));
    const [all, isHere] = await Promise.all([
      dbx.all(`SELECT userId, balance FROM users WHERE balance > 0${blocklist.sqlExclude()} ORDER BY balance DESC, userId`),
      memberCheck(interaction.guild),
    ]);
    const rows = all.filter((r) => isHere(r.userId));
    if (!rows.length) return interaction.editReply(T('❌ No data yet.', '❌ لا توجد بيانات بعد.'));

    const coins = (n) => `**${Number(n).toLocaleString('en-US')}** ${T('coins', 'عملة')}`;
    const medals = ['🥇', '🥈', '🥉'];
    const lines = rows.slice(0, 10).map((r, i) => `${medals[i] || `**#${i + 1}**`} <@${r.userId}> — ${coins(r.balance)}`);

    const at = rows.findIndex((r) => r.userId === interaction.user.id);
    lines.push('', at < 0
      ? T('You have no coins yet. Chat, join voice or try /daily.', 'ليس لديك عملات بعد. تكلّم أو ادخل الصوت أو جرّب /daily.')
      : `${T('Your rank:', 'ترتيبك:')} **#${at + 1}** ${T('of', 'من')} ${rows.length} — ${coins(rows[at].balance)}`);

    const embed = new EmbedBuilder()
      .setTitle(T('💰 Top 10 richest members', '💰 أغنى 10 أعضاء'))
      .setDescription(lines.join('\n'))
      .setColor(0xFFD700)
      .setTimestamp();
    await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
  },
  _reset: () => { fetchedAt = 0; },
};
