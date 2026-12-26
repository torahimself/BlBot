'use strict';
// Everything a member SEES: the /profile card, the /inventory screen (with the
// "activate a potion" menu) and the /event screen. Pure presentation — the
// numbers all come from the engine modules.
//
//   /profile    coins · titles · milestone progress      (NO potions, NO timers)
//   /inventory  coins · potions · active boosts · weekly usage · activate menu
//   /event      the running event: your points, community progress, rewards

const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const settings = require('./settings');
const icons = require('../../ui/icons.js');
// «emoji + space», or nothing when the emoji is one of BlBot's own pictures that is not an uploaded Discord emoji
const em = (e) => { const t = icons.text(e); return t ? t + ' ' : ''; };
const dbx = require('./dbx');
const fmt = require('./format');
const time = require('./time');
const boosts = require('./boosts');
const activity = require('./activity');
const betting = require('./betting');
const events = require('./events');
const i18n = require('../../i18n.js');
const Tl = (lang) => i18n.T(lang || i18n.DEFAULT);
const arMin = (txt) => String(txt).replace(/(\d+)h/g, '$1س').replace(/(\d+)m/g, '$1د');   // 1h 35m → 1س 35د

const BLURPLE = 0x5865F2;
const MAX_TIER = 10;

// ── Titles ───────────────────────────────────────────────────────────────────

// Finds the display info for a stored title id (milestone or event).
function titleInfo(titleId) {
  const m = /^ms_(text|voice)_(\d+)$/.exec(titleId || '');
  if (m) {
    const tier = settings.milestones[m[1]].tiers[Number(m[2]) - 1];
    return tier ? { kind: 'milestone', track: m[1], n: Number(m[2]), name: tier.name, emoji: tier.emoji } : null;
  }
  if (/^st_/.test(titleId || '')) {
    const s = require('./streaks').info(titleId);
    return s ? { kind: 'streak', name: s.name, emoji: s.emoji, hint: `${s.days}-day streak`, n: s.days } : null;
  }
  if (/^gb_/.test(titleId || '')) {
    const b = require('../../games/badges.js').info(titleId);
    return b ? { kind: 'game', name: b.name, nameAr: b.nameAr, emoji: b.emoji, hint: b.hint } : null;
  }
  if (/^ss_/.test(titleId || '')) return require('../seasonalShop.js').titleInfo(titleId);   // bought in a seasonal shop
  const t = settings.eventTitles[titleId];
  if (t) {
    return {
      kind: 'event', name: t.name, emoji: t.emoji,
      event: { name: t.eventName }, tier: { label: t.tierLabel, emoji: t.tierEmoji },
    };
  }
  return null;
}

async function profileData(userId) {
  const bal = await dbx.get('SELECT balance FROM users WHERE userId = ?', [userId]);
  const tot = await dbx.get('SELECT chars, voiceMinutes FROM act_totals WHERE userId = ?', [userId]);
  const titles = await dbx.all('SELECT titleId, category, earnedAt FROM titles WHERE userId = ?', [userId]);
  const data = {
    balance: bal ? bal.balance : 0,
    chars: tot ? tot.chars : 0,
    voiceMinutes: tot ? tot.voiceMinutes : 0,
    titles,
  };
  // Level, ranks, streak, games, boost (for the picture card). A failure here never breaks the profile.
  try { data.extra = await require('../../ui/profileStats.js').gather(userId, data); } catch (err) { console.error('[Profile] extras failed:', err.message); }
  return data;
}

// Tiers (sorted 1..n) the member has unlocked on a track.
function earnedTiers(data, track) {
  const out = [];
  for (const t of data.titles) {
    const info = titleInfo(t.titleId);
    if (info && info.kind === 'milestone' && info.track === track) out.push(info.n);
  }
  return out.sort((a, b) => a - b);
}

