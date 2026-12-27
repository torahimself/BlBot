'use strict';
// Keeps Discord's list of our slash commands equal to the code.
//   • At start-up the whole list is sent (global commands), and old copies that were once saved on a server are
//     deleted: Discord shows those as well, with their old options.
//   • Every 10 minutes the list is read back. When something else changed it, for example a second copy of the bot
//     with older files and the same token, that is logged and the right list is sent again.

const { REST, Routes } = require('discord.js');

const CHECK_MS = 10 * 60 * 1000;

/** Name and options of every command as one text, to compare two lists. */
const shape = (list) => {
  const one = (c) => `${c.name}(${(c.options || []).map((o) => `${o.type}:${one(o)}`).join(',')})`;
  return list.map(one).sort();
};
/** The names of the commands that differ between the two lists. */
function differences(wanted, actual) {
  const a = new Set(shape(wanted)), b = new Set(shape(actual));
  return [...new Set([...a].filter((x) => !b.has(x)).concat([...b].filter((x) => !a.has(x))).map((x) => x.split('(')[0]))];
}

async function removeServerCopies(rest, client) {
  for (const guildId of client.guilds.cache.keys()) {
    try {
      const old = await rest.get(Routes.applicationGuildCommands(client.user.id, guildId));
      if (!old.length) continue;
      await rest.put(Routes.applicationGuildCommands(client.user.id, guildId), { body: [] });
      console.log(`🧹 Removed ${old.length} old command copies saved on server ${guildId}: ${old.map((c) => `/${c.name}`).join(' ')}`);
    } catch (err) {
      console.error(`⚠️ Could not check the old commands on server ${guildId}:`, err.message);
    }
  }
}

async function register(client, commands, { token, rest = new REST({ version: '10' }).setToken(token) }) {
  const route = Routes.applicationCommands(client.user.id);
  const data = await rest.put(route, { body: commands });
  console.log(`✅ Successfully registered ${data.length} commands`);
  await removeServerCopies(rest, client);

  const check = async () => {
    try {
      const changed = differences(commands, await rest.get(route));
      if (!changed.length) return false;
      console.error(`⚠️ Something else changed the bot's commands (${changed.map((n) => `/${n}`).join(' ')}). A second copy of the bot is probably running with the same token. Sending the right list again.`);
      await rest.put(route, { body: commands });
      return true;
    } catch (err) {
      console.error('⚠️ Could not check the registered commands:', err.message);
      return false;
    }
  };
  setInterval(check, CHECK_MS).unref();
  return { check };
}

module.exports = { register, differences };
