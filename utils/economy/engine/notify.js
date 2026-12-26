'use strict';
// Best-effort direct messages. A failed DM (closed DMs, deleted account, ...)
// never affects the reward it was announcing — the reward is always saved first.

const lastSent = new Map();   // "kind:userId" -> timestamp

function pruneCooldowns(now) {
  if (lastSent.size < 5000) return;
  for (const [k, t] of lastSent) if (now - t > 24 * 60 * 60 * 1000) lastSent.delete(k);
}

/**
 * @param {object|null} client
 * @param {string} userId
 * @param {string|object} content   text or a discord.js message payload
 * @param {{cooldownKey?:string, cooldownMs?:number, now?:number}} [opts]
 * @returns {Promise<boolean>} true if a DM was actually delivered
 */
async function dm(client, userId, content, opts = {}) {
  if (!client || !client.users) return false;
  const now = opts.now ?? Date.now();
  if (opts.cooldownKey) {
    const k = `${opts.cooldownKey}:${userId}`;
    if (now - (lastSent.get(k) || 0) < (opts.cooldownMs || 0)) return false;
    lastSent.set(k, now);
    pruneCooldowns(now);
  }
  try {
    const user = await client.users.fetch(userId);
    await user.send(content);
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { dm };
