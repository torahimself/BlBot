'use strict';
// /buy — one place for everything that costs coins:
//   🎭 Custom role  (instant, same flow as the old /buyrole)
//   🍂 Seasonal shop (time-limited; see seasonalShop.js)
//   🔥 Renew streak  (brings back a streak after one missed day; see engine/streaks.js)
//   🎨 Cosmetics     (always open: card colours, backgrounds, avatar frames; see ui/cosmetics.js)
// custom ids (all start with "shop:"):  shop:home|role|ss|pick|buy|cos|cpick|cbuy|streak|renew:<userId>[:<itemId>]

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder, AttachmentBuilder,
} = require('discord.js');
const seasonal = require('./seasonalShop');
const icons = require('../ui/icons.js');
const em = (e) => { const t = icons.text(e); return t ? t + ' ' : ''; };           // own pictures show only if uploaded as Discord emoji
const withEmoji = (o, e) => { const c = icons.component(e); return c ? o.setEmoji(c) : o; };
const shopManager = require('./shopManager');
const cosmetics = require('../ui/cosmetics');
const dbx = require('./engine/dbx');
const i18n = require('../i18n.js');
const { timeLeft, count, UNITS } = require('../timeLeft.js');
const streaks = require('./engine/streaks');
const { nameOf, blurbOf, localise } = require('./shopText');
const preview = require('../ui/shopPreview');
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

