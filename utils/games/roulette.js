'use strict';
// روليت — elimination roulette (Fizbo style).
//
// Every round a wheel spins and picks ONE remaining player (decided on the
// server before the animation). The chosen player must pick:
//   • طرد لاعب   — choose who to kick (private select menu)
//   • طرد عشوائي — kick a random other player
//   • انسحاب     — leave the game himself
// No answer within `pickMs` (15 s) → the chosen player is kicked himself.
// The last player standing wins the pot.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const cfg = require('./config.js');
const wheel = require('./wheel.js');

const U = (interaction) => require('../i18n.js').T(require('../i18n.js').of(interaction));   // private replies: the clicker's language
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Colour name + emoji for wheel colour index 0–11 (same order as wheel.COLORS).
const COLOR_INFO = [
  ['🔴', 'أحمر'], ['🔵', 'أزرق'], ['🟢', 'أخضر'], ['🟠', 'برتقالي'], ['🟣', 'بنفسجي'], ['🟤', 'بني'],
  ['🩷', 'وردي'], ['🩵', 'سماوي'], ['🟡', 'أصفر'], ['🩶', 'رمادي'], ['🍏', 'ليموني'], ['🔷', 'نيلي'],
];

const rngOf = (s) => (s.options && s.options.rng) || Math.random;
const alive = (s) => s.ids.filter(id => s.data.alive.has(id));
// Colours only exist on the wheel picture itself; no message ever names a player's colour.
const tag = (s, id) => s.mention(id);

// Every component carries the turn number (":<n>") so a button from an earlier turn can never act on the current one.
function buttons(s, n, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`pg:${s.id}:rkick:${n}`).setLabel(s.T('Kick a player', 'طرد لاعب')).setEmoji('🎯').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`pg:${s.id}:rrand:${n}`).setLabel(s.T('Random kick', 'طرد عشوائي')).setEmoji('🎲').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`pg:${s.id}:rleave:${n}`).setLabel(s.T('Leave', 'انسحاب')).setEmoji('🚪').setStyle(ButtonStyle.Danger).setDisabled(disabled),
  );
}

function pickMenu(s, chosen, n, T) {
  const opts = alive(s).filter(id => id !== chosen).slice(0, 25).map(id => ({
    label: `${s.data.num.get(id)} – ${s.name(id)}`.slice(0, 100),
    value: id,
  }));
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`pg:${s.id}:rsel:${n}`).setPlaceholder(T('Choose who to kick...', 'اختر من تريد طرده...')).addOptions(opts)
  );
}

// Avatar URL of a player (png, 128px) from the bot's user cache/API; null when unavailable.
async function avatarUrlOf(s, id) {
  try {
    const client = s.channel && s.channel.client;
    if (!client || !client.users) return null;
    const u = client.users.cache.get(id) || await client.users.fetch(id);
    return u && u.displayAvatarURL ? u.displayAvatarURL({ extension: 'png', size: 128, forceStatic: true }) : null;
  } catch (_) { return null; }
}

function pickRandom(s, list) {
  return list[Math.floor(rngOf(s)() * list.length)];
}

// Removes players who left the server while the game was running.
async function dropGone(s) {
  const guild = s.channel && s.channel.guild;
  if (!guild || !guild.members || typeof guild.members.fetch !== 'function') return;
  for (const id of alive(s)) {
    try { await guild.members.fetch(id); }
    catch (err) {
      if (err && (err.code === 10007 || err.code === 10013)) {      // Unknown Member / Unknown User
        s.data.alive.delete(id);
        await s.channel.send({ content: s.T(`🚪 ${s.mention(id)} left the server and was removed from the game.`, `🚪 ${s.mention(id)} غادر السيرفر وتم استبعاده من اللعبة.`), allowedMentions: { parse: [] } }).catch(() => {});
      }
    }
  }
}

