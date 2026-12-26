'use strict';
// Optional betting. Every game is free to play; a bet is only ever placed when
// the player chooses an amount. There is NO tax or fee on winnings.
//
// The one rule: in a Sunday→Saturday week a member may not bet more coins, or
// make more NET profit, than the limit for that kind of game. The two kinds are
// counted separately:
//   'house' — solo games against the bot (dice, roulette): weeklySoloCap
//   'pot'   — games against other members:                weeklyGroupCap
//   • Every finished bet counts, won or lost. Ties and refunds don't.
//   • A bet bigger than what is left this week is refused.
//   • A win that would pass the limit (dice pays 3x) is trimmed to it.
//
// All payouts go through settle(), which enforces the cap and keeps the books
// (bet_net_solo / bet_net_group) in the same transaction as the balance changes. Stakes are taken up
// front by the game itself (spendCoins); settle() pays out what is owed.

const settings = require('./settings');
const time = require('./time');
const dbx = require('./dbx');

const tableOf = (kind) => (kind === 'house' ? 'bet_net_solo' : 'bet_net_group');
const cap = (kind) => {
  const c = kind === 'house' ? settings.betting.weeklySoloCap : settings.betting.weeklyGroupCap;
  return Number.isFinite(c) ? c : Infinity;
};

async function weekRow(userId, week, kind) {
  const row = await dbx.get(`SELECT net, wagered FROM ${tableOf(kind)} WHERE userId = ? AND week = ?`, [userId, week]);
  return { net: (row && row.net) || 0, wagered: (row && row.wagered) || 0 };
}

async function weeklyNet(userId, now = Date.now(), kind = 'pot') {
  return (await weekRow(userId, time.weekStartKey(now), kind)).net;
}

// How much of the weekly limit is used: the coins bet, or the profit when that
// is higher. (|net| also covers bets made before `wagered` was recorded.)
async function weeklyUsed(userId, now = Date.now(), kind = 'pot') {
  const r = await weekRow(userId, time.weekStartKey(now), kind);
  return Math.max(r.wagered, Math.abs(r.net));
}

// The biggest bet this member may still place this week (0 = limit reached).
async function betLeft(userId, now = Date.now(), kind = 'pot') {
  return Math.max(0, cap(kind) - (await weeklyUsed(userId, now, kind)));
}

// Used when a bet is placed: refuses it if any of these members has less than
// `amount` left this week (they can still play for free).
// Returns { ok:true } or { ok:false, userId, left }.
async function checkCanBet(userIds, now = Date.now(), kind = 'pot', amount = 1) {
  for (const id of userIds) {
    const left = await betLeft(id, now, kind);
    if (left < Math.max(1, amount)) return { ok: false, userId: id, left };
  }
  return { ok: true };
}

/**
 * Pays out a finished bet.
 *
 *   kind     'pot'   — players' stakes make up the prizes (duels, lobby games).
 *                      Anything cut by the cap is handed back to the losers, so
 *                      coins are neither created nor destroyed.
 *            'house' — the bot is the opponent (dice, roulette). A cut is simply
 *                      not paid.
 *   stakes   { userId: coins staked }   (already taken from their balances)
 *   payouts  { userId: gross coins the game says they receive } (stake included)
 *
 * Returns { payouts, nets, capped:[userId], totalCut } with the amounts that
 * were REALLY paid.
 */
async function settle({ kind = 'pot', stakes = {}, payouts = {}, now = Date.now() }) {
  const ids = [...new Set([...Object.keys(stakes), ...Object.keys(payouts)])];
  const stake = (id) => Math.max(0, Math.floor(stakes[id] || 0));

  return dbx.exclusive('bets', async () => {
    const week = time.weekStartKey(now);
    const net = {};
    for (const id of ids) net[id] = (await weekRow(id, week, kind)).net;
    // Everybody just gets their stake back (a tie): nothing was really bet.
    const isRefund = ids.every(id => Math.floor(payouts[id] || 0) === stake(id));

    const gross = {};
    const cut = {};
    let totalCut = 0;
    for (const id of ids) {
      const s = stake(id);
      const g = Math.max(0, Math.floor(payouts[id] || 0));
      const profit = g - s;
      if (profit > 0) {
        const room = Math.max(0, cap(kind) - net[id]);
        const allowed = Math.min(profit, room);
        gross[id] = s + allowed;
        cut[id] = profit - allowed;
        totalCut += cut[id];
      } else {
        gross[id] = g;
        cut[id] = 0;
      }
    }

    // Pot games: return what the cap cut to the players who lost, in proportion
    // to what each lost.
    if (kind === 'pot' && totalCut > 0) {
      const losers = ids
        .filter(id => gross[id] < stake(id))
        .sort((a, b) => (stake(b) - gross[b]) - (stake(a) - gross[a]));
      const lossSum = losers.reduce((a, id) => a + (stake(id) - gross[id]), 0);
      if (lossSum > 0) {
        const pool = Math.min(totalCut, lossSum);
        let left = pool;
        for (const id of losers) {
          const loss = stake(id) - gross[id];
          const share = Math.min(loss, Math.floor((pool * loss) / lossSum));
          gross[id] += share;
          left -= share;
        }
        for (const id of losers) {            // hand out rounding leftovers
          while (left > 0 && gross[id] < stake(id)) { gross[id]++; left--; }
        }
      }
    }

    const parts = [];
    const nets = {};
    for (const id of ids) {
      const n = gross[id] - stake(id);
      nets[id] = n;
      const u = dbx.lit(id);
      if (gross[id] > 0) {
        parts.push(`INSERT INTO users (userId, balance) VALUES (${u}, ${gross[id]}) ON CONFLICT(userId) DO UPDATE SET balance = balance + ${gross[id]};`);
      }
      const w = isRefund ? 0 : stake(id);
      if (n !== 0 || w > 0) {
        parts.push(`INSERT INTO ${tableOf(kind)} (userId, week, net, wagered) VALUES (${u}, ${dbx.lit(week)}, ${n}, ${w}) ON CONFLICT(userId, week) DO UPDATE SET net = net + ${n}, wagered = wagered + ${w};`);
      }
    }
    if (parts.length) await dbx.atomic(parts.join('\n'));

    return { payouts: gross, nets, capped: ids.filter(id => cut[id] > 0), totalCut };
  });
}

module.exports = { cap, weeklyNet, weeklyUsed, betLeft, checkCanBet, settle };
