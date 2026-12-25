'use strict';
// The "🎨 Customize" panel: a private message with a live preview of the member's own profile card and
// menus / buttons to change it. Every change is saved at once. Only the owner can use it.
//
// custom ids (all start with "ui:"):  ui:open:<id>  ui:th:<id>  ui:ac:<id>  ui:ch:<id>  ui:b:<action>:<id>
//                                      (the accent menu's "custom" entry opens the colour form; ui:b:sticker cycles stickers)
//                                      ui:b:sticker:<id> opens the Stickers page (ui:sp:<id> spot, ui:sk:<spot>:<id> sticker, ui:sz:<id> size, ui:b:stclear:<id>)
//                                      ui:b:avatar:<id> opens the Avatar & frame page (ui:fr:<id> frame, ui:sh:<id> shape, ui:b:back:<id>)
//                                      modals: ui:m:about:<id>  ui:m:color:<id>

const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, StringSelectMenuOptionBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder,
} = require('discord.js');
const R = require('./render');
const themes = require('./themes');
const prefsStore = require('./prefs');
const profileCard = require('./profileCard');
const views = require('../economy/engine/views');
const backgrounds = require('./backgrounds');
const seasonal = require('../economy/seasonalShop');
const icons = require('./icons');
const cosmetics = require('./cosmetics');
const shopText = require('../economy/shopText');
// .setEmoji() that quietly skips BlBot's own pictures when they are not uploaded as Discord emoji
const withEmoji = (opt, e) => { const c = icons.component(e); return c ? opt.setEmoji(c) : opt; };

const EPHEMERAL = 64;

// Avatars are downloaded once per URL for a few minutes, so every click does not wait on the network.
const avatarCache = new Map();
async function avatarFor(url) {
  const hit = avatarCache.get(url);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.img;
  const img = await R.loadAvatar(url);
  avatarCache.set(url, { img, at: Date.now() });
  if (avatarCache.size > 60) avatarCache.delete(avatarCache.keys().next().value);
  return img;
}

function whoIs(interaction) {
  const u = interaction.user;
  const m = interaction.member && typeof interaction.member.displayName === 'string' ? interaction.member : null;
  const name = (m && m.displayName) || u.globalName || u.username;
  const face = (m && typeof m.displayAvatarURL === 'function' ? m : u);
  return { name, avatarUrl: typeof face.displayAvatarURL === 'function' ? face.displayAvatarURL({ size: 256 }) : null };
}

