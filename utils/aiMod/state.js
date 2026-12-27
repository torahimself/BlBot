'use strict';
// Small saved state of the AI moderator (data/ai_mod.json): today's AI usage and who already got the newcomer guide.
// No message text and no media is ever saved here.

const fs = require('fs');
const path = require('path');

const FILE = process.env.BL_AI_MOD_FILE || path.join(__dirname, '../../data/ai_mod.json');
const DAY = 24 * 60 * 60 * 1000;
let state = null;

function load() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { state = {}; }
  state.usage = state.usage || { day: '', used: {} };
  state.guided = state.guided || {};
  state.minors = state.minors || {};
  return state;
}
function save() {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.error('[AiMod] could not save state:', e.message); }
}

/** Requests sent today (UTC) per model. */
function usage(now = Date.now()) {
  const s = load(), day = new Date(now).toISOString().slice(0, 10);
  if (s.usage.day !== day) s.usage = { day, used: {} };
  return s.usage.used;
}
function countRequest(model, now = Date.now()) { const u = usage(now); u[model] = (u[model] || 0) + 1; save(); }

/** true once per member per `days`: claims the right to send them the guide. */
function claimGuide(userId, days, now = Date.now()) {
  const g = load().guided;
  if (state.minors[userId]) return false;                    // said they are under 18
  for (const id of Object.keys(g)) if (now - g[id] > days * DAY) delete g[id];
  if (g[userId]) return false;
  g[userId] = now; save();
  return true;
}
/** Never send this member the guide. */
function neverGuide(userId, now = Date.now()) { load().minors[userId] = now; save(); }
function releaseGuide(userId) { delete load().guided[userId]; save(); }

module.exports = { usage, countRequest, claimGuide, releaseGuide, neverGuide, _reset: () => { state = { usage: { day: '', used: {} }, guided: {}, minors: {} }; } };
