const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const tracker = require('../../utils/twitterTracker.js');
const staff = require('../../utils/staffText.js');

// The X accounts whose new posts the bot shares (utils/twitterTracker.js). Administrators only.
module.exports = {
    pictures: false,
    ephemeral: true,
    data: new SlashCommandBuilder()
        .setName('xaccounts')
        .setDescription('X accounts the bot follows (admin only)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(s => s.setName('list').setDescription('Show the accounts'))
        .addSubcommand(s => s.setName('add').setDescription('Follow another account')
            .addStringOption(o => o.setName('username').setDescription('@name or a link to the profile').setRequired(true).setMaxLength(100))
            .addStringOption(o => o.setName('name').setDescription('Name shown on its posts (empty = the @name)').setMaxLength(50)))
        .addSubcommand(s => s.setName('remove').setDescription('Stop following an account')
            .addStringOption(o => o.setName('username').setDescription('Pick one from the list').setRequired(true).setAutocomplete(true))),

    async autocomplete(interaction) {
        if (!interaction.memberPermissions || !interaction.memberPermissions.has('Administrator')) return interaction.respond([]);
        const typed = String(interaction.options.getFocused() || '').toLowerCase().replace(/^@/, '');
        await interaction.respond(tracker.listAccounts()
            .filter(a => a.username.toLowerCase().includes(typed) || a.displayName.toLowerCase().includes(typed))
            .slice(0, 25).map(a => ({ name: `@${a.username} (${a.displayName})`, value: a.username })));
    },

    async execute(interaction) {
        if (!interaction.member.permissions.has('Administrator')) return interaction.editReply(staff.fail('Only administrators can use this command.'));
        const sub = interaction.options.getSubcommand();

        if (sub === 'list') {
            const all = tracker.listAccounts();
            return interaction.editReply(staff.reply({
                title: '🐦 X accounts', color: staff.COLORS.blue,
                text: all.map(a => `• **${a.displayName}** · [@${a.username}](https://x.com/${a.username})`).join('\n') || 'None yet. Add one with `/xaccounts add`.',
                footer: `${all.length} account${all.length === 1 ? '' : 's'}`,
            }));
        }

        const username = tracker.cleanUsername(interaction.options.getString('username'));
        if (!username) return interaction.editReply(staff.fail('That is not an X name. Write it like `@name` or paste the profile link.'));
        const result = sub === 'add'
            ? tracker.addAccount(username, interaction.options.getString('name'))
            : tracker.removeAccount(username);
        if (!result.ok) return interaction.editReply(staff.fail(result.message));
        await interaction.editReply(staff.reply({
            title: sub === 'add' ? '🐦 X account added' : '🐦 X account removed',
            color: sub === 'add' ? staff.COLORS.green : staff.COLORS.red,
            lines: [['Account', `[@${result.account.username}](https://x.com/${result.account.username})`], ['Name', result.account.displayName], ['Accounts now', tracker.listAccounts().length]],
            footer: sub === 'add' ? 'Its newest post appears within a few minutes, then every new one.' : '',
        }));
    },
};
