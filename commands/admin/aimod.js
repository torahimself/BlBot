const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, AttachmentBuilder } = require('discord.js');
const config = require('../../config.js');
const staff = require('../../utils/staffText.js');

// AI moderator (utils/aiMod): its state, and a file with every room of the server. Administrators only.
const TYPE = { [ChannelType.GuildText]: 'text', [ChannelType.GuildVoice]: 'voice', [ChannelType.GuildForum]: 'forum', [ChannelType.GuildMedia]: 'media forum', [ChannelType.GuildAnnouncement]: 'announcement', [ChannelType.GuildStageVoice]: 'stage' };

function roomList(guild) {
  const all = [...guild.channels.cache.values()].filter((c) => !(c.isThread && c.isThread()));
  const order = (a, b) => (a.rawPosition || 0) - (b.rawPosition || 0) || (a.id < b.id ? -1 : 1);
  const isVoice = (c) => (c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice ? 1 : 0);
  const cats = all.filter((c) => c.type === ChannelType.GuildCategory).sort(order);
  const { roomRule } = require('../../utils/aiMod');
  let n = 0;
  const line = (c) => {
    const rule = roomRule(c), topic = String(c.topic || '').replace(/\s+/g, ' ').trim();
    return `${++n}. ${c.name} | ${TYPE[c.type] || 'other'}${c.nsfw ? ' | 18+' : ''} | ${c.id}${rule ? ` | AI rule: ${rule.task}` : ''}${topic ? `\n     topic: ${topic.slice(0, 150)}` : ''}`;
  };
  const blocks = [null, ...cats].map((cat) => {
    const inside = all.filter((c) => c.type !== ChannelType.GuildCategory && (c.parentId || null) === (cat ? cat.id : null)).sort((a, b) => isVoice(a) - isVoice(b) || order(a, b));
    return inside.length ? `== ${cat ? cat.name : 'No category'} ==\n${inside.map(line).join('\n')}` : '';
  }).filter(Boolean);
  return { text: `${guild.name}: rooms\n\n${blocks.join('\n\n')}\n`, count: n };
}

module.exports = {
  pictures: false,
  ephemeral: true,
  roomList,
  data: new SlashCommandBuilder()
    .setName('aimod')
    .setDescription('AI moderator (admin only)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('status').setDescription('Is it working, and how much of the free limit is left'))
    .addSubcommand((s) => s.setName('rooms').setDescription('A file with every room in the server')),

  async execute(interaction) {
    if (!interaction.member.permissions.has('Administrator')) return interaction.editReply(staff.fail('Only administrators can use this command.'));
    if (interaction.options.getSubcommand() === 'rooms') {
      await interaction.guild.channels.fetch().catch(() => {});
      const { text, count } = roomList(interaction.guild);
      return interaction.editReply({ content: `📋 ${count} rooms.`, files: [new AttachmentBuilder(Buffer.from('\ufeff' + text, 'utf8'), { name: 'rooms.txt' })] });
    }
    const c = config.aiMod || {}, scan = require('../../utils/aiMod/scanner.js'), m = scan.info();
    const used = require('../../utils/aiMod/state.js').usage(), ai = require('../../utils/aiMod/textAi.js');
    const models = (c.text.providers || []).flatMap((p) => p.models.map((x) => `${x.id}: ${used[x.id] || 0} of ${x.perDay} today`));
    await interaction.editReply(staff.reply({
      title: '🛡️ AI moderator', color: c.enabled && m.status === 'on' && ai.configured() ? staff.COLORS.green : staff.COLORS.orange,
      lines: [
        ['Pictures and videos', c.enabled ? m.status : 'off'],
        ['Checked since restart', `${m.checked} (${m.failed} could not be read, ${m.skipped} skipped, ${m.waiting} waiting)`],
        ['Videos and GIFs', m.ffmpeg ? 'several frames of each' : 'cover only (ffmpeg is missing)'],
        ['Free memory', `${scan.freeMemory()} MB`],
        ['Text AI', ai.configured() ? 'key found' : 'no key: add GROQ_API_KEY to .env and restart'],
        ['Free requests used', '\n' + models.join('\n')],
      ],
    }));
  },
};
