'use strict';
// /buy — one place for everything that costs coins:
//   🎭 Custom role  (instant, same flow as the old /buyrole)
//   🍂 Seasonal shop (time-limited; see seasonalShop.js)
//   🎨 Cosmetics     (always open: card colours, backgrounds, avatar frames; see ui/cosmetics.js)
// custom ids (all start with "shop:"):  shop:home|role|ss|pick|buy|cos|cpick|cbuy:<userId>[:<itemId>]

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
} = require('discord.js');
const seasonal = require('./seasonalShop');
const icons = require('../ui/icons.js');
const em = (e) => { const t = icons.text(e); return t ? t + ' ' : ''; };           // own pictures show only if uploaded as Discord emoji
const withEmoji = (o, e) => { const c = icons.component(e); return c ? o.setEmoji(c) : o; };
const shopManager = require('./shopManager');
const cosmetics = require('../ui/cosmetics');
const dbx = require('./engine/dbx');
const i18n = require('../i18n.js');
const L = (userId, lang) => lang || i18n.of(userId);

// Arabic for the shop's English result lines (from here and seasonalShop.buy).
function msgAr(lang, m) {
  if (lang !== 'ar' || !m) return m;
  return String(m)
    .replace(/^⏳ The seasonal shop has not opened yet\.$/, '⏳ المتجر الموسمي لم يفتح بعد.')
    .replace(/^🔒 The seasonal shop is closed\.$/, '🔒 المتجر الموسمي مغلق.')
    .replace(/^❌ That item does not exist\.$/, '❌ هذا العنصر غير موجود.')
    .replace(/^✅ You already own (.+)\.$/, '✅ أنت تملك $1 بالفعل.')
    .replace(/^❌ You need (\*\*[\d,]+\*\*) coins for (.+)\. You have (\*\*[\d,]+\*\*)\.$/, '❌ تحتاج $1 عملة لشراء $2. لديك $3.')
    .replace(/^⚠️ Something went wrong — you were not charged\.$/, '⚠️ حدث خطأ — لم يتم خصم أي شيء.');
}

const EPHEMERAL = 64;
const num = (n) => Number(n).toLocaleString('en-US');
const KIND = { title: '🏷️ Titles', theme: '🎨 Card colours', background: '🖼️ Card backgrounds', extra: '🎁 Card stickers' };
const KIND_AR = { title: '🏷️ ألقاب', theme: '🎨 ألوان البطاقة', background: '🖼️ خلفيات البطاقة', extra: '🎁 ملصقات البطاقة', frame: '🖼️ إطارات الصورة' };
const kindName = (k, lang, en) => (lang === 'ar' && KIND_AR[k]) || en[k];

function roleModal(lang) {
  const T = i18n.T(lang || i18n.DEFAULT);
  return new ModalBuilder().setCustomId('buyRoleModal').setTitle(T('Create Custom Role', 'إنشاء رتبة خاصة')).addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('roleName').setLabel(T('Role Name', 'اسم الرتبة')).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('roleIcon').setLabel(T('Icon URL (optional)', 'رابط الأيقونة (اختياري)')).setStyle(TextInputStyle.Short).setRequired(false)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('roleColor').setLabel(T('Color (hex code, e.g., #FF0000)', 'اللون (كود hex، مثل #FF0000)')).setStyle(TextInputStyle.Short).setRequired(false).setPlaceholder('#00FF00')),
  );
}

