const fs = require('fs');
const path = require('path');
const config = require('../config.js');

// The daily chat's current ID, so a renamed chat is still found (data/daily_rotation.json).
const STATE_FILE = process.env.BL_DAILY_ROTATION_FILE || path.join(__dirname, '../data/daily_rotation.json');
function savedChannelId() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).channelId || null; } catch (_) { return null; }
}
function saveChannelId(id) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify({ channelId: id, updatedAt: new Date().toISOString() }, null, 2));
}
/** The daily chat as it is now: by saved ID, then the ID in config, then by name. */
function getCurrentChannel(guild) {
  for (const id of [savedChannelId(), config.rotation.currentChannelId]) {
    const ch = id && guild.channels.cache.get(id);
    if (ch) return ch;
  }
  return guild.channels.cache.find((ch) => ch.name === config.rotation.targetChannelName) || null;
}

let rotationInterval;
let rotationCount = 0;
let nextRotationTime = null;
let lastRotationTime = null;

// Calculate 6 AM Riyadh time (3 AM UTC)
function calculateNextRotationTime() {
  const now = new Date();
  const next = new Date();
  next.setUTCHours(3, 0, 0, 0);
  if (now.getTime() > next.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

function scheduleNextRotation() {
  nextRotationTime = calculateNextRotationTime();
  
  const now = new Date();
  const timeUntilRotation = nextRotationTime.getTime() - now.getTime();
  const hoursUntil = Math.round(timeUntilRotation / (1000 * 60 * 60));
  
  console.log(`⏰ Next rotation in ${hoursUntil}h at: ${nextRotationTime.toUTCString()} (6 AM Riyadh)`);
}

function startRotationCycle(client) {
  const now = new Date();
  nextRotationTime = calculateNextRotationTime();
  const timeUntilRotation = nextRotationTime.getTime() - now.getTime();

  console.log(`⏰ First rotation in: ${Math.round(timeUntilRotation / (1000 * 60 * 60))} hours`);

  // Clear any existing interval
  if (rotationInterval) {
    clearInterval(rotationInterval);
  }

  setTimeout(() => {
    rotateChannel(client);
    // Set daily interval
    rotationInterval = setInterval(() => rotateChannel(client), config.rotation.rotationInterval);
  }, timeUntilRotation);
}

async function rotateChannel(client) {
  try {
    rotationCount++;
    console.log(`🔄 Starting daily channel rotation #${rotationCount}...`);

    const guild = client.guilds.cache.get(config.rotation.serverId);
    if (!guild) {
      console.log("❌ Server not found");
      return;
    }

    const templateChannel = guild.channels.cache.get(config.rotation.templateChannelId);
    if (!templateChannel) {
      console.log("❌ Template channel not found");
      return;
    }

    const category = guild.channels.cache.get(config.rotation.categoryId);
    if (!category) {
      console.log("❌ Category not found");
      return;
    }

    const oldChannel = getCurrentChannel(guild);
    // Keep the chat's current name (it may have been renamed in Discord).
    const channelName = oldChannel ? oldChannel.name : config.rotation.targetChannelName;

    // Get the actual channel objects and find the highest position
    let highestPosition = 0;
    let targetPosition = 0;

    console.log("📊 Calculating channel positions...");

    // Get all channels in the category
    const categoryChannels = guild.channels.cache.filter(
      (ch) => ch.parentId === config.rotation.categoryId
    );

    // Find the highest position among the specified channels
    for (const channelId of config.rotation.positionChannels) {
      const channel = categoryChannels.get(channelId);
      if (channel) {
        console.log(`📍 Channel ${channel.name}: Position ${channel.position}`);
        if (channel.position > highestPosition) {
          highestPosition = channel.position;
        }
      } else {
        console.log(`❌ Position channel not found: ${channelId}`);
      }
    }

    // Set position to be right after the highest of the specified channels
    targetPosition = highestPosition + 1;

    console.log(`🎯 Target position: ${targetPosition} (after position ${highestPosition})`);
    console.log(`📋 Creating new channel: ${channelName}`);

    // Create channel with the custom topic
    const newChannel = await guild.channels.create({
      name: channelName,
      type: templateChannel.type,
      parent: config.rotation.categoryId,
      topic: (oldChannel && oldChannel.topic) || "شات مخصص للرول بلاي - يرجى مراجعة القوانين",
      nsfw: templateChannel.nsfw,
      permissionOverwrites: templateChannel.permissionOverwrites.cache,
      rateLimitPerUser: templateChannel.rateLimitPerUser,
    });

    console.log(`✅ New channel created: ${newChannel.id} at initial position ${newChannel.position}`);
    saveChannelId(newChannel.id);

    // Set the position explicitly after creation
    console.log(`📐 Setting channel position to: ${targetPosition}`);
    await newChannel.setPosition(targetPosition);
    console.log(`✅ Channel position updated to: ${newChannel.position}`);

    if (oldChannel) {
      // Save its media posts for the monthly top posters (utils/mediaRooms.js) before it's gone.
      let saveCounts = () => {};
      try {
        saveCounts = await require('./mediaRooms.js').countBeforeDailyDelete(oldChannel);
      } catch (e) {
        console.error('⚠️ Could not count media before the daily rotation:', e.message);
      }
      await oldChannel.delete();
      saveCounts();
      console.log(`🗑️ Old channel deleted: ${oldChannel.id}`);
    }

    await newChannel.send(
      `🔄 **Channel Auto-Rotated**\n• Rotation #${rotationCount}\n• Created: <t:${Math.floor(Date.now() / 1000)}:F>\n• Next rotation: <t:${Math.floor((Date.now() + config.rotation.rotationInterval) / 1000)}:F>\n• Position: Below specified channels`
    );

    // Update rotation times
    lastRotationTime = new Date();
    scheduleNextRotation();
    
    console.log(`🎯 Daily rotation #${rotationCount} completed successfully! Final channel position: ${newChannel.position}`);
  } catch (error) {
    console.error("❌ Error during rotation:", error);
  }
}

// Public API for status endpoint and commands
function getNextRotationTime() {
  if (!nextRotationTime) {
    nextRotationTime = calculateNextRotationTime();
  }
  return nextRotationTime;
}

function getLastRotationTime() {
  return lastRotationTime;
}

function getRotationCount() {
  return rotationCount;
}

function setLastRotationTime(time) {
  lastRotationTime = time;
}

module.exports = {
  getCurrentChannel,
  scheduleNextRotation,
  startRotationCycle,
  rotateChannel,
  getNextRotationTime,
  getLastRotationTime,
  getRotationCount,
  setLastRotationTime
};
