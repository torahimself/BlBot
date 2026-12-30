'use strict';
// مافيا — point-and-click mafia (no DMs needed).
//   • «اعرف دورك»  shows your role privately (only you see it)
//   • Night: «استخدم قدرتك» opens a private menu — mafia pick a victim, the
//     doctor protects someone, the detective investigates. Citizens get a
//     look-alike menu that does nothing, so clicking it gives nothing away.
//   • Day: the dead player is announced, everyone talks, then votes with a menu.
//     Votes are secret until the vote ends, then a picture shows who voted for whom.
// Winners: the town when no mafia is left; the mafia when they are as many as the rest.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, EmbedBuilder } = require('discord.js');
const cfg = require('./config.js');
const voteCard = require('./voteCard.js');

const m = cfg.mafia;
const ROLES = {
  mafia:     { ar: 'مافيا',  en: 'Mafia',     emoji: '🔪', team: 'mafia', blurb: 'اقتل مواطنًا كل ليلة دون أن يكشفك أحد. اعرف زملاءك من القائمة.', blurbEn: 'Kill a citizen every night without being caught. Your partners are listed below.' },
  doctor:    { ar: 'طبيب',   en: 'Doctor',    emoji: '🩺', team: 'town',  blurb: 'اختر كل ليلة لاعبًا لتحميه من القتل (لا يمكنك حماية نفس الشخص ليلتين متتاليتين).', blurbEn: 'Every night pick a player to protect from the kill (not the same person two nights in a row).' },
  detective: { ar: 'محقق',   en: 'Detective', emoji: '🕵️', team: 'town',  blurb: 'اختر كل ليلة لاعبًا لتعرف هل هو مافيا أم لا.', blurbEn: 'Every night pick a player to find out whether they are mafia.' },
  citizen:   { ar: 'مواطن',  en: 'Citizen',   emoji: '🧑', team: 'town',  blurb: 'ابحث عن المافيا وصوّت لإقصائهم في النهار.', blurbEn: 'Find the mafia and vote them out during the day.' },
};
const roleName = (s, role) => (s.lang === 'en' ? ROLES[role].en : ROLES[role].ar);
const roleNameL = (lang, role) => (lang === 'en' ? ROLES[role].en : ROLES[role].ar);
const UL = (interaction) => require('../i18n.js').of(interaction);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function mafiaCount(n) { return Math.max(1, Math.floor(n / 4)); }   // 5–7 → 1, 8–11 → 2, 12–15 → 3, 16–19 → 4, 20 → 5

function assignRoles(ids, rng = Math.random) {
  const pool = [...ids];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const roles = new Map();
  const k = mafiaCount(ids.length);
  pool.forEach((id, i) => {
    if (i < k) roles.set(id, 'mafia');
    else if (i === k) roles.set(id, 'doctor');
    else if (i === k + 1) roles.set(id, 'detective');
    else roles.set(id, 'citizen');
  });
  return roles;
}

// 'town' | 'mafia' | null
function winner(alive, roles) {
  const maf = alive.filter(id => roles.get(id) === 'mafia').length;
  const town = alive.length - maf;
  if (maf === 0) return 'town';
  if (maf >= town) return 'mafia';
  return null;
}

// Picks the most-voted target; ties → random among the leaders; no votes → null.
function plurality(votes, rng = Math.random) {
  const counts = new Map();
  for (const t of votes) if (t) counts.set(t, (counts.get(t) || 0) + 1);
  if (!counts.size) return null;
  const top = Math.max(...counts.values());
  const lead = [...counts].filter(([, n]) => n === top).map(([t]) => t);
  return lead[Math.floor(rng() * lead.length)];
}

// Day vote: a tie means NOBODY is eliminated.
function voteResult(votes) {
  const counts = new Map();
  for (const t of votes) if (t && t !== 'skip') counts.set(t, (counts.get(t) || 0) + 1);
  if (!counts.size) return null;
  const top = Math.max(...counts.values());
  const lead = [...counts].filter(([, n]) => n === top);
  return lead.length === 1 ? lead[0][0] : null;
}

function resolveNight({ kill, save }) {
  if (!kill) return { dead: null, saved: false };
  if (save && save === kill) return { dead: null, saved: true };
  return { dead: kill, saved: false };
}

