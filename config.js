module.exports = {
  botToken: process.env.BOT_TOKEN,

  // Language members see before they pick one with /settings: 'ar' (العربية) or 'en' (English).
  defaultLanguage: 'ar',

  // Rotation system config (unchanged)
  rotation: {
    serverId: "1357219315820269578",
    templateChannelId: "1357388121704239134",
    categoryId: "1357382666378280970",
    targetChannelName: "👠．شات・الفساد",
    positionChannels: [
      "1418663574493991144",
      "1357384022388379891"
    ],
    rotationInterval: 24 * 60 * 60 * 1000,
  },

  // Attachment counter system config
  attachmentCounter: {
    // Categories to scan (all text channels in these categories will be scanned)
    categoriesToScan: [
      "1357360836229730537",  // category 1
      "1357342267081359380",  // category 2
    ],
    // Individual channels/forums scanned directly, in addition to the
    // categories above (e.g. forums that live outside the scanned categories)
    additionalChannels: [
      "1501688044892196965",
    ],
    // Channels to exclude from scanning (even if they're in the above categories)
    excludedChannels: [
      "1390114909634957312",
      "1364197015378198528",
      "1409520434466263100",
      "1437817609587523674",
      "1380147485053423626"
    ],
    // Roles to track (only count attachments from these roles)
    trackedRoles: [
      "1357406949989155079",
      "1429900051223806122",
      "1429899952699474112",
      "1429900133268721796",
      "1357421725481959565",
      "1407774752319344763",
      "1357281801940369418"
    ],
    // Report channel
    reportChannel: "1435870655508774972",
    // Monthly auto-report: 1:00 AM Riyadh time on the 1st of every month
    monthlySchedule: "0 1 1 * *",
    timezone: "Asia/Riyadh",
  },

  // Statp system config — targeted monthly per-member report
  statp: {
    // Individual channels/forums scanned directly (in addition to any
    // category-based channels below).
    channels: [
      "1364390818970079272",
      "1364717468781908159",
      "1364663053039435786",
      "1428049269360955463",
      "1428050046590390313",
      "1357350344681717940",
      "1428052930837090334",
      "1357494760012779670",
      "1357525159279333557",
    ],
    // Categories to scan (all text + forum channels inside each will be scanned)
    categories: [
      "1358456147191005336",  // Boosters category (working)
      "1364189917412069457",  // Premium category (forums: ᴘ・ᴀʀᴀʙ, ᴍᴀɴɢᴀ, ʜᴇɴᴛᴀɪ, etc.)
    ],
    // Channels to exclude even if they're inside a scanned category or in
    // the explicit channels list above.
    excludedChannels: [
      "1390114909634957312",
      "1409520434466263100",
      "1364197015378198528",
      "1437817609587523674",
      "1520073343137616083",
    ],
    // Only scan members who have this role
    trackedRole: "1407774752319344763",
    // Where to send the monthly statp report
    reportChannel: "1437817609587523674",
    // Monthly auto-report: 1:00 AM Riyadh time on the 1st of every month
    monthlySchedule: "0 1 1 * *",
    timezone: "Asia/Riyadh",
  },

  // Jail system config
  jail: {
    logChannelId: "1357298793296433242",
    jailRoleId: "1357289247664640043",
    // Applied by /jailp instead of jailRoleId — everything else about
    // /jailp works identically to /jail (same auto-scanner, same /unjail).
    jailpRoleId: "1521866412396646451",
    // Roles (besides Administrator) allowed to use /jail, /jailp, and /unjail
    staffRoleIds: [
      "1408975467540779088",
    ],
    // How often to run the background check: auto-unjail expired sentences,
    // and re-enforce jail state for anyone whose roles drifted while still
    // in the server (e.g. a role was manually restored outside /unjail).
    checkIntervalMs: 2 * 60 * 1000, // 2 minutes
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
};
