// /help — everything a member can do with the bot (no staff commands), in the member's language
// (/settings). A menu opens each section; a button switches English ⇄ العربية for this message only.
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const i18n = require('../../utils/i18n.js');

const COLOR = 0x8b5cf6;
const sign = () => { try { return require('../../utils/games/config.js').trigger.sign; } catch (_) { return '.'; } };

function sections(lang) {
  const s = sign();
  const T = i18n.T(lang);
  return [
    {
      id: 'start', emoji: '✨', name: T('Getting started', 'البداية'),
      body: T(
        `• **/settings** — pick your language (English / العربية) and drop notifications.\n` +
        `• Chat and hang out in voice: you earn **coins** and **XP** automatically.\n` +
        `• **/profile** shows your card, **/inventory** your coins and potions.\n` +
        `• Play games in the game channels — type \`${s}games\` there for the list.\n` +
        `• Spend coins in **/buy**: your own role, card cosmetics and the seasonal shop.`,
        `• **/settings** — اختر لغتك (العربية / English) وإشعارات الهدايا.\n` +
        `• تحدّث في الشات وتواجد في الرومات الصوتية: تكسب **عملات** و**خبرة** تلقائيًا.\n` +
        `• **/profile** يعرض بطاقتك، و**/inventory** عملاتك وجرعاتك.\n` +
        `• العب في رومات الألعاب — اكتب \`${s}العاب\` هناك لعرض القائمة.\n` +
        `• اصرف عملاتك في **/buy**: رتبتك الخاصة وزينة البطاقة والمتجر الموسمي.`),
    },
    {
      id: 'earn', emoji: '💰', name: T('Coins, levels & streaks', 'العملات والمستوى والسلاسل'),
      body: T(
        '• Chat and spend time in voice channels — coins and XP come automatically (with a weekly limit).\n' +
        '• **/work** — a daily job for 250–1,000 coins.\n' +
        '• Be active every day to grow your **daily streak**; streaks unlock titles and card backgrounds.\n' +
        '• **Boost potions** drop while you chat — activate them in **/inventory** for double coins.\n' +
        '• Milestones: talking and voice time unlock title tiers shown on your card.\n' +
        '• **/topcoins** — the richest members.',
        '• تحدّث وتواجد في الرومات الصوتية — العملات والخبرة تأتي تلقائيًا (مع حد أسبوعي).\n' +
        '• **/work** — عمل يومي بين 250 و1,000 عملة.\n' +
        '• تفاعل كل يوم لتكبر **سلسلتك اليومية**؛ السلاسل تفتح ألقابًا وخلفيات للبطاقة.\n' +
        '• تسقط **جرعات التعزيز** أثناء الدردشة — فعّلها من **/inventory** لمضاعفة العملات.\n' +
        '• الإنجازات: الكتابة والوقت في الصوت يفتحان مستويات ألقاب تظهر على بطاقتك.\n' +
        '• **/topcoins** — أغنى الأعضاء.'),
    },
    {
      id: 'chat', emoji: '🎮', name: T('Chat games', 'ألعاب الشات'),
      body: T(
        `Type a dot and the game name in a game channel (Arabic or English names both work):\n` +
        `\`${s}flag\` flags · \`${s}capital\` capitals · \`${s}geo\` photo guessing · \`${s}typing\` typing race · \`${s}math\` quick maths · \`${s}chain\` word chain · \`${s}letters\` human-animal-plant · \`${s}roulette\` elimination wheel · \`${s}mafia\` mafia\n` +
        `• Add a number to bet: \`${s}flag 500\` — everyone who joins pays the same and the winner takes the pot. No number = free.\n` +
        `• Answers count in **both languages**: \`Egypt\` and \`مصر\` are the same answer.\n` +
        `• \`${s}stop\` ends your game (the starter or a moderator) and refunds every bet.\n` +
        `• \`${s}games\` lists every game with a short explanation.`,
        `اكتب نقطة ثم اسم اللعبة في روم الألعاب (الأسماء العربية والإنجليزية تعمل):\n` +
        `\`${s}علم\` أعلام · \`${s}عاصمة\` عواصم · \`${s}جيو\` تخمين الصورة · \`${s}كتابة\` سباق كتابة · \`${s}حساب\` حساب سريع · \`${s}سلسلة\` سلسلة كلمات · \`${s}ريبليكا\` إنسان حيوان نبات · \`${s}روليت\` روليت الطرد · \`${s}مافيا\` مافيا\n` +
        `• أضف رقمًا للرهان: \`${s}علم 500\` — كل من ينضم يدفع نفس المبلغ والفائز يأخذ الجائزة. بدون رقم = مجانية.\n` +
        `• الإجابات تُقبل **باللغتين**: \`مصر\` و\`Egypt\` نفس الإجابة.\n` +
        `• \`${s}توقف\` تُنهي لعبتك (من بدأها أو المشرف) ويُعاد الرهان للجميع.\n` +
        `• \`${s}العاب\` تعرض كل الألعاب مع شرح قصير.`),
    },
    {
      id: 'casino', emoji: '🎰', name: T('Casino (slash games)', 'الكازينو (ألعاب الأوامر)'),
      body: T(
        '**Duels** — challenge another member:\n`/coinflip` · `/numberduel` · `/blackjack`\n' +
        '**Solo** — against the house:\n`/dice` (guess 1–4, wins ×4) · `/roulette` (red or black, wins ×2)\n' +
        '**Group** — last survivor takes the pot:\n`/lastmanstanding` · `/russianroulette` · `/hotpotato`\n' +
        '-# Every game can be free (leave the bet empty). Betting profit has a weekly limit; anything above it goes back to the other players.',
        '**تحديات** — تحدَّ عضوًا آخر:\n`/coinflip` · `/numberduel` · `/blackjack`\n' +
        '**فردي** — ضد البوت:\n`/dice` (خمّن 1–4، الربح ×4) · `/roulette` (أحمر أو أسود، الربح ×2)\n' +
        '**جماعي** — آخر ناجٍ يأخذ الجائزة:\n`/lastmanstanding` · `/russianroulette` · `/hotpotato`\n' +
        '-# كل لعبة يمكن لعبها مجانًا (اترك الرهان فارغًا). أرباح الرهان لها حد أسبوعي، وما يزيد عنه يعود للاعبين الآخرين.'),
    },
    {
      id: 'profile', emoji: '🪪', name: T('Profile & inventory', 'الملف والحقيبة'),
      body: T(
        '• **/profile** — your picture card: level, ranks, streak, titles and badges. Add a member to see theirs.\n' +
        '• **/inventory** — coins, potions and active boosts; pick a potion from the menu to activate it.\n' +
        '• The **🎨 Customize** button on your card: titles, card colour, background, sticker, avatar frame and shape.\n' +
        '• **/event** — the running server event: your points, community goal and rewards (only during an event).',
        '• **/profile** — بطاقتك المصورة: المستوى والترتيب والسلسلة والألقاب والأوسمة. اختر عضوًا لترى بطاقته.\n' +
        '• **/inventory** — العملات والجرعات والتعزيزات المفعّلة؛ اختر جرعة من القائمة لتفعيلها.\n' +
        '• زر **🎨 تخصيص** في بطاقتك: الألقاب ولون البطاقة والخلفية والملصق وإطار الصورة وشكلها.\n' +
        '• **/event** — فعالية السيرفر الحالية: نقاطك وهدف المجتمع والجوائز (أثناء الفعاليات فقط).'),
    },
    {
      id: 'shop', emoji: '🛒', name: T('Shop, gifts & your role', 'المتجر والهدايا ورتبتك'),
      body: T(
        '• **/buy** — buy your own custom role, card cosmetics (colours, backgrounds, avatar frames — always open) or open the limited seasonal shop.\n' +
        '• **/gift** — send a potion, or a card colour / background / frame / title (buy it for them, or give away one you own).\n' +
        '• **/trade** — swap coins with another member.\n' +
        '• **/myrole** · **/editrole** · **/rolecolor** — see and change your role (name, icon, solid / gradient / holographic colour).\n' +
        '• **/addmember** · **/removemember** · **/extendrole** — share your role or extend it.',
        '• **/buy** — اشترِ رتبتك الخاصة، أو زينة البطاقة (ألوان وخلفيات وإطارات — متاحة دائمًا)، أو افتح المتجر الموسمي المحدود.\n' +
        '• **/gift** — أهدِ جرعة، أو لون بطاقة / خلفية / إطار / لقب (اشترِه له أو أعطه شيئًا تملكه).\n' +
        '• **/trade** — بادل العملات مع عضو آخر.\n' +
        '• **/myrole** · **/editrole** · **/rolecolor** — اعرض رتبتك وعدّلها (الاسم والأيقونة واللون الواحد / المتدرج / الهولوغرافيك).\n' +
        '• **/addmember** · **/removemember** · **/extendrole** — شارك رتبتك أو مدّدها.'),
    },
    {
      id: 'more', emoji: '🔗', name: T('Links & more', 'الروابط والمزيد'),
      body: T(
        '• Post a TikTok or Instagram link and I repost the video right in the chat.\n' +
        '• New posts from tracked X accounts appear automatically.\n' +
        '• **/ping** — check that the bot is online.\n' +
        '-# Need staff help? Ask a moderator.',
        '• ضع رابط تيك توك أو إنستغرام وأعيد نشر الفيديو في الشات مباشرة.\n' +
        '• تظهر المنشورات الجديدة للحسابات المتابَعة على X تلقائيًا.\n' +
        '• **/ping** — تأكد أن البوت يعمل.\n' +
        '-# تحتاج مساعدة من الإدارة؟ كلّم أحد المشرفين.'),
    },
  ];
}

