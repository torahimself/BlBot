'use strict';
// Shared helpers for OPTIONAL betting in the games.
//
// A game's `amount` / `betAmount` is 0 when it is played for free. Every coin
// movement in the games goes through here, so a free game can never touch a
// balance, and real bets are settled by engine/betting.js (no tax, weekly
// limits, one for solo games and one for games against members).

const { getBalance, updateBalance, spendCoins } = require('./shopManager.js');
const betting = require('./engine/betting.js');
const dbx = require('./engine/dbx.js');
const fmt = require('./engine/format.js');

const isBet = (amount) => Number.isFinite(amount) && amount > 0;

// Stakes a running game holds are written to the party_stakes table under `ledger` ("d:<duel>" or "g:<game>"), so
// utils/games/session.js init() can hand them back after a restart. A row is struck off when it is refunded or paid.
async function record(ledger, id, amount) {
  if (ledger) await dbx.run('INSERT OR REPLACE INTO party_stakes (sessionId, userId, amount, createdAt) VALUES (?, ?, ?, ?)', [ledger, id, amount, Date.now()]);
}
async function clearLedger(ledger) {
  if (ledger) await dbx.run('DELETE FROM party_stakes WHERE sessionId = ?', [ledger]).catch((err) => console.error('[Stakes] could not clear the ledger:', err.message));
}

// Takes `amount` from every id atomically (each deduction only succeeds if that
// player can afford it right now). If anyone can't pay, everything already
// taken is returned. Free game → { ok: true } and nothing moves.
async function takeStakes(ids, amount, ledger = null) {
  if (!isBet(amount)) return { ok: true };
  const taken = [];
  for (const id of ids) {
    if (!(await spendCoins(id, amount))) {
      await refundStakes(taken, amount, ledger);
      return { ok: false, brokeId: id };
    }
    try {
      await record(ledger, id, amount);
      taken.push(id);
    } catch (err) {
      await updateBalance(id, amount);
      await refundStakes(taken, amount, ledger);
      throw err;
    }
  }
  return { ok: true };
}

// Gives stakes back (cancelled / timed-out / errored game). No-op when free. With a ledger each stake is given
// back once at most, however often this is called.
async function refundStakes(ids, amount, ledger = null) {
  if (!isBet(amount)) return;
  for (const id of ids) {
    try {
      if (ledger && !(await dbx.run('DELETE FROM party_stakes WHERE sessionId = ? AND userId = ?', [ledger, id])).changes) continue;
      await updateBalance(id, amount);
    } catch (err) { console.error(`[Stakes] Refund failed for ${id}:`, err); }
  }
}

// May everyone here still bet `amount` this week? → { ok:false, userId, left } if
// not (they can still play for free). kind: 'house' = solo game, 'pot' = against
// members. Free game → ok.
async function canBet(ids, amount, kind = 'pot') {
  if (!isBet(amount)) return { ok: true };
  return betting.checkCanBet(ids, Date.now(), kind, amount);
}

// Pays out a finished BET game. stakes/payouts are { userId: coins } (payout is
// the gross amount, stake included). Free games (all stakes 0) return an empty
// result and move nothing. `note` is a ready-made line when the cap trimmed a prize.
async function settleBet({ kind = 'pot', stakes = {}, payouts = {}, lang = 'en' }) {
  const total = Object.values(stakes).reduce((a, b) => a + (b || 0), 0);
  if (total <= 0) return { payouts: {}, nets: {}, capped: [], totalCut: 0, note: '', free: true };
  const r = await betting.settle({ kind, stakes, payouts });
  r.free = false;
  const who = `<@${r.capped.join('>, <@')}>`, cap = fmt.num(betting.cap(kind)), solo = kind === 'house';
  r.note = !r.capped.length ? '' : lang === 'ar'
    ? `\n⚠️ ${who} وصل إلى الحد الأسبوعي لأرباح ${solo ? 'الألعاب الفردية' : 'الألعاب الجماعية'} (**${cap}** عملة) — تم تخفيض الجائزة${kind === 'pot' ? ' وعاد الباقي للاعبين الآخرين' : ''}.`
    : `\n⚠️ ${who} reached the weekly profit limit for ${solo ? 'solo' : 'multiplayer'} games (**${cap}** coins) — the prize was reduced${kind === 'pot' ? ' and the excess went back to the other player(s)' : ''}.`;
  return r;
}

const betLabel = (amount, lang = 'en') => (lang === 'ar'
  ? (isBet(amount) ? `الرهان: **${amount}** عملة لكل لاعب` : 'لعبة مجانية — بدون رهان')
  : (isBet(amount) ? `Bet: **${amount}** coins/player` : 'Free game — no bet'));

// Why a bet was refused. `check` is what canBet returned; `other` = the member
// over the limit is not the one reading this.
const capRefusal = (check, other, lang = 'en', kind = 'pot') => {
  const { userId, left } = check;
  const cap = fmt.num(betting.cap(kind)), solo = kind === 'house';
  if (lang === 'ar') {
    const games = solo ? 'الألعاب الفردية' : 'الألعاب الجماعية';
    if (left > 0) return `❌ الرهان أكبر من المتبقي ${other ? `لـ <@${userId}>` : 'لك'} هذا الأسبوع في ${games}: **${fmt.num(left)}** من **${cap}** عملة. يتجدد الحد يوم الأحد.`;
    return `❌ ${other ? `<@${userId}> وصل` : 'وصلت'} إلى الحد الأسبوعي للرهان في ${games} (**${cap}** عملة)، ويتجدد يوم الأحد. ${other ? 'العبوا' : 'تستطيع اللعب'} مجانًا بترك الرهان فارغًا.`;
  }
  const games = solo ? 'solo' : 'multiplayer';
  if (left > 0) return `❌ That bet is too big. ${other ? `<@${userId}> has` : 'You have'} **${fmt.num(left)}** of the weekly **${cap}** coins left to bet in ${games} games. The limit resets on Sunday.`;
  return `❌ ${other ? `<@${userId}> has` : 'You have'} reached the weekly betting limit for ${games} games (**${cap}** coins). It resets on Sunday. ` +
    `${other ? 'Play' : 'You can still play'} for free by leaving the bet empty.`;
};

// One whole solo bet against the bot: weekly check, stake, payout. `payout` is the
// gross amount the game pays (0 = lost). A member's solo bets run one at a time, so
// several commands sent at once can't all pass the weekly check before the first
// one is counted. → { refused: text } or the settleBet result.
function soloBet({ userId, bet, payout, lang = 'en' }) {
  return dbx.exclusive('solo:' + userId, async () => {
    const check = await canBet([userId], bet, 'house');
    if (!check.ok) return { refused: capRefusal(check, false, lang, 'house') };
    // Atomic: only succeeds if the member can afford it right now.
    if (!(await spendCoins(userId, bet))) {
      const balance = await getBalance(userId);
      return { refused: lang === 'ar' ? `❌ لديك ${balance} عملة فقط، لا يمكنك المراهنة بـ ${bet}.` : `❌ You only have ${balance} coins. You cannot bet ${bet}.` };
    }
    return settleBet({ kind: 'house', stakes: { [userId]: bet }, payouts: payout > 0 ? { [userId]: payout } : {}, lang });
  });
}

module.exports = { isBet, takeStakes, refundStakes, clearLedger, canBet, settleBet, betLabel, capRefusal, soloBet };
