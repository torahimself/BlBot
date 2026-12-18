// A message edited to add "بلا حدود" in a watched channel is removed too (utils/phraseFilter.js).
// Only messages the bot still has in memory come here (recent ones), which covers quick edits.
module.exports = {
  name: 'messageUpdate',
  async execute(oldMessage, newMessage) {
    if (!newMessage || newMessage.partial || !newMessage.guild) return;
    if (oldMessage && oldMessage.content === newMessage.content) return; // embed loaded, not a text edit
    try { await require('../utils/phraseFilter.js').onMessage(newMessage); } catch (err) { console.error('[PhraseFilter] edit check failed:', err); }
  },
};