// An embed's picture: { files, attachments } for the message, and the embed shows it. Without a picture the old one is removed.
function withPicture(embed, buf, name) {
  if (!buf) return { files: [], attachments: [] };
  embed.setImage(`attachment://${name}`);
  return { files: [new AttachmentBuilder(buf, { name })], attachments: [] };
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
  const lost = await streaks.lost(userId, now);
  const days = (n) => count(n, UNITS.day, lang), price = num(streaks.RENEW.price);
  lines.push(!lost ? T(`🔥 **Streak renewal** — **${price}** coins. If you miss one day, you can bring your streak back on the next day only.`, `🔥 **تجديد الستريك** — **${price}** عملة. إذا فاتك يوم واحد تستطيع استرجاع الستريك في اليوم التالي فقط.`)
    : T(`🔥 **Streak renewal** — **${price}** coins. Get back the **${days(lost.count)}** you lost. Only today: ${timeLeft(lost.endsAt - now, lang)} left.`, `🔥 **تجديد الستريك** — **${price}** عملة. استرجع الستريك الذي فقدته (**${days(lost.count)}**). اليوم فقط، المتبقي ${timeLeft(lost.endsAt - now, lang)}.`));
  const sName = s ? ((lang === 'ar' && s.nameAr) || s.name) : '';
  let ssLabel = T('Seasonal shop', 'المتجر الموسمي'), ssDisabled = true;
  if (s && ph === 'open') {
    const end = Math.floor(seasonal.windowOf(s).endAt / 1000);
    const words = lang === 'ar' ? { title: 'ألقاب', theme: 'ألوان بطاقة', background: 'خلفيات', extra: 'ملصقات' } : { title: 'titles', theme: 'card colours', background: 'backgrounds', extra: 'stickers' };
    const kinds = [...new Set(s.items.map(i => i.kind))].map(k => words[k]).filter(Boolean);
    const and = T(' and ', ' و');
    lines.push(T(`${em(s.emoji)}**${sName}** — limited ${kinds.length > 1 ? kinds.slice(0, -1).join(', ') + and + kinds[kinds.length - 1] : kinds[0] || 'items'}. Closes <t:${end}:R>!`,
      `${em(s.emoji)}**${sName}** — ${kinds.length > 1 ? kinds.slice(0, -1).join('، ') + and + kinds[kinds.length - 1] : kinds[0] || 'عناصر'} لفترة محدودة. يغلق <t:${end}:R>!`));
    const left = timeLeft(seasonal.windowOf(s).endAt - now, lang);
    ssLabel = T(`${sName} (closes in ${left})`, `${sName} (يغلق بعد ${left})`); ssDisabled = false;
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
  if (lost) row.addComponents(new ButtonBuilder().setCustomId(`shop:streak:${userId}`).setLabel(T('Renew streak', 'تجديد الستريك')).setEmoji('🔥').setStyle(ButtonStyle.Primary));
  return { content: '', embeds: [embed], components: [row], files: [], attachments: [], allowedMentions: { parse: [] } };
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
    .setDescription(T(`💰 Your coins: **${num(bal)}** · closes <t:${end}:R>\nYours **forever**. Choose an item to see it on your card first.`,
      `💰 عملاتك: **${num(bal)}** · يغلق <t:${end}:R>\nما تشتريه يبقى لك **للأبد**. اختر عنصرًا لتشاهده على بطاقتك أولًا.`));
  const picture = withPicture(embed, await preview.gallery(s.items, owned, lang), 'shop.webp');
  if (!picture.files.length) for (const kind of Object.keys(KIND)) {      // no picture: list everything as text
    const items = s.items.filter(i => i.kind === kind);
    if (!items.length) continue;
    embed.addFields({ name: kindName(kind, lang, KIND), value: items.map(i => `${owned.has(i.id) ? '✅ ' : em(i.emoji)}**${nameOf(i, lang)}** — ${owned.has(i.id) ? T('owned', 'مملوك') : num(i.price) + T(' coins', ' عملة')}\n-# ${blurbOf(i, lang)}`).join('\n').slice(0, 1024) });
  }
  const buyable = s.items.filter(i => !owned.has(i.id));
  const components = [];
  if (buyable.length) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`shop:pick:${userId}`).setPlaceholder(T('Choose an item to see it and buy it…', 'اختر عنصرًا لتشاهده وتشتريه…'))
        .addOptions(buyable.slice(0, 25).map(i => withEmoji(new StringSelectMenuOptionBuilder().setLabel(`${nameOf(i, lang)} — ${num(i.price)}`.slice(0, 100)).setValue(i.id), i.emoji).setDescription(`${kindName(i.kind, lang, KIND).replace(/^\S+\s/, '')}: ${blurbOf(i, lang)}`.slice(0, 100)))),
    ));
  } else embed.setFooter({ text: T('You own everything in this shop! 🎉', 'تملك كل شيء في هذا المتجر! 🎉') });
  components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop:home:${userId}`).setLabel(T('Back', 'رجوع')).setEmoji('⬅️').setStyle(ButtonStyle.Secondary)));
  return { content: note, embeds: [embed], components, ...picture, allowedMentions: { parse: [] } };
}

// ── 🎨 Cosmetics (permanent) ─────────────────────────────────────────────────
const COS_KIND = { theme: '🎨 Card colours', background: '🖼️ Card backgrounds', frame: '🖼️ Avatar frames' };

async function cosmeticsPage(userId, note = '', lang = null) {
  lang = L(userId, lang); const T = i18n.T(lang);
  note = msgAr(lang, note);
  const owned = new Set(await seasonal.ownedIds(userId));
  const bal = await shopManager.getBalance(userId);
  const embed = new EmbedBuilder().setColor(0x9B59B6).setTitle(T('🎨 Cosmetics', '🎨 التجميل'))
    .setDescription(T(`💰 Your coins: **${num(bal)}**\nYours **forever**. Choose an item to see it on your card first.\n🎁 For a friend: **/gift buy**`,
      `💰 عملاتك: **${num(bal)}**\nتبقى لك **للأبد**. اختر عنصرًا لتشاهده على بطاقتك أولًا.\n🎁 لإهداء صديق: **/gift buy**`));
  const picture = withPicture(embed, await preview.gallery(cosmetics.CATALOG, owned, lang), 'shop.webp');
  if (!picture.files.length) for (const kind of Object.keys(COS_KIND)) {      // no picture: list everything as text
    const items = cosmetics.CATALOG.filter(i => i.kind === kind);
    if (items.length) embed.addFields({ name: kindName(kind, lang, COS_KIND), value: items.map(i => `${owned.has(i.id) ? '✅ ' : i.emoji + ' '}**${nameOf(i, lang)}** — ${owned.has(i.id) ? T('owned', 'مملوك') : num(i.price) + T(' coins', ' عملة')}\n-# ${blurbOf(i, lang)}`).join('\n').slice(0, 1024) });
  }
  const buyable = cosmetics.CATALOG.filter(i => !owned.has(i.id));
  const components = [];
  if (buyable.length) {
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`shop:cpick:${userId}`).setPlaceholder(T('Choose an item to see it and buy it…', 'اختر عنصرًا لتشاهده وتشتريه…'))
        .addOptions(buyable.slice(0, 25).map(i => new StringSelectMenuOptionBuilder().setLabel(`${nameOf(i, lang)} — ${num(i.price)}`.slice(0, 100)).setValue(i.id).setEmoji(i.emoji).setDescription(`${kindName(i.kind, lang, COS_KIND).replace(/^\S+\s/, '')}: ${blurbOf(i, lang)}`.slice(0, 100)))),
    ));
  } else embed.setFooter({ text: T('You own every cosmetic! 🎉', 'تملك كل عناصر التجميل! 🎉') });
  components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`shop:home:${userId}`).setLabel(T('Back', 'رجوع')).setEmoji('⬅️').setStyle(ButtonStyle.Secondary)));
  return { content: note, embeds: [embed], components, ...picture, allowedMentions: { parse: [] } };
}

