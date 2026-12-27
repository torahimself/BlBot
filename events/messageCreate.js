const { handleLinkEmbed } = require('../utils/linkEmbedder.js');
const activity = require('../utils/economy/engine/activity.js');
const partyGames = require('../utils/games/index.js');
const blocklist = require('../utils/blocklist.js');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    // Anti-nuke: counts @everyone/@here pings by the watched user (does nothing for anyone else).
    try { await require('../utils/antinuke').onMessage(message); } catch (err) { console.error('[AntiNuke] message check failed:', err); }
    if (!message.author || message.author.bot) return;
    // Jail: a jailed member who rejoined and posted before the jail role was back gets re-jailed and their messages deleted.
    try { if (await require('../utils/jail/jailManager.js').onMessage(message)) return; } catch (err) { console.error('[Jail] message check failed:', err); }
    // "بلا حدود" filter: deleted + auto-warned in the watched chats/forums unless "ممنوع" is in it (utils/phraseFilter.js).
    try { if (await require('../utils/phraseFilter.js').onMessage(message)) return; } catch (err) { console.error('[PhraseFilter] message check failed:', err); }
    // AI moderator: media, flagged words, newcomers, the source room (utils/aiMod). Works in the background.
    try { require('../utils/aiMod').onMessage(message); } catch (err) { console.error('[AiMod] message check failed:', err); }
    if (typeof message.content !== 'string' || message.content.startsWith('/')) return;

    // Blocked members get nothing from the bot (see /blocked-users.js). Only a game command earns the one "no access" DM.
    if (blocklist.isBlocked(message.author.id)) {
      if (partyGames.parseTrigger(message.content) || partyGames.isStopCommand(message.content) || partyGames.isHelpCommand(message.content)) blocklist.notice(message.client, message.author.id);
      return;
    }

    if (message.guild) require('../utils/economy/engine/streaks.js').touch(message.author.id).catch(() => {});   // any message keeps the daily streak

    // ── Party games: triggers (.علم .مافيا .انسان …) and in-game answers ──
    // Each step is isolated: a game error must not stop link embeds or coins (and the other way round).
    try { await partyGames.handleMessage(message); } catch (err) { console.error('[Games] message handling failed:', err); }

    // ── Link embed (Twitter / TikTok / Instagram / YouTube Shorts) ──────────────────────────
    // If a supported link is found and the user has the embed role,
    // the original message is deleted and reposted with a proxy URL.
    // We return early so the deleted message doesn't earn coins.
    let embedded = false;
    try { embedded = await handleLinkEmbed(message); } catch (err) { console.error('[Embed] link embed failed:', err); }
    if (embedded) return;

    require('../utils/streakReply.js').onMessage(message);        // first message of the day → their streak (never throws)

    // ── Economy: eligible typing earns coins (filters, caps, boosts, drops,
    // milestones and event points are all handled inside the engine) ───────
    try { await activity.onMessage(message, message.client); } catch (err) { console.error('[Economy] message activity failed:', err); }
  },
};
