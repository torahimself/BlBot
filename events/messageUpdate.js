// A message edited to add "بلا حدود" in a watched channel is removed too (utils/phraseFilter.js).
// The AI moderator (utils/aiMod) checks edits and link previews that finished loading.
// Only messages the bot still has in memory come here (recent ones), which covers quick edits.
module.exports = {
  name: 'messageUpdate',
  async execute(oldMessage, newMessage) {
    if (!newMessage || newMessage.partial || !newMessage.guild) return;
    try { require('../utils/aiMod').onEdit(oldMessage, newMessage); } catch (err) { console.error('[AiMod] edit check failed:', err); }
    if (oldMessage && oldMessage.content === newMessage.content) return; // embed loaded, not a text edit
    try { await require('../utils/phraseFilter.js').onMessage(newMessage); } catch (err) { console.error('[PhraseFilter] edit check failed:', err); }
  },
};
