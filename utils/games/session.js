'use strict';
// Shared lobby / stake / settlement machinery for the Arabic party games.
//
//   create()  → posts a lobby (join / leave / start buttons)
//   the game's start(session) runs once enough players have joined
//   session.finish({ winners, active, summary })  → pays the pot, credits the event, posts results
//   session.abort(reason)                         → refunds everyone and closes
//
// Bets are optional. A free game never touches a balance. For a real bet every
// player's stake is taken when they join and written to the party_stakes table;
// if the bot restarts mid-game init() hands those stakes back.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const cfg = require('./config.js');
const dbx = require('../economy/engine/dbx.js');
const events = require('../economy/engine/events.js');
const { spendCoins, updateBalance, getBalance } = require('../economy/shopManager.js');
const stakes = require('../economy/stakes.js');
const gameManager = require('../economy/gameManager.js');
const gameStats = require('./stats.js');
const badges = require('./badges.js');
const icons = require('../ui/icons.js');
const i18n = require('../i18n.js');
const em = (e) => { const t = icons.text(e); return t ? t + ' ' : ''; };   // BlBot's own drawn icons only show on picture cards

const sessions = new Map();     // id → Session
const byChannel = new Map();    // channelId → id
const byUser = new Map();       // userId → id

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const isInDuelSafe = (id) => { try { return require('../economy/duelManager.js').isInDuel(id); } catch (_) { return false; } };
const shortId = () => Math.random().toString(36).slice(2, 8);

class Session {
  constructor({ type, def, channel, host, hostName, bet, lang }) {
    this.id = shortId();
    this.type = type;
    this.def = def;               // the game module
    this.channel = channel;
    this.channelId = channel.id;
    this.hostId = host;
    this.badgeNotes = [];          // badges given mid-game (e.g. a geo pinpoint), shown in the result
    this.starterId = host;        // who typed the trigger (the host can change if he leaves the lobby)
    this.bet = bet || 0;
    this.players = new Map();     // userId → { id, name, active, paid }
    this.status = 'lobby';        // lobby | starting | running | done
    this.message = null;          // lobby message
    this.createdAt = Date.now();
    this.startedAt = null;
    this.timers = new Set();
    this.joining = new Set();     // userIds with a join in progress
    this.options = {};
    this.data = {};
    this.lang = lang === 'en' || lang === 'ar' ? lang : i18n.of(host);   // everything posted in the channel uses the starter's language
  }

  /** s.T('English', 'عربي') → the text in this game's language. */
  T(en, ar) { return this.lang === 'ar' ? ar : en; }
  /** The game's title / blurb in this game's language (games define titleEn / blurbEn next to the Arabic). */
  get title() { return this.lang === 'en' && this.def.titleEn ? this.def.titleEn : this.def.title; }
  get blurb() { return this.lang === 'en' && this.def.blurbEn ? this.def.blurbEn : this.def.blurb; }

  get ids() { return [...this.players.keys()]; }
  name(id) { const p = this.players.get(id); return p ? p.name : `<@${id}>`; }
  mention(id) { return `<@${id}>`; }
  later(fn, ms) {
    const t = setTimeout(() => { this.timers.delete(t); Promise.resolve().then(fn).catch((e) => this.crash(e)); }, ms);
    this.timers.add(t);
    return t;
  }
  clearTimers() { for (const t of this.timers) clearTimeout(t); this.timers.clear(); }
  markActive(id) { const p = this.players.get(id); if (p) p.active = true; }

