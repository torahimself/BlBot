const antiNuke = require('../utils/antinuke');

// Every moderation/admin action in the server arrives here as an audit-log entry.
// Needs the GuildModeration intent and the bot's "View Audit Log" permission.
module.exports = {
  name: 'guildAuditLogEntryCreate',
  async execute(entry, guild) {
    await antiNuke.onAuditEntry(entry, guild);
  },
};
