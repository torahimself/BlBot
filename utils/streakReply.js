'use strict';
// The bot puts a 🔥 reaction on a member's FIRST message of the day (Riyadh time). Nothing is written in the chat.
// On trial. To turn it off: config.js → streakReplies.enabled = false. The streak itself is counted in
// utils/economy/engine/streaks.js and keeps working either way.

const config = require('../config.js');
const dbx = require('./economy/engine/dbx.js');
const time = require('./economy/engine/time.js');
const streaks = require('./economy/engine/streaks.js');

let ready = null;
function ensure() {
  if (!ready) {
    ready = dbx.run('CREATE TABLE IF NOT EXISTS streak_replies (userId TEXT PRIMARY KEY, day TEXT NOT NULL)')
      .catch((err) => { ready = null; throw err; });
  }
  return ready;
}

const done = new Map();      // userId → day already done (saves a DB read on every message)

/** Call for every member message. Returns true when it reacted. Never throws. */
async function onMessage(message, now = Date.now()) {
  try {
    const cfg = config.streakReplies;
    if (!cfg || !cfg.enabled || !message.guild) return false;
    const skip = cfg.skipChannelIds || [];
    const parent = message.channel && message.channel.parentId;
    if (skip.includes(message.channelId || message.channel.id) || (parent && skip.includes(parent))) return false;
    const id = message.author.id, day = time.dayKey(now);
    if (done.get(id) === day) return false;
    if (done.size > 60000) done.clear();
    done.set(id, day);
    await ensure();
    const claimed = await dbx.run(
      'INSERT INTO streak_replies (userId, day) VALUES (?, ?) ON CONFLICT(userId) DO UPDATE SET day = excluded.day WHERE day <> excluded.day', [id, day]);
    if (!claimed.changes) return false;
    await streaks.touch(id, now);
    const { current } = await streaks.get(id, now);
    if (!(current > 0)) return false;
    await message.react('🔥');
    return true;
  } catch (err) {
    console.error('[Streak] reaction failed:', err.message);
    return false;
  }
}

module.exports = { onMessage, _forget: () => done.clear() };
