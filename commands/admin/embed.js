// /embed — the embed maker (administrators only). The panel itself lives in utils/embedMaker.
//   /embed create channel:…  open the maker for that channel (or carry on with your unfinished embed for it)
//   /embed edit               pick an unfinished or posted embed from a list (post:<message link> for an old one)
const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType } = require('discord.js');
const maker = require('../../utils/embedMaker/index.js');

module.exports = {
  ephemeral: true,
  pictures: false,          // the panel shows the real embed, never a drawn picture of it
  data: new SlashCommandBuilder()
    .setName('embed')
    .setDescription('Embed maker (administrators only)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand(s => s.setName('create').setDescription('Build an embed and post it in a channel')
      .addChannelOption(o => o.setName('channel').setDescription('Where it will be posted').setRequired(true).addChannelTypes(...maker.CHANNELS)))
    .addSubcommand(s => s.setName('edit').setDescription('Change an embed: shows a list to pick from')
      .addStringOption(o => o.setName('post').setDescription('Not needed. Only for old posts: the message link').setRequired(false))),

  async execute(interaction) {
    // Hiding the command can be overridden in Server Settings → Integrations, so the permission is checked here too.
    if (!maker.isAdmin(interaction)) return interaction.editReply('❌ Only administrators can use the embed maker.');
    if (interaction.options.getSubcommand() === 'edit') {
      const link = interaction.options.getString('post');
      return link ? maker.openEdit(interaction, link) : maker.openList(interaction);
    }
    return maker.openNew(interaction, interaction.options.getChannel('channel').id);
  },
};