function trackField(track, data, lang) {
  const T = Tl(lang);
  const val = (v) => lang === 'ar' ? (track === 'voice' ? arMin(fmt.minutesText(v)) : `${fmt.num(v)} حرف`) : fmt.trackValueText(track, v);
  const def = settings.milestones[track];
  const total = track === 'voice' ? data.voiceMinutes : data.chars;
  const earned = earnedTiers(data, track);
  const tierCount = earned.length ? earned[earned.length - 1] : 0;

  const lines = earned.map((n) => {
    const t = def.tiers[n - 1];
    return `${fmt.tierStyle(n).badge} **${fmt.roman(n)}** ${t.emoji} ${t.name}`;
  });

  const next = def.tiers[tierCount];
  if (next) {
    const prev = tierCount ? def.tiers[tierCount - 1].threshold : 0;
    const frac = (total - prev) / (next.threshold - prev);
    lines.push(`${lines.length ? '\n' : ''}**${T('Next', 'التالي')}:** ${next.emoji} ${next.name}\n${fmt.bar(frac)} ${val(total)} / ${val(next.threshold)}`);
  } else {
    lines.push(T('\n✅ **Track complete!**', '\n✅ **اكتمل المسار!**'));
  }
  return { name: T(`${def.icon} ${def.label} milestones — ${tierCount}/${def.tiers.length}`, `${def.icon} إنجازات ${track === 'voice' ? 'الصوت' : 'الكتابة'} — ${tierCount}/${def.tiers.length}`), value: lines.join('\n').slice(0, 1024), inline: false };
}

function profileEmbed({ name, avatarUrl, data, lang }) {
  const T = Tl(lang);
  const voiceTiers = earnedTiers(data, 'voice');
  const textTiers = earnedTiers(data, 'text');
  const topVoice = voiceTiers.length ? voiceTiers[voiceTiers.length - 1] : 0;
  const topText = textTiers.length ? textTiers[textTiers.length - 1] : 0;

  const featured = [];
  if (topVoice) { const t = settings.milestones.voice.tiers[topVoice - 1]; featured.push(`${t.emoji} **${t.name}**`); }
  if (topText) { const t = settings.milestones.text.tiers[topText - 1]; featured.push(`${t.emoji} **${t.name}**`); }

  const eventTitles = data.titles
    .map((t) => ({ t, info: titleInfo(t.titleId) }))
    .filter((x) => x.info && x.info.kind === 'event')
    .sort((a, b) => a.t.earnedAt - b.t.earnedAt || a.t.titleId.localeCompare(b.t.titleId));
  for (const x of eventTitles) featured.push(`${em(x.info.emoji)}**${x.info.name}**`);

  const gameBadges = data.titles.map((t) => titleInfo(t.titleId)).filter((i) => i && (i.kind === 'game' || i.kind === 'streak'));

  const embed = new EmbedBuilder()
    .setColor(fmt.tierStyle(Math.min(MAX_TIER, Math.max(topVoice, topText, 1))).color || BLURPLE)
    .setAuthor({ name: T(`${name}'s profile`, `ملف ${name}`), iconURL: avatarUrl || undefined })
    .setDescription(
      `💰 **${T('Coins', 'العملات')}:** ${fmt.num(data.balance)}\n\n` +
      `**${T('Titles', 'الألقاب')}**\n${featured.length ? featured.join('  ·  ') : T('*No titles yet — chat and hang out in voice to earn your first one!*', '*لا توجد ألقاب بعد — تكلم في الشات واجلس في الصوت لتحصل على أول لقب!*')}`
    )
    .addFields(trackField('voice', data, lang), trackField('text', data, lang));

  if (eventTitles.length) {
    embed.addFields({
      name: T('🎟️ Event titles', '🎟️ ألقاب الفعاليات'),
      value: eventTitles.map((x) => `${em(x.info.emoji)}**${x.info.name}** — ${x.info.event.name} · ${em(x.info.tier.emoji)}${x.info.tier.label}`).join('\n').slice(0, 1024),
      inline: false,
    });
  }
  if (data.extra && data.extra.streak) {
    const st = data.extra.streak;
    embed.addFields({ name: T('🔥 Daily streak', '🔥 السلسلة اليومية'), value: T(`**${st.current}** day(s) · best **${st.best}** · level **${data.extra.level ? data.extra.level.level : 0}**`, `**${st.current}** يوم · الأفضل **${st.best}** · المستوى **${data.extra.level ? data.extra.level.level : 0}**`), inline: false });
  }
  if (gameBadges.length) {
    embed.addFields({ name: T('🎮 Game badges', '🎮 أوسمة الألعاب'), value: gameBadges.map((i) => `${em(i.emoji)}**${(lang === 'ar' && i.nameAr) || i.name}**`).join('  ·  ').slice(0, 1024), inline: false });
  }
  embed.setFooter({ text: T(`Counted so far: ${fmt.num(data.chars)} characters · ${fmt.minutesText(data.voiceMinutes)} in voice`, `المحسوب حتى الآن: ${fmt.num(data.chars)} حرف · ${arMin(fmt.minutesText(data.voiceMinutes))} في الصوت`) });
  if (avatarUrl) embed.setThumbnail(avatarUrl);
  return embed;
}

async function buildProfile(userId, name, avatarUrl, lang) {
  return profileEmbed({ name, avatarUrl, data: await profileData(userId), lang });
}