  // ── Lobby ────────────────────────────────────────────────────────────────
  lobbyPayload() {
    const d = this.def;
    const T = (en, ar) => this.T(en, ar);
    const list = this.ids.map(id => `• ${this.mention(id)}`).join('\n') || '—';
    const need = d.min - this.players.size;
    const left = this.players.size < d.min
      ? T(`⏳ Waiting for at least **${need}** more player${need === 1 ? '' : 's'}`, `⏳ نحتاج **${need}** ${need === 1 ? 'لاعبًا إضافيًا' : 'لاعبين إضافيين'} على الأقل`)
      : (this.autoStartAt ? T(`🚀 Starts <t:${Math.floor(this.autoStartAt / 1000)}:R>`, `🚀 تبدأ اللعبة <t:${Math.floor(this.autoStartAt / 1000)}:R>`) : T('✅ Enough players — press Start or wait', '✅ العدد كافٍ — اضغط ابدأ أو انتظر'));
    const closes = this.closesAt ? T(`\n-# The lobby closes <t:${Math.floor(this.closesAt / 1000)}:R> if not enough players join.`, `\n-# يُغلق اللوبي <t:${Math.floor(this.closesAt / 1000)}:R> إن لم يكتمل العدد.`) : '';
    const embed = new EmbedBuilder()
      .setColor(0x5865F2)
      .setTitle(`${d.emoji} ${this.title}`)
      .setDescription(
        `${this.blurb}\n\n` +
        `${this.bet > 0 ? T(`💰 **Bet:** ${this.bet} coins per player — taken when you join · pot so far: **${this.bet * this.players.size}**`, `💰 **الرهان:** ${this.bet} عملة لكل لاعب — يُسحب عند الانضمام · الجائزة الحالية: **${this.bet * this.players.size}**`) : T('🆓 **Free game** — no bet', '🆓 **لعب مجاني** — بدون رهان')}\n` +
        `${this.bet > 0 && this.players.size < 2 ? T('⚠️ A bet needs at least a second player — if you play alone it is refunded.\n', '⚠️ الرهان يحتاج لاعبًا ثانيًا على الأقل — إن لعبت وحدك يُرجع لك.\n') : ''}` +
        `👥 **${T('Players', 'اللاعبون')} (${this.players.size}/${d.max}):**\n${list}\n\n${left}${closes}`
      )
      .setFooter({ text: `${T('Host', 'المضيف')}: ${this.name(this.hostId)} · ${T('answers count in Arabic and English', 'الإجابات تُقبل بالعربية والإنجليزية')}` });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`pg:${this.id}:join`).setLabel(T('Join', 'انضم')).setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`pg:${this.id}:leave`).setLabel(T('Leave', 'غادر')).setEmoji('🚪').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`pg:${this.id}:start`).setLabel(T('Start', 'ابدأ')).setEmoji('▶️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`pg:${this.id}:cancel`).setLabel(T('Cancel', 'إلغاء')).setStyle(ButtonStyle.Danger),
    );
    // The small picture that explains the game sits inside the embed. The first post uploads it; later edits
    // keep that upload and point at it again by name. (Pointing at its cdn link instead makes Discord show the
    // upload a second time above the embed, which is the "two pictures" bug.)
    const out = { embeds: [embed], components: [row], allowedMentions: { parse: [] }, textEmbeds: true };
    const uploaded = this.message && this.message.attachments && typeof this.message.attachments.some === 'function'
      && this.message.attachments.some(a => a.name === 'rules.webp');
    if (uploaded) embed.setImage('attachment://rules.webp');            // edit: the file is kept, nothing re-uploaded
    else if (this.rulesPic) { embed.setImage('attachment://rules.webp'); out.files = [{ attachment: this.rulesPic, name: 'rules.webp' }]; }
    return out;
  }

  async refreshLobby() {
    if (!this.message || this.status !== 'lobby') return;
    await this.message.edit(this.lobbyPayload()).catch(() => {});
  }

  // Adds a player (taking their stake first). Returns { ok, error }.
  async addPlayer(userId, name) {
    const U = i18n.T(i18n.of(userId));            // the joiner reads these privately
    if (this.status !== 'lobby') return { ok: false, error: U('The game already started.', 'اللعبة بدأت بالفعل.') };
    if (this.players.has(userId)) return { ok: false, error: U('You already joined.', 'أنت منضم بالفعل.') };
    if (this.players.size >= this.def.max) return { ok: false, error: U('The lobby is full.', 'اللوبي ممتلئ.') };
    if (byUser.has(userId) || gameManager.isInGame(userId) || isInDuelSafe(userId)) return { ok: false, error: U('You are in another game right now.', 'أنت في لعبة أخرى حاليًا.') };
    if (this.joining.has(userId)) return { ok: false, error: U('One moment…', 'لحظة...') };
    this.joining.add(userId);
    try {
      if (this.bet > 0) {
        const cap = await stakes.canBet([userId], this.bet);
        if (!cap.ok) return { ok: false, error: stakes.capRefusal(userId, false, i18n.of(userId)).replace(/^❌\s*/, '').replace(/\*\*/g, '') };
        if (!(await spendCoins(userId, this.bet))) {
          const bal = await getBalance(userId);
          return { ok: false, error: U(`You only have ${bal} coins and the bet is ${this.bet}.`, `رصيدك ${bal} فقط، والرهان ${this.bet}.`) };
        }
        try {
          await dbx.run('INSERT OR REPLACE INTO party_stakes (sessionId, userId, amount, createdAt) VALUES (?, ?, ?, ?)', [this.id, userId, this.bet, Date.now()]);
        } catch (err) {
          await updateBalance(userId, this.bet);
          console.error('[Party] could not record a stake:', err);
          return { ok: false, error: U('Something went wrong, please try again.', 'حدث خطأ، حاول مرة أخرى.') };
        }
      }
      if (this.status !== 'lobby') {           // closed while we were paying
        await this.refundOne(userId);
        return { ok: false, error: U('The game already started.', 'اللعبة بدأت بالفعل.') };
      }
      this.players.set(userId, { id: userId, name, active: false, paid: this.bet > 0 });
      byUser.set(userId, this.id);
      return { ok: true };
    } finally {
      this.joining.delete(userId);
    }
  }

  async refundOne(userId) {
    if (this.bet <= 0) return;
    const r = await dbx.run('DELETE FROM party_stakes WHERE sessionId = ? AND userId = ?', [this.id, userId]);
    if (r.changes > 0) await updateBalance(userId, this.bet);     // only if the ledger row really existed
  }

  async removePlayer(userId) {
    if (!this.players.has(userId) || this.status !== 'lobby') return false;
    this.players.delete(userId);
    byUser.delete(userId);
    await this.refundOne(userId);
    if (this.hostId === userId) {
      if (this.players.size === 0) { await this.abort(this.T('The host left and nobody is left.', 'غادر المضيف ولم يبقَ أحد.')); return true; }
      this.hostId = this.ids[0];
    }
    this.checkAutoStart();
    return true;
  }

  checkAutoStart() {
    if (this.status !== 'lobby') return;
    if (this.autoStartTimer) { clearTimeout(this.autoStartTimer); this.timers.delete(this.autoStartTimer); this.autoStartTimer = null; this.autoStartAt = null; }
    const n = this.players.size;
    if (n < this.def.min) return;
    const wait = n >= this.def.max ? cfg.lobby.fullStartMs : cfg.lobby.autoStartMs;
    this.autoStartAt = Date.now() + wait;
    this.autoStartTimer = this.later(() => this.start(), wait);
  }

  /** Gives a special badge (once per member, ever) and mentions it in the final result. */
  async awardBadge(userId, key) {
    try {
      if (await badges.grant(userId, key)) {
        const b = badges.info(badges.idOf(key));
        if (b) this.badgeNotes.push(`${em(b.emoji)}**${badges.nameOf ? badges.nameOf(b, this.lang) : b.name}**  ← ${this.mention(userId)}`);
      }
    } catch (e) { console.error('[Party] badge failed:', e); }
  }

  async start() {
    if (this.status !== 'lobby') return;
    if (this.players.size < this.def.min) return;
    this.status = 'starting';
    this.clearTimers();
    this.startedAt = Date.now();
    this.later(() => this.abort(this.T('The game reached its time limit.', 'انتهى الوقت الأقصى للعبة.')), cfg.maxGameMs);
    if (this.message) await this.message.edit({
      embeds: [new EmbedBuilder().setColor(0x57F287).setTitle(`${this.def.emoji} ${this.title}`)
        .setDescription(`${this.T('🚀 **The game has started!**', '🚀 **بدأت اللعبة!**')}\n👥 ${this.ids.map(i => this.mention(i)).join(' ')}\n${this.bet > 0 ? this.T(`💰 Pot: **${this.bet * this.players.size}** coins`, `💰 الجائزة: **${this.bet * this.players.size}** عملة`) : this.T('🆓 Free game', '🆓 لعب مجاني')}`)],
      components: [], attachments: [], allowedMentions: { parse: [] }, textEmbeds: true,
    }).catch(() => {});
    this.status = 'running';
    try {
      await this.def.start(this);
    } catch (err) {
      await this.crash(err);
    }
  }

  async crash(err) {
    console.error(`[Party] ${this.type} ${this.id} crashed:`, err);
    await this.abort(this.T('Something unexpected went wrong — the game was cancelled.', 'حدث خطأ غير متوقع — تم إلغاء اللعبة.'));
  }

  // ── Ending ───────────────────────────────────────────────────────────────
  async release() {
    this.clearTimers();
    this.status = 'done';
    sessions.delete(this.id);
    if (byChannel.get(this.channelId) === this.id) byChannel.delete(this.channelId);
    for (const id of this.ids) if (byUser.get(id) === this.id) byUser.delete(id);
    if (this.def.cleanup) { try { this.def.cleanup(this); } catch (_) { /* ignore */ } }
  }

  /** Cancels the game and gives every stake back. Safe to call more than once. */
  async abort(reason) {
    if (this.status === 'done') return;
    if (!reason) reason = this.T('The game was cancelled.', 'تم إلغاء اللعبة.');
    const wasLobby = this.status === 'lobby';
    const ids = this.ids;
    await this.release();
    for (const id of ids) await this.refundOne(id).catch((e) => console.error('[Party] refund failed:', e));
    const text = `❌ **${this.title}** — ${reason}${this.bet > 0 ? this.T('\n💸 All bets were refunded.', '\n💸 تم إرجاع الرهانات.') : ''}`;
    if (wasLobby && this.message) await this.message.edit({ content: text, embeds: [], components: [], attachments: [] }).catch(() => {});
    else await this.channel.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
  }

  /**
   * Ends a finished game.
   *   winners  userIds that win the pot (empty → everybody is refunded)
   *   active   userIds who really took part (count for the event)
   * Returns { settle, noteText }.
   */
  async finish({ winners = [], active = null } = {}) {
    if (this.status === 'done') return null;
    const ids = this.ids;
    const startedAt = this.startedAt || this.createdAt;
    await this.release();

    let noteText = '';
    let result = null;
    if (this.bet > 0) {
      if (ids.length < 2) {
        for (const id of ids) await this.refundOne(id);
        noteText = this.T('\n💸 You played alone — your bet was refunded.', '\n💸 لعبت وحدك — تم إرجاع الرهان.');
      } else if (!winners.length) {
        for (const id of ids) await this.refundOne(id);
        noteText = this.T('\n💸 No winner — all bets were refunded.', '\n💸 لا يوجد فائز — تم إرجاع الرهانات.');
      } else {
        const pot = this.bet * ids.length;
        const share = Math.floor(pot / winners.length);
        const payouts = {};
        winners.forEach((id, i) => { payouts[id] = share + (i === 0 ? pot - share * winners.length : 0); });
        const stakeMap = {};
        for (const id of ids) stakeMap[id] = this.bet;
        try {
          result = await stakes.settleBet({ kind: 'pot', stakes: stakeMap, payouts, lang: this.lang });
          await dbx.run('DELETE FROM party_stakes WHERE sessionId = ?', [this.id]);
          noteText = '\n' + winners.map(id => this.T(`💰 <@${id}> won **${(result.payouts[id] || 0) - this.bet}** coins`, `💰 <@${id}> ربح **${(result.payouts[id] || 0) - this.bet}** عملة`)).join('\n') + (result.note || '');
        } catch (err) {
          console.error('[Party] settle failed, refunding:', err);
          for (const id of ids) await this.refundOne(id);
          noteText = this.T('\n⚠️ Something went wrong paying the pot — all bets were refunded.', '\n⚠️ حدث خطأ أثناء توزيع الجائزة — تم إرجاع الرهانات.');
        }
      }
    }

    // Plays / wins per game (for stats). Never blocks or breaks the result.
    try {
      await gameStats.record(this.type, (active || ids).filter(id => ids.includes(id)), winners);
      const lines = [];
      for (const id of [...new Set([...(active || ids), ...winners])]) {
        if (!ids.includes(id)) continue;
        for (const b of await badges.check(id)) lines.push(`${em(b.emoji)}**${badges.nameOf ? badges.nameOf(b, this.lang) : b.name}**  ← ${this.mention(id)}`);
      }
      for (const n of this.badgeNotes) lines.push(n);
      if (lines.length) noteText += `\n${this.T('🏅 **New badge!**', '🏅 **وسام جديد!**')}\n${lines.join('\n')}`;
    } catch (e) { console.error('[Party] stats/badges failed:', e); }

    // Seasonal event: a real, finished game earns each active player's "games" points (Candy, Cookies …). The result says what
    // happened, so nobody has to guess why a game did or did not count.
    try {
      const ev = events.current();
      if (ev && events.phase(Date.now(), ev) === 'active') {
        const U = events.unitOf(ev, this.lang);
        const took = Date.now() - startedAt;
        const real = ids.length >= cfg.eventCredit.minPlayers && took >= cfg.eventCredit.minDurationMs;
        const who = (active || this.ids).filter(id => ids.includes(id));
        if (!real) {
          noteText += this.T(`\n-# ${U.emoji} This game did not count for the event — it has to last at least ${Math.round(cfg.eventCredit.minDurationMs / 1000)} seconds.`, `\n-# ${U.emoji} لم تُحتسب هذه اللعبة في الفعالية — تحتاج أن تستمر ${Math.round(cfg.eventCredit.minDurationMs / 1000)} ثانية على الأقل.`);
        } else if (who.length) {
          const got = [];
          await events.recordGames(who, Date.now(), got, this.channel && this.channel.client);
          const capped = who.filter(id => !got.includes(id));
          if (got.length) noteText += `\n${U.emoji} +${ev.points.pointsPerGame} ${U.name}: ${got.map(id => `<@${id}>`).join(' ')}`;
          if (capped.length) noteText += this.T(`\n-# ${capped.map(id => `<@${id}>`).join(' ')} reached today's limit of ${ev.points.gamesPerDayMax} games.`, `\n-# ${capped.map(id => `<@${id}>`).join(' ')} وصلوا حد ${ev.points.gamesPerDayMax} ألعاب اليوم.`);
        } else {
          noteText += this.T(`\n-# ${U.emoji} Nobody really played this game, so it did not count.`, `\n-# ${U.emoji} لم يشارك أحد فعليًا في هذه اللعبة فلم تُحتسب.`);
        }
      }
    } catch (err) {
      console.error('[Party] event credit failed:', err);
    }
    return { result, noteText };
  }
}

