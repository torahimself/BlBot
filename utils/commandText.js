'use strict';
// Arabic text for every slash command, option and choice, shown in Discord's command picker.
// Discord's app has no Arabic language (so no per-language descriptions for Arabic), so every description is
// written in both: "English / عربي". Discord allows 100 characters, so long English ones use a shorter
// English text from EN_SHORT.
// Keys are the command path as typed: "/gift", "/gift potion", "/gift potion user", and "…:Choice name" for choices.

const AR = {
  // ── staff / admin ──
  '/econdebug': 'أدوات فحص الاقتصاد (للإدارة فقط)',
  '/econdebug user': 'فحص حالة اقتصاد عضو',
  '/econdebug user member': 'العضو',
  '/econdebug week': 'توزيع أرباح هذا الأسبوع (لضبط الحدود)',
  '/econdebug potion': 'إعطاء جرعة تعزيز للتجربة',
  '/econdebug potion member': 'العضو',
  '/econdebug potion type': 'نوع الجرعة',
  '/econdebug potion type:Typing Boost': 'معزز الكتابة',
  '/econdebug potion type:Voice Boost': 'معزز الصوت',
  '/econdebug potion hours': 'المدة بالساعات (3-6)',
  '/econdebug event': 'أرقام الفعالية الحالية الخام',
  '/aimod': 'مشرف الذكاء الاصطناعي (للأدمن)',
  '/aimod status': 'هل يعمل، وكم بقي من الحد المجاني',
  '/aimod test': 'جرّب الذكاء الاصطناعي بدون حذف',
  '/aimod test message': 'أي نص. للمحادثة ضع | بين الرسائل',
  '/aimod test picture': 'صورة أو GIF أو فيديو عادي',
  '/aimod rooms': 'ملف فيه كل رومات السيرفر',
  '/xaccounts': 'حسابات X التي يتابعها البوت (للأدمن)',
  '/xaccounts list': 'عرض الحسابات المتابَعة',
  '/xaccounts add': 'متابعة حساب جديد',
  '/xaccounts add username': '@الاسم أو رابط الحساب',
  '/xaccounts add name': 'الاسم الظاهر على منشوراته (فارغ = @الاسم)',
  '/xaccounts remove': 'إيقاف متابعة حساب',
  '/xaccounts remove username': 'اختر حسابًا من القائمة',
  '/embed': 'صانع الإمبد (للإدارة فقط)',
  '/embed create': 'صمّم إمبد وانشره في روم',
  '/embed create channel': 'الروم الذي سيُنشر فيه',
  '/embed edit': 'عدّل إمبد: تختاره من قائمة',
  '/embed edit post': 'غير ضروري، للقديم فقط: رابط الرسالة',
  '/givecoins': 'إعطاء عملات لعضو (للإدارة فقط)',
  '/givecoins user': 'العضو الذي يحصل على العملات',
  '/givecoins amount': 'عدد العملات',
  '/jail': 'سجن عضو مع سحب رتبه (للإدارة)',
  '/jail user': 'العضو المراد سجنه',
  '/jail reason': 'سبب السجن',
  "/jail time": 'اختياري: 1d أو 3h أو 45m (فارغ = دائم)',
  '/jail identification': 'اختياري: نعم = سجن إثبات الهوية',
  '/jail evidence': 'اختياري: صورة أو فيديو كدليل',
  '/jailhistory': 'عرض سجل السجن الكامل لعضو (للإدارة فقط)',
  '/jailhistory user': 'العضو المراد البحث عنه',
  '/removecoins': 'سحب عملات من عضو (للإدارة فقط)',
  '/removecoins user': 'العضو الذي تُسحب منه العملات',
  '/removecoins amount': 'عدد العملات',
  "/unjail": 'فك سجن عضو وإرجاع رتبه (للإدارة)',
  '/unjail user': 'العضو المراد فك سجنه',
  '/unjail reason': 'سبب فك السجن',
  '/unjail evidence': 'اختياري: صورة أو فيديو كدليل',
  '/userhistory': 'عرض وإدارة سجل تحذيرات عضو (للإدارة فقط)',
  '/userhistory user': 'العضو المراد البحث عنه',
  '/warn': 'تحذير عضو (للإدارة فقط)',
  '/warn user': 'العضو المراد تحذيره',
  '/warn reason': 'سبب التحذير',
  '/warn evidence': 'اختياري: دليل على التحذير',
  '/rotation-status': 'حالة تدوير القنوات ومعلومات البوت',
  '/rotation-status set_channel': 'للمشرفين: الشات الذي يُدوَّر يوميًا',
  '/rotation-status rotate_now': 'للمشرفين: انسخ الشات واحذفه الآن',
  '/counter-status': 'غرف الوسائط: المسح القادم وأكثر الناشرين',
  '/counter-status preview': 'أرسل الترتيب الحالي بالخاص (بدون تصفير)',

  // ── members ──
  '/addmember': 'أضف عضوًا إلى رتبتك الخاصة (1000 عملة)',
  '/addmember user': 'العضو المراد إضافته',
  "/buy": 'المتجر: الرتبة الخاصة والمتجر الموسمي',
  "/editrole": 'عدّل اسم رتبتك أو أيقونتها أو لونها',
  "/event": 'الفعالية: نقاطك وتقدّم السيرفر',
  '/event view': 'ماذا تعرض (الافتراضي: الفعالية)',
  '/event view:Event': 'الفعالية',
  '/event view:Top 10': 'أفضل 10',
  "/extendrole": 'مدّد رتبتك 30 يومًا (100 ألف عملة)',
  "/gift": 'أرسل هدية: جرعة، لون، خلفية، إطار، لقب',
  '/gift potion': 'أعطِ إحدى جرعات التعزيز غير المستخدمة',
  '/gift potion user': 'من يحصل عليها',
  '/gift potion potion': 'أي جرعة',
  "/gift buy": 'اشترِ غرضًا كهدية',
  '/gift buy user': 'من يحصل عليه',
  '/gift buy item': 'أي غرض',
  '/gift give': 'أعطِ غرضًا تملكه (يخرج من حسابك)',
  '/gift give user': 'من يحصل عليه',
  '/gift give item': 'أي غرض من أغراضك',
  "/inventory": 'العملات والجرعات والتعزيزات — فعّل هنا',
  '/myrole': 'معلومات رتبتك الخاصة',
  "/profile": 'عملاتك وألقابك وإنجازاتك',
  '/profile user': 'العضو (الافتراضي: أنت)',
  '/removemember': 'أزل عضوًا من رتبتك الخاصة',
  '/removemember user': 'العضو المراد إزالته',
  "/rolecolor": 'لون الرتبة: واحد، تدرّج، هولوغرافي (مجانًا)',
  '/rolecolor style': 'نمط اللون',
  '/rolecolor style:Solid (one colour)': 'لون واحد',
  '/rolecolor style:Gradient (two colours)': 'تدرّج (لونان)',
  '/rolecolor style:Holographic (Discord shimmer)': 'هولوغرافي (لمعة ديسكورد)',
  "/rolecolor color": 'اللون الأول (فارغ = يبقى)',
  "/rolecolor color2": 'اللون الثاني (فارغ = أفتح)',
  '/trade': 'تبادل العملات مع عضو آخر',
  '/trade user': 'العضو الذي تتبادل معه',
  '/trade give': 'العملات التي تعطيها',
  '/trade want': 'العملات التي تريدها (فارغ = بلا مقابل)',
  '/daily': 'مغامرة عشوائية كل يوم: اختر جيدًا واربح حتى 2,000 عملة',
  '/quest': 'مهمة اليوم وجائزتها',
  '/topcoins': 'أغنى 10 أعضاء في السيرفر',
  '/help': 'كل ما يقدمه البوت للأعضاء',
  '/ping': 'سرعة استجابة البوت',
  '/settings': 'إعداداتك: اللغة وإشعارات الجوائز',
  '/settings language': 'غيّر اللغة مباشرة',
  '/settings language:Server default / الافتراضي': 'الافتراضي للسيرفر',
  '/settings language:English': 'الإنجليزية',
};