// ── Inventory ────────────────────────────────────────────────────────────────

const INV_PREFIX = 'inv_use_';
// Potion names in the member's language (the English names come from boosts.TYPES).
const potionName = (type, lang) => lang === 'ar' ? ({ text: 'معزز الكتابة', voice: 'معزز الصوت' }[type] || type) : ((boosts.TYPES[type] || {}).label || type);

function groupPotions(rows, type) {
  const counts = new Map();
  for (const r of rows) if (r.type === type) counts.set(r.hours, (counts.get(r.hours) || 0) + 1);
  return [...counts.entries()].sort((a, b) => a[0] - b[0]);
}

/** Everything the inventory screen shows (also drawn as a picture by utils/ui/inventoryCard.js). */
async function inventoryState(userId, now = Date.now()) {
  const [bal, potions, active, usage, usedSolo, usedGroup] = await Promise.all([
    dbx.get('SELECT balance FROM users WHERE userId = ?', [userId]),
    boosts.inventory(userId),
    boosts.activeBoosts(userId, now),
    activity.weeklyUsage(userId, now),
    betting.weeklyUsed(userId, now, 'house'),
    betting.weeklyUsed(userId, now, 'pot'),
  ]);
  return { balance: bal ? bal.balance : 0, potions, active, usage, usedSolo, usedGroup, now };
}

/**
 * The inventory message. `user` ({name, avatarUrl}) makes it a picture in the member's own style;
 * without it (or without the canvas module) it is the classic embed.
 */
async function inventoryPayload(userId, { now = Date.now(), notice = '', user = null, lang = null } = {}) {
  lang = lang || i18n.of(userId);
  const T = Tl(lang);
  const st = await inventoryState(userId, now);
  const { potions, active, usage } = st;
  const bal = { balance: st.balance };

  const mult = settings.potions.multiplier;
  const activeTypes = new Set(active.map((b) => b.type));

  const potionText = (type) => {
    const g = groupPotions(potions, type);
    return g.length ? g.map(([h, n]) => `**${n}** × ${h}${T('h', 'س')}`).join('  ·  ') : T('*None*', '*لا يوجد*');
  };

  const activeText = active.length
    ? active.map((b) => {
        const t = boosts.TYPES[b.type];
        return `${t.emoji} **${potionName(b.type, lang)}** ×${b.multiplier} — ${T('ends', 'ينتهي')} ${fmt.tsRel(b.expiresAt)} (${fmt.tsFull(b.expiresAt)})`;
      }).join('\n')
    : T('*No boost is running.*', '*لا يوجد تعزيز فعّال.*');

  const betLine = (used, cap) => `**${fmt.num(used)}**${Number.isFinite(cap) ? ' / ' + fmt.num(cap) : ''} ${T('coins', 'عملة')}`;
  const weekly = [
    `⌨️ ${T('Typing', 'الكتابة')}: **${fmt.num(usage.text.weekCoins)}** / ${fmt.num(usage.text.weeklyCap)} ${T('coins', 'عملة')}`,
    `🎧 ${T('Voice', 'الصوت')}: **${fmt.num(usage.voice.weekCoins)}** / ${fmt.num(usage.voice.weeklyCap)} ${T('coins', 'عملة')}`,
    `🎲 ${T('Solo game bets', 'رهانات الألعاب الفردية')}: ${betLine(st.usedSolo, settings.betting.weeklySoloCap)}`,
    `⚔️ ${T('Multiplayer bets', 'رهانات الألعاب الجماعية')}: ${betLine(st.usedGroup, settings.betting.weeklyGroupCap)}`,
    `🔄 ${T('Resets', 'يتجدد')} ${fmt.tsRel(usage.resetAt)}`,
  ].join('\n');

  const embed = new EmbedBuilder()
    .setColor(0xF1C40F)
    .setTitle(T('🎒 Inventory', '🎒 الحقيبة'))
    .setDescription(`💰 **${T('Coins', 'العملات')}:** ${fmt.num(bal ? bal.balance : 0)}`)
    .addFields(
      { name: T(`⌨️ ${boosts.TYPES.text.label} potions (×${mult} typing coins)`, `⌨️ جرعات ${potionName('text', 'ar')} (×${mult} عملات الكتابة)`), value: potionText('text'), inline: true },
      { name: T(`🎧 ${boosts.TYPES.voice.label} potions (×${mult} voice coins)`, `🎧 جرعات ${potionName('voice', 'ar')} (×${mult} عملات الصوت)`), value: potionText('voice'), inline: true },
      { name: T('⚡ Active boosts', '⚡ التعزيزات الفعّالة'), value: activeText, inline: false },
      { name: T('📅 This week', '📅 هذا الأسبوع'), value: weekly, inline: false },
    )
    .setFooter({ text: T('Potions come from random drops and events — they cannot be bought. A potion is used up when you activate it.', 'الجرعات تأتي من الهدايا العشوائية والفعاليات ولا يمكن شراؤها. تُستهلك الجرعة عند تفعيلها.') });

  // Menu: one entry per (type, duration) the member owns and can start now.
  const options = [];
  for (const type of ['text', 'voice']) {
    if (activeTypes.has(type)) continue;                       // same type can't stack
    for (const [hours, n] of groupPotions(potions, type)) {
      const t = boosts.TYPES[type];
      options.push({
        label: `${potionName(type, lang)} — ${hours}${T('h', 'س')} (×${mult})`.slice(0, 100),
        description: T(`You own ${n}. Activating uses one up.`, `لديك ${n}. التفعيل يستهلك واحدة.`).slice(0, 100),
        value: `${type}:${hours}`,
        emoji: t.emoji,
      });
    }
  }

  const components = [];
  if (options.length) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`${INV_PREFIX}${userId}`)
        .setPlaceholder(T('Activate a potion…', 'فعّل جرعة…'))
        .addOptions(options.slice(0, 25))
    ));
  }
  const waiting = potions.filter((p) => activeTypes.has(p.type)).length;
  const hint = waiting ? T(`\n-# ${waiting} potion(s) are waiting: a boost of the same type is still running.`, `\n-# ${waiting} جرعة بالانتظار: تعزيز من نفس النوع ما زال يعمل.`) : '';
  const content = `${notice}${hint}`.trim() || null;
  if (user) {
    try {
      const ui = require('../../ui');                              // lazy: ui → views → ui would otherwise be circular
      const img = await ui.inventoryImage({ userId, user, state: st, lang });
      if (img) return { content, embeds: [], files: [img], attachments: [], components, allowedMentions: { parse: [] } };
    } catch (err) { console.error('[UI] inventory picture failed, using the embed:', err); }
  }
  return { content, embeds: [embed], files: [], attachments: [], components };
}