/** The panel message: preview picture + controls. page: 'main' | 'avatar' (the Avatar & frame page). */
async function panel(userId, interaction, page = 'main') {
  const i18n = require('../i18n.js');
  const lang = i18n.of(interaction || userId); const T = i18n.T(lang);
  const [prefs, data] = await Promise.all([prefsStore.get(userId), views.profileData(userId)]);
  const who = whoIs(interaction);
  const png = await profileCard.render({ name: who.name, avatar: await avatarFor(who.avatarUrl), data, prefs, lang, format: 'webp' });
  const m = profileCard.model(data, prefs);
  const theme = themes.themeOf(prefs.theme);

  // Seasonal-shop colours / backgrounds: owners always see them; everyone else sees them (locked) only while the shop is open.
  const owned = await seasonal.ownedIds(userId).catch(() => []);
  const shopOpen = seasonal.phase() === 'open';
  // Permanent cosmetics (shop id "cos_…", /buy → Cosmetics) are always listed, locked until bought.
  const isCos = (id) => /^cos_/.test(String(id || ''));
  const themeOpts = themes.THEMES.filter(t => !t.shop || owned.includes(t.shop) || shopOpen || isCos(t.shop)).slice(0, 25);
  const themeMenu = new StringSelectMenuBuilder().setCustomId(`ui:th:${userId}`).setPlaceholder(`${T('Theme', 'الثيم')}: ${shopText.labelOf(theme, lang)}`)
    .addOptions(themeOpts.map(t => {
      const locked = t.shop && !owned.includes(t.shop);
      const o = withEmoji(new StringSelectMenuOptionBuilder().setLabel(shopText.labelOf(t, lang)).setValue(t.id).setDefault(t.id === prefs.theme), locked ? '🔒' : t.emoji);
      return locked ? o.setDescription(isCos(t.shop) ? T('Cosmetics shop — buy it with /buy', 'متجر التجميل — اشترِه من /buy') : T('Seasonal shop — buy it with /buy', 'المتجر الموسمي — اشترِه من /buy')) : o;
    }));

  const accentMenu = new StringSelectMenuBuilder().setCustomId(`ui:ac:${userId}`)
    .setPlaceholder(prefs.accent ? `${T('Accent', 'اللون المميز')}: ${(themes.ACCENTS.find(a => a.hex === prefs.accent) || { label: prefs.accent }).label}` : T('Accent colour: theme default', 'اللون المميز: افتراضي الثيم'))
    .addOptions([
      new StringSelectMenuOptionBuilder().setLabel(T('Theme default', 'افتراضي الثيم')).setValue('theme').setEmoji('🎨').setDefault(!prefs.accent),
      ...themes.ACCENTS.map(a => new StringSelectMenuOptionBuilder().setLabel(a.label).setValue(a.id).setEmoji(a.emoji).setDefault(a.hex === prefs.accent)),
      new StringSelectMenuOptionBuilder().setLabel(T('Custom colour…', 'لون مخصص…')).setValue('custom').setEmoji('🖌️').setDescription(T('Type any hex colour, like #FF8A1F', 'اكتب أي لون hex، مثل #FF8A1F'))
        .setDefault(!!prefs.accent && !themes.ACCENTS.some(a => a.hex === prefs.accent)),
    ]);

  // Titles shown next to the name: pick up to 3 (none picked = the best three automatically).
  const mine = prefs.chips || [];
  const chipOpts = m.titles.slice(0, 25).map(t => withEmoji(new StringSelectMenuOptionBuilder().setLabel(t.name.slice(0, 100)).setDescription(t.sub.slice(0, 100)).setValue(t.id).setDefault(mine.includes(t.id)), t.emoji));
  const chipMenu = new StringSelectMenuBuilder().setCustomId(`ui:ch:${userId}`)
    .setPlaceholder(m.titles.length ? (mine.length ? T(`Titles by your name (${mine.length} chosen)`, `الألقاب بجانب اسمك (${mine.length} مختارة)`) : T('Titles by your name: automatic (best 3)', 'الألقاب بجانب اسمك: تلقائي (أفضل 3)')) : T('Titles by your name — earn a title first', 'الألقاب بجانب اسمك — احصل على لقب أولًا'))
    .setMinValues(0).setMaxValues(Math.max(1, Math.min(3, chipOpts.length)));
  if (chipOpts.length) chipMenu.addOptions(chipOpts); else chipMenu.addOptions(new StringSelectMenuOptionBuilder().setLabel(T('No titles yet', 'لا توجد ألقاب بعد')).setValue('none')).setDisabled(true);

  // Backgrounds: every one is listed; locked ones say what unlocks them (picking one just tells the member).
  const ctx = { bestStreak: (data.extra && data.extra.streak && data.extra.streak.best) || 0, level: (data.extra && data.extra.level && data.extra.level.level) || 0, titleIds: data.titles.map(t => t.titleId), shopItems: owned };
  const bgOpts = [new StringSelectMenuOptionBuilder().setLabel(T('Theme default', 'افتراضي الثيم')).setValue('theme').setEmoji('🎨').setDescription(T('The plain theme background', 'خلفية الثيم العادية')).setDefault(!prefs.bg)];
  for (const b of backgrounds.all().filter(b => !(b.unlock && b.unlock.shop) || owned.includes(b.unlock.shop) || shopOpen || isCos(b.unlock.shop)).slice(0, 24)) {
    const open = backgrounds.isUnlocked(b, ctx);
    bgOpts.push(withEmoji(new StringSelectMenuOptionBuilder().setLabel(shopText.labelOf(b, lang).slice(0, 100)).setValue(b.id), open ? b.emoji : '🔒')
      .setDescription((open ? (b.unlock ? T('Unlocked · ', 'مفتوحة · ') : '') + backgrounds.describe(b, lang) : T('Unlock: ', 'لفتحها: ') + backgrounds.describe(b, lang)).slice(0, 100)).setDefault(b.id === prefs.bg));
  }
  const curBg = prefs.bg && backgrounds.byId(prefs.bg);
  const bgMenu = new StringSelectMenuBuilder().setCustomId(`ui:bg:${userId}`).setPlaceholder(`${T('Background', 'الخلفية')}: ${curBg ? shopText.labelOf(curBg, lang) : T('theme default', 'افتراضي الثيم')}`).addOptions(bgOpts);

  const shape = themes.byId(themes.SHAPES, prefs.shape), layout = themes.byId(themes.LAYOUTS, prefs.layout);
  // Stickers (seasonal-shop extras): the button opens the Stickers page (which sticker in which spot, and how big).
  const stickers = stickersOwned(owned);
  const placed = themes.STICKER_SPOTS.filter(sp => prefs.stickers && prefs.stickers[sp.id]).length;
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`ui:b:about:${userId}`).setLabel(T('About me', 'نبذة عني')).setEmoji('✏️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`ui:b:sticker:${userId}`).setLabel(placed ? `${T('Stickers', 'الملصقات')} (${placed})` : T('Stickers', 'الملصقات')).setEmoji('🎁').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ui:b:avatar:${userId}`).setLabel(T('Avatar & frame', 'الصورة والإطار')).setEmoji('🖼️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ui:b:layout:${userId}`).setLabel(`${T('Layout', 'التخطيط')}: ${layout.label}`).setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ui:b:reset:${userId}`).setLabel(T('Reset', 'إعادة تعيين')).setEmoji('↩️').setStyle(ButtonStyle.Danger),
  );
  if (String(page).startsWith('stickers')) {
    const SPOT_AR = { tl: 'أعلى اليسار', tr: 'أعلى اليمين', bl: 'أسفل اليسار', br: 'أسفل اليمين' }, SIZE_AR = { s: 'صغير', m: 'متوسط', l: 'كبير' };
    const spotLabel = (sp) => (lang === 'ar' && SPOT_AR[sp.id]) || sp.label, sizeLabel = (z) => (lang === 'ar' && SIZE_AR[z.id]) || z.label;
    const spot = themes.STICKER_SPOTS.find(sp => sp.id === String(page).split(':')[1]) || themes.STICKER_SPOTS[0];
    const st = prefs.stickers || {};
    const nameOf = (id) => { const it = stickers.find(x => x.id === id) || (seasonal.itemById(id) || {}).item; return it ? shopText.nameOf(it, lang) : null; };
    const spotMenu = new StringSelectMenuBuilder().setCustomId(`ui:sp:${userId}`).setPlaceholder(`${T('Spot', 'المكان')}: ${spotLabel(spot)}`)
      .addOptions(themes.STICKER_SPOTS.map(sp => new StringSelectMenuOptionBuilder().setLabel(spotLabel(sp)).setValue(sp.id)
        .setDescription(st[sp.id] ? `${T('Has', 'فيه')}: ${nameOf(st[sp.id]) || T('a sticker', 'ملصق')}` : T('Empty', 'فارغ')).setDefault(sp.id === spot.id)));
    const here = st[spot.id];
    const stickerMenu = new StringSelectMenuBuilder().setCustomId(`ui:sk:${spot.id}:${userId}`)
      .setPlaceholder(stickers.length ? `${spotLabel(spot)}: ${here ? nameOf(here) : T('nothing', 'لا شيء')}` : T('No stickers yet — buy them in /buy', 'لا توجد ملصقات بعد — اشترها من /buy'));
    if (stickers.length) {
      stickerMenu.addOptions([
        new StringSelectMenuOptionBuilder().setLabel(T('Nothing here', 'لا شيء هنا')).setValue('none').setEmoji('⭕').setDefault(!here),
        ...stickers.slice(0, 24).map(x => withEmoji(new StringSelectMenuOptionBuilder().setLabel(shopText.nameOf(x, lang)).setValue(x.id).setDefault(x.id === here), x.emoji)),
      ]);
    } else stickerMenu.addOptions(new StringSelectMenuOptionBuilder().setLabel(T('No stickers yet', 'لا توجد ملصقات بعد')).setValue('none')).setDisabled(true);
    const size = themes.STICKER_SIZES.find(z => z.id === st.size) || themes.STICKER_SIZES[1];
    const sizeMenu = new StringSelectMenuBuilder().setCustomId(`ui:sz:${userId}`).setPlaceholder(`${T('Sticker size', 'حجم الملصق')}: ${sizeLabel(size)}`)
      .addOptions(themes.STICKER_SIZES.map(z => new StringSelectMenuOptionBuilder().setLabel(`${T('Size', 'الحجم')}: ${sizeLabel(z)}`).setValue(z.id).setDefault(z.id === size.id)));
    return {
      content: T('🎁 **Stickers** — pick a spot around your picture, then the sticker to put there. Every corner can hold one. More stickers are in **/buy** while a seasonal shop sells them.', '🎁 **الملصقات** — اختر مكانًا حول صورتك، ثم الملصق الذي تضعه هناك. كل زاوية تتسع لملصق واحد. ملصقات أكثر في **/buy** عندما يبيعها متجر موسمي.'),
      files: [new AttachmentBuilder(png, { name: 'preview.webp' })],
      attachments: [],
      components: [new ActionRowBuilder().addComponents(spotMenu), new ActionRowBuilder().addComponents(stickerMenu), new ActionRowBuilder().addComponents(sizeMenu),
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`ui:b:stclear:${userId}`).setLabel(T('Remove all', 'إزالة الكل')).setEmoji('🧹').setStyle(ButtonStyle.Danger).setDisabled(!placed),
          new ButtonBuilder().setCustomId(`ui:b:back:${userId}`).setLabel(T('Back', 'رجوع')).setEmoji('⬅️').setStyle(ButtonStyle.Secondary))],
      allowedMentions: { parse: [] },
    };
  }
  if (page === 'avatar') {
    const frameCtx = { level: ctx.level, shopItems: owned };
    const curFrame = prefs.frame && cosmetics.frameById(prefs.frame);
    const frameMenu = new StringSelectMenuBuilder().setCustomId(`ui:fr:${userId}`).setPlaceholder(`${T('Frame', 'الإطار')}: ${curFrame ? shopText.labelOf(curFrame, lang) : T('none', 'لا يوجد')}`)
      .addOptions([
        new StringSelectMenuOptionBuilder().setLabel(T('No frame', 'بدون إطار')).setValue('none').setEmoji('⭕').setDefault(!curFrame),
        ...cosmetics.FRAMES.map(f => { const open = cosmetics.frameUnlocked(f, frameCtx); return new StringSelectMenuOptionBuilder().setLabel(shopText.labelOf(f, lang)).setValue(f.id).setEmoji(open ? f.emoji : '🔒')
          .setDescription((open ? T('Unlocked', 'مفتوح') : T('Unlock: ', 'لفتحه: ') + cosmetics.describeFrame(f, lang)).slice(0, 100)).setDefault(!!curFrame && curFrame.id === f.id); }),
      ]);
    const shapeMenu = new StringSelectMenuBuilder().setCustomId(`ui:sh:${userId}`).setPlaceholder(`${T('Avatar shape', 'شكل الصورة')}: ${shape.label}`)
      .addOptions(themes.SHAPES.map(x => new StringSelectMenuOptionBuilder().setLabel(x.label).setValue(x.id).setDefault(x.id === shape.id)));
    return {
      content: T('🖼️ **Avatar & frame** — pick a frame and a shape for your picture. More frames are in **/buy → Cosmetics**.', '🖼️ **الصورة والإطار** — اختر إطارًا وشكلًا لصورتك. إطارات أكثر في **/buy ← التجميل**.'),
      files: [new AttachmentBuilder(png, { name: 'preview.webp' })],
      attachments: [],
      components: [new ActionRowBuilder().addComponents(frameMenu), new ActionRowBuilder().addComponents(shapeMenu),
        new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`ui:b:back:${userId}`).setLabel(T('Back', 'رجوع')).setEmoji('⬅️').setStyle(ButtonStyle.Secondary))],
      allowedMentions: { parse: [] },
    };
  }
  return {
    content: T('🎨 **Customize your card** — changes save instantly and also style your **/inventory**. Run **/profile** to show it off.\n-# **Level** grows with everything you do: voice time, typing, games and active days. **Days active** = how many different days you have used the bot.',
      '🎨 **خصّص بطاقتك** — التغييرات تُحفظ فورًا وتنطبق على **/inventory** أيضًا. استخدم **/profile** لعرضها.\n-# **المستوى** يرتفع مع كل ما تفعله: الصوت والكتابة والألعاب وأيام النشاط. **أيام النشاط** = عدد الأيام المختلفة التي استخدمت فيها البوت.'),
    files: [new AttachmentBuilder(png, { name: 'preview.webp' })],
    attachments: [],
    components: [new ActionRowBuilder().addComponents(bgMenu), new ActionRowBuilder().addComponents(themeMenu), new ActionRowBuilder().addComponents(accentMenu), new ActionRowBuilder().addComponents(chipMenu), buttons],
    allowedMentions: { parse: [] },
  };
}

