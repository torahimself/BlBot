'use strict';
// ─────────────────────────────────────────────────────────────────────────────
// BL economy engine — ALL tunable numbers live here.
//
// Nothing else in the engine hard-codes a rate, cap, threshold, drop chance,
// potion duration or event rule, so balancing never means touching logic.
// The simulator (dev/simulate.js) reads this same object.
// ─────────────────────────────────────────────────────────────────────────────

const config = require('../../../config.js');

// Channels that never earn text coins / event points (reports, logs, command
// channels). These used to come from the old statm/statp settings in
// config.js; add more IDs here if needed.
const excludedChannelIds = [
  '1390114909634957312',
  '1364197015378198528',
  '1409520434466263100',
  '1437817609587523674',
  '1380147485053423626',
  '1520073343137616083',
];
const settings = {
  // Weeks start on Sunday 00:00 in this timezone; "days" for the 30-day
  // rolling window are days in this timezone too. (Riyadh has no DST.)
  timezone: 'Asia/Riyadh',

  // Random source. The simulator swaps this for a seeded generator.
  rng: Math.random,

  // ── Typing ────────────────────────────────────────────────────────────────
  text: {
    // Coins per ELIGIBLE character (letters and digits that survive the spam
    // filter). The old system paid ~0.43 per character.
    coinsPerChar: 0.20,
    // Max coins typing can pay per week (Sunday→Saturday) and per rolling 30
    // days. Boosted coins count toward both.
    weeklyCoinCap: 20000,
    rolling30CoinCap: 80000,
    // Max eligible characters credited per week. Characters beyond this earn
    // nothing and do not count toward milestones or events.
    weeklyCharCeiling: 100000,
    // Per-message / per-minute limits on credited characters (anti-spam).
    maxCharsPerMessage: 300,
    maxCharsPerMinute: 400,
    // The same message from the same person within this window earns nothing.
    duplicateWindowMs: 60 * 1000,
    excludedChannelIds,
  },

  // ── Voice ─────────────────────────────────────────────────────────────────
  voice: {
    // Each eligible minute pays a random rate in this range (coins per hour).
    coinsPerHourMin: 200,
    coinsPerHourMax: 350,
    weeklyCoinCap: 12000,
    rolling30CoinCap: 48000,
    // Max eligible minutes credited per week (42 h).
    weeklyMinuteCeiling: 42 * 60,
    // A channel counts only when it holds at least this many non-deafened
    // human members. Muted is fine; deafened (self or server) is not.
    minEligibleMembers: 2,
    tickMs: 60 * 1000,
  },

  // ── Boost potions ─────────────────────────────────────────────────────────
  potions: {
    multiplier: 2,
    // [hours, weight] — a potion's duration is rolled when it is created.
    durations: [[3, 40], [4, 30], [5, 20], [6, 10]],
    // A Typing Boost and a Voice Boost don't conflict (they multiply different
    // income), so both may run at the same time. Two potions of the SAME type
    // can never run together. Set to false to allow only one boost at a time.
    allowConcurrentTypes: true,
    // false = a potion drop is a random Typing or Voice Boost (50/50), whatever
    // activity triggered it. true = it matches the triggering activity.
    dropMatchesActivity: false,
  },

  // ── Direct messages ───────────────────────────────────────────────────────
  notifications: {
    // DM a member when they unlock a milestone (rare: at most 20 ever).
    milestoneDm: true,
  },

  // Who gets the "event ended" message. Falls back to the bot application's
  // owner when empty. (You can also set DEV_USER_ID in .env.)
  devUserId: process.env.DEV_USER_ID || '1498610562819690616',

  // Where the "event ended — delete the event files" notice is posted (the role
  // is pinged). If the channel can't be reached the developer gets a DM instead.
  devNotify: {
    channelId: '1449813798146932874',
    roleId: '1563466848069095425',
  },

  // ── Random drops ──────────────────────────────────────────────────────────
  drops: {
    // One roll per eligible voice minute and one per `charsPerRoll` credited
    // typed characters.
    chancePerRoll: 0.0019,
    charsPerRoll: 70,
    // Hard limit so drops can never become a side income.
    maxPerWeek: 2,
    // At most one drop DM per user in this window (the reward is always saved).
    dmCooldownMs: 30 * 60 * 1000,
    // Weights must add up to exactly 100 (checked on startup). Your original
    // 50/45/5/1 added up to 101; 1,000 coins was reduced by one point.
    table: [
      { kind: 'potion', weight: 50 },
      { kind: 'coins', amount: 1000, weight: 44 },
      { kind: 'coins', amount: 3000, weight: 5 },
      { kind: 'coins', amount: 5000, weight: 1 },
    ],
  },

  // ── Betting ───────────────────────────────────────────────────────────────
  betting: {
    // The most a member may bet per week, and also the most profit they may make.
    // Every finished bet counts, won or lost. A bet bigger than what is left is
    // refused. The two limits are counted separately. null = NO limit.
    weeklySoloCap: 15000,    // games against the bot: .dice and .roulette red/black
    weeklyGroupCap: 50000,   // games against other members: duels, group games, party games (geo, flags …)
  },

  // ── Milestones (10 tiers per track) ───────────────────────────────────────
  // threshold: text = eligible characters, voice = eligible MINUTES.
  milestones: {
    text: {
      label: 'Typing',
      icon: '⌨️',
      unit: 'characters',
      tiers: [
        { threshold: 10000,   coins: 800,   name: 'Ink Rookie',       emoji: '✒️' },
        { threshold: 30000,   coins: 1500,  name: 'Keyboard Knight',  emoji: '⌨️' },
        { threshold: 75000,   coins: 2500,  name: 'Wordsmith',        emoji: '📝' },
        { threshold: 150000,  coins: 9500,  name: 'Story Spinner',    emoji: '📖' },
        { threshold: 300000,  coins: 15000,  name: 'Prose Paladin',    emoji: '🗡️' },
        { threshold: 500000,  coins: 11000, name: 'Quill Master',     emoji: '🪶' },
        { threshold: 800000,  coins: 18000, name: 'Lorekeeper',       emoji: '📜' },
        { threshold: 1200000, coins: 28000, name: 'Epic Scribe',      emoji: '🖋️' },
        { threshold: 1800000, coins: 42000, name: 'Grand Chronicler', emoji: '🏛️' },
        { threshold: 2500000, coins: 65000, name: 'Eternal Inkwell',  emoji: '🌌' },
      ],
    },
    voice: {
      label: 'Voice',
      icon: '🎧',
      unit: 'hours',
      tiers: [
        { threshold: 5 * 60,    coins: 1000,   name: 'Echo Rookie',         emoji: '🎧' },
        { threshold: 15 * 60,   coins: 2000,   name: 'Lounge Regular',      emoji: '🛋️' },
        { threshold: 30 * 60,   coins: 3500,   name: 'Mic Warmer',          emoji: '🎙️' },
        { threshold: 60 * 60,   coins: 5500,   name: 'Frequency Rider',     emoji: '📻' },
        { threshold: 120 * 60,  coins: 9000,   name: 'Channel Guardian',    emoji: '🛡️' },
        { threshold: 200 * 60,  coins: 14000,  name: 'Soundwave Veteran',   emoji: '🔊' },
        { threshold: 350 * 60,  coins: 24000,  name: 'Voice Vanguard',      emoji: '⚔️' },
        { threshold: 550 * 60,  coins: 40000,  name: 'Legend of the Lobby', emoji: '🏆' },
        { threshold: 800 * 60,  coins: 65000,  name: 'Harmonic Titan',      emoji: '🌋' },
        { threshold: 1200 * 60, coins: 100000, name: 'Voice of the Server', emoji: '👑' },
      ],
    },
  },

  // Badge shown next to a milestone tier. Easy 1–4, intermediate 5–6, hard 7–10.
  tierBadges: [
    { upTo: 4,  badge: '🟢', rarity: 'Easy',         color: 0x57F287 },
    { upTo: 6,  badge: '🔷', rarity: 'Intermediate', color: 0x3498DB },
    { upTo: 8,  badge: '🔶', rarity: 'Hard',         color: 0xE67E22 },
    { upTo: 9,  badge: '💎', rarity: 'Legendary',    color: 0x9B59B6 },
    { upTo: 10, badge: '👑', rarity: 'Mythic',       color: 0xF1C40F },
  ],

  // ── Permanent event-title registry ────────────────────────────────────────
  // Titles members EARNED stay valid forever. They are described here, outside
  // the event definition, so deleting an event (its block below, commands/
  // economy/event.js) never removes or breaks a title someone already owns.
  eventTitles: {
    event_halloween2026_bronze: { name: 'Pumpkin Warden',    emoji: '🎃', eventName: 'Halloween Haunting', tierLabel: 'Bronze', tierEmoji: '🥉', rank: 1 },
    event_halloween2026_silver: { name: 'Crypt Keeper',      emoji: '🕸️', eventName: 'Halloween Haunting', tierLabel: 'Silver', tierEmoji: '🥈', rank: 2 },
    event_halloween2026_gold:   { name: 'Phantom Sovereign', emoji: '👻', eventName: 'Halloween Haunting', tierLabel: 'Gold',   tierEmoji: '🥇', rank: 3 },
    event_christmas2026_bronze: { name: 'Gingerbread Pal',   emoji: 'ico:xm_t1', eventName: 'Christmas Event', tierLabel: 'Bronze', tierEmoji: '🥉', rank: 1 },
    event_christmas2026_silver: { name: 'Snow Buddy',        emoji: 'ico:xm_t2', eventName: 'Christmas Event', tierLabel: 'Silver', tierEmoji: '🥈', rank: 2 },
    event_christmas2026_gold:   { name: 'Wreath Keeper',     emoji: 'ico:xm_t3', eventName: 'Christmas Event', tierLabel: 'Gold',   tierEmoji: '🥇', rank: 3 },
    // Only ONE member can ever own this: the first to reach the maximum Cookies in the event.
    event_christmas2026_star:   { name: 'Star of Winter',    emoji: 'ico:xm_t4', eventName: 'Christmas Event', tierLabel: 'First to the max', tierEmoji: '⭐', rank: 4 },
  },

  // ── Night roles ───────────────────────────────────────────────────────────
  // The top `top` members of each category (last completed Sunday-week) hold the
  // role. Night = startHour ≤ hour < endHour in `timezone` (wraps past midnight
  // when startHour > endHour). `minUnits`: voice = minutes, text = characters.
  nightRoles: {
    enabled: true,
    startHour: 0,
    endHour: 6,
    top: 5,
    syncIntervalMs: 10 * 60 * 1000,
    voice: { roleId: '1357421824589168671', minUnits: 60 },
    text:  { roleId: '1357421898312581395', minUnits: 3000 },
  },

  // ── Seasonal shop (/buy → Seasonal shop) ───────────────────────────────────
  // A time-limited shop. It opens at startAt, closes by itself after durationDays, and what members bought
  // is theirs for good (titles are saved in the database; themes / backgrounds stay unlocked for their owners).
  // startAt 'event:<id>' without durationDays: the shop follows that event exactly, from its start to its end.
  // nameAr / blurbAr are shown to members whose language is Arabic (titles keep one name, the one on the card).
  // For the next season (Christmas …) copy the block, give it a new id + dates and point `current` at it.
  // Item `kind`: 'title' (shows next to the name), 'theme' (card colours — defined in utils/ui/themes.js with the
  // same id in `shop`), 'background' (picture behind the card — defined in utils/ui/backgrounds.js with unlock {shop: id}).
  // Item kind 'extra' = a card sticker (Festive Hat, Gift …): owners wear one on their /profile picture, picked in
  // /profile → Customize → Sticker. The hat sits on top of the avatar; the others sit at its bottom corner.
  seasonalShop: {
    current: 'winter-2026',
    list: {
      'autumn-2026': {
        id: 'autumn-2026',
        name: 'Autumn Market',
        emoji: 'ico:s_season',
        startAt: '2026-11-07T00:00:00+03:00',    // Sat 7 Nov 2026 00:00 Riyadh
        durationDays: 5,                          // closes Thu 12 Nov 00:00 Riyadh
        announceChannelId: null,                  // optional: a channel that gets "the shop is open / closed"
        items: [
          // titles
          { id: 'title_leaf',    kind: 'title', price: 4000,  name: 'Leaf Wanderer',    emoji: 'ico:leafwalk', blurb: 'For those who walk the autumn paths.', blurbAr: 'لمن يمشون في دروب الخريف.' },
          { id: 'title_moon',    kind: 'title', price: 8000,  name: 'Harvest Moon',     emoji: 'ico:harvest', blurb: 'Glow bright over the whole server.', blurbAr: 'توهّج فوق السيرفر كله.' },
          { id: 'title_ember',   kind: 'title', price: 15000, name: 'Ember Keeper',     emoji: 'ico:emberkeep', blurb: 'Keeper of the last warm fire of the year.', blurbAr: 'حارس آخر نار دافئة في السنة.' },
          { id: 'title_sov',     kind: 'title', price: 35000, name: 'Autumn Sovereign', emoji: 'ico:sovereign', blurb: 'The rarest title of the season.', blurbAr: 'أندر لقب في الموسم.' },
          // card colours
          { id: 'theme_amber',   kind: 'theme', price: 6000,  name: 'Tarnished Copper',  emoji: 'ico:s_copper',  blurb: 'Oxidised copper green meeting warm metal — scaled like a dragon.', nameAr: 'نحاس عتيق', blurbAr: 'أخضر النحاس المؤكسد مع معدن دافئ، بحراشف كالتنين.' },
          { id: 'theme_maple',   kind: 'theme', price: 6000,  name: 'Blood Moon Ink',    emoji: 'ico:s_ink',     blurb: 'Black ink, cracked glass, one red glow.', nameAr: 'حبر القمر الدموي', blurbAr: 'حبر أسود وزجاج متشقق ووهج أحمر واحد.' },
          { id: 'theme_plum',    kind: 'theme', price: 9000,  name: 'Oil Slick',         emoji: 'ico:s_slick',   blurb: 'Rippling petrol rainbow on a dark pool.', nameAr: 'بقعة زيت', blurbAr: 'ألوان قوس قزح متموجة على بركة داكنة.' },
          { id: 'theme_mist',    kind: 'theme', price: 9000,  name: 'Paper Lantern',     emoji: 'ico:s_lantern', blurb: 'A warm paper-and-ink light card drawn like a contour map.', nameAr: 'فانوس ورقي', blurbAr: 'بطاقة فاتحة دافئة من ورق وحبر، مرسومة كخريطة تضاريس.' },
          // card backgrounds
          { id: 'bg_leaves',     kind: 'background', price: 12000, name: 'Leaf Skeletons', emoji: 'ico:s_veins', blurb: 'Glowing leaf-vein networks under dark water.', nameAr: 'هياكل الأوراق', blurbAr: 'عروق أوراق متوهجة تحت ماء داكن.' },
          { id: 'bg_harvest',    kind: 'background', price: 18000, name: 'Sacrificial Star', emoji: 'ico:s_eclipse', blurb: 'An eclipse over burning wheat fields.', nameAr: 'نجم الحصاد', blurbAr: 'كسوف فوق حقول قمح مشتعلة.' },
        ],
      },
      'winter-2026': {
        id: 'winter-2026',
        name: 'Christmas Shop',
        nameAr: 'متجر الكريسماس',
        emoji: 'ico:xm_shop',
        // Opens and closes together with the Christmas event (which staff start by hand with /eventstart).
        // To keep it open longer than the event, add durationDays: <days from the event's start>.
        startAt: 'event:christmas-2026',
        announceChannelId: null,                  // optional: a channel that gets "the shop is open / closed"
        items: [
          // card colours
          { id: 'xm_theme_cane',   kind: 'theme', price: 6000,  name: 'Candy Cane',     emoji: 'ico:xm_th1', blurb: 'Red and white stripes, sweet as peppermint.', nameAr: 'عصا الحلوى', blurbAr: 'خطوط حمراء وبيضاء بحلاوة النعناع.' },
          { id: 'xm_theme_cocoa',  kind: 'theme', price: 6000,  name: 'Hot Cocoa',      emoji: 'ico:xm_th2', blurb: 'Warm chocolate brown with marshmallow cream.', nameAr: 'كاكاو ساخن', blurbAr: 'بني شوكولاتة دافئ مع كريمة المارشميلو.' },
          { id: 'xm_theme_bauble', kind: 'theme', price: 9000,  name: 'Frosted Bauble', emoji: 'ico:xm_th3', blurb: 'Icy blue glass with a silver frost.', nameAr: 'كرة زينة متجمدة', blurbAr: 'زجاج أزرق جليدي بلمسة صقيع فضية.' },
          { id: 'xm_theme_pine',   kind: 'theme', price: 9000,  name: 'Snowy Pine',     emoji: 'ico:xm_th4', blurb: 'Deep evergreen dusted with fresh snow.', nameAr: 'صنوبر مثلج', blurbAr: 'أخضر صنوبري داكن يكسوه ثلج ناعم.' },
          // card backgrounds
          // (pictures: assests/backgrounds/xm_pixel_snowfall.png and xm_neon_snowflakes.jpg; delete a line to drop one)
          { id: 'xm_bg_pixelsnow', kind: 'background', price: 15000, name: 'Pixel Snowfall',  emoji: 'ico:xm_snow', blurb: 'Pixel snow drifting down a twilight-blue sky.', nameAr: 'ثلج البكسل', blurbAr: 'ثلج بكسل يتساقط في سماء زرقاء وقت الغروب.' },
          { id: 'xm_bg_neonsnow',  kind: 'background', price: 15000, name: 'Neon Snowflakes', emoji: 'ico:xm_snow', blurb: 'Glowing blue and pink snowflakes in the dark.', nameAr: 'ثلج النيون', blurbAr: 'ندف ثلج زرقاء ووردية متوهجة في الظلام.' },
          // card stickers (extras): wear one on your profile picture
          { id: 'xm_x_hat',        kind: 'extra', price: 5000,  name: 'Festive Hat',       emoji: 'ico:xm_hat',     blurb: 'A red-and-white hat that sits on your avatar.', nameAr: 'قبعة احتفالية', blurbAr: 'قبعة حمراء وبيضاء تجلس على صورتك.' },
          { id: 'xm_x_gift',       kind: 'extra', price: 4000,  name: 'Gift Box',          emoji: 'ico:xm_gift',    blurb: 'A wrapped present next to your avatar.', nameAr: 'صندوق هدية', blurbAr: 'هدية مغلّفة بجانب صورتك.' },
          { id: 'xm_x_snow',       kind: 'extra', price: 3000,  name: 'Snowflake',         emoji: 'ico:xm_snow',    blurb: 'A sparkling snowflake next to your avatar.', nameAr: 'ندفة ثلج', blurbAr: 'ندفة ثلج لامعة بجانب صورتك.' },
          { id: 'xm_x_pudding',    kind: 'extra', price: 4000,  name: 'Christmas Pudding', emoji: 'ico:xm_pudding', blurb: 'A plum pudding with holly, next to your avatar.', nameAr: 'بودينغ الكريسماس', blurbAr: 'بودينغ بالبرقوق وورق البهشية بجانب صورتك.' },
        ],
      },
    },
  },

  // ── Seasonal events ───────────────────────────────────────────────────────
  // One active event at a time. Add another object (or change `current`) for
  // Christmas later. Dates are absolute (note the +03:00 = Riyadh).
  events: {
    // Halloween 2026 is over and its rewards were paid, so nothing is active. The block below is kept as a
    // TEMPLATE: copy it for Christmas, then set `current` to the new id (the /event command comes back by itself).
    // Christmas 2026 is set up below. Its startAt is 'manual' (staff start it with /eventstart; the Winter Market
    // the same). Before the start /event shows a countdown; Cookies count only between start and end.
    current: 'christmas-2026',
    list: {
      'halloween-2026': {
        id: 'halloween-2026',
        name: 'Halloween Haunting',
        emoji: '🎃',
        // Starts Thu 29 Oct 2026 00:00 Riyadh and runs 7 days (ends Thu 5 Nov
        // 00:00), so Halloween night is inside it. Change this line to move it.
        startAt: '2026-10-29T00:00:00+03:00',
        durationDays: 7,   // 29 Oct 00:00 → 5 Nov 00:00 Riyadh
        // Optional: channel where a live progress message is kept updated.
        progressChannelId: null,
        // Optional: channel where the final results are announced.
        announceChannelId: null,
        // Shout-out for the first member to hit 100/100 Candy (max score).
        // Posted once per event, in firstTo100ChannelId, pinging that member
        // plus firstTo100MentionUserId. Leave firstTo100ChannelId null to skip.
        firstTo100ChannelId: '1371848739156922399',
        firstTo100MentionUserId: '1498610562819690616',
        // Candy 🍬 (the event's points): 30 from voice + 30 from typing + 40 from
        // party games = 100 max per member.
        points: {
          voiceMax: 30,
          textMax: 30,
          gamesMax: 40,
          voiceMinutesPerPoint: 8,    // 30 Candy = 4 h of eligible voice
          textCharsPerPoint: 120,     // 30 Candy = 3,600 eligible characters
          pointsPerGame: 5,           // each finished party game = 5 Candy (8 games = 40)
          gamesPerDayMax: 3,          // at most 3 games a day count (stops farming)
          qualifyAt: 40,
        },
        // Community targets are TOTAL points across all members. They assume
        // ~250 members take part in a normal week (your server: 150–700): rerun
        // `node dev/simulate.js --members N` with your real number and copy the
        // suggested targets. Rewards are
        // cumulative: reaching Gold gives the Bronze + Silver + Gold rewards.
        tiers: [
          { key: 'bronze', label: 'Bronze', emoji: '🥉', target: 3000,
            coins: 9500,  textPotions: 1, voicePotions: 1,
            title: { id: 'event_halloween2026_bronze', name: 'Pumpkin Warden',    emoji: '🎃' } },
          { key: 'silver', label: 'Silver', emoji: '🥈', target: 5000,
            coins: 15000,  textPotions: 1, voicePotions: 1,
            title: { id: 'event_halloween2026_silver', name: 'Crypt Keeper',      emoji: '🕸️' } },
          { key: 'gold',   label: 'Gold',   emoji: '🥇', target: 7500,
            coins: 30000, textPotions: 2, voicePotions: 2,
            title: { id: 'event_halloween2026_gold',   name: 'Phantom Sovereign', emoji: '👻' } },
        ],
      },
      'christmas-2026': {
        id: 'christmas-2026',
        name: 'Christmas Event',
        nameAr: 'فعالية الكريسماس',
        emoji: '🎄',
        color: 0xC0392B,                           // embed colour (Halloween used orange)
        // The event's points. Halloween's were Candy 🍬.
        unit: { name: 'Cookies', nameAr: 'كوكيز', emoji: '🍪' },
        // Postponed: it waits until staff run /eventstart, then runs 8 days from that moment.
        // (A date like '2026-12-15T00:00:00+03:00' here starts it on a schedule instead.)
        startAt: 'manual',                         // postponed: staff start it with /eventstart (it then runs durationDays)
        durationDays: 8,
        progressChannelId: null,
        announceChannelId: null,
        // The first member to reach the maximum (100 Cookies) gets a shout-out here AND the one-of-a-kind title below.
        firstTo100ChannelId: '1371848739156922399',
        firstTo100MentionUserId: '1498610562819690616',
        firstTo100Title: { id: 'event_christmas2026_star', name: 'Star of Winter', emoji: 'ico:xm_t4' },
        // Same scoring as Halloween: 30 voice + 30 typing + 40 party games = 100 max per member.
        points: {
          voiceMax: 30,
          textMax: 30,
          gamesMax: 40,
          voiceMinutesPerPoint: 8,    // 30 Cookies = 4 h of eligible voice
          textCharsPerPoint: 120,     // 30 Cookies = 3,600 eligible characters
          pointsPerGame: 5,           // each finished party game = 5 Cookies (8 games = 40)
          gamesPerDayMax: 3,
          qualifyAt: 40,
        },
        // Cumulative, like Halloween: reaching Gold pays Bronze + Silver + Gold to everyone with 40+ Cookies.
        // Server-wide targets (sum of every member's Cookies). Sized for ~1,000–4,000 daily active members:
        // about 1,500 taking part at ~35 Cookies on average ≈ 50,000. Bronze = 30%, Silver = 50%, Gold = 100%.
        tiers: [
          { key: 'bronze', label: 'Bronze', emoji: '🥉', target: 15000,
            coins: 9500,  textPotions: 1, voicePotions: 1,
            title: { id: 'event_christmas2026_bronze', name: 'Gingerbread Pal', emoji: 'ico:xm_t1' } },
          { key: 'silver', label: 'Silver', emoji: '🥈', target: 25000,
            coins: 15000, textPotions: 1, voicePotions: 1,
            title: { id: 'event_christmas2026_silver', name: 'Snow Buddy',      emoji: 'ico:xm_t2' } },
          { key: 'gold',   label: 'Gold',   emoji: '🥇', target: 50000,
            coins: 30000, textPotions: 2, voicePotions: 2,
            title: { id: 'event_christmas2026_gold',   name: 'Wreath Keeper',   emoji: 'ico:xm_t3' } },
        ],
      },
    },
  },
};