/** Handles the "activate a potion" menu. Returns true if the interaction was ours. */
async function handleInventorySelect(interaction) {
  if (!interaction.customId || !interaction.customId.startsWith(INV_PREFIX)) return false;
  const ownerId = interaction.customId.slice(INV_PREFIX.length);
  const lang = i18n.of(interaction);
  const T = Tl(lang);
  if (interaction.user.id !== ownerId) {
    await interaction.reply({ content: T('❌ This is not your inventory.', '❌ هذه ليست حقيبتك.'), flags: 64 });
    return true;
  }

  const [type, hoursRaw] = String(interaction.values[0] || '').split(':');
  const hours = Number(hoursRaw);
  let notice;
  if (!boosts.TYPES[type] || !Number.isInteger(hours)) {
    notice = T('❌ Unknown potion.', '❌ جرعة غير معروفة.');
  } else {
    const row = await dbx.get('SELECT id FROM potions WHERE userId = ? AND type = ? AND hours = ? ORDER BY id LIMIT 1', [ownerId, type, hours]);
    const res = row ? await boosts.activate(ownerId, row.id) : { ok: false, reason: 'missing' };
    const t = boosts.TYPES[type] || { label: 'potion', emoji: '🧪' };
    if (res.ok) {
      const nm = boosts.TYPES[type] ? potionName(type, lang) : t.label;
      notice = T(`✅ **${t.emoji} ${nm}** activated! ×${res.multiplier} for **${res.hours}h** — ends ${fmt.tsRel(res.expiresAt)} (${fmt.tsFull(res.expiresAt)}).`,
        `✅ تم تفعيل **${t.emoji} ${nm}**! ×${res.multiplier} لمدة **${res.hours} ساعة** — ينتهي ${fmt.tsRel(res.expiresAt)} (${fmt.tsFull(res.expiresAt)}).`);
    } else if (res.reason === 'same-type-active') {
      notice = T(`⏳ You already have a ${t.label} running (ends ${fmt.tsRel(res.expiresAt)}). Wait for it to finish first.`, `⏳ لديك ${boosts.TYPES[type] ? potionName(type, 'ar') : 'تعزيز'} يعمل بالفعل (ينتهي ${fmt.tsRel(res.expiresAt)}). انتظر حتى ينتهي.`);
    } else if (res.reason === 'other-active') {
      notice = T(`⏳ Another boost is still running (ends ${fmt.tsRel(res.expiresAt)}).`, `⏳ هناك تعزيز آخر ما زال يعمل (ينتهي ${fmt.tsRel(res.expiresAt)}).`);
    } else {
      notice = T('❌ You no longer have that potion.', '❌ لم تعد تملك هذه الجرعة.');
    }
  }
  let user = null;
  try { user = require('../../ui/customize').whoIs(interaction); } catch (_) { user = null; }
  await interaction.update(await inventoryPayload(ownerId, { notice, user, lang }));
  return true;
}