const aliveIds = (s) => s.ids.filter(id => s.data.alive.has(id));

function playerMenu(s, customId, placeholder, ids, extra = []) {
  const opts = ids.map(id => ({ label: s.name(id).slice(0, 90), value: id }));
  for (const e of extra) opts.push(e);
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(opts.slice(0, 25)));
}

function waitFor(s, ms, holder, key) {
  return new Promise((resolve) => {
    holder[key] = resolve;
    s.data.waiting = resolve;          // cleanup() frees a waiting loop when the game is stopped
    const t = setTimeout(resolve, ms);
    s.timers.add(t);
    holder[key + 'Timer'] = t;
  });
}

async function night(s, n) {
  const d = s.data;
  d.night = { kills: new Map(), save: null, probe: null, acted: new Set(), done: null };
  const needed = aliveIds(s).filter(id => ['mafia', 'doctor', 'detective'].includes(d.roles.get(id)));
  d.night.needed = needed;

  const msg = await s.channel.send({
    embeds: [new EmbedBuilder().setColor(0x2C2F33).setTitle(s.T(`🌙 Night ${n}`, `🌙 الليل ${n}`))
      .setDescription(s.T('Darkness falls on the town…\nPress **Use your ability** (everyone presses, citizens too, so nobody is given away).', 'حلّ الظلام على المدينة...\nاضغط **استخدم قدرتك** (الجميع يضغط، حتى المواطنين، حتى لا يُكشف أحد).'))
      .setFooter({ text: s.T(`${Math.round(m.nightMs / 1000)} seconds`, `${Math.round(m.nightMs / 1000)} ثانية`) })],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`pg:${s.id}:act`).setLabel(s.T('Use your ability', 'استخدم قدرتك')).setEmoji('🌙').setStyle(ButtonStyle.Secondary))],
  }).catch(() => null);
  await waitFor(s, m.nightMs, d.night, 'done');
  clearTimeout(d.night.doneTimer); s.timers.delete(d.night.doneTimer);
  if (msg) await msg.edit({ components: [] }).catch(() => {});

  const kill = plurality([...d.night.kills.values()]);
  const res = resolveNight({ kill, save: d.night.save });
  d.lastSave = d.night.save;
  d.night = null;
  return { ...res, target: kill };
}

