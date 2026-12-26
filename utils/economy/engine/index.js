'use strict';
// Starts the economy engine's background jobs. Called once from events/ready.js.
//
//   • the voice sampler (every minute: who is eligible RIGHT NOW → credit them)
//   • the event clock (every minute: finalise + pay a finished event, keep the
//     optional live progress message fresh)
//   • the weekly staff summary (every Sunday)
//   • housekeeping (deletes old daily and weekly counters)
//
// Text activity does not need a job: events/messageCreate.js calls
// activity.onMessage() for every message.

const settings = require('./settings');
const activity = require('./activity');
const events = require('./events');
const night = require('./night');
const { VoiceTicker } = require('./voice');

let ticker = null;
let timers = [];

function start(client) {
  settings.validate();                       // refuse to run with an invalid economy
  stop();

  require('../../games/credit.js').setClient(client);
  events.restoreStart().catch((err) => console.error('[Event] start time check failed:', err.message));
  ticker = new VoiceTicker(client);
  ticker.start();

  const eventTick = () => {
    events.finalizeIfDue(client).catch((err) => console.error('[Event] finalize failed:', err));
    require('../seasonalShop.js').tick(client).catch((err) => console.error('[Shop] clock failed:', err.message));
    events.updateProgressMessage(client).catch((err) => console.error('[Event] progress update failed:', err.message));
  };
  const summaryTick = () => require('../../weeklySummary.js').tick(client).catch((err) => console.error('[Summary] weekly summary failed:', err.message));
  const prune = () => {
    activity.pruneOld().catch((err) => console.error('[Economy] prune failed:', err.message));
  };

  const nightTick = () => night.syncIfDue(client).catch((err) => console.error('[Night] sync failed:', err.message));
  timers.push(setInterval(nightTick, settings.nightRoles.syncIntervalMs));
  timers.push(setInterval(eventTick, 60 * 1000));
  timers.push(setInterval(summaryTick, 5 * 60 * 1000));
  timers.push(setInterval(prune, 6 * 60 * 60 * 1000));
  for (const t of timers) if (t.unref) t.unref();

  setTimeout(eventTick, 10 * 1000).unref?.();
  setTimeout(nightTick, 20 * 1000).unref?.();   // catches up after downtime
  setTimeout(prune, 30 * 1000).unref?.();

  const ev = events.current();
  console.log(`💰 Economy engine started (voice sampler every ${settings.voice.tickMs / 1000}s` +
    `${ev ? `, event "${ev.name}": ${events.phase()}` : ', no event configured'})`);
}

function stop() {
  if (ticker) ticker.stop();
  ticker = null;
  for (const t of timers) clearInterval(t);
  timers = [];
}

module.exports = { start, stop };
