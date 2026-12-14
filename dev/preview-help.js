// Renders /help pages as pictures into dev/out/ (preview only).
const fs = require('fs');
const path = require('path');
const i18n = require('../utils/i18n.js');
const card = require('../utils/ui/embedCard.js');
(async () => {
  await i18n.init().catch(() => {});
  const help = require('../commands/utility/help.js');
  const build = help._build || help.build;
  for (const lang of ['ar', 'en']) for (const page of ['home', 'start', 'chat', 'casino']) {
    const p = build(lang, '1', page);
    const png = await card.render(p.embeds[0], { lang, bg: process.env.BG || null });
    const f = path.join(__dirname, 'out', `help-${lang}-${page}${process.env.BG ? '-' + process.env.BG : ''}.png`);
    fs.writeFileSync(f, png); console.log(f);
  }
})();
