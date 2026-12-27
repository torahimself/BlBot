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
    return `${++n}. ${c.name} | ${TYPE[c.type] || 'other'}${c.nsfw ? ' | 18+' : ''} | ${c.id}${rule ? ` | AI rule: ${[rule.task, rule.cleanPictures && 'clean pictures'].filter(Boolean).join(', ')}` : ''}${topic ? `\n     topic: ${topic.slice(0, 150)}` : ''}`;
  };
  const blocks = [null, ...cats].map((cat) => {
    const inside = all.filter((c) => c.type !== ChannelType.GuildCategory && (c.parentId || null) === (cat ? cat.id : null)).sort((a, b) => isVoice(a) - isVoice(b) || order(a, b));
    return inside.length ? `== ${cat ? cat.name : 'No category'} ==\n${inside.map(line).join('\n')}` : '';
  }).filter(Boolean);
  return { text: `${guild.name}: rooms\n\n${blocks.join('\n\n')}\n`, count: n };
}

const ago = (ms) => (ms ? `<t:${Math.floor(ms / 1000)}:R>` : 'none since the restart');
const pct = (n) => `${Math.round((n || 0) * 100)}%`;
const SAYS = { keep: 'belongs there, kept', off_topic: 'off topic, would be deleted', wants_adult_rooms: 'wants the +18 rooms, would get the guide', other: 'something else, nothing happens', harmful: 'looks harmful', harmless: 'looks harmless', unclear: 'not sure', fine: 'fine, nothing happens', off_topic_conversation: 'everyday small talk, staff would be told', nsfw_talk: 'harassment or disgusting talk, staff would be told' };

/** /aimod test: what the AI really answers, right now. */
async function runTest(interaction) {
  const aiMod = require('../../utils/aiMod'), scan = require('../../utils/aiMod/scanner.js');
  const message = interaction.options.getString('message'), file = interaction.options.getAttachment('picture');
  if (!message && !file) return interaction.editReply(staff.fail('Give a `message`, a `picture`, or both.'));
  const lines = []; let good = true;
  if (message) {
    const r = await aiMod.tryText(message);
    if (r.answers.some((a) => a[1])) for (const [name, label] of r.answers) lines.push([name, label ? SAYS[label] : 'no answer']);
    else { good = false; lines.push(['Text AI', 'no answer. Check GROQ_API_KEY and /aimod status']); }
    lines.push(['Flagged word in it', r.word || 'none']);
  }
  if (file) {
    const item = aiMod.mediaOf({ attachments: [file] })[0];
    const r = item && await scan.check(item);
    if (r) lines.push(['Picture check', { ok: 'fine', alert: 'not sure, staff would be asked', delete: 'underage content' }[r.action]], ['Pictures looked at', r.frames], ['Sexual', pct(r.sexual)], ['Loli or shota', pct(Math.max(r.scores.loli, r.scores.shota))], ['Child', pct(r.scores.child)]);
    else { good = false; lines.push(['Picture check', item ? `could not check it (${scan.info().status})` : 'that is not a picture or video']); }
  }
  return interaction.editReply(staff.reply({ title: good ? '🧪 The AI answered' : '🧪 Something is not working', color: good ? staff.COLORS.green : staff.COLORS.orange, lines, footer: 'Only a test: nothing was deleted or sent to anyone.' }));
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
    .addSubcommand((s) => s.setName('test').setDescription('Try the AI on a text or a picture (nothing is deleted or sent)')
      .addStringOption((o) => o.setName('message').setDescription('Any text. For a conversation put | between messages').setMaxLength(1500))
      .addAttachmentOption((o) => o.setName('picture').setDescription('A normal picture, GIF or video')))
    .addSubcommand((s) => s.setName('rooms').setDescription('A file with every room in the server')),

  async execute(interaction) {
    if (!interaction.member.permissions.has('Administrator')) return interaction.editReply(staff.fail('Only administrators can use this command.'));
    if (interaction.options.getSubcommand() === 'rooms') {
      await interaction.guild.channels.fetch().catch(() => {});
      const { text, count } = roomList(interaction.guild);
      return interaction.editReply({ content: `📋 ${count} rooms.`, files: [new AttachmentBuilder(Buffer.from('\ufeff' + text, 'utf8'), { name: 'rooms.txt' })] });
    }
    if (interaction.options.getSubcommand() === 'test') return runTest(interaction);
    const c = config.aiMod || {}, scan = require('../../utils/aiMod/scanner.js'), m = scan.info();
    const used = require('../../utils/aiMod/state.js').usage(), ai = require('../../utils/aiMod/textAi.js');
    const models = (c.text.providers || []).flatMap((p) => p.models.map((x) => `${x.id}: ${used[x.id] || 0} of ${x.perDay} today`));
    const report = await require('../../utils/aiMod').textReport(interaction.client);
    await interaction.editReply(staff.reply({
      title: '🛡️ AI moderator', color: report.every((r) => r.ok) && c.enabled && m.status === 'on' && ai.configured() ? staff.COLORS.green : staff.COLORS.orange,
      lines: [
        ['Pictures and videos', c.enabled ? m.status : 'off'],
        ['Checked since restart', `${m.checked} (${m.failed} could not be read, ${m.skipped} skipped, ${m.waiting} waiting)`],
        ['Videos and GIFs', m.ffmpeg ? 'several frames of each' : 'cover only (ffmpeg is missing)'],
        ['Free memory', `${scan.freeMemory()} MB`],
        ['Text check', '\n' + report.map((r) => `${r.ok ? '✅' : '❌'} ${r.line}`).join('\n')],
        ['Last answer from the text AI', ago(ai.lastAnswer())],
        ['Last picture checked', ago(m.last)],
        ['Free requests used', '\n' + models.join('\n')],
      ],
    }));
  },
};