// ── Events ───────────────────────────────────────────────────────────────────

function tierRewardText(t, lang) {
  const T = Tl(lang);
  const parts = [T(`${fmt.num(t.coins)} coins`, `${fmt.num(t.coins)} عملة`)];
  if (t.textPotions) parts.push(T(`${t.textPotions} Typing Boost`, `${t.textPotions} معزز كتابة`));
  if (t.voicePotions) parts.push(T(`${t.voicePotions} Voice Boost`, `${t.voicePotions} معزز صوت`));
  parts.push(`${T('title', 'لقب')} ${em(t.title.emoji)}**${t.title.name}**`);
  return parts.join(' + ');
}

const tierLabel = (t, lang) => lang === 'ar' ? (t.labelAr || { bronze: 'برونزي', silver: 'فضي', gold: 'ذهبي' }[t.key] || t.label) : t.label;
const eventName = (ev, lang) => (lang === 'ar' && ev.nameAr) || ev.name;

function communityLines(s, lang) {
  const total = Math.floor(s.community.total);
  return [...s.community.tiers].reverse().map((t) => {
    const frac = total / t.target;
    return `${t.emoji} **${tierLabel(t, lang)}** ${fmt.bar(frac)} ${fmt.num(Math.min(total, t.target))} / ${fmt.num(t.target)} (${Math.min(100, (total / t.target) * 100).toFixed(2)}%) ${t.reached ? '✅' : ''}`;
  }).join('\n');
}

// The live progress message is public, so it uses the server's default language.
function communityEmbed(s, lang = i18n.DEFAULT) {
  const T = Tl(lang);
  const ev = s.ev;
  const u = events.unitOf(ev, lang);
  const ended = s.phase === 'ended';
  return new EmbedBuilder()
    .setColor(ev.color || 0xE67E22)
    .setTitle(T(`${ev.emoji} ${eventName(ev, lang)} — community progress`, `${ev.emoji} ${eventName(ev, lang)} — تقدّم المجتمع`))
    .setDescription(
      `${ended ? T('Ended', 'انتهت') : T('Ends', 'تنتهي')} ${fmt.tsRel(s.endAt)} (${fmt.tsFull(s.endAt)})\n\n` +
      `${communityLines(s, lang)}\n\n` +
      T(`👥 **${fmt.num(s.community.participants)}** members taking part · **${fmt.num(s.community.qualified)}** already qualified (${ev.points.qualifyAt}+ ${u.name})`,
        `👥 **${fmt.num(s.community.participants)}** عضو مشارك · **${fmt.num(s.community.qualified)}** مؤهلون بالفعل (${ev.points.qualifyAt}+ ${u.name})`)
    )
    .setFooter({ text: T('Updated', 'آخر تحديث') })
    .setTimestamp(s.now);
}

