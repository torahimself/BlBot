const { memberLeft } = require('../utils/economy/shopManager.js');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member) {
    try { await memberLeft(member.id); } catch (err) { console.error(`[Shop] could not free the role places of ${member.id}:`, err.message); }
  },
};