async function day(s, n, res) {
  const d = s.data;
  let text;
  const head = s.T(`☀️ **Day ${n}**`, `☀️ **النهار ${n}**`);
  if (res.dead) {
    d.alive.delete(res.dead);
    const r = d.roles.get(res.dead);
    text = `${head}\n` + s.T(`💀 ${s.mention(res.dead)} was found dead… they were **${ROLES[r].emoji} ${roleName(s, r)}**.`, `💀 وُجد ${s.mention(res.dead)} مقتولًا... وكان **${ROLES[r].emoji} ${roleName(s, r)}**.`);
  } else if (res.saved) {
    text = `${head}\n` + s.T(`🩺 The mafia tried to kill ${s.mention(res.target)}, but **the doctor protected them**! Nobody died.`, `🩺 حاولت المافيا قتل ${s.mention(res.target)} لكن **الطبيب أنقذ الضحية**! لم يمت أحد.`);
  } else {
    text = `${head}\n` + s.T('😴 A quiet night — nobody died.', '😴 مرّت الليلة بسلام — لم يمت أحد.');
  }
  await s.channel.send({ content: text, allowedMentions: { parse: [] } });
  let w = winner(aliveIds(s), d.roles);
  if (w) return w;

  const talk = await s.channel.send({ content: s.T(`💬 **Discussion** (${Math.round(m.talkMs / 1000)} seconds) — who is the mafia?\n👥 Alive: ${aliveIds(s).map(i => s.mention(i)).join(' ')}`, `💬 **النقاش** (${Math.round(m.talkMs / 1000)} ثانية) — من المافيا؟\n👥 الأحياء: ${aliveIds(s).map(i => s.mention(i)).join(' ')}`),
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`pg:${s.id}:votenow`).setLabel(s.T('Vote now (host)', 'ابدأ التصويت (المضيف)')).setEmoji('🗳️').setStyle(ButtonStyle.Primary))],
    allowedMentions: { parse: [] } });
  d.talking = true;
  await new Promise((resolve) => { const t = setTimeout(resolve, m.talkMs); s.timers.add(t); s.data.waiting = resolve; });
  d.talking = false;
  if (talk) Promise.resolve(talk.edit({ components: [] })).catch(() => {});
  if (s.status !== 'running') return null;

  d.vote = { votes: new Map(), done: null };
  const vmsg = await s.channel.send({
    embeds: [new EmbedBuilder().setColor(0xED4245).setTitle(s.T('🗳️ The vote', '🗳️ التصويت')).setDescription(s.T('Pick who to vote out (you can change your vote). Votes stay secret until the vote ends. A tie = nobody is out.', 'اختر من تريد إقصاءه (تستطيع تغيير صوتك). الأصوات سرّية حتى ينتهي التصويت. التعادل = لا أحد يُقصى.')).setFooter({ text: s.T(`${Math.round(m.voteMs / 1000)} seconds`, `${Math.round(m.voteMs / 1000)} ثانية`) })],
    components: [playerMenu(s, `pg:${s.id}:vsel`, s.T('Vote someone out…', 'صوّت لإقصاء...'), aliveIds(s), [{ label: s.T('Skip (nobody)', 'تخطّي (لا أحد)'), value: 'skip' }])],
  }).catch(() => null);
  await waitFor(s, m.voteMs, d.vote, 'done');
  clearTimeout(d.vote.doneTimer); s.timers.delete(d.vote.doneTimer);
  if (vmsg) await vmsg.edit({ components: [] }).catch(() => {});
  if (s.status !== 'running') return null;

  const votes = d.vote.votes;
  const out = voteResult([...votes.values()]);
  d.vote = null;
  if (votes.size) {
    // Who voted for whom, then a short pause before the result is announced.
    await voteCard.sendVotes(s, { alive: aliveIds(s), votes, out, day: n }).catch((err) => console.error('[Party] vote results failed:', err.message));
    if (s.status !== 'running') return null;
    await new Promise((resolve) => { const t = setTimeout(resolve, m.revealMs); s.timers.add(t); s.data.waiting = resolve; });
    if (s.status !== 'running') return null;
  }
  if (out) {
    d.alive.delete(out);
    const r = d.roles.get(out);
    await s.channel.send({ content: s.T(`⚖️ The town voted out ${s.mention(out)} — they were **${ROLES[r].emoji} ${roleName(s, r)}**.`, `⚖️ قرّر الجميع إقصاء ${s.mention(out)} — وكان **${ROLES[r].emoji} ${roleName(s, r)}**.`), allowedMentions: { parse: [] } });
  } else {
    await s.channel.send(s.T('⚖️ Nobody was voted out (a tie or skip).', '⚖️ لم يُقصَ أحد (تعادل أو تخطّي).'));
  }
  return winner(aliveIds(s), d.roles);
}

async function start(s) {
  const d = s.data;
  d.roles = assignRoles(s.ids);
  d.alive = new Set(s.ids);
  d.lastSave = null;
  const k = mafiaCount(s.ids.length);
  await s.channel.send({
    embeds: [new EmbedBuilder().setColor(0x99AAB5).setTitle(s.T('🎭 Mafia', '🎭 مافيا'))
      .setDescription(s.T(`Players: ${s.ids.length} — **${k}** mafia · a doctor · a detective · the rest are citizens.\nPress the button to see your role (only you can see it). The role button works all game long.`, `اللاعبون: ${s.ids.length} — **${k}** مافيا · طبيب · محقق · والبقية مواطنون.\nاضغط الزر لتعرف دورك (يظهر لك وحدك). الزر يعمل طوال اللعبة.`))],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`pg:${s.id}:role`).setLabel(s.T('See your role', 'اعرف دورك')).setEmoji('🎭').setStyle(ButtonStyle.Primary))],
  });
  await new Promise((resolve) => { const t = setTimeout(resolve, 12000); s.timers.add(t); s.data.waiting = resolve; });

  let win = null;
  for (let n = 1; n <= 20 && !win; n++) {
    if (s.status !== 'running') return;
    const res = await night(s, n);
    if (s.status !== 'running') return;
    win = await day(s, n, res);
  }
  if (s.status !== 'running') return;

  const teamWin = win || 'town';
  const winners = s.ids.filter(id => ROLES[d.roles.get(id)].team === teamWin);
  const reveal = s.ids.map(id => `${ROLES[d.roles.get(id)].emoji} ${s.mention(id)} — ${roleName(s, d.roles.get(id))}${d.alive.has(id) ? '' : ' 💀'}`).join('\n');
  // Only players who really played (pressed something) count as active for the event — not everyone in the lobby.
  const fin = await s.finish({ winners, active: s.ids.filter(id => s.players.get(id) && s.players.get(id).active) });
  if (!fin) return;
  await s.channel.send({
    embeds: [new EmbedBuilder().setColor(teamWin === 'town' ? 0x57F287 : 0xED4245)
      .setTitle(teamWin === 'town' ? s.T('🏆 The town wins!', '🏆 فاز المواطنون!') : s.T('🔪 The mafia wins!', '🔪 فازت المافيا!'))
      .setDescription(`${reveal}${fin.noteText}`)],
    allowedMentions: { parse: [] },
  });
}

