'use strict';
// What a finished game gives besides coins: event points and progress on the daily quest.
// Every game calls this once when it ends properly: the party games, dice, red or black, duels and the group games.
// Playing alone counts too; the event's daily limit (points.gamesPerDayMax) stops farming.
//
// Returns the lines to add under the result ('' when there is nothing to say). Never throws.

const events = require('../economy/engine/events.js');
const i18n = require('../i18n.js');

let shared = null;        // the Discord client, set once when the bot starts (some games don't carry it)
const setClient = (client) => { shared = client; };
const names = (ids) => ids.map((id) => `<@${id}>`).join(' ');

async function credit({ ids = [], winners = [], lang = i18n.DEFAULT, client = null }) {
  const T = i18n.T(lang), who = [...new Set(ids)];
  client = client || shared;
  let note = '';
  try { await require('../economy/engine/quests.js').onGame(who, winners, client); } catch (err) { console.error('[Quest] game credit failed:', err); }
  try {
    const ev = events.current();
    if (!ev || !ev.points.gamesMax || events.phase(Date.now(), ev) !== 'active') return note;
    const U = events.unitOf(ev, lang);
    if (!who.length) return note + T(`\n-# ${U.emoji} Nobody really played this game, so it did not count.`, `\n-# ${U.emoji} لم يشارك أحد فعليًا في هذه اللعبة فلم تُحتسب.`);
    const got = [];
    await events.recordGames(who, Date.now(), got, client);
    const capped = who.filter((id) => !got.includes(id));
    if (got.length) note += `\n${U.emoji} +${ev.points.pointsPerGame} ${U.name}: ${names(got)}`;
    if (capped.length) note += T(`\n-# ${names(capped)} reached today's limit of ${ev.points.gamesPerDayMax} games.`, `\n-# ${names(capped)} وصلوا حد ${ev.points.gamesPerDayMax} ألعاب اليوم.`);
  } catch (err) {
    console.error('[Games] event credit failed:', err);
  }
  return note;
}

module.exports = { credit, setClient };
