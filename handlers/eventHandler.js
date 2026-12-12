const fs = require('fs');
const path = require('path');

function loadEvents(client) {
  const eventsPath = path.join(__dirname, '../events');
  if (!fs.existsSync(eventsPath)) return;

  const eventFiles = fs.readdirSync(eventsPath).filter(f => f.endsWith('.js'));
  for (const file of eventFiles) {
    const event = require(path.join(eventsPath, file));
    // A failing handler is logged with its event name and never takes the bot down.
    const run = (...args) => Promise.resolve().then(() => event.execute(...args)).catch(err => console.error(`[Event ${event.name}] failed:`, err));
    if (event.once) client.once(event.name, run);
    else client.on(event.name, run);
    console.log(`✅ Loaded event: ${event.name}`);
  }
}

module.exports = { loadEvents };
