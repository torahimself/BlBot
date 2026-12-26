const { SlashCommandBuilder } = require('discord.js');
const trades = require('../../utils/economy/trades.js');
const i18n = require('../../utils/i18n.js');
const allowedChannels = require('../../utils/cmdChannel.js').IDS;

module.exports = {
  onlyIn: allowedChannels,
  data: new SlashCommandBuilder()
    .setName('trade')
    .setDescription('Trade coins with another member')
    .addUserOption((o) => o.setName('user').setDescription('Who to trade with').setRequired(true))
    .addIntegerOption((o) => o.setName('give').setDescription('Coins you give').setRequired(true).setMinValue(0).setMaxValue(trades.WEEKLY_LIMIT))
    .addIntegerOption((o) => o.setName('want').setDescription('Coins you want back (empty = none)').setMinValue(0).setMaxValue(trades.WEEKLY_LIMIT)),

  async execute(interaction) {
    const lang = i18n.of(interaction), T = i18n.T(lang);
    const say = (content) => interaction.editReply({ content, allowedMentions: { parse: [] } });
    const from = interaction.user.id, target = interaction.options.getUser('user');
    const give = interaction.options.getInteger('give'), want = interaction.options.getInteger('want') || 0;

    if (target.id === from) return say(T('❌ You cannot trade with yourself.', '❌ لا يمكنك التبادل مع نفسك.'));
    if (target.bot) return say(T('❌ You cannot trade with a bot.', '❌ لا يمكنك التبادل مع بوت.'));
    if (!give && !want) return say(T('❌ Enter how many coins you give or want.', '❌ اكتب كم عملة تعطي أو تريد.'));
    if (trades.inOffer(from) || trades.inOffer(target.id)) {
      return say(T('⏳ One of you already has an open trade. Finish or cancel it first.', '⏳ أحدكما لديه تبادل مفتوح. أكملوه أو ألغوه أولًا.'));
    }
    const p = await trades.problem({ from, to: target.id, give, want });
    if (p) return say(trades.problemText(p, lang, from));

    const t = trades.open({ from, to: target.id, give, want, lang });
    t.message = await interaction.editReply(trades.offerPayload(t));
  },
};
