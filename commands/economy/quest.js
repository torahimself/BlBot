const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const quests = require('../../utils/economy/engine/quests.js');
const i18n = require('../../utils/i18n.js');
const { timeLeft } = require('../../utils/timeLeft.js');
const allowedChannels = require('../../utils/cmdChannel.js').IDS;

const bar = (done, goal, size = 12) => { const n = Math.floor((done / goal) * size); return '🟩'.repeat(n) + '⬛'.repeat(size - n); };

module.exports = {
  onlyIn: allowedChannels,
  data: new SlashCommandBuilder()
    .setName('quest')
    .setDescription('Your quest for today and its reward'),

  async execute(interaction) {
    const lang = i18n.of(interaction), T = i18n.T(lang);
    const q = await quests.today(interaction.user.id);
    const left = timeLeft(q.endsAt - Date.now(), lang);
    const embed = new EmbedBuilder().setColor(q.done ? 0x22C55E : 0x9B59B6)
      .setTitle(T('🗺️ Today\'s quest', '🗺️ مهمة اليوم'))
      .setDescription([
        `${quests.EMOJI[q.kind]} **${quests.describe(q, lang)}**`,
        `${bar(q.done ? q.goal : q.progress, q.goal)}  ${q.done ? q.goal : q.progress} / ${q.goal}`,
        '',
        q.done
          ? T(`✅ Done. You got **${q.reward}** coins.`, `✅ أكملتها وحصلت على **${q.reward}** عملة.`)
          : T(`💰 Reward: **${q.reward}** coins, paid by itself.`, `💰 الجائزة: **${q.reward}** عملة، تصلك تلقائيًا.`),
      ].join('\n'))
      .setFooter({ text: T(`New quest in ${left}`, `مهمة جديدة بعد ${left}`) });
    await interaction.editReply({ embeds: [embed] });
  },
};