const next = (list, id) => list[(list.findIndex(x => x.id === id) + 1) % list.length].id;

/** The stickers (shop items of kind 'extra') among the member's purchases, in shop order. */
function stickersOwned(ownedIds) {
  return (ownedIds || []).map(id => seasonal.itemById(id)).filter(h => h && h.item.kind === 'extra')
    .sort((a, b) => a.shop.items.indexOf(a.item) - b.shop.items.indexOf(b.item)).map(h => h.item);
}

function aboutModal(userId, current, T = (en) => en) {
  return new ModalBuilder().setCustomId(`ui:m:about:${userId}`).setTitle(T('About me', 'نبذة عني')).addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('text').setLabel(T('A short line for your card', 'سطر قصير لبطاقتك'))
        .setStyle(TextInputStyle.Short).setMaxLength(60).setRequired(false).setValue(current || '').setPlaceholder(T('Up to 60 characters — leave empty to remove', 'حتى 60 حرفًا — اتركه فارغًا للحذف'))
    )
  );
}
function colorModal(userId, current, T = (en) => en) {
  const input = new TextInputBuilder().setCustomId('hex').setLabel(T('Colour in hex, like #FF8A1F', 'اللون بصيغة hex، مثل #FF8A1F'))
    .setStyle(TextInputStyle.Short).setMinLength(6).setMaxLength(7).setRequired(true).setPlaceholder('#FF8A1F');
  if (current && current.length >= 6) input.setValue(current);   // an empty/short prefill breaks min-length and Discord rejects the whole modal
  return new ModalBuilder().setCustomId(`ui:m:color:${userId}`).setTitle(T('Custom colour', 'لون مخصص')).addComponents(
    new ActionRowBuilder().addComponents(input)
  );
}