async function onComponent(s, interaction, action) {
  const d = s.data;
  const uid = interaction.user.id;
  const lang = UL(interaction);
  const T = (en, ar) => (lang === 'en' ? en : ar);    // private replies: the clicker's language

  // The host ends the discussion early; a host who died may still press it.
  if (action === 'votenow') {
    if (uid !== s.hostId && uid !== s.starterId) return interaction.reply({ content: T('❌ Only the host can start the vote early.', '❌ المضيف فقط يستطيع بدء التصويت مبكرًا.'), flags: 64 });
    if (!d.talking) return interaction.reply({ content: T('⌛ The discussion is already over.', '⌛ انتهى النقاش بالفعل.'), flags: 64 });
    d.talking = false;
    await interaction.deferUpdate().catch(() => {});
    if (typeof d.waiting === 'function') d.waiting();
    return;
  }

  if (!s.players.has(uid)) return interaction.reply({ content: T('❌ You are not one of the players.', '❌ أنت لست من اللاعبين.'), flags: 64 });
  s.markActive(uid);

  if (action === 'role') {
    if (!d.roles) return interaction.reply({ content: T('⏳ The game has not started yet.', '⏳ لم تبدأ اللعبة بعد.'), flags: 64 });
    const role = d.roles.get(uid);
    const info = ROLES[role];
    let extra = '';
    if (role === 'mafia') {
      const mates = s.ids.filter(id => d.roles.get(id) === 'mafia' && id !== uid);
      extra = mates.length ? T(`\n🤝 Your partners: ${mates.map(i => `<@${i}>`).join(' ')}`, `\n🤝 زملاؤك: ${mates.map(i => `<@${i}>`).join(' ')}`) : T('\n(You are the only mafia)', '\n(أنت المافيا الوحيد)');
    }
    const dead = d.alive && !d.alive.has(uid) ? T('\n💀 You are out of the game.', '\n💀 أنت خارج اللعبة.') : '';
    return interaction.reply({ content: `${info.emoji} ${T('Your role', 'دورك')}: **${roleNameL(lang, role)}**\n${lang === 'en' ? info.blurbEn : info.blurb}${extra}${dead}`, flags: 64, allowedMentions: { parse: [] } });
  }

  if (action === 'act') {
    if (!d.night) return interaction.reply({ content: T("☀️ It isn't night.", '☀️ ليس وقت الليل.'), flags: 64 });
    if (!d.alive.has(uid)) return interaction.reply({ content: T('💀 You are out of the game.', '💀 أنت خارج اللعبة.'), flags: 64 });
    const role = d.roles.get(uid);
    const targets = aliveIds(s).filter(id => !(role === 'mafia' && d.roles.get(id) === 'mafia'));
    const placeholder = role === 'mafia' ? T('Pick the victim…', 'اختر الضحية...') : role === 'doctor' ? T('Pick who to protect…', 'اختر من تحميه...') : role === 'detective' ? T('Pick who to investigate…', 'اختر من تحقق منه...') : T('Pick a player…', 'اختر لاعبًا...');
    // The doctor cannot pick last night's patient again, so that player is simply not in the list.
    const list = role === 'doctor' ? aliveIds(s).filter(id => id !== d.lastSave) : (role === 'detective' ? aliveIds(s).filter(id => id !== uid) : (role === 'mafia' ? targets : aliveIds(s).filter(id => id !== uid)));
    if (!list.length) return interaction.reply({ content: T('🌙 Nothing to pick tonight.', '🌙 لا يوجد ما تختاره الليلة.'), flags: 64 });
    return interaction.reply({ content: T('🌙 Choose:', '🌙 اختر:'), components: [playerMenu(s, `pg:${s.id}:nsel`, placeholder, list)], flags: 64 });
  }

  if (action === 'nsel') {
    if (!d.night) return interaction.update({ content: T('☀️ The night is over.', '☀️ انتهى الليل.'), components: [] });
    if (!d.alive.has(uid)) return interaction.update({ content: T('💀 You are out of the game.', '💀 أنت خارج اللعبة.'), components: [] });
    const target = interaction.values[0];
    const role = d.roles.get(uid);
    if (!d.alive.has(target)) return interaction.update({ content: T('❌ That player is not in the game.', '❌ هذا اللاعب غير موجود.'), components: [] });
    let msg = T('✅ Your choice is saved.', '✅ تم تسجيل اختيارك.');
    if (role === 'mafia' && d.roles.get(target) !== 'mafia') { d.night.kills.set(uid, target); msg = T(`🔪 You picked ${s.name(target)}.`, `🔪 اخترت ${s.name(target)}.`); }
    else if (role === 'doctor') {
      if (target === d.lastSave) return interaction.update({ content: T('❌ You cannot protect the same person two nights in a row — press the button again.', '❌ لا يمكنك حماية نفس الشخص ليلتين متتاليتين — اضغط الزر مرة أخرى.'), components: [] });
      d.night.save = target; msg = T(`🩺 You will protect ${s.name(target)}.`, `🩺 ستحمي ${s.name(target)}.`);
    } else if (role === 'detective') {
      if (!d.night.probe) {
        d.night.probe = target;
        msg = `🕵️ ${s.name(target)}: **${d.roles.get(target) === 'mafia' ? T('Mafia 🔪', 'مافيا 🔪') : T('not mafia ✅', 'ليس مافيا ✅')}**`;
      } else msg = T('🕵️ You already investigated tonight.', '🕵️ لقد حققت هذه الليلة بالفعل.');
    }
    d.night.acted.add(uid);
    await interaction.update({ content: msg, components: [] });
    if (d.night.needed.every(id => d.night.acted.has(id) || !d.alive.has(id))) { if (d.night.done) d.night.done(); }
    return;
  }

  if (action === 'vsel') {
    if (!d.vote) return interaction.reply({ content: T('⌛ The vote is over.', '⌛ انتهى التصويت.'), flags: 64 });
    if (!d.alive.has(uid)) return interaction.reply({ content: T('💀 The dead do not vote.', '💀 الأموات لا يصوّتون.'), flags: 64 });
    const target = interaction.values[0];
    if (target !== 'skip' && !d.alive.has(target)) return interaction.reply({ content: T('❌ That player is not in the game.', '❌ هذا اللاعب غير موجود.'), flags: 64 });
    const vote = d.vote;                    // the vote may end while the reply is being sent
    vote.votes.set(uid, target);
    // Secret until the vote ends; then the picture shows who voted for whom.
    await interaction.reply({ content: target === 'skip' ? T('✅ You voted to skip.', '✅ صوّتّ للتخطّي.') : T(`✅ You voted against ${s.name(target)}.`, `✅ صوّتّ ضد ${s.name(target)}.`), flags: 64 });
    if (d.vote === vote && aliveIds(s).every(id => vote.votes.has(id))) vote.done();
  }
}

// Session ended (stop, crash, time limit): free whatever the game loop is waiting on.
function cleanup(s) {
  const w = s.data && s.data.waiting;
  if (typeof w === 'function') { s.data.waiting = null; try { w(); } catch (_) { /* ignore */ } }
}

module.exports = {
  type: 'mafia', title: 'مافيا', titleEn: 'Mafia', emoji: '🎭', min: m.min, max: m.max,
  blurb: 'لعبة خداع: المافيا تقتل ليلًا والمواطنون يصوّتون نهارًا. الأدوار سرّية وتُعرض بزر!',
  blurbEn: 'A game of lies: the mafia kills at night, the town votes by day. Roles are secret and shown with a button!',
  start, onComponent, cleanup, assignRoles, winner, plurality, voteResult, resolveNight, mafiaCount, ROLES,
};