function eventEmbed(s, lang = i18n.DEFAULT, { withImage = false } = {}) {
  const T = Tl(lang);
  const ev = s.ev;
  const p = ev.points;
  const u = events.unitOf(ev, lang), U = u.emoji, N = u.name;
  const max = p.voiceMax + p.textMax + (p.gamesMax || 0);
  const embed = new EmbedBuilder().setColor(ev.color || 0xE67E22).setTitle(`${ev.emoji} ${eventName(ev, lang)}`);
  if (withImage) embed.setImage('attachment://event.png');

  if (s.phase === 'upcoming') {
    embed.setDescription([
      events.startKnown(ev)
        ? `📅 **${T('Starts', 'تبدأ')}:** ${fmt.tsRel(s.startAt)}  ·  ${fmt.tsFull(s.startAt)}`
        : `📅 **${T('Starts', 'تبدأ')}:** ${T('soon, the date will be announced', 'قريبًا، سيُعلن الموعد')}`,
      `⏳ **${T('Length', 'المدة')}:** ${T(`${ev.durationDays} days`, `${ev.durationDays} أيام`)}`,
      '',
      `${U} **${T(`How to earn ${N}`, `كيف تجمع ${N}`)}**`,
      `• ${T(`Voice: up to **${p.voiceMax}**`, `الصوت: حتى **${p.voiceMax}**`)}`,
      `• ${T(`Typing: up to **${p.textMax}**`, `الكتابة: حتى **${p.textMax}**`)}`,
      ...(p.gamesMax ? [`• ${T(`Party games: up to **${p.gamesMax}**`, `ألعاب الشات: حتى **${p.gamesMax}**`)}`] : []),
      '',
      `🎯 ${T(`Collect **${p.qualifyAt}** of **${max}** ${N} to qualify for the rewards.`, `اجمع **${p.qualifyAt}** من أصل **${max}** ${N} لتتأهل للجوائز.`)}`,
      '\u200b',
    ].join('\n'));
  } else {
    const me = s.me;
    const needed = Math.max(0, p.qualifyAt - me.total);
    const voiceLeft = p.voiceMinutesPerPoint - (me.voiceMinutes % p.voiceMinutesPerPoint);
    const textLeft = p.textCharsPerPoint - (me.textChars % p.textCharsPerPoint);
    const done = T('✅ max', '✅ مكتمل');
    embed.setDescription([
      s.phase === 'ended'
        ? T('🏁 **The event has ended.**', '🏁 **انتهت الفعالية.**')
        : `⏳ **${T('Ends', 'تنتهي')}:** ${fmt.tsRel(s.endAt)}  ·  ${fmt.tsFull(s.endAt)}`,
      '\u200b',
    ].join('\n'));
    embed.addFields({
      name: T(`${U} Your ${N} — ${me.total} / ${max}`, `${U} ${N} الخاصة بك — ${me.total} / ${max}`),
      value: [
        `🎧 ${T('Voice', 'الصوت')} **${me.voice}/${p.voiceMax}**  ${me.voice >= p.voiceMax ? done : `· ${T(`next in ${voiceLeft} min`, `التالية بعد ${voiceLeft} دقيقة`)}`}`,
        `⌨️ ${T('Typing', 'الكتابة')} **${me.text}/${p.textMax}**  ${me.text >= p.textMax ? done : `· ${T(`next in ${fmt.num(textLeft)} letters`, `التالية بعد ${fmt.num(textLeft)} حرف`)}`}`,
        ...(p.gamesMax ? [`🎮 ${T('Games', 'الألعاب')} **${me.games}/${p.gamesMax}**  ${me.games >= p.gamesMax ? done : `· ${T(`${p.pointsPerGame} per finished game, ${p.gamesPerDayMax || '∞'} a day`, `${p.pointsPerGame} لكل لعبة منتهية، ${p.gamesPerDayMax || '∞'} يوميًا`)}`}`] : []),
        '',
        me.qualified
          ? T(`✅ **You qualify for the rewards.**`, `✅ **أنت مؤهل للجوائز.**`)
          : T(`🎯 **${needed}** more ${N} to qualify (${p.qualifyAt} needed).`, `🎯 باقي **${needed}** ${N} لتتأهل (المطلوب ${p.qualifyAt}).`),
        T(`-# Only letters and digits count toward typing; spam and repeats don't.`, `-# تُحسب الحروف والأرقام فقط في الكتابة، والسبام والتكرار لا يُحسب.`),
        '\u200b',
      ].join('\n'),
      inline: false,
    });
    if (!withImage) {
      embed.addFields({ name: T('🌍 Server progress', '🌍 تقدّم السيرفر'), value: `${communityLines(s, lang)}\n👥 ${fmt.num(s.community.participants)} ${T('members', 'عضو')} · ${fmt.num(s.community.qualified)} ${T('qualified', 'مؤهل')}\n\u200b`, inline: false });
    }
    if (s.phase === 'ended' && s.rewarded) embed.addFields({ name: T('🎁 Your rewards', '🎁 جوائزك'), value: T('Paid! Check **/inventory** and **/profile**.', 'تم الدفع! راجع **/inventory** و **/profile**.') + '\n\u200b', inline: false });
  }

  const tierBlock = (t) => {
    const parts = [T(`${fmt.num(t.coins)} coins`, `${fmt.num(t.coins)} عملة`)];
    if (t.textPotions) parts.push(T(`${t.textPotions} Typing Boost`, `${t.textPotions} معزز كتابة`));
    if (t.voicePotions) parts.push(T(`${t.voicePotions} Voice Boost`, `${t.voicePotions} معزز صوت`));
    return `${t.emoji} **${tierLabel(t, lang)}** — ${em(t.title.emoji)}**${t.title.name}**\n-# ${parts.join(' · ')}`;
  };
  embed.addFields({
    name: T('🏆 Rewards (cumulative)', '🏆 الجوائز (تراكمية)'),
    value: [...ev.tiers].reverse().map(tierBlock).join('\n') +
      T(`\n-# Reaching a tier also gives every lower tier's reward, to every member with ${p.qualifyAt}+ ${N}. Paid when the event ends.`,
        `\n-# الوصول لمستوى يعطي أيضًا جوائز المستويات الأقل، لكل عضو لديه ${p.qualifyAt}+ ${N}. تُدفع بعد انتهاء الفعالية.`) + '\n\u200b',
    inline: false,
  });
  if (ev.firstTo100Title) {
    embed.addFields({
      name: T('⭐ One-of-a-kind title', '⭐ لقب فريد'),
      value: T(`The first member to reach **${max} ${N}** wins ${em(ev.firstTo100Title.emoji)}**${ev.firstTo100Title.name}**. Only one member will ever have it.`,
        `أول عضو يصل إلى **${max} ${N}** يفوز بلقب ${em(ev.firstTo100Title.emoji)}**${ev.firstTo100Title.name}**. عضو واحد فقط سيحصل عليه.`) + '\n\u200b',
      inline: false,
    });
  }
  const shop = require('../seasonalShop.js');
  const ss = shop.current();
  if (ss && ['upcoming', 'open'].includes(shop.phase(s.now, ss))) {
    const open = shop.phase(s.now, ss) === 'open';
    embed.addFields({ name: `${em(ss.emoji)}${(lang === 'ar' && ss.nameAr) || ss.name}`.trim(), value: T(
      `Spend your coins on festive card colours, backgrounds and stickers in **/buy**.\n${open ? `Open until <t:${Math.floor(shop.windowOf(ss).endAt / 1000)}:F>.` : (shop.startKnown(ss) ? `Opens <t:${Math.floor(shop.windowOf(ss).startAt / 1000)}:R>.` : 'Opens when the event starts.')}`,
      `اصرف عملاتك على ألوان وخلفيات وملصقات احتفالية للبطاقة في **/buy**.\n${open ? `مفتوح حتى <t:${Math.floor(shop.windowOf(ss).endAt / 1000)}:F>.` : (shop.startKnown(ss) ? `يفتح <t:${Math.floor(shop.windowOf(ss).startAt / 1000)}:R>.` : 'يفتح مع بداية الفعالية.')}`), inline: false });
  }
  return embed;
}