async function start(s) {
  const r = cfg.roulette;
  s.data.num = new Map();
  s.data.color = new Map();
  s.data.alive = new Set(s.ids);
  s.data.turn = null;
  s.ids.forEach((id, i) => { s.data.num.set(id, i + 1); s.data.color.set(id, i % 12); s.markActive(id); });

  // No introduction and no list of colours: the first wheel spins right away.
  let round = 0;
  while (s.status === 'running') {
    await dropGone(s);
    if (s.status !== 'running') return;
    const left = alive(s);
    if (left.length <= 1) break;
    round++;
    const chosen = pickRandom(s, left);                         // decided before the animation
    const slots = await Promise.all(left.map(async id => ({
      num: s.data.num.get(id), colorIdx: s.data.color.get(id), name: s.name(id), avatarUrl: await avatarUrlOf(s, id),
    })));
    const g = await wheel.render({ slots, selected: left.indexOf(chosen) });
    const file = () => new AttachmentBuilder(g.buffer, { name: 'wheel.gif' });

    // ── Two players left: no kicking — whoever the wheel picks wins. ──────
    // The wheel spins WITHOUT naming anybody; the winner is mentioned only after it has stopped.
    if (left.length === 2) {
      const finalEmbed = new EmbedBuilder().setColor(0xF1C40F)
        .setTitle(s.T('🎡 Final round — the wheel is spinning...', '🎡 الجولة الأخيرة — العجلة تدور...'))
        .setDescription(s.T('Only two players left, so whoever the wheel picks **wins automatically**!', 'لم يتبقَّ سوى لاعبين، فمن تختاره العجلة **يفوز تلقائيًا**!'))
        .setImage('attachment://wheel.gif');
      await s.channel.send({ embeds: [finalEmbed], files: [file()], allowedMentions: { parse: [] } });
      await sleep(g.spinMs + r.revealPadMs);
      if (s.status !== 'running') return;
      const other = left.find(id => id !== chosen);
      s.data.alive.delete(other);
      await s.channel.send({
        content: s.T(`🎯 The wheel picked ${s.mention(chosen)} — with only two players left, they **win automatically**!\n💀 **Out:** ${s.mention(other)}`, `🎯 وقع الاختيار على ${s.mention(chosen)} — وبما أنه لم يتبقَّ سوى لاعبين فهو **يفوز تلقائيًا**!\n💀 **خرج من اللعبة:** ${s.mention(other)}`),
        allowedMentions: { users: [chosen] },
      });
      break;
    }

    // ── Normal turn ───────────────────────────────────────────────────────
    // 1) the wheel spins with NO mention (a mention now would spoil who was picked);
    // 2) once it has stopped, a second message mentions the chosen player and carries the three buttons.
    const spinEmbed = new EmbedBuilder().setColor(0xE74C3C)
      .setTitle(s.T(`🎡 Round ${round} — ${left.length} players left`, `🎡 الجولة ${round} — ${left.length} لاعبين متبقين`))
      .setDescription(s.T('The wheel is spinning...', 'العجلة تدور...'))
      .setImage('attachment://wheel.gif');
    await s.channel.send({ embeds: [spinEmbed], files: [file()], allowedMentions: { parse: [] } });
    await sleep(g.spinMs + r.revealPadMs);
    if (s.status !== 'running') return;

    const turn = { n: round, chosen, resolved: false, decision: null, done: null, timer: null };
    const decided = new Promise(res => { turn.done = res; });
    turn.resolve = (decision) => {                               // the ONLY way a turn is resolved
      if (turn.resolved) return false;
      turn.resolved = true; turn.decision = decision;
      if (turn.timer) { clearTimeout(turn.timer); s.timers.delete(turn.timer); }
      turn.done();
      return true;
    };
    s.data.turn = turn;                                          // set BEFORE sending: clicks are valid from the first moment
    const deadline = Date.now() + r.pickMs;
    const msg = await s.channel.send({
      content: s.T(`🎯 ${s.mention(chosen)} — **your turn!** Choose what to do.\n⏳ You have until <t:${Math.floor(deadline / 1000)}:R> or you are kicked yourself!`, `🎯 ${s.mention(chosen)} — **الدور عليك!** اختر ماذا تفعل.\n⏳ لديك حتى <t:${Math.floor(deadline / 1000)}:R> وإلا ستُطرد أنت من اللعبة!`),
      components: [buttons(s, turn.n)],
      allowedMentions: { users: [chosen] },
    });
    if (!turn.resolved) {
      turn.timer = setTimeout(() => turn.resolve({ kind: 'timeout' }), r.pickMs);
      s.timers.add(turn.timer);
    }

    await decided;
    s.data.turn = null;
    if (s.status !== 'running') return;

    // Resolve the decision. The chosen player can never be the victim of a kick.
    const d = turn.decision;
    const others = left.filter(id => id !== chosen && s.data.alive.has(id));
    let victim, text;
    if (d.kind === 'pick' && others.includes(d.target)) {
      victim = d.target;
      text = s.T(`🎯 ${s.mention(chosen)} chose to kick ${tag(s, victim)}!`, `🎯 ${s.mention(chosen)} اختار طرد ${tag(s, victim)}!`);
    } else if (d.kind === 'random' && others.length) {
      victim = pickRandom(s, others);
      text = s.T(`🎲 ${s.mention(chosen)} chose a random kick… and ${s.mention(victim)} is out!`, `🎲 ${s.mention(chosen)} اختار الطرد العشوائي… وخرج ${s.mention(victim)}!`);
    } else if (d.kind === 'leave') {
      victim = chosen;
      text = s.T(`🚪 ${s.mention(chosen)} left the game!`, `🚪 ${s.mention(chosen)} انسحب من اللعبة!`);
    } else {
      victim = chosen;
      text = s.T(`⌛ ${s.mention(chosen)} didn't answer within ${Math.round(r.pickMs / 1000)} seconds… so they were kicked!`, `⌛ ${s.mention(chosen)} لم يرد خلال ${Math.round(r.pickMs / 1000)} ثانية… فتم طرده من اللعبة!`);
    }
    s.data.alive.delete(victim);
    await msg.edit({ components: [buttons(s, turn.n, true)], allowedMentions: { parse: [] } }).catch(() => {});
    const remaining = alive(s);
    await s.channel.send({
      content: s.T(`${text}\n💀 **Out:** ${s.mention(victim)} · Left: ${remaining.length}`, `${text}\n💀 **خرج من اللعبة:** ${s.mention(victim)} · المتبقون: ${remaining.length}`),
      allowedMentions: { parse: [] },
    });
    if (remaining.length > 1) await sleep(r.pauseMs);
  }

  if (s.status !== 'running') return;
  const winner = alive(s)[0];
  const done = await s.finish({ winners: winner ? [winner] : [], active: s.ids });
  if (!done) return;
  await s.channel.send({
    content: s.T(`🏆 **Elimination wheel winner:** ${s.mention(winner)} 🎉${done.noteText}`, `🏆 **الفائز في روليت الطرد:** ${s.mention(winner)} 🎉${done.noteText}`),
    allowedMentions: { parse: [] },
  });
}

