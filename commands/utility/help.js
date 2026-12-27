// /help — everything a member can do with the bot (no staff commands), in the member's language (/settings).
// One page per section, laid out as embed fields (command → what it does), so lines never mix Arabic and
// English text (mixed lines flip direction in Discord). The menu jumps to a section, ◀ ▶ page through them,
// and 🌐 switches English ⇄ العربية for this message only.
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const i18n = require('../../utils/i18n.js');
const fmt = require('../../utils/economy/engine/format.js');
const bet = require('../../utils/economy/engine/settings.js').betting;

const COLOR = 0x8b5cf6;
const sign = () => { try { return require('../../utils/games/config.js').trigger.sign; } catch (_) { return '.'; } };

// Each section: emoji, name, tagline (one line, for the overview), intro (optional), items [[title, text]], note (optional).
function sections(lang) {
  const s = sign();
  const ar = lang === 'ar';
  const T = i18n.T(lang);
  return [
    {
      id: 'start', emoji: '✨', name: T('Getting started', 'البداية'),
      tagline: T('Language, your card and where to begin', 'اللغة وبطاقتك ومن أين تبدأ'),
      items: [
        ['/settings', T('Pick your language and turn drop messages on or off.', 'اختر لغتك وفعّل أو أوقف رسائل الهدايا.')],
        [T('Chat & voice', 'الشات والصوت'), T('Talking and hanging out in voice earn coins and XP by themselves.', 'الكلام والتواجد في الصوت يعطيانك عملات وخبرة تلقائيًا.')],
        ['/profile · /inventory', T('Your card, your coins and your potions.', 'بطاقتك وعملاتك وجرعاتك.')],
        [T('Games', 'الألعاب'), ar ? `اكتب ${s}العاب في روم الألعاب لعرض القائمة.` : `Type \`${s}games\` in a game channel for the list.`],
        ['/buy', T('Spend coins on your own role and card cosmetics.', 'اصرف عملاتك على رتبتك الخاصة وزينة البطاقة.')],
      ],
    },
    {
      id: 'earn', emoji: '💰', name: T('Coins & levels', 'العملات والمستوى'),
      tagline: T('How you earn coins, XP and streaks', 'كيف تكسب العملات والخبرة والسلاسل'),
      items: [
        [T('Chat & voice', 'الشات والصوت'), T('Coins and XP come in automatically, up to a weekly limit.', 'العملات والخبرة تأتي تلقائيًا حتى حد أسبوعي.')],
        ['/daily', T('A random adventure every day. Choose well: 50 to 2,000 coins.', 'مغامرة عشوائية كل يوم. اختر جيدًا: من 50 إلى 2,000 عملة.')],
        ['/quest', T('One small quest a day for 500 coins.', 'مهمة صغيرة كل يوم بـ 500 عملة.')],
        [T('Daily streak', 'السلسلة اليومية'), T('Be active every day. Streaks unlock titles and card backgrounds.', 'تفاعل كل يوم. السلاسل تفتح ألقابًا وخلفيات للبطاقة.')],
        [T('Boost potions', 'جرعات التعزيز'), T('They drop while you chat. Activate one in /inventory for double coins.', 'تسقط أثناء الكلام. فعّلها من /inventory لمضاعفة العملات.')],
        [T('Milestones', 'الإنجازات'), T('Typing and voice time unlock title tiers on your card.', 'الكتابة والوقت في الصوت يفتحان ألقابًا على بطاقتك.')],
        ['/topcoins', T('The richest members and your rank.', 'أغنى الأعضاء وترتيبك.')],
      ],
    },
    {
      id: 'chat', emoji: '🎮', name: T('Chat games', 'ألعاب الشات'),
      tagline: T('Flags, geo, typing, mafia and more', 'أعلام وجيو وكتابة ومافيا والمزيد'),
      intro: ar
        ? 'اكتب نقطة ثم اسم اللعبة في روم الألعاب.\nالإجابات تُقبل بالعربي والإنجليزي.'
        : 'Type a dot and the game name in a game channel.\nAnswers count in English and Arabic.',
      items: ar ? [
        ['🏳️ أعلام', `${s}علم`], ['🏛️ عواصم', `${s}عاصمة`], ['🌍 جيو', `${s}جيو`],
        ['⌨️ سباق كتابة', `${s}كتابة`], ['➗ حساب سريع', `${s}حساب`], ['🔗 سلسلة كلمات', `${s}سلسلة`], ['🔗 سلسلة إنجليزية', `${s}chain`],
        ['📝 إنسان حيوان نبات', `${s}ريبليكا`], ['🎡 روليت الطرد', `${s}روليت`], ['🕵️ مافيا', `${s}مافيا`],
      ] : [
        ['🏳️ Flags', `\`${s}flag\``], ['🏛️ Capitals', `\`${s}capital\``], ['🌍 Geo guessing', `\`${s}geo\``],
        ['⌨️ Typing race', `\`${s}typing\``], ['➗ Quick maths', `\`${s}math\``], ['🔗 Word chain', `\`${s}chain\``], ['🔗 Arabic word chain', `\`${s}سلسلة\``],
        ['📝 Human-animal-plant', `\`${s}letters\``], ['🎡 Elimination wheel', `\`${s}wheel\``], ['🕵️ Mafia', `\`${s}mafia\``],
      ],
      inline: true,
      note: ar
        ? `للرهان أضف رقمًا بعد اسم اللعبة، مثل ${s}علم 500.\nالفائز يأخذ كل الرهانات. ${s}توقف تنهي اللعبة وتعيد الرهانات.`
        : `Add a number to bet, like \`${s}flag 500\`. The winner takes the pot.\n\`${s}stop\` ends your game and refunds every bet.`,
    },
    {
      id: 'casino', emoji: '🎰', name: T('Casino', 'الكازينو'),
      tagline: T('Duels, solo bets and group games', 'تحديات ورهانات فردية وألعاب جماعية'),
      items: [
        [ar ? `${s}نرد 3` : `\`${s}dice 3\``, T('Guess a number from 1 to 4. A win pays ×4.', 'خمّن رقمًا من 1 إلى 4. الفوز يعطيك ×4.')],
        [ar ? `${s}روليت احمر` : `\`${s}roulette red\``, T('Red or black. A win pays ×2.', 'أحمر أو أسود. الفوز يعطيك ×2.')],
        [ar ? `${s}عملة @عضو · ${s}ارقام @عضو · ${s}بلاك @عضو` : `\`${s}coinflip @member\` · \`${s}numbers @member\` · \`${s}blackjack @member\``, T('Challenge another member.', 'تحدَّ عضوًا آخر.')],
        [ar ? `${s}الناجين · ${s}روسية · ${s}بطاطا` : `\`${s}lms\` · \`${s}russian\` · \`${s}potato\``, T('Group games. The last one standing takes the pot.', 'ألعاب جماعية. آخر من يبقى يأخذ الجائزة.')],
      ],
      note: T(`Add a bet at the end, like \`${s}dice 3 500\`, or leave it out to play for free.\nWeekly betting limit: ${fmt.num(bet.weeklySoloCap)} in solo games (dice and red/black roulette) and ${fmt.num(bet.weeklyGroupCap)} against other members.`, `أضف الرهان في النهاية، مثل ${s}نرد 3 500، أو اتركه لتلعب مجانًا.\nحد الرهان الأسبوعي: ${fmt.num(bet.weeklySoloCap)} في الألعاب الفردية (النرد وروليت أحمر وأسود) و${fmt.num(bet.weeklyGroupCap)} ضد الأعضاء.`),
    },
    {
      id: 'profile', emoji: '🪪', name: T('Profile & inventory', 'الملف والحقيبة'),
      tagline: T('Your card, potions and the server event', 'بطاقتك وجرعاتك وفعالية السيرفر'),
      items: [
        ['/profile', T('Your picture card: level, ranks, streak, titles and badges. Pick a member to see theirs.', 'بطاقتك المصورة: المستوى والترتيب والسلسلة والألقاب والأوسمة. اختر عضوًا لترى بطاقته.')],
        ['/inventory', T('Coins, potions and active boosts. Activate a potion from the menu.', 'العملات والجرعات والتعزيزات. فعّل جرعة من القائمة.')],
        [T('🎨 Customize', '🎨 تخصيص'), T('The button under your card: titles, colours, background, stickers and frame.', 'الزر تحت بطاقتك: الألقاب والألوان والخلفية والملصقات والإطار.')],
        ['/event', T('The running event: your points, the community goal and rewards.', 'الفعالية الحالية: نقاطك وهدف المجتمع والجوائز.')],
      ],
    },
    {
      id: 'shop', emoji: '🛒', name: T('Shop & your role', 'المتجر ورتبتك'),
      tagline: T('Buy, gift and trade', 'الشراء والإهداء والتبادل'),
      items: [
        ['/buy', T('Your own custom role, card cosmetics, the seasonal shop, and renewing a lost streak.', 'رتبتك الخاصة وزينة البطاقة والمتجر الموسمي وتجديد الستريك.')],
        ['/gift', T('Send someone a potion, a card colour, a background, a frame or a title.', 'أهدِ أحدًا جرعة أو لون بطاقة أو خلفية أو إطارًا أو لقبًا.')],
        ['/trade', T('Give or swap coins, up to 50,000 a week.', 'أعطِ عملات أو بادلها، حتى 50,000 في الأسبوع.')],
        ['/myrole · /editrole · /rolecolor', T('See and change your role: name, icon and colour.', 'اعرض رتبتك وعدّلها: الاسم والأيقونة واللون.')],
        ['/addmember · /removemember · /extendrole', T('Share your role or extend it.', 'شارك رتبتك أو مدّدها.')],
      ],
    },
    {
      id: 'more', emoji: '🔗', name: T('Links & more', 'الروابط والمزيد'),
      tagline: T('Video links, X posts and more', 'روابط الفيديو ومنشورات X والمزيد'),
      items: [
        [T('Video links', 'روابط الفيديو'), T('Post a TikTok, Instagram or YouTube Shorts link and the bot reposts the video in the chat.', 'ضع رابط تيك توك أو إنستغرام أو يوتيوب شورتس وسيعيد البوت نشر الفيديو في الشات.')],
        [T('X posts', 'منشورات X'), T('New posts from tracked accounts appear by themselves.', 'المنشورات الجديدة للحسابات المتابَعة تظهر تلقائيًا.')],
        ['/ping', T('Check that the bot is online.', 'تأكد أن البوت يعمل.')],
      ],
      note: T('Need staff help? Ask a moderator.', 'تحتاج مساعدة من الإدارة؟ كلّم أحد المشرفين.'),
    },
  ];
}

