module.exports = {
  botToken: process.env.BOT_TOKEN,

  // Language members see before they pick one with /settings: 'ar' (العربية) or 'en' (English).
  defaultLanguage: 'ar',

  // Gets the private records by DM: /givecoins and /removecoins, and the end of an event or seasonal shop.
  ownerUserId: '1498610562819690616',

  // Every Sunday (Riyadh) a summary of the week's warnings and jails is posted here (utils/weeklySummary.js).
  weeklySummary: {
    enabled: true,
    channelId: '1449813798146932874',
  },

  // Daily rotation (utils/rotationSystem.js): every day at 6 AM Riyadh the chat
  // is duplicated as it is (name, category, place, topic, permissions, slowmode)
  // and the old one is deleted.
  rotation: {
    serverId: "1357219315820269578",
    // The chat's ID today. The bot follows each new copy by its ID (saved in
    // data/daily_rotation.json) and keeps whatever name the chat has, so you can
    // rename it in Discord. If you ever make the chat again by hand, run
    // /rotation-status set_channel:#chat (or put its new ID here).
    // The name below is only used if the chat can't be found by ID.
    currentChannelId: "1584483195301265498",
    targetChannelName: "🔞naughty・chat",
    rotationInterval: 24 * 60 * 60 * 1000,
  },

  // Media rooms (utils/mediaRooms.js): these forums are wiped every few days,
  // like the daily chat above. Before a room (or the daily chat) is wiped, each
  // member's media posts in it (attachment, video, GIF or link) are added to the
  // month's totals. At 1 AM Riyadh on the 1st, the month's top posters across
  // all rooms are sent by DM to reportUserId, then the totals start again at zero.
  mediaRooms: {
    enabled: true,
    serverId: "1357219315820269578",
    // everyDays: 0 = not wiped and not counted (the bot still follows the
    // forum's ID, so the بلا حدود filter keeps watching it). Put 2 or 3 back to
    // wipe it again. For now only the daily roleplay chat is rotated and counted.
    rooms: [
      { id: "1583521087197810828", everyDays: 0 },
      { id: "1583521285374345288", everyDays: 0 },
      { id: "1583521063550197870", everyDays: 0 },
      { id: "1583521266101395638", everyDays: 0 },
    ],
    // Also count media in the daily Shat al-Fasad chat before each daily rotation.
    countDailyRotation: true,
    // Rotation time, Riyadh hour (same as the daily rotation).
    hourRiyadh: 6,
    // Who gets the monthly DM (temporary, change it here).
    reportUserId: "1498610562819690616",
    topCount: 5,
  },

  // Jail system config
  jail: {
    logChannelId: "1357298793296433242",
    jailRoleId: "1357289247664640043",
    // Applied by /jail with identification: True. Everything else works the
    // same (same auto-scanner, same /unjail).
    jailpRoleId: "1521866412396646451",
    // Roles (besides Administrator) allowed to use /jail and /unjail
    staffRoleIds: [
      "1408975467540779088",
    ],
    // How often to run the background check: auto-unjail expired sentences,
    // and re-enforce jail state for anyone whose roles drifted while still
    // in the server (e.g. a role was manually restored outside /unjail).
    checkIntervalMs: 2 * 60 * 1000, // 2 minutes
  },

  // Auto-delete + auto-warn for "بلا حدود" (utils/phraseFilter.js).
  // A message with the phrase in one of these channels is deleted and its author
  // gets an automatic warning (same /warn system: DM, log, punishment ladder),
  // unless the message also has the word "ممنوع" in it.
  // The daily chat and the media-room forums get new IDs when they rotate: the
  // filter follows their current IDs by itself (from the rotation's saved state).
  phraseFilter: {
    enabled: true,
    // Fixed channels (not rotated).
    channelIds: [
      "1562287693533290586",
    ],
    // Also watch the daily rotated chat (config.rotation) wherever it is now.
    dailyRotationChat: true,
    // Also watch every forum in config.mediaRooms.rooms (and all posts inside them).
    mediaRooms: true,
    // Text written with the phrase is allowed when it also has one of these words.
    allowIfContains: ["ممنوع"],
    warnReason: "ممنوع طلب بلا حدود يخالف السيرفر",
    // The message is always deleted, but a member is warned at most once in this
    // window, so posting it 5 times in a row is not 5 warnings (and an instant jail).
    warnCooldownMs: 60 * 1000,
  },

  // Warning system config
  warn: {
    // /warn, /userhistory, /jailhistory only work in this channel
    commandChannelId: "1357315018408071178",
    logChannelId: "1540785088227188907",
    // Roles (besides Administrator) allowed to use /warn, /userhistory,
    // /warnedit, /warnremove, /jailhistory
    staffRoleIds: [
      "1408975467540779088",
    ],
    // Each warning individually expires this long after being issued.
    expirationMs: 60 * 24 * 60 * 60 * 1000, // ~2 months (60 days)
    // How often to scan for newly-expired warnings and log them.
    checkIntervalMs: 30 * 60 * 1000, // 30 minutes
    // Punishment ladder — keyed by active warning count AT the moment the
    // new warning is issued. Counts not listed here (1st, 3rd, 5th, 7th,
    // 9th) get no automatic punishment.
    punishments: {
      // NOTE: switched from 'timeout' to 'jail' per request — the timeout
      // code path is still fully intact in warnManager.js (unused for now),
      // so flipping any of these back to { type: 'timeout', ms: ... } works
      // immediately if needed later.
      2: { type: 'jail', ms: 2 * 60 * 60 * 1000 },
      4: { type: 'jail', ms: 4 * 60 * 60 * 1000 },
      6: { type: 'jail', ms: 6 * 60 * 60 * 1000 },
      8: { type: 'jail', ms: 24 * 60 * 60 * 1000, resetXp: true },
      10: { type: 'ban', reason: '10th Warn Reached' },
    },
    // Bot that owns a separate XP/level system — the 8th-warning punishment
    // is supposed to also reset the user's level there via /remove-xp, but
    // Discord provides no API for one bot to invoke another bot's slash
    // command. This is left here for reference; the code logs a manual-
    // action reminder instead of attempting it.
    xpBotId: "1247628715618336808",
  },

  // Anti-nuke guard — watches ONLY the users listed in watchedUserIds.
  // Everyone else (other members of the Lord role included) is never affected.
  // Actions are read from the server's audit log as they happen; the bot reacts
  // right after (it cannot block an action in advance). See utils/antinuke/.
  antiNuke: {
    enabled: true,
    watchedUserIds: [
      "1028722215967002706",
    ],
    // Removed from the watched user as soon as any rule fires ("Lord").
    watchedRoleId: "1402931973550248038",
    // Every guard action, allowed or not, is logged here.
    logChannelId: "1529394281662648360",
    // The bot's own role. Deleting or editing it is reverted and punished at once.
    botRoleId: "1357706426952454277",
    // When a rule fires, also take away any other role of theirs that grants one
    // of these permissions (otherwise a second admin role would keep them armed).
    alsoRemoveRolesWithPermissions: ["Administrator"],
    // true = also jail them with the existing jail system (all roles saved and
    // swapped for the jail role, restorable with /unjail). Off by default: the
    // request was to remove the role.
    jailOnTrigger: false,
    // Staff roles, found by name (case, fancy fonts and emojis are ignored, a
    // name only has to contain one of these). Giving or removing them is a
    // violation, and members who hold them are protected from ban/kick/timeout.
    staffRoleNames: [
      "store manager", "overseer", "admin", "moderator", "store clerk",
      "girls helper", "girls manager", "لجنة توثيق", "helper", "reporter",
    ],
    // Extra staff roles by ID (optional, adds to the names above).
    staffRoleIds: [],
    // Permissions that count as "dangerous" when given to a role.
    dangerousPermissions: [
      "Administrator", "ManageGuild", "ManageRoles", "ManageChannels", "ManageWebhooks",
      "BanMembers", "KickMembers", "ModerateMembers",
    ],
    // Counted rules: the rule fires on the first action ABOVE max inside windowMs.
    limits: {
      roleDelete: { max: 2, windowMs: 3 * 60 * 1000 },  // 3rd role delete in 3 min fires
      create:     { max: 5, windowMs: 2 * 60 * 1000 },  // 6th channel/role creation in 2 min fires
      everyone:   { max: 3, windowMs: 5 * 60 * 1000 },  // 4th @everyone/@here in 5 min fires
      ban:        { max: 2, windowMs: 5 * 60 * 1000 },
      kick:       { max: 2, windowMs: 5 * 60 * 1000 },
      timeout:    { max: 5, windowMs: 5 * 60 * 1000 },
    },
    // Any edit of an existing role (name, color, permissions, icon…) is always
    // reverted. true = it also fires the rule; false = revert and log only.
    punishRoleEdits: true,
  },

  // AI moderator (utils/aiMod/). /aimod status shows if it works, /aimod rooms makes a list of every room.
  // It never warns or punishes anyone: it deletes, or tells staff.
  aiMod: {
    enabled: true,
    serverId: "1357219315820269578",
    // Alerts go here and mention this role, or only these members while testing. Empty mentionUserIds to mention the role.
    staffChannelId: "1357219316302610580",
    staffRoleId: "1408975467540779088",
    mentionUserIds: ["1498610562819690616"],
    // Their text is not checked (administrators' neither). Pictures and videos are checked for everyone.
    exemptRoleIds: ["1408975467540779088"],
    // While testing: these members are treated like normal members, even as administrators (the server owner).
    // Empty the list when testing is over.
    testUserIds: ["1498610562819690616"],
    // Rooms where text is not checked (the staff channel above never is).
    ignoreChannelIds: ["1357315018408071178"],
    // Nor in any room of these categories (part of the name is enough): tickets, staff and logs stay private.
    ignoreCategoryNames: ["ᴛɪᴄᴋᴇᴛ", "Admins", "Office", "Logs"],
    // When someone's DMs are closed they get a button only they can open. It disappears after this long.
    buttonMinutes: 5,

    // Underage content in pictures, GIFs, stickers, videos and link previews. Checked on the bot's own machine.
    media: {
      enabled: true,
      deleteAutomatically: false,    // false = only tell staff (trial). true = delete at once
      videoFrames: 8,                // pictures looked at in each GIF or video
      minFreeMb: 500,                // with less free memory, files wait until there is enough
      // How sure it must be before staff hear about it, 0 to 1. Lower = catches more, but more mistakes.
      sure: 0.9,
    },

    // Free text AI. Keys go in .env. The next model is used when one has no free requests left today.
    // perDay is a little under each free limit (Groq, December 2026: 100 requests a day per model).
    text: {
      waitMs: 6000,                  // source room and flagged words wait this long, the rest 10 times longer; more when the free requests go too fast
      groupSize: 20,                 // messages in one request
      providers: [
        { name: "Groq", keyEnv: "GROQ_API_KEY", url: "https://api.groq.com/openai/v1/chat/completions", models: [
          { id: "openai/gpt-oss-120b", perDay: 95, extra: { reasoning_effort: "low" } },
          { id: "qwen/qwen3.8-27b", perDay: 95, extra: { reasoning_effort: "none", reasoning_format: "hidden" } },
          { id: "openai/gpt-oss-20b", perDay: 95, extra: { reasoning_effort: "low" } },
        ] },
      ],
    },
    contextMessages: 4,              // earlier messages shown to the AI with each one

    // Words sent to staff as evidence. Disguised spellings (ط.ف.ل, طفففل, ط ف ل) are found by themselves.
    words: {
      enabled: true,
      list: ["طفل", "اطفال", "طفله", "ورع", "ورعان", "بزر", "بزران", "بزارين", "لولي", "شوتا", "loli", "shota", "wr3an", "bzran", "tfl"],
      reportHarmless: true,          // also send the ones that look harmless to the AI
      mentionHarmless: true,         // and mention staff for those too (test phase)
    },

    // Names of custom emojis (:boobs:) and stickers. b00bs, BigBoobs and boooobs are found by themselves. No AI needed.
    // whole: the word must stand alone (so "cum" is not found in "document"). part: found inside longer names too.
    names: {
      enabled: true,
      repeatHours: 3,                // the same member with the same emoji is reported once in this time
      // Told to staff only in the clean rooms (cleanPictures below).
      nsfw: {
        whole: ["tits", "dick", "dicks", "cock", "cocks", "cum", "cumming", "sex", "anal", "nude", "nudes", "milf", "clit", "bj", "kos", "zeb", "سكس", "كس", "زب", "طيز", "نودز", "نيك"],
        part: ["boob", "titties", "titty", "pussy", "penis", "vagina", "hentai", "blowjob", "handjob", "dildo", "nipple", "cumshot", "creampie", "ahegao", "orgasm", "masturbat", "porn", "nsfw", "deepthroat", "paizuri", "bigdick", "bigass", "nakadashi"],
      },
      // Told to staff in every room.
      underage: {
        whole: ["loli", "lolis", "shota", "shotas", "لولي", "شوتا"],
        part: ["lolicon", "shotacon", "toddlercon", "jailbait"],
      },
      // Unclear names (:lollipop:, :b00:): the emoji's picture is checked like any other picture, and only a bad one is reported.
      unclear: ["loli", "lolli", "shota", "boo", "tit", "cum", "cock", "dick", "anal", "sex", "ass", "nud", "naked", "milf", "pus", "peni", "vag", "hent", "nip", "breast", "oppai", "lewd", "horny", "ecchi", "booty", "butt", "suck", "lick", "moan", "xxx", "18", "bdsm", "kos", "teez", "zeb"],
    },

    // Anyone who asks for the +18 rooms and can't see them yet gets a private guide.
    newcomers: {
      enabled: true,
      days: 7,                       // joined in the last 7 days = "new": the AI also reads their less clear questions
      repeatDays: 7,                 // the guide is sent once in this time
      ageLockChannelId: "1357384022388379891",
    },

    // Rooms with one purpose.
    rooms: {
      // Source room: messages that don't belong are deleted.
      "1562287532820009021": { task: "source" },
      // The daily naughty chat (followed to its new ID every morning): staff are told, with a mention, when people keep
      // up a conversation that is neither role play nor adult. Nothing is deleted and nobody is warned.
      daily: {
        task: "chat",
        minMessages: 10,             // new messages before the AI reads along
        minPeople: 2,
        minMessagesEach: 3,          // someone with fewer only made a comment
        everyMinutes: 15,            // at most one look in this time (saves the free limit)
        repeatHours: 3,              // the same people are reported once in this time
      },
      // 🍁chat and 🍁profile: only pictures, stickers, GIFs and videos. Staff are told about NSFW ones; conversations are not read.
      "1494784455871565904": { cleanPictures: true },
      "1524029928285274112": { cleanPictures: true },
    },
  },
};
