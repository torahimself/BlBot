const { REST, Routes } = require('discord.js');
const config = require('../config.js');
const commandHandler = require('../handlers/commandHandler');
const rotationSystem = require('../utils/rotationSystem');
const { checkExpiredRoles } = require('../utils/economy/shopManager.js');
const economyEngine = require('../utils/economy/engine');
const { startTracker } = require('../utils/twitterTracker.js');
const { startPeriodicCheck: startJailCheck } = require('../utils/jail/jailManager.js');
const { startExpirationCheck: startWarnCheck } = require('../utils/warn/warnManager.js');

module.exports = {
  name: require('discord.js').Events.ClientReady || 'ready',   // 'clientReady' in discord.js 14.22+ (the old 'ready' name goes away in v15)
  once: true,
  async execute(client) {
    console.log(`✅ Bot logged in as ${client.user.tag}`);

    // Register slash commands globally
    try {
      const rest = new REST({ version: '10' }).setToken(config.botToken);
      const commands = commandHandler.getCommands();
      console.log(`📋 Commands to register:`, commands.map(cmd => cmd.name));

      if (commands.length) {
        const data = await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
        console.log(`✅ Successfully registered ${data.length} commands`);
      }
    } catch (error) {
      console.error('❌ Could not register commands:', error);
    }

    // Start rotation system
    try {
      rotationSystem.scheduleNextRotation();
      rotationSystem.startRotationCycle(client);
      console.log('🔄 Channel rotation system activated');
    } catch (error) {
      console.error('❌ Error starting rotation system:', error);
    }

    // Media rooms: forums wiped every 2-3 days, monthly top posters by DM (config.mediaRooms)
    try {
      require('../utils/mediaRooms').start(client);
    } catch (error) {
      console.error('❌ Error starting media rooms:', error);
    }

    // Start economy system – role expiration checker
    try {
      checkExpiredRoles(client, '1380869949463199856');
      setInterval(() => {
        checkExpiredRoles(client, '1380869949463199856');
      }, 6 * 60 * 60 * 1000);
      console.log('💰 Economy system activated – role expiration checker running');
      require('../utils/economy/backup.js').start();   // daily copy of economy.db in data/backups (keeps 7)
    } catch (error) {
      console.error('❌ Error starting economy expiration checker:', error);
    }

    // Start jail system periodic check (auto-unjail expired sentences,
    // re-enforce jail state for anyone whose roles drifted)
    try {
      startJailCheck(client);
    } catch (error) {
      console.error('❌ Error starting jail system periodic check:', error);
    }

    // Start warning system periodic check (logs individual warning expirations)
    try {
      startWarnCheck(client);
    } catch (error) {
      console.error('❌ Error starting warning system periodic check:', error);
    }

    // Economy engine: voice sampler (every minute), event clock, housekeeping.
    // (Replaces the old join/leave voice tracker.)
    try {
      economyEngine.start(client);
    } catch (error) {
      console.error('❌ Error starting economy engine:', error);
    }

    // Twitter / X post tracker — accounts are listed in utils/twitterTracker.js → channel 1437107048348123136
    try {
      startTracker(client);
    } catch (error) {
      console.error('❌ Error starting Twitter tracker:', error);
    }

    // Anti-nuke guard for the watched user (config.antiNuke)
    try {
      require('../utils/antinuke').start(client);
    } catch (error) {
      console.error('❌ Error starting anti-nuke guard:', error);
    }

    // AI moderator (config.aiMod)
    try {
      require('../utils/aiMod').start(client);
    } catch (error) {
      console.error('❌ Error starting the AI moderator:', error);
    }

    console.log('🤖 Bot is fully operational!');
  },
};