/** Handles every "ui:" interaction. Returns true when it was ours. Never throws. */
async function handle(interaction) {
  const id = String(interaction.customId || '');
  if (!id.startsWith('ui:')) return false;
  const parts = id.split(':');
  const kind = parts[1];
  const ownerId = parts[parts.length - 1];
  const i18n = require('../i18n.js'); const lang = i18n.of(interaction), T = i18n.T(lang);
  const deny = () => interaction.reply({ content: T('❌ This is not your card — use **/profile** and press Customize on your own.', '❌ هذه ليست بطاقتك — استخدم **/profile** واضغط تخصيص على بطاقتك.'), flags: EPHEMERAL }).catch(() => {});
  try {
    if (interaction.user.id !== ownerId) { await deny(); return true; }
    if (!R.available()) { await interaction.reply({ content: T('⚠️ Pictures are not available on this bot right now.', '⚠️ الصور غير متاحة في البوت حاليًا.'), flags: EPHEMERAL }); return true; }

    // open the panel (button under /profile)
    if (kind === 'open') {
      await interaction.deferReply({ flags: EPHEMERAL });
      await interaction.editReply(await panel(ownerId, interaction));
      return true;
    }

    // modal forms
    if (interaction.isModalSubmit && interaction.isModalSubmit()) {
      if (kind === 'm' && parts[2] === 'about') {
        await prefsStore.set(ownerId, { about: interaction.fields.getTextInputValue('text') });
      } else if (kind === 'm' && parts[2] === 'color') {
        const hex = themes.parseHex(interaction.fields.getTextInputValue('hex'));
        if (!hex) { await interaction.reply({ content: T('❌ Use a 6-digit hex colour like `#FF8A1F`.', '❌ استخدم لون hex من 6 خانات مثل `#FF8A1F`.'), flags: EPHEMERAL }); return true; }
        await prefsStore.set(ownerId, { accent: hex });
      }
      await interaction.deferUpdate();
      await interaction.editReply(await panel(ownerId, interaction));
      return true;
    }

    // buttons / menu entries that open a form need an immediate response, so they come first
    if (kind === 'ac' && interaction.isStringSelectMenu && interaction.isStringSelectMenu() && interaction.values[0] === 'custom') {
      const p = await prefsStore.get(ownerId);
      await interaction.showModal(colorModal(ownerId, p.accent || '', T));
      return true;
    }
    if (kind === 'b' && (parts[2] === 'about' || parts[2] === 'color')) {
      const p = await prefsStore.get(ownerId);
      await interaction.showModal(parts[2] === 'about' ? aboutModal(ownerId, p.about, T) : colorModal(ownerId, p.accent || '', T));
      return true;
    }

    await interaction.deferUpdate();
    let lockedNote = '';
    let page = 'main';
    if (interaction.isStringSelectMenu && interaction.isStringSelectMenu()) {
      const v = interaction.values[0];
      if (kind === 'th') {
        const th = themes.byId(themes.THEMES, v);
        if (th && th.shop && !(await seasonal.ownedIds(ownerId)).includes(th.shop)) lockedNote = /^cos_/.test(th.shop) ? T(`🔒 **${shopText.labelOf(th, lang)}** is in the Cosmetics shop — buy it with **/buy → Cosmetics**.`, `🔒 **${shopText.labelOf(th, lang)}** موجود في متجر التجميل — اشترِه من **/buy ← التجميل**.`) : T(`🔒 **${shopText.labelOf(th, lang)}** is a seasonal-shop colour — buy it with **/buy** while the shop is open.`, `🔒 **${shopText.labelOf(th, lang)}** لون من المتجر الموسمي — اشترِه من **/buy** أثناء فتح المتجر.`);
        else await prefsStore.set(ownerId, { theme: v });
      }
      else if (kind === 'ac') await prefsStore.set(ownerId, { accent: v === 'theme' ? null : (themes.ACCENTS.find(a => a.id === v) || {}).hex });
      else if (kind === 'sh') { page = 'avatar'; await prefsStore.set(ownerId, { shape: v }); }
      else if (kind === 'sp') page = `stickers:${v}`;
      else if (kind === 'sz') { page = 'stickers:' + (parts.length > 3 ? parts[2] : 'tl'); await prefsStore.set(ownerId, { stickers: { size: v } }); }
      else if (kind === 'sk') {
        const spot = parts[2];
        page = `stickers:${spot}`;
        if (themes.STICKER_SPOTS.some(sp => sp.id === spot)) {
          if (v === 'none') await prefsStore.set(ownerId, { stickers: { [spot]: null } });
          else if (stickersOwned(await seasonal.ownedIds(ownerId)).some(x => x.id === v)) await prefsStore.set(ownerId, { stickers: { [spot]: v } });
          else lockedNote = T('🔒 You don\'t own that sticker.', '🔒 أنت لا تملك هذا الملصق.');
        }
      }
      else if (kind === 'fr') {
        page = 'avatar';
        if (v === 'none') await prefsStore.set(ownerId, { frame: null });
        else {
          const f = cosmetics.frameById(v);
          const data = await views.profileData(ownerId);
          const fctx = { level: (data.extra && data.extra.level && data.extra.level.level) || 0, shopItems: await seasonal.ownedIds(ownerId) };
          if (f && cosmetics.frameUnlocked(f, fctx)) await prefsStore.set(ownerId, { frame: v });
          else lockedNote = T(`🔒 **${f ? shopText.labelOf(f, lang) : 'That frame'}** is locked — ${f ? cosmetics.describeFrame(f, lang) : ''}.`, `🔒 **${f ? shopText.labelOf(f, lang) : 'هذا الإطار'}** مقفل — ${f ? cosmetics.describeFrame(f, lang) : ''}.`);
        }
      }
      else if (kind === 'ch') await prefsStore.set(ownerId, { chips: interaction.values.filter(x => x !== 'none'), featured: null });
      else if (kind === 'bg') {
        if (v === 'theme') await prefsStore.set(ownerId, { bg: null });
        else {
          const b = backgrounds.byId(v);
          const data = await views.profileData(ownerId);
          const ctx = { bestStreak: (data.extra && data.extra.streak && data.extra.streak.best) || 0, level: (data.extra && data.extra.level && data.extra.level.level) || 0, titleIds: data.titles.map(t => t.titleId), shopItems: await seasonal.ownedIds(ownerId) };
          if (b && backgrounds.isUnlocked(b, ctx)) await prefsStore.set(ownerId, { bg: v });
          else lockedNote = T(`🔒 **${b ? shopText.labelOf(b, lang) : 'That background'}** is locked — unlock it with: ${b ? backgrounds.describe(b, lang) : '—'}.`, `🔒 **${b ? shopText.labelOf(b, lang) : 'هذه الخلفية'}** مقفلة — طريقة فتحها: ${b ? backgrounds.describe(b, lang) : '—'}.`);
        }
      }
    } else if (kind === 'b') {
      const p = await prefsStore.get(ownerId);
      if (parts[2] === 'shape') await prefsStore.set(ownerId, { shape: next(themes.SHAPES, p.shape) });
      else if (parts[2] === 'layout') await prefsStore.set(ownerId, { layout: next(themes.LAYOUTS, p.layout) });
      else if (parts[2] === 'reset') await prefsStore.reset(ownerId);
      else if (parts[2] === 'avatar') page = 'avatar';
      else if (parts[2] === 'back') page = 'main';
      else if (parts[2] === 'sticker') {
        page = 'stickers:tl';
        if (!stickersOwned(await seasonal.ownedIds(ownerId)).length) lockedNote = T('🎁 You have no stickers yet. Buy one in **/buy** while a seasonal shop that sells them is open.', '🎁 ليس لديك ملصقات بعد. اشترِ واحدًا من **/buy** عندما يكون متجر موسمي يبيعها مفتوحًا.');
      }
      else if (parts[2] === 'stclear') { page = 'stickers:tl'; await prefsStore.set(ownerId, { sticker: null, stickers: { tl: null, tr: null, bl: null, br: null } }); }
    }
    await interaction.editReply(await panel(ownerId, interaction, page));
    if (lockedNote) await interaction.followUp({ content: lockedNote, flags: EPHEMERAL }).catch(() => {});
    return true;
  } catch (err) {
    console.error('[UI] customize failed:', err);
    try {
      const msg = { content: T('❌ Something went wrong — please try again.', '❌ حدث خطأ — حاول مرة أخرى.'), flags: EPHEMERAL };
      if (interaction.deferred || interaction.replied) await interaction.followUp(msg); else await interaction.reply(msg);
    } catch (_) { /* nothing more to do */ }
    return true;
  }
}

module.exports = { handle, panel, whoIs, avatarFor };