// ── Public API ───────────────────────────────────────────────────────────────
async function create({ type, def, interaction, bet = 0, options = {}, lang = null }) {
  const channel = interaction.channel;
  const hostId = interaction.user.id;
  const L = lang || i18n.of(hostId), U = i18n.T(L);
  if (byChannel.has(channel.id)) return { ok: false, error: U('A game is already running in this channel.', 'توجد لعبة جارية في هذه القناة بالفعل.') };
  if (byUser.has(hostId) || gameManager.isInGame(hostId) || isInDuelSafe(hostId)) return { ok: false, error: U('You are in another game right now.', 'أنت في لعبة أخرى حاليًا.') };

  const s = new Session({ type, def, channel, host: hostId, hostName: interaction.member?.displayName || interaction.user.username, bet, lang: L });
  s.options = options;
  sessions.set(s.id, s);
  byChannel.set(channel.id, s.id);

  const joined = await s.addPlayer(hostId, interaction.member?.displayName || interaction.user.username);
  if (!joined.ok) {
    sessions.delete(s.id); byChannel.delete(channel.id);
    return { ok: false, error: joined.error };
  }
  s.rulesPic = await require('./scoreCard.js').rulesCard(s);
  try {
    s.message = await interaction.editReply(s.lobbyPayload());
  } catch (err) {
    console.error('[Party] could not post the lobby:', err);
    await s.abort(U('Could not open the lobby.', 'تعذّر فتح اللوبي.'));
    return { ok: false, error: U('Could not open the lobby.', 'تعذّر فتح اللوبي.'), silent: true };
  }
  s.closesAt = Date.now() + cfg.lobby.waitMs;
  s.later(() => s.abort(s.T('Not enough players joined in time.', 'لم يكتمل العدد في الوقت المحدد.')), cfg.lobby.waitMs);
  return { ok: true, session: s };
}

// Hands back stakes of games that were running when the bot stopped.
async function init() {
  try {
    const rows = await dbx.all('SELECT sessionId, userId, amount FROM party_stakes');
    for (const r of rows) {
      if (sessions.has(r.sessionId)) continue;
      const del = await dbx.run('DELETE FROM party_stakes WHERE sessionId = ? AND userId = ?', [r.sessionId, r.userId]);
      if (del.changes > 0) { await updateBalance(r.userId, r.amount); console.log(`[Party] refunded ${r.amount} to ${r.userId} (game interrupted by a restart)`); }
    }
  } catch (err) {
    console.error('[Party] stake recovery failed:', err);
  }
}

const getSession = (id) => sessions.get(id);
const sessionInChannel = (channelId) => sessions.get(byChannel.get(channelId));

module.exports = { Session, create, init, getSession, sessionInChannel, sleep, sessions, byUser };