/** /event → "How it works": the whole event explained in steps. */
function eventGuideEmbed(s, lang = i18n.DEFAULT) {
  const T = Tl(lang);
  const ev = s.ev, p = ev.points;
  const u = events.unitOf(ev, lang), U = u.emoji, N = u.name;
  const max = events.maxPoints(ev);
  const when = s.phase === 'upcoming'
    ? (events.startKnown(ev) ? T(`Starts ${fmt.tsRel(s.startAt)} and runs ${ev.durationDays} days.`, `تبدأ ${fmt.tsRel(s.startAt)} وتستمر ${ev.durationDays} أيام.`)
      : T(`Starts soon and runs ${ev.durationDays} days.`, `تبدأ قريبًا وتستمر ${ev.durationDays} أيام.`))
    : s.phase === 'active' ? T(`Ends ${fmt.tsRel(s.endAt)}.`, `تنتهي ${fmt.tsRel(s.endAt)}.`) : T('It has ended.', 'انتهت الفعالية.');

  const embed = new EmbedBuilder().setColor(ev.color || 0xE67E22)
    .setTitle(T(`${ev.emoji} ${eventName(ev, lang)}: how it works`, `${ev.emoji} ${eventName(ev, lang)}: طريقة اللعب`))
    .setDescription(T(`Collect ${N} ${U} by being active. Get **${p.qualifyAt}** and you share in the rewards. ${when}`,
      `اجمع ${N} ${U} بتفاعلك في السيرفر. إذا وصلت إلى **${p.qualifyAt}** تحصل على الجوائز. ${when}`) + '\n\u200b');

  embed.addFields({ name: T('1. Collect', '1. اجمع'), inline: false, value: [
    T(`🎧 **Voice:** 1 ${U} every ${p.voiceMinutesPerPoint} minutes, up to ${p.voiceMax}. You need someone else in the room, and don't deafen yourself.`,
      `🎧 **الصوت:** 1 ${U} كل ${p.voiceMinutesPerPoint} دقائق، حتى ${p.voiceMax}. يجب أن يكون معك شخص آخر في الروم وألا تغلق سماعتك.`),
    T(`⌨️ **Typing:** 1 ${U} every ${p.textCharsPerPoint} letters, up to ${p.textMax}. Spam and repeated messages don't count.`,
      `⌨️ **الكتابة:** 1 ${U} كل ${p.textCharsPerPoint} حرف، حتى ${p.textMax}. السبام والرسائل المكررة لا تُحسب.`),
    ...(p.gamesMax ? [T(`🎮 **Games:** ${p.pointsPerGame} ${U} for every game you finish, ${p.gamesPerDayMax} games a day, up to ${p.gamesMax}. **Playing alone counts too**, and you don't have to win. Type \`.العاب\` to see the games.`,
      `🎮 **الألعاب:** ${p.pointsPerGame} ${U} عن كل لعبة تكملها، ${p.gamesPerDayMax} ألعاب في اليوم، حتى ${p.gamesMax}. **اللعب لوحدك يُحسب أيضًا**، ولا يشترط أن تفوز. اكتب \`.العاب\` لترى الألعاب.`)] : []),
  ].join('\n') + '\n\u200b' });

  embed.addFields({ name: T('2. Fill the server bar', '2. املأ شريط السيرفر'), inline: false, value:
    T(`Everyone's ${N} are added together. The server unlocks:`, `يُجمع ${N} كل الأعضاء معًا، ويفتح السيرفر:`) + '\n' +
    ev.tiers.map((t) => `${t.emoji} **${tierLabel(t, lang)}** ${T('at', 'عند')} ${fmt.num(t.target)} ${U}`).join('\n') + '\n\u200b' });

  embed.addFields({ name: T('3. Get the rewards', '3. احصل على الجوائز'), inline: false, value:
    T(`When the event ends, everyone with **${p.qualifyAt}+** ${U} is paid automatically. A higher level also gives the levels below it.`,
      `عند انتهاء الفعالية تُدفع الجوائز تلقائيًا لكل من لديه **${p.qualifyAt}+** ${U}. المستوى الأعلى يعطي جوائز ما تحته أيضًا.`) + '\n' +
    ev.tiers.map((t) => `${t.emoji} ${tierRewardText(t, lang)}`).join('\n') });

  if (ev.firstTo100Title) embed.addFields({ name: T('⭐ Only one winner', '⭐ فائز واحد فقط'), inline: false, value:
    T(`The first member to reach **${max}** ${U} gets the title ${em(ev.firstTo100Title.emoji)}**${ev.firstTo100Title.name}**. Nobody else can ever have it.`,
      `أول عضو يصل إلى **${max}** ${U} يحصل على لقب ${em(ev.firstTo100Title.emoji)}**${ev.firstTo100Title.name}**، ولن يحصل عليه أحد غيره.`) });
  return embed;
}