// Throws a clear error if the numbers are inconsistent, so a typo can't
// silently produce an invalid economy (like the 101% drop table).
function validate(s = settings) {
  const problems = [];
  const sum = s.drops.table.reduce((a, r) => a + r.weight, 0);
  if (sum !== 100) problems.push(`drops.table weights add up to ${sum}, must be exactly 100`);
  if (s.voice.coinsPerHourMax > 350) problems.push('voice.coinsPerHourMax is above the 350 coins/hour ceiling');
  if (s.voice.coinsPerHourMin > s.voice.coinsPerHourMax) problems.push('voice rate min is above max');
  if (!(s.text.coinsPerChar > 0)) problems.push('text.coinsPerChar must be positive');
  for (const track of ['text', 'voice']) {
    const t = s.milestones[track].tiers;
    if (t.length !== 10) problems.push(`${track} milestones must have exactly 10 tiers`);
    for (let i = 1; i < t.length; i++) {
      if (t[i].threshold <= t[i - 1].threshold) problems.push(`${track} milestone thresholds must increase (tier ${i + 1})`);
    }
  }
  const nr = s.nightRoles;
  if (nr) {
    const okH = (h) => Number.isInteger(h) && h >= 0 && h <= 24;
    if (!okH(nr.startHour) || !okH(nr.endHour) || nr.startHour === nr.endHour) problems.push('nightRoles window hours are invalid');
    if (!(nr.top >= 1)) problems.push('nightRoles.top must be at least 1');
    for (const k of ['voice', 'text']) if (!nr[k] || !nr[k].roleId) problems.push(`nightRoles.${k}.roleId is missing`);
  }
  const dsum = s.potions.durations.reduce((a, d) => a + d[1], 0);
  if (!(dsum > 0)) problems.push('potion duration weights must be positive');
  const ev = s.events.list[s.events.current];
  if (ev) {
    const tg = ev.tiers.map(t => t.target);
    if (!tg.length || tg.some((x, i) => i && !(x > tg[i - 1]))) problems.push('event tier targets must increase');
    if (ev.startAt !== 'manual' && !Number.isFinite(Date.parse(ev.startAt))) problems.push("event startAt is not a valid date (or 'manual')");
    for (const t of ev.tiers) if (!s.eventTitles[t.title.id]) problems.push(`title ${t.title.id} is missing from eventTitles`);
    if (ev.firstTo100Title && !s.eventTitles[ev.firstTo100Title.id]) problems.push(`title ${ev.firstTo100Title.id} is missing from eventTitles`);
  }
  if (problems.length) throw new Error('Invalid economy settings:\n - ' + problems.join('\n - '));
  return true;
}

settings.validate = validate;
module.exports = settings;
