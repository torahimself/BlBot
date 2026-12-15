// Preview: a long warning history becomes readable pages (dev/out/paging/).
const fs = require('fs'); const path = require('path');
const pr = require('../utils/ui/pictureReplies.js');
const OUT = path.join(__dirname, 'out', 'paging'); fs.mkdirSync(OUT, { recursive: true });
const ts = (d) => Math.floor(Date.parse(d) / 1000);
const w = (n, id, reason, by, d, ev, pun) => ({ name: `Warning #${n} (ID ${id})`, value: `**Reason:** ${reason}\n**Issued by:** <@${by}>\n**Date:** <t:${ts(d)}:d>\n**Evidence:** ${ev}\n**Punishment:** ${pun}` });
const embed = { title: 'User Warning History', color: 0xff0000, description: '**User:** <@1>\n**User ID:** `1423620253203562496`\n**Current Warnings:** `4`',
  fields: [w(4, 891, 'ممنوع طلب ديرتي وبدون حدود', 2, '2026-12-14', 'No evidence provided.', 'jail'), w(3, 842, 'ممنوع كتابة كلمة بدون حدود', 3, '2026-12-10', 'No evidence provided.', 'None'),
    w(2, 832, 'ممنوع ديرتي', 4, '2026-12-08', 'No evidence provided.', 'jail'), w(2, 735, 'ممنوع طلب بدون حدود', 5, '2026-11-25', '📷 Image evidence attached — select this warning to view it.', 'jail'),
    w(1, 700, 'سبام', 2, '2026-11-20', 'No evidence provided.', 'None'), w(1, 650, 'ألفاظ', 3, '2026-11-02', 'No evidence provided.', 'mute')] };
const names = { 1: 'jhon', 2: 'AFK tf0k', 3: 'Still', 4: 'THE FOOL', 5: 'Elysium' };
const it = { user: { id: '9' }, guild: null, locale: 'ar', client: { users: { cache: new Map(Object.entries(names).map(([k, v]) => [k, { username: v }])) }, channels: { cache: new Map() } } };
(async () => {
  const out = await pr.convert(it, { embeds: [embed], components: [] }, false);
  fs.writeFileSync(path.join(OUT, 'page-1.webp'), out.files[0].attachment);
  const nav = out.components[out.components.length - 1].components;
  console.log('nav:', nav.map(b => b.label || b.emoji.name).join(' '));
  let k = 1;
  while (true) {
    const next = out.components[out.components.length - 1].components[2];
    if (next.disabled) break;
    const click = { customId: next.custom_id, user: { id: '9' }, locale: 'ar', update: async (p) => { out.components = p.components; fs.writeFileSync(path.join(OUT, `page-${++k}.webp`), p.files[0].attachment); } };
    await pr.handleButton(click);
  }
  console.log('pages', k);
})();