function build(lang, userId, page = 'home') {
  const T = i18n.T(lang);
  const all = sections(lang);
  const other = lang === 'ar' ? 'en' : 'ar';
  const idx = all.findIndex(x => x.id === page);
  const embed = new EmbedBuilder().setColor(COLOR);

  if (idx < 0) {
    page = 'home';
    embed.setTitle(T('📖 BlBot help', '📖 مساعدة BlBot'))
      .setDescription(T(
        'Earn coins, play games, collect titles and dress up your profile card.\nPick a section below.',
        'اكسب العملات، والعب، واجمع الألقاب، وزيّن بطاقة ملفك.\nاختر قسمًا من الأسفل.'));
    for (const x of all) embed.addFields({ name: `${x.emoji} ${x.name}`, value: x.tagline, inline: true });
    if (all.length % 3 === 2) embed.addFields({ name: '​', value: '​', inline: true });   // keeps the 3-column grid even
  } else {
    const x = all[idx];
    embed.setTitle(`${x.emoji} ${x.name}`);
    if (x.intro) embed.setDescription(x.intro);
    for (const [name, value] of x.items) embed.addFields({ name: String(name).slice(0, 256), value: String(value).slice(0, 1024), inline: !!x.inline });
    if (x.note) embed.addFields({ name: '​', value: `-# ${x.note.split('\n').join('\n-# ')}` });
  }
  embed.setFooter({ text: idx < 0
    ? T('Language: English · change it in /settings', 'اللغة: العربية · غيّرها من /settings')
    : T(`Page ${idx + 1} of ${all.length} · /settings to change language`, `صفحة ${idx + 1} من ${all.length} · غيّر اللغة من /settings`) });

  const menu = new StringSelectMenuBuilder().setCustomId(`help:${lang}:${userId}:menu`).setPlaceholder(T('Jump to a section…', 'اذهب إلى قسم…'))
    .addOptions([{ label: T('Overview', 'نظرة عامة'), value: 'home', emoji: '📖', default: idx < 0 },
      ...all.map(x => ({ label: x.name.slice(0, 100), description: x.tagline.slice(0, 100), value: x.id, emoji: x.emoji, default: x.id === page }))]);
  const prev = idx < 0 ? all[all.length - 1].id : idx === 0 ? 'home' : all[idx - 1].id;
  const next = idx < 0 ? all[0].id : idx === all.length - 1 ? 'home' : all[idx + 1].id;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`help:${lang}:${userId}:${prev}`).setEmoji('◀️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`help:${lang}:${userId}:${next}`).setEmoji('▶️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`help:${other}:${userId}:${page}:lang`).setLabel(lang === 'ar' ? 'English' : 'العربية').setEmoji('🌐').setStyle(ButtonStyle.Primary),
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
  /** customId "help:<lang>:<userId>:<page>[:lang]" (buttons) or "help:<lang>:<userId>:menu" (the section menu). */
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