const MAX = 100;
const ARABIC = /[؀-ۿ]/;

/** "English / عربي" → ['English', 'عربي'] (descriptions that were already written in both languages). */
function split(text) {
  const m = /^(.*?)\s+\/\s+([^/]*[؀-ۿ][^/]*)$/.exec(String(text || ''));
  return m && !ARABIC.test(m[1]) && !/[A-Za-z]/.test(m[2]) ? [m[1].trim(), m[2].trim()] : [String(text || ''), null];
}

/** Shorter English for descriptions that don't fit next to the Arabic. */
const EN_SHORT = {
  "/daily": "A daily adventure: win up to 2,000 coins",
  "/jail": "Jail a member: removes roles, adds jail role (staff)",
  "/jail time": "Optional: 1d, 3h, 45m\u2026 (empty = permanent)",
  "/unjail": "Unjail a member, restores roles (staff)",
  "/buy": "Shop: custom role and seasonal shop",
  "/editrole": "Edit your custom role name, icon or colour",
  "/event": "Current event: your points and server progress",
  "/extendrole": "Extend your custom role 30 days (100k coins)",
  "/gift": "Send a gift: potion, colour, background, frame, title",
  "/gift buy": "Buy a shop item as a present",
  "/inventory": "Coins, potions and boosts \u2014 activate here",
  "/profile": "Your coins, titles and milestones",
  "/rolecolor": "Role colour: solid, gradient or holographic (free)",
  "/rolecolor color": "First colour, e.g. #FF8A1F (empty = keep)",
  "/rolecolor color2": "Second colour, e.g. #FFD36B (empty = lighter)",
  "/settings": "Your settings: language and drop DMs",
};

/** Adds the Arabic text to one command / option (and its choices), recursively. Changes the JSON in place. */
function localize(node, key) {
  if (node.description !== undefined) {
    const [en0, arInline] = split(node.description);
    const ar = AR[key] || arInline;
    if (ar) {
      let both = `${en0} / ${ar}`;
      if (both.length > MAX && EN_SHORT[key]) both = `${EN_SHORT[key]} / ${ar}`;
      node.description = both.length <= MAX ? both : en0.slice(0, MAX);
    }
  }
  for (const ch of node.choices || []) {
    const ar = AR[`${key}:${ch.name}`];
    if (ar && !ARABIC.test(ch.name) && `${ch.name} / ${ar}`.length <= MAX) ch.name = `${ch.name} / ${ar}`;
  }
  for (const opt of node.options || []) localize(opt, `${key} ${opt.name}`);
  return node;
}

/** The command's JSON with Arabic added: what gets registered with Discord. */
function withArabic(json) { return localize(json, `/${json.name}`); }

module.exports = { withArabic, AR, _split: split };
