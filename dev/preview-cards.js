// Renders /profile, /inventory and /event cards into dev/out/cards/ (full size and Discord chat size).
process.env.BL_ECONOMY_DB = ':memory:';
process.env.BL_EVENT_START_FILE = require('path').join(require('os').tmpdir(), 'bl-prev-event.json');
const fs = require('fs'); const path = require('path');
const OUT = path.join(__dirname, 'out', 'cards'); fs.mkdirSync(OUT, { recursive: true });
const themes = require('../utils/ui/themes.js');
const lang = process.argv[2] || 'ar';
(async () => {
  await require('../utils/economy/database.js').ready;
  const views = require('../utils/economy/engine/views.js'); const boosts = require('../utils/economy/engine/boosts.js');
  const DATA = { balance: 1234567, chars: 183450, voiceMinutes: 5230, titles: [{ titleId: 'ms_voice_1', earnedAt: 1 }, { titleId: 'ms_voice_2', earnedAt: 2 }, { titleId: 'ms_text_1', earnedAt: 3 }, { titleId: 'event_halloween2026_bronze', earnedAt: 1.7e12 }] };
  const prefs = { ...themes.DEFAULTS };
  const save = (n, b) => fs.writeFileSync(path.join(OUT, n), b);
  save(`profile-${lang}.png`, await require('../utils/ui/profileCard.js').render({ name: 'تورا', avatar: null, data: DATA, prefs, lang }));
  await boosts.grantPotion('U1', 'text', 4, 't');
  const st = await views.inventoryState('U1'); const now = Date.now();
  save(`inventory-${lang}.png`, await require('../utils/ui/inventoryCard.js').render({ name: 'تورا', avatar: null, state: { ...st, balance: 98765, active: [{ type: 'text', multiplier: 2, startedAt: now - 3600e3, expiresAt: now + 2 * 3600e3 }], now }, prefs, lang }));
  const events = require('../utils/economy/engine/events.js');
  require('../utils/economy/engine/eventStart.js').set('christmas-2026', Date.now() - 86400e3);
  const s = await events.summary('U1');
  save(`event-${lang}.png`, await require('../utils/ui/eventCard.js').eventCard(s, lang));
  const { Image } = require('@napi-rs/canvas');
  console.log('ok');
  process.exit(0);
})();
