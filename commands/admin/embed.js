// /embed — the embed maker (administrators only). The panel itself lives in utils/embedMaker.
//   /embed create          open the maker (or carry on with your unfinished one)
//   /embed edit post:…     change something the maker posted earlier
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
    .addSubcommand(s => s.setName('create').setDescription('Build an embed and post it in a channel'))
    .addSubcommand(s => s.setName('edit').setDescription('Change an embed you posted before')
      .addStringOption(o => o.setName('post').setDescription('Pick a post, or paste its message link').setRequired(true).setAutocomplete(true))),

  async execute(interaction) {
    // Hiding the command can be overridden in Server Settings → Integrations, so the permission is checked here too.
    if (!maker.isAdmin(interaction)) return interaction.editReply('❌ Only administrators can use the embed maker.');
    if (interaction.options.getSubcommand() === 'edit') return maker.openEdit(interaction, interaction.options.getString('post'));
    return maker.openNew(interaction);
  },

  async autocomplete(interaction) {
    if (!maker.isAdmin(interaction)) return interaction.respond([]);
    return interaction.respond(maker.listPosts(interaction.guild, interaction.options.getFocused()));
  },
};