function build(lang, userId, page = 'home') {
  const T = i18n.T(lang);
  const all = sections(lang);
  const other = lang === 'ar' ? 'en' : 'ar';
  const embed = new EmbedBuilder().setColor(COLOR);
  if (page === 'home' || !all.some(x => x.id === page)) {
    embed.setTitle(T('📖 BlBot — what I can do', '📖 BlBot — ماذا أستطيع أن أفعل؟'))
      .setDescription(T(
        'Earn coins by chatting and hanging out in voice, play games, collect titles and badges, and customise your profile card.\nPick a section in the menu for details.',
        'اكسب العملات بالدردشة والتواجد في الصوت، والعب الألعاب، واجمع الألقاب والأوسمة، وخصّص بطاقة ملفك.\nاختر قسمًا من القائمة للتفاصيل.'));
    for (const x of all) embed.addFields({ name: `${x.emoji} ${x.name}`, value: x.body.split('\n')[0].slice(0, 1024) });
  } else {
    const x = all.find(y => y.id === page);
    embed.setTitle(`${x.emoji} ${x.name}`).setDescription(x.body.slice(0, 4000));
  }
  embed.setFooter({ text: T('Language: English · change it with /settings', 'اللغة: العربية · غيّرها من /settings') });

  const menu = new StringSelectMenuBuilder().setCustomId(`help:${lang}:${userId}:menu`).setPlaceholder(T('Choose a section…', 'اختر قسمًا…'))
    .addOptions([{ label: T('Overview', 'نظرة عامة'), value: 'home', emoji: '📖', default: page === 'home' },
      ...all.map(x => ({ label: x.name.slice(0, 100), value: x.id, emoji: x.emoji, default: page === x.id }))]);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`help:${other}:${userId}:${page}`).setLabel(lang === 'ar' ? 'English' : 'العربية').setEmoji('🌐').setStyle(ButtonStyle.Secondary),
  );
  return { content: null, embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), row] };
}

module.exports = {
  ephemeral: true,
  data: new SlashCommandBuilder().setName('help').setDescription('Everything the bot can do for members / كل ما يقدمه البوت للأعضاء'),
  async execute(interaction) {
    await i18n.init();
    await interaction.editReply(build(i18n.of(interaction), interaction.user.id));
  },
  /** customId "help:<lang>:<userId>[:<page>|:menu]" (button or the section menu). */
  async handle(interaction) {
    const [, lang, owner, extra] = String(interaction.customId).split(':');
    if (owner && owner !== interaction.user.id) {
      return interaction.reply({ content: i18n.tr(i18n.of(interaction), 'This menu is not yours — run /help.', 'هذه القائمة ليست لك — استخدم ‎/help.'), flags: 64 });
    }
    const page = extra === 'menu' && interaction.values ? interaction.values[0] : (extra || 'home');
    await interaction.update(build(lang === 'ar' ? 'ar' : 'en', interaction.user.id, page));
  },
  build, sections,
};