/** Buys a permanent cosmetic. Coins are taken atomically first and handed back if the insert fails. */
async function buyCosmetic(userId, itemId, now = Date.now()) {
  await seasonal.init();
  const item = cosmetics.catalogItem(itemId);
  if (!item) return { ok: false, error: '❌ That item does not exist.' };
  return dbx.exclusive(`shop:${userId}`, async () => {
    if ((await seasonal.ownedIds(userId)).includes(item.id)) return { ok: false, item, error: `✅ You already own **${item.name}**.` };
    const paid = await shopManager.spendCoins(userId, item.price);
    if (!paid) return { ok: false, item, error: `❌ You need **${num(item.price)}** coins for **${item.name}**. You have **${num(await shopManager.getBalance(userId))}**.` };
    try {
      const r = await dbx.run('INSERT OR IGNORE INTO shop_purchases (userId, itemId, shopId, price, boughtAt) VALUES (?, ?, ?, ?, ?)', [userId, item.id, 'cosmetics', item.price, now]);
      if (!r.changes) { await shopManager.updateBalance(userId, item.price); return { ok: false, item, error: `✅ You already own **${item.name}**.` }; }
    } catch (err) {
      console.error('[Shop] cosmetic purchase failed, refunding:', err);
      await shopManager.updateBalance(userId, item.price);
      return { ok: false, error: '⚠️ Something went wrong — you were not charged.' };
    }
    return { ok: true, item };
  });
}

/** One item before paying. `picture` = how it looks on this member (ui/shopPreview.js), or null. */
function confirmPage(userId, item, bal, buyAction = 'buy', backAction = 'ss', lang = null, picture = null) {
  lang = L(userId, lang); const T = i18n.T(lang);
  const can = bal >= item.price;
  const embed = new EmbedBuilder().setColor(can ? 0x57F287 : 0xED4245).setTitle(`${em(item.emoji)}${nameOf(item, lang)}`.trim())
    .setDescription(T(`${blurbOf(item, lang)}\n**Price:** ${num(item.price)} coins · **Your coins:** ${num(bal)}${can ? '' : '\n❌ You do not have enough coins.'}`,
      `${blurbOf(item, lang)}\n**السعر:** ${num(item.price)} عملة · **عملاتك:** ${num(bal)}${can ? '' : '\n❌ ليس لديك عملات كافية.'}`));
  return {
    content: '', embeds: [embed], ...withPicture(embed, picture, 'item.webp'), allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`shop:${buyAction}:${userId}:${item.id}`).setLabel(T(`Buy for ${num(item.price)}`, `شراء بـ ${num(item.price)}`)).setStyle(ButtonStyle.Success).setDisabled(!can),
      new ButtonBuilder().setCustomId(`shop:${backAction}:${userId}`).setLabel(T('Cancel', 'إلغاء')).setStyle(ButtonStyle.Secondary),
    )],
  };
}

/** The lost streak before paying; null when there is nothing to renew (any more). */
async function streakPage(userId, lang) {
  const T = i18n.T(lang), o = await streaks.lost(userId);
  if (!o) return null;
  const bal = await shopManager.getBalance(userId), can = bal >= o.price, days = (n) => count(n, UNITS.day, lang), left = timeLeft(o.endsAt - Date.now(), lang);
  const embed = new EmbedBuilder().setColor(can ? 0x57F287 : 0xED4245).setTitle(T('🔥 Renew your streak', '🔥 تجديد الستريك'))
    .setDescription(T(`You lost a streak of **${days(o.count)}**. Renew it and your streak becomes **${days(o.after)}**.\nOnly today: ${left} left.\n**Price:** ${num(o.price)} coins · **Your coins:** ${num(bal)}${can ? '' : '\n❌ You do not have enough coins.'}`,
      `فقدت الستريك (**${days(o.count)}**). إذا جددته يصبح الستريك **${days(o.after)}**.\nاليوم فقط، المتبقي ${left}.\n**السعر:** ${num(o.price)} عملة · **عملاتك:** ${num(bal)}${can ? '' : '\n❌ ليس لديك عملات كافية.'}`));
  return {
    content: '', embeds: [embed], files: [], attachments: [], allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`shop:renew:${userId}`).setLabel(T(`Renew for ${num(o.price)}`, `جدد بـ ${num(o.price)}`)).setStyle(ButtonStyle.Success).setDisabled(!can),
      new ButtonBuilder().setCustomId(`shop:home:${userId}`).setLabel(T('Cancel', 'إلغاء')).setStyle(ButtonStyle.Secondary),
    )],
  };
}