/** The /buy home screen. */
async function home(userId, now = Date.now(), lang = null) {
  lang = L(userId, lang); const T = i18n.T(lang);
  const s = seasonal.current();
  const ph = seasonal.phase(now, s);
  const bal = await shopManager.getBalance(userId);
  const lines = [
    T(`💰 Your coins: **${num(bal)}**`, `💰 عملاتك: **${num(bal)}**`),
    '',
    T(`🎭 **Custom role** — **${num(shopManager.ROLE_PRICE)}** coins. Your own role, created instantly.`, `🎭 **رتبة خاصة** — **${num(shopManager.ROLE_PRICE)}** عملة. رتبتك الخاصة، تُنشأ فورًا.`),
    T(`🎨 **Cosmetics** — card colours, backgrounds and avatar frames. Always open.`, `🎨 **التجميل** — ألوان وخلفيات البطاقة وإطارات الصورة. مفتوح دائمًا.`),
  ];
  const sName = s ? ((lang === 'ar' && s.nameAr) || s.name) : '';
  let ssLabel = T('Seasonal shop', 'المتجر الموسمي'), ssDisabled = true;
  if (s && ph === 'open') {
    const end = Math.floor(seasonal.windowOf(s).endAt / 1000);
    const words = lang === 'ar' ? { title: 'ألقاب', theme: 'ألوان بطاقة', background: 'خلفيات', extra: 'ملصقات' } : { title: 'titles', theme: 'card colours', background: 'backgrounds', extra: 'stickers' };
    const kinds = [...new Set(s.items.map(i => i.kind))].map(k => words[k]).filter(Boolean);
    const and = T(' and ', ' و');
    lines.push(T(`${em(s.emoji)}**${sName}** — limited ${kinds.length > 1 ? kinds.slice(0, -1).join(', ') + and + kinds[kinds.length - 1] : kinds[0] || 'items'}. Closes <t:${end}:R>!`,
      `${em(s.emoji)}**${sName}** — ${kinds.length > 1 ? kinds.slice(0, -1).join('، ') + and + kinds[kinds.length - 1] : kinds[0] || 'عناصر'} لفترة محدودة. يغلق <t:${end}:R>!`));
    ssLabel = T(`${sName} (closes soon)`, `${sName} (يغلق قريبًا)`); ssDisabled = false;
  } else if (s && ph === 'upcoming') {
    lines.push(seasonal.startKnown(s)
      ? T(`${em(s.emoji)}**${sName}** opens <t:${Math.floor(seasonal.windowOf(s).startAt / 1000)}:R>.`, `${em(s.emoji)}**${sName}** يفتح <t:${Math.floor(seasonal.windowOf(s).startAt / 1000)}:R>.`)
      : T(`${em(s.emoji)}**${sName}** opens when the event starts.`, `${em(s.emoji)}**${sName}** يفتح مع بداية الفعالية.`));
    ssLabel = T(`${sName} (opens soon)`, `${sName} (يفتح قريبًا)`);
  } else {
    lines.push(T('**Seasonal shop** — closed right now. The next one is coming!', '**المتجر الموسمي** — مغلق حاليًا. القادم في الطريق!'));
  }
  const embed = new EmbedBuilder().setColor(0x5865F2).setTitle(T('🛒 Shop', '🛒 المتجر')).setDescription(lines.join('\n'));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`shop:role:${userId}`).setLabel(T('Buy a custom role', 'شراء رتبة خاصة')).setEmoji('🎭').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`shop:cos:${userId}`).setLabel(T('Cosmetics', 'التجميل')).setEmoji('🎨').setStyle(ButtonStyle.Primary),
    withEmoji(new ButtonBuilder().setCustomId(`shop:ss:${userId}`).setLabel(ssLabel.slice(0, 80)).setStyle(ButtonStyle.Success).setDisabled(ssDisabled), s ? s.emoji : null),
  );
  return { content: '', embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

/** The seasonal shop page. `note` = a line shown on top (e.g. "✅ bought …"). */
async function shopPage(userId, note = '', now = Date.now(), lang = null) {
  lang = L(userId, lang); const T = i18n.T(lang);
  note = msgAr(lang, note);
  const s = seasonal.current();
  if (!s || seasonal.phase(now, s) !== 'open') return { ...(await home(userId, now, lang)), content: note || T('🔒 The seasonal shop is closed.', '🔒 المتجر الموسمي مغلق.') };
  const owned = new Set(await seasonal.ownedIds(userId));
  const bal = await shopManager.getBalance(userId);
  const end = Math.floor(seasonal.windowOf(s).endAt / 1000);
  const embed = new EmbedBuilder().setColor(0xE67E22).setTitle(`${em(s.emoji)}${(lang === 'ar' && s.nameAr) || s.name}`.trim())
    .setDescription(T(`💰 Your coins: **${num(bal)}** · closes <t:${end}:R>\nWhat you buy stays yours **forever**, even after the shop closes. Colours, backgrounds and stickers are picked in **/profile → Customize**; titles show next to your name.`,
      `💰 عملاتك: **${num(bal)}** · يغلق <t:${end}:R>\nما تشتريه يبقى لك **للأبد** حتى بعد إغلاق المتجر. الألوان والخلفيات والملصقات تختارها من **/profile ← تخصيص**، والألقاب تظهر بجانب اسمك.`));
  for (const kind of Object.keys(KIND)) {
    const items = s.items.filter(i => i.kind === kind);
    if (!items.length) continue;
    embed.addFields({ name: kindName(kind, lang, KIND), value: items.map(i => `${owned.has(i.id) ? '✅ ' : em(i.emoji)}**${i.name}** — ${owned.has(i.id) ? T('owned', 'مملوك') : num(i.price) + T(' coins', ' عملة')}\n-# ${i.blurb}`).join('\n').slice(0, 1024) });
  }
  const buyable = s.items.filter(i => !owned.has(i.id));
  const components = [];
  if (buyable.length) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`shop:pick:${userId}`).setPlaceholder(T('Choose an item to buy…', 'اختر عنصرًا لشرائه…'))
        .addOptions(buyable.slice(0, 25).map(i => withEmoji(new StringSelectMenuOptionBuilder().setLabel(`${i.name} — ${num(i.price)}`.slice(0, 100)).setValue(i.id), i.emoji).setDescription(`${kindName(i.kind, lang, KIND).replace(/^\S+\s/, '')}: ${i.blurb}`.slice(0, 100)))),
    ));
  } else embed.setFooter({ text: T('You own everything in this shop! 🎉', 'تملك كل شيء في هذا المتجر! 🎉') });
  components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop:home:${userId}`).setLabel(T('Back', 'رجوع')).setEmoji('⬅️').setStyle(ButtonStyle.Secondary)));
  return { content: note, embeds: [embed], components, allowedMentions: { parse: [] } };
}

// ── 🎨 Cosmetics (permanent) ─────────────────────────────────────────────────
const COS_KIND = { theme: '🎨 Card colours', background: '🖼️ Card backgrounds', frame: '🖼️ Avatar frames' };

async function cosmeticsPage(userId, note = '', lang = null) {
  lang = L(userId, lang); const T = i18n.T(lang);
  note = msgAr(lang, note);
  const owned = new Set(await seasonal.ownedIds(userId));
  const bal = await shopManager.getBalance(userId);
  const embed = new EmbedBuilder().setColor(0x9B59B6).setTitle(T('🎨 Cosmetics', '🎨 التجميل'))
    .setDescription(T(`💰 Your coins: **${num(bal)}**\nAlways on sale, and yours **forever**. Equip them in **/profile → Customize** (frames: **Avatar & frame**).\n🎁 Want to treat a friend? Use **/gift buy**.`,
      `💰 عملاتك: **${num(bal)}**\nمعروضة دائمًا، وتبقى لك **للأبد**. استخدمها من **/profile ← تخصيص** (الإطارات: **الصورة والإطار**).\n🎁 تريد إهداء صديق؟ استخدم **/gift buy**.`));
  for (const kind of Object.keys(COS_KIND)) {
    const items = cosmetics.CATALOG.filter(i => i.kind === kind);
    if (items.length) embed.addFields({ name: kindName(kind, lang, COS_KIND), value: items.map(i => `${owned.has(i.id) ? '✅ ' : i.emoji + ' '}**${i.name}** — ${owned.has(i.id) ? T('owned', 'مملوك') : num(i.price) + T(' coins', ' عملة')}\n-# ${i.blurb}`).join('\n').slice(0, 1024) });
  }
  const buyable = cosmetics.CATALOG.filter(i => !owned.has(i.id));
  const components = [];
  if (buyable.length) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`shop:cpick:${userId}`).setPlaceholder(T('Choose an item to buy…', 'اختر عنصرًا لشرائه…'))
        .addOptions(buyable.slice(0, 25).map(i => new StringSelectMenuOptionBuilder().setLabel(`${i.name} — ${num(i.price)}`.slice(0, 100)).setValue(i.id).setEmoji(i.emoji).setDescription(`${kindName(i.kind, lang, COS_KIND).replace(/^\S+\s/, '')}: ${i.blurb}`.slice(0, 100)))),
    ));
  } else embed.setFooter({ text: T('You own every cosmetic! 🎉', 'تملك كل عناصر التجميل! 🎉') });
  components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop:home:${userId}`).setLabel(T('Back', 'رجوع')).setEmoji('⬅️').setStyle(ButtonStyle.Secondary)));
  return { content: note, embeds: [embed], components, allowedMentions: { parse: [] } };
}

/** Buys a permanent cosmetic. Coins are taken atomically first and handed back if the insert fails. */
async function buyCosmetic(userId, itemId, now = Date.now()) {
  await seasonal.init();
  const item = cosmetics.catalogItem(itemId);
  if (!item) return { ok: false, error: '❌ That item does not exist.' };
  return dbx.exclusive(`shop:${userId}`, async () => {
    if ((await seasonal.ownedIds(userId)).includes(item.id)) return { ok: false, error: `✅ You already own **${item.name}**.` };
    const paid = await shopManager.spendCoins(userId, item.price);
    if (!paid) return { ok: false, error: `❌ You need **${num(item.price)}** coins for **${item.name}**. You have **${num(await shopManager.getBalance(userId))}**.` };
    try {
      const r = await dbx.run('INSERT OR IGNORE INTO shop_purchases (userId, itemId, shopId, price, boughtAt) VALUES (?, ?, ?, ?, ?)', [userId, item.id, 'cosmetics', item.price, now]);
      if (!r.changes) { await shopManager.updateBalance(userId, item.price); return { ok: false, error: `✅ You already own **${item.name}**.` }; }
    } catch (err) {
      console.error('[Shop] cosmetic purchase failed, refunding:', err);
      await shopManager.updateBalance(userId, item.price);
      return { ok: false, error: '⚠️ Something went wrong — you were not charged.' };
    }
    return { ok: true, item };
  });
}

function confirmPage(userId, item, bal, buyAction = 'buy', backAction = 'ss', lang = null) {
  lang = L(userId, lang); const T = i18n.T(lang);
  const can = bal >= item.price;
  const embed = new EmbedBuilder().setColor(can ? 0x57F287 : 0xED4245).setTitle(`${em(item.emoji)}${item.name}`.trim())
    .setDescription(T(`${item.blurb}\n\n**Price:** ${num(item.price)} coins\n**Your coins:** ${num(bal)}${can ? '' : '\n\n❌ You do not have enough coins.'}`,
      `${item.blurb}\n\n**السعر:** ${num(item.price)} عملة\n**عملاتك:** ${num(bal)}${can ? '' : '\n\n❌ ليس لديك عملات كافية.'}`));
  return {
    content: '', embeds: [embed], allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`shop:${buyAction}:${userId}:${item.id}`).setLabel(T(`Buy for ${num(item.price)}`, `شراء بـ ${num(item.price)}`)).setStyle(ButtonStyle.Success).setDisabled(!can),
      new ButtonBuilder().setCustomId(`shop:${backAction}:${userId}`).setLabel(T('Cancel', 'إلغاء')).setStyle(ButtonStyle.Secondary),
    )],
  };
}

const HOW_TO_USE_AR = { title: 'يظهر الآن بجانب اسمك — اختر الألقاب المعروضة من **/profile ← تخصيص**.', theme: 'استخدمه من **/profile ← تخصيص ← الثيم**.', background: 'استخدمها من **/profile ← تخصيص ← الخلفية**.', extra: 'ضعه على بطاقتك من **/profile ← تخصيص ← الملصق**.', frame: 'استخدمه من **/profile ← تخصيص ← الصورة والإطار**.' };
const HOW_TO_USE = { title: 'It now shows next to your name — pick which titles to display in **/profile → Customize**.', theme: 'Equip it in **/profile → Customize → Theme**.', background: 'Equip it in **/profile → Customize → Background**.', extra: 'Wear it on your card in **/profile → Customize → Sticker**.', frame: 'Equip it in **/profile → Customize → Avatar & frame**.' };

/** Handles every "shop:" interaction. Returns true when it was ours. Never throws. */
async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('shop:')) return false;
  const [, action, ownerId, itemId] = id.split(':');
  const lang = i18n.of(interaction); const T = i18n.T(lang);
  const bought = (item) => T(`✅ You bought **${item.name}**! ${HOW_TO_USE[item.kind]}`, `✅ اشتريت **${item.name}**! ${HOW_TO_USE_AR[item.kind] || ''}`);
  try {
    if (interaction.user.id !== ownerId) { await interaction.reply({ content: T('❌ This is not your menu — use **/buy**.', '❌ هذه ليست قائمتك — استخدم **/buy**.'), flags: EPHEMERAL }); return true; }
    if (action === 'role') { await interaction.showModal(roleModal(lang)); return true; }      // a form must be the immediate response

    await interaction.deferUpdate();
    if (action === 'home') return void await interaction.editReply(await home(ownerId, Date.now(), lang)), true;
    if (action === 'ss') return void await interaction.editReply(await shopPage(ownerId, '', Date.now(), lang)), true;
    if (action === 'pick') {
      const s = seasonal.current();
      const item = s && s.items.find(i => i.id === interaction.values[0]);
      if (!item || seasonal.phase(Date.now(), s) !== 'open') return void await interaction.editReply(await shopPage(ownerId, '🔒 The seasonal shop is closed.', Date.now(), lang)), true;
      await interaction.editReply(confirmPage(ownerId, item, await shopManager.getBalance(ownerId), 'buy', 'ss', lang));
      return true;
    }
    if (action === 'cos') return void await interaction.editReply(await cosmeticsPage(ownerId, '', lang)), true;
    if (action === 'cpick') {
      const item = cosmetics.catalogItem(interaction.values[0]);
      if (!item) return void await interaction.editReply(await cosmeticsPage(ownerId, '❌ That item does not exist.', lang)), true;
      await interaction.editReply(confirmPage(ownerId, item, await shopManager.getBalance(ownerId), 'cbuy', 'cos', lang));
      return true;
    }
    if (action === 'cbuy') {
      const r = await buyCosmetic(ownerId, itemId);
      await interaction.editReply(await cosmeticsPage(ownerId, r.ok ? bought(r.item) : r.error, lang));
      return true;
    }
    if (action === 'buy') {
      const r = await seasonal.buy(ownerId, itemId);
      const note = r.ok ? bought(r.item) : r.error;
      await interaction.editReply(await shopPage(ownerId, note, Date.now(), lang));
      return true;
    }
    return true;
  } catch (err) {
    console.error('[Shop] menu failed:', err);
    try {
      const msg = { content: T('❌ Something went wrong — please try again.', '❌ حدث خطأ — حاول مرة أخرى.'), flags: EPHEMERAL };
      if (interaction.deferred || interaction.replied) await interaction.followUp(msg); else await interaction.reply(msg);
    } catch (_) { /* nothing more to do */ }
    return true;
  }
}

module.exports = { msgAr, home, shopPage, confirmPage, cosmeticsPage, buyCosmetic, handle };
