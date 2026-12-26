'use strict';
// Events that start by hand (settings: startAt: 'manual'). Staff run /eventstart and the start time is saved in
// data/event_start.json, so it survives restarts. Until then the event (and a shop that follows it) waits.
const fs = require('fs');
const path = require('path');

const FILE = process.env.BL_EVENT_START_FILE || path.join(__dirname, '..', '..', '..', 'data', 'event_start.json');
let cache = null;
function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (err) {
    if (err.code !== 'ENOENT') console.error('[Event] data/event_start.json is damaged:', err.message);
    cache = {};      // events.restoreStart() takes the time back from the database
  }
  return cache;
}
/** Start time (ms) of a hand-started event, or null while it hasn't been started. */
function get(eventId) { const v = load()[eventId]; return Number.isFinite(v) ? v : null; }
function set(eventId, ms) {
  const all = { ...load(), [eventId]: ms };
  if (ms == null) delete all[eventId];
  cache = all;
  try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(all, null, 2)); fs.renameSync(`${FILE}.tmp`, FILE); } catch (err) { console.error('[Event] could not save the start time:', err.message); }
}
const NOT_STARTED = 8.64e15;     // far future: «upcoming» until staff start it
module.exports = { get, set, NOT_STARTED, _reset: () => { cache = null; } };
