'use strict';
// /trade: one message with two buttons. The other member presses Accept and the coins move at once; either of the
// two can press Cancel before that. Offers live in memory for 2 minutes and hold no coins, so a restart loses nothing.
//
// Weekly limit per member: at most WEEKLY_LIMIT coins sent and WEEKLY_LIMIT received (resets Sunday, Riyadh time).

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const dbx = require('./engine/dbx.js');
const time = require('./engine/time.js');
const i18n = require('../i18n.js');

const WEEKLY_LIMIT = 50_000;
const EXPIRES_MS = 2 * 60 * 1000;
const PREFIX = 'trade:';
const n = (v) => Number(v).toLocaleString('en-US');

const offers = new Map();    // id → { id, from, to, give, want, lang, timer, message }

let ready = null;
function ensure() {
  if (!ready) {
    ready = dbx.run(`CREATE TABLE IF NOT EXISTS trade_weekly (
      userId TEXT NOT NULL, week TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0, received INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (userId, week))`).catch((err) => { ready = null; throw err; });
  }
  return ready;
}

/** What the member may still send / receive this week. */
async function room(userId, now = Date.now()) {
  await ensure();
  const r = await dbx.get('SELECT sent, received FROM trade_weekly WHERE userId = ? AND week = ?', [userId, time.weekStartKey(now)]);
  return { send: WEEKLY_LIMIT - (r ? r.sent : 0), receive: WEEKLY_LIMIT - (r ? r.received : 0) };
}

const balanceOf = async (id) => { const r = await dbx.get('SELECT balance FROM users WHERE userId = ?', [id]); return r ? r.balance : 0; };

/** Why this trade can't happen right now, or null: { id, why: 'send'|'receive'|'coins', left } */
async function problem(t, now = Date.now()) {
  for (const [id, out, inn] of [[t.from, t.give, t.want], [t.to, t.want, t.give]]) {
    const r = await room(id, now);
    if (out > r.send) return { id, why: 'send', left: Math.max(0, r.send) };
    if (inn > r.receive) return { id, why: 'receive', left: Math.max(0, r.receive) };
    const balance = await balanceOf(id);
    if (balance < out) return { id, why: 'coins', left: balance };
  }
  return null;
}

function problemText(p, lang, viewer = null) {
  const T = i18n.T(lang), me = p.id === viewer, who = `<@${p.id}>`;
  if (p.why === 'coins') {
    return me ? T(`❌ You only have ${n(p.left)} coins.`, `❌ لديك ${n(p.left)} عملة فقط.`)
      : T(`❌ ${who} doesn't have enough coins for this.`, `❌ ${who} لا يملك عملات كافية لهذا.`);
  }
  const limit = T(`Trades are limited to ${n(WEEKLY_LIMIT)} coins per week.`, `حد التبادل ${n(WEEKLY_LIMIT)} عملة في الأسبوع.`);
  if (p.why === 'send') {
    return me ? T(`❌ ${limit} You can still send ${n(p.left)} this week.`, `❌ ${limit} تستطيع إرسال ${n(p.left)} بعد هذا الأسبوع.`)
      : T(`❌ ${limit} ${who} can still send ${n(p.left)} this week.`, `❌ ${limit} يستطيع ${who} إرسال ${n(p.left)} هذا الأسبوع.`);
  }
  return me ? T(`❌ ${limit} You can still receive ${n(p.left)} this week.`, `❌ ${limit} تستطيع استلام ${n(p.left)} هذا الأسبوع.`)
    : T(`❌ ${limit} ${who} can still receive ${n(p.left)} this week.`, `❌ ${limit} يستطيع ${who} استلام ${n(p.left)} هذا الأسبوع.`);
}

/** Moves the coins of an accepted trade, all or nothing. → null, or the problem that stopped it. */
function settle(t, now = Date.now()) {
  return dbx.exclusive('trade', async () => {            // one trade at a time: the weekly limits can't be raced
    const p = await problem(t, now);
    if (p) return p;
    // A game or a purchase may still spend coins this very moment, so taking them checks the balance again.
    const take = (id, amount) => dbx.run('UPDATE users SET balance = balance - ? WHERE userId = ? AND balance >= ?', [amount, id, amount]).then((r) => r.changes > 0);
    const back = (id, amount) => dbx.run('UPDATE users SET balance = balance + ? WHERE userId = ?', [amount, id]);
    if (t.give > 0 && !(await take(t.from, t.give))) return { id: t.from, why: 'coins', left: await balanceOf(t.from) };
    if (t.want > 0 && !(await take(t.to, t.want))) {
      if (t.give > 0) await back(t.from, t.give);
      return { id: t.to, why: 'coins', left: await balanceOf(t.to) };
    }
    const week = dbx.lit(time.weekStartKey(now));
    const side = (id, sent, got) => {
      const u = dbx.lit(id);
      return `INSERT INTO users (userId, balance) VALUES (${u}, ${got}) ON CONFLICT(userId) DO UPDATE SET balance = balance + ${got};
        INSERT INTO trade_weekly (userId, week, sent, received) VALUES (${u}, ${week}, ${sent}, ${got})
        ON CONFLICT(userId, week) DO UPDATE SET sent = sent + ${sent}, received = received + ${got};`;
    };
    try {
      await dbx.atomic(side(t.from, t.give, t.want) + side(t.to, t.want, t.give));
    } catch (err) {
      if (t.give > 0) await back(t.from, t.give);
      if (t.want > 0) await back(t.to, t.want);
      throw err;
    }
    return null;
  });
}