async function onComponent(s, interaction, action) {
  const t = s.data.turn;
  const uid = interaction.user.id;
  const T = U(interaction);
  const refuse = (content) => interaction.reply({ content, flags: 64, allowedMentions: { parse: [] } });
  const [act, token] = String(action).split(':');
  if (!['rkick', 'rrand', 'rleave', 'rsel'].includes(act)) return refuse(T('⌛ This button is no longer available.', '⌛ هذا الزر لم يعد متاحًا.'));
  // A component from an earlier turn (or one without a token) never acts on the current turn.
  if (!t || t.resolved || String(t.n) !== token) return refuse(T('⌛ This turn is over.', '⌛ انتهى هذا الدور.'));
  if (uid !== t.chosen) return refuse(T(`❌ It's not your turn — it's ${s.mention(t.chosen)}'s.`, `❌ هذا الدور ليس لك — الدور على ${s.mention(t.chosen)}.`));

  if (act === 'rkick') {
    return interaction.reply({ content: T('🎯 Choose the player to kick:', '🎯 اختر اللاعب الذي تريد طرده:'), components: [pickMenu(s, uid, t.n, T)], flags: 64 });
  }
  if (act === 'rsel') {
    const target = interaction.values && interaction.values[0];
    if (!target || target === uid || !s.data.alive.has(target)) {
      return interaction.update({ content: T('❌ That player is not available — press «Kick a player» again.', '❌ هذا اللاعب غير متاح — اضغط «طرد لاعب» مرة أخرى.'), components: [] });
    }
    if (!t.resolve({ kind: 'pick', target })) return interaction.update({ content: T('⌛ This turn is over.', '⌛ انتهى هذا الدور.'), components: [] });
    return interaction.update({ content: T(`✅ You chose to kick ${s.name(target)}.`, `✅ اخترت طرد ${s.name(target)}.`), components: [] });
  }
  if (!t.resolve({ kind: act === 'rrand' ? 'random' : 'leave' })) return refuse(T('⌛ This turn is over.', '⌛ انتهى هذا الدور.'));
  await interaction.deferUpdate().catch(() => {});
}

// Called when the session ends (win, abort, crash): lets a game loop that is
// waiting for the chosen player's decision finish instead of hanging.
function cleanup(s) {
  const t = s.data && s.data.turn;
  if (t && !t.resolved) t.resolve({ kind: 'timeout' });
}

module.exports = {
  type: 'roulette', title: 'روليت الطرد', emoji: '🎡', min: cfg.roulette.min, max: cfg.roulette.max,
  titleEn: 'Elimination wheel', blurbEn: 'The wheel picks a player, who kicks someone, kicks at random or leaves. Last one standing wins!',
  blurb: 'تدور العجلة وتختار لاعبًا، وهو يقرر طرد لاعب أو طرد عشوائي أو الانسحاب. آخر لاعب يبقى يفوز!',
  start, onComponent, cleanup, COLOR_INFO,
};