/** /event leaderboard: the top members and the viewer's own place. */
function eventTopEmbed(s, rows, mine, lang = i18n.DEFAULT) {
  const T = Tl(lang);
  const ev = s.ev;
  const u = events.unitOf(ev, lang);
  const max = ev.points.voiceMax + ev.points.textMax + (ev.points.gamesMax || 0);
  const medal = (i) => ['🥇', '🥈', '🥉'][i] || `\`#${i + 1}\``;
  const lines = rows.length
    ? rows.map((r, i) => `${medal(i)} <@${r.userId}> — **${r.total}** ${u.emoji}${r.total >= max ? ' ⭐' : ''}`)
    : [T('Nobody has any points yet. Be the first!', 'لا أحد لديه نقاط بعد. كن الأول!')];
  return new EmbedBuilder()
    .setColor(ev.color || 0xE67E22)
    .setTitle(T(`🏆 ${eventName(ev, lang)} — Top ${rows.length || 10}`, `🏆 ${eventName(ev, lang)} — أفضل ${rows.length || 10}`))
    .setDescription(lines.join('\n') + '\n\u200b')
    .addFields({ name: T('📍 Your place', '📍 ترتيبك'), value: mine ? T(`#${fmt.num(mine.rank)} with **${mine.total}** ${u.name}`, `#${fmt.num(mine.rank)} بـ **${mine.total}** ${u.name}`) : T(`No ${u.name} yet.`, `لا يوجد لديك ${u.name} بعد.`), inline: false });
}

module.exports = {
  profileData, profileEmbed, buildProfile,
  inventoryPayload, handleInventorySelect, inventoryState, groupPotions, earnedTiers,
  eventEmbed, eventGuideEmbed, eventTopEmbed, communityEmbed, titleInfo, INV_PREFIX,
};