const HOW_TO_USE_AR = { title: 'يظهر الآن بجانب اسمك — اختر الألقاب المعروضة من **/profile ← تخصيص**.', theme: 'استخدمه من **/profile ← تخصيص ← الثيم**.', background: 'استخدمها من **/profile ← تخصيص ← الخلفية**.', extra: 'ضعه على بطاقتك من **/profile ← تخصيص ← الملصق**.', frame: 'استخدمه من **/profile ← تخصيص ← الصورة والإطار**.' };
const HOW_TO_USE = { title: 'It now shows next to your name — pick which titles to display in **/profile → Customize**.', theme: 'Equip it in **/profile → Customize → Theme**.', background: 'Equip it in **/profile → Customize → Background**.', extra: 'Wear it on your card in **/profile → Customize → Sticker**.', frame: 'Equip it in **/profile → Customize → Avatar & frame**.' };

/** The item drawn on this member's own card or avatar. Never throws: null = no picture. */
async function previewFor(interaction, item, lang) {
  try {
    const customize = require('../ui/customize'), who = customize.whoIs(interaction), userId = interaction.user.id;
    const [avatar, data, prefs] = await Promise.all([customize.avatarFor(who.avatarUrl), require('./engine/views').profileData(userId), require('../ui/prefs').get(userId)]);
    return await preview.item(item, { who: { name: who.name, avatar }, data, prefs, lang });
  } catch (err) { console.error('[Shop] item preview failed:', err.message); return null; }
}

/** Handles every "shop:" interaction. Returns true when it was ours. Never throws. */
async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('shop:')) return false;
  const [, action, ownerId, itemId] = id.split(':');
  const lang = i18n.of(interaction); const T = i18n.T(lang);
  const bought = (item) => T(`✅ You bought **${nameOf(item, lang)}**! ${HOW_TO_USE[item.kind]}`, `✅ اشتريت **${nameOf(item, lang)}**! ${HOW_TO_USE_AR[item.kind] || ''}`);
  try {
    if (interaction.user.id !== ownerId) { await interaction.reply({ content: T('❌ This is not your menu — use **/buy**.', '❌ هذه ليست قائمتك — استخدم **/buy**.'), flags: EPHEMERAL }); return true; }
    if (action === 'role') { await interaction.showModal(roleModal(lang)); return true; }      // a form must be the immediate response

    await interaction.deferUpdate();
    if (action === 'home') return void await interaction.editReply(await home(ownerId, Date.now(), lang)), true;
    if (action === 'streak' || action === 'renew') {
      const gone = T('❌ There is no streak to renew right now.', '❌ لا يوجد ستريك لتجديده الآن.');
      let note = gone;
      if (action === 'streak') {
        const page = await streakPage(ownerId, lang);
        if (page) { await interaction.editReply(page); return true; }
      } else {
        const r = await streaks.renew(ownerId);
        if (r.ok) note = T(`✅ Your streak is back: 🔥 **${count(r.current, UNITS.day, lang)}**`, `✅ رجع الستريك: 🔥 **${count(r.current, UNITS.day, lang)}**`);
        else if (r.why === 'coins') note = T('❌ You do not have enough coins.', '❌ ليس لديك عملات كافية.');
      }
      await interaction.editReply({ ...(await home(ownerId, Date.now(), lang)), content: note });
      return true;
    }
    if (action === 'ss') return void await interaction.editReply(await shopPage(ownerId, '', Date.now(), lang)), true;
    if (action === 'pick') {
      const s = seasonal.current();
      const item = s && s.items.find(i => i.id === interaction.values[0]);
      if (!item || seasonal.phase(Date.now(), s) !== 'open') return void await interaction.editReply(await shopPage(ownerId, '🔒 The seasonal shop is closed.', Date.now(), lang)), true;
      await interaction.editReply(confirmPage(ownerId, item, await shopManager.getBalance(ownerId), 'buy', 'ss', lang, await previewFor(interaction, item, lang)));
      return true;
    }
    if (action === 'cos') return void await interaction.editReply(await cosmeticsPage(ownerId, '', lang)), true;
    if (action === 'cpick') {
      const item = cosmetics.catalogItem(interaction.values[0]);
      if (!item) return void await interaction.editReply(await cosmeticsPage(ownerId, '❌ That item does not exist.', lang)), true;
      await interaction.editReply(confirmPage(ownerId, item, await shopManager.getBalance(ownerId), 'cbuy', 'cos', lang, await previewFor(interaction, item, lang)));
      return true;
    }
    if (action === 'cbuy') {
      const r = await buyCosmetic(ownerId, itemId);
      await interaction.editReply(await cosmeticsPage(ownerId, r.ok ? bought(r.item) : localise(r.error, r.item, lang), lang));
      return true;
    }
    if (action === 'buy') {
      const r = await seasonal.buy(ownerId, itemId);
      const note = r.ok ? bought(r.item) : localise(r.error, r.item, lang);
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

module.exports = { msgAr, home, shopPage, confirmPage, cosmeticsPage, streakPage, buyCosmetic, handle };