function summary(t) {
  const T = i18n.T(t.lang), a = `<@${t.from}>`, b = `<@${t.to}>`;
  if (!t.want) return T(`${a} gives **${n(t.give)}** coins to ${b}`, `${a} يعطي **${n(t.give)}** عملة إلى ${b}`);
  if (!t.give) return T(`${a} asks ${b} for **${n(t.want)}** coins`, `${a} يطلب **${n(t.want)}** عملة من ${b}`);
  return T(`${a} gives **${n(t.give)}** coins\n${b} gives **${n(t.want)}** coins`, `${a} يعطي **${n(t.give)}** عملة\n${b} يعطي **${n(t.want)}** عملة`);
}

const inOffer = (id) => [...offers.values()].some((t) => t.from === id || t.to === id);

function open({ from, to, give, want, lang }) {
  const t = { id: `${Date.now()}${Math.floor(Math.random() * 1e5)}`, from, to, give, want, lang, message: null };
  t.timer = setTimeout(() => {
    offers.delete(t.id);
    if (t.message) Promise.resolve(t.message.edit(closed(t, i18n.tr(lang, '⌛ The trade ran out of time. No coins were moved.', '⌛ انتهى وقت التبادل. لم تُنقل أي عملات.')))).catch(() => {});
  }, EXPIRES_MS);
  if (t.timer.unref) t.timer.unref();
  offers.set(t.id, t);
  return t;
}

const closed = (t, line) => ({ content: `${line}\n${summary(t)}`, components: [], allowedMentions: { parse: [] }, attachments: [] });

function offerPayload(t) {
  const T = i18n.T(t.lang);
  return {
    content: `🤝 **${T('Trade offer', 'عرض تبادل')}**\n${summary(t)}\n\n${T(`<@${t.to}>, press **Accept** to finish it.`, `<@${t.to}>، اضغط **قبول** لإتمامه.`)}`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}yes:${t.id}`).setLabel(T('Accept', 'قبول')).setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${PREFIX}no:${t.id}`).setLabel(T('Cancel', 'إلغاء')).setStyle(ButtonStyle.Secondary))],
    allowedMentions: { users: [t.to] },
  };
}

/** Buttons "trade:yes:<id>" / "trade:no:<id>". */
async function handleButton(interaction) {
  const [, action, id] = interaction.customId.split(':');
  const t = offers.get(id), me = interaction.user.id;
  const T = i18n.T(i18n.of(interaction));
  const tell = (content) => interaction.reply({ content, flags: 64, allowedMentions: { parse: [] } });
  if (!t) return tell(T('⌛ This trade is over.', '⌛ انتهى هذا التبادل.'));
  if (me !== t.from && me !== t.to) return tell(T('❌ This trade is not for you.', '❌ هذا التبادل ليس لك.'));
  if (action === 'yes' && me !== t.to) return tell(T('⏳ The other member has to accept. You can cancel.', '⏳ على العضو الآخر أن يقبل. تستطيع أنت الإلغاء.'));

  clearTimeout(t.timer);
  offers.delete(t.id);                       // from here on nobody else can press
  await interaction.deferUpdate();
  const TT = i18n.T(t.lang);
  if (action === 'no') {
    return interaction.editReply(closed(t, TT(`🚫 Cancelled by <@${me}>. No coins were moved.`, `🚫 ألغاه <@${me}>. لم تُنقل أي عملات.`)));
  }
  let line;
  try {
    const p = await settle(t);
    line = p ? problemText(p, t.lang) + TT(' No coins were moved.', ' لم تُنقل أي عملات.') : TT('✅ **Trade done**', '✅ **تم التبادل**');
  } catch (err) {
    console.error('[Trade] failed:', err);
    line = TT('❌ Something went wrong. No coins were moved.', '❌ حدث خطأ. لم تُنقل أي عملات.');
  }
  return interaction.editReply(closed(t, line));
}

module.exports = { WEEKLY_LIMIT, EXPIRES_MS, PREFIX, offers, open, offerPayload, handleButton, problem, problemText, settle, room, inOffer, summary };
