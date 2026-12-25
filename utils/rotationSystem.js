const fs = require('fs');
const path = require('path');
const { ChannelType } = require('discord.js');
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
/** Lower case, letters and digits only, so "🎭．Roleplay" matches "roleplay". */
const plain = (name) => String(name || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

/** The daily chat as it is now: by the saved ID (set by the bot or /rotation-status set_channel), then the ID in config, then by name. */
function getCurrentChannel(guild) {
  for (const id of [savedChannelId(), config.rotation.currentChannelId]) {
    const ch = id && guild.channels.cache.get(String(id));
    if (ch) return ch;
  }
  const want = plain(config.rotation.targetChannelName);
  const text = guild.channels.cache.filter((ch) => ch.type === ChannelType.GuildText);
  const exact = text.filter((ch) => ch.name === config.rotation.targetChannelName);
  if (exact.size === 1) return exact.first();
  const close = text.filter((ch) => want && plain(ch.name) === want);
  return close.size === 1 ? close.first() : null;
}

/** Like getCurrentChannel, but asks Discord directly when the chat isn't in the bot's cache. */
async function findCurrentChannel(guild) {
  const cached = getCurrentChannel(guild);
  if (cached) return cached;
  for (const id of [savedChannelId(), config.rotation.currentChannelId]) {
    if (!id) continue;
    const ch = await guild.channels.fetch(String(id)).catch((e) => { console.error(`⚠️ Daily rotation: channel ${id}: ${e.message}`); return null; });
    if (ch) return ch;
  }
  return null;
}

/** Points the rotation at a chat (used by /rotation-status set_channel). */
function setCurrentChannel(id) {
  saveChannelId(String(id));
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

    // The chat is duplicated as it is now (name, category, place, topic,
    // permissions, slowmode, NSFW), then the old one is deleted.
    const oldChannel = await findCurrentChannel(guild);
    if (!oldChannel) {
      console.error(`❌ Daily rotation skipped: the chat wasn't found (ID ${config.rotation.currentChannelId}, saved ID ${savedChannelId() || 'none'}, name "${config.rotation.targetChannelName}"). Run /rotation-status set_channel:#chat to point the bot at it.`);
      return;
    }
    const source = oldChannel;

    const parentId = oldChannel.parentId;
    // Order of the category before, so the copy goes back to the same place.
    const siblings = [...guild.channels.cache
      .filter((ch) => ch.parentId === parentId && ch.type !== ChannelType.GuildVoice && ch.type !== ChannelType.GuildStageVoice && ch.type !== ChannelType.GuildCategory)
      .values()]
      .sort((a, b) => a.rawPosition - b.rawPosition || (a.id < b.id ? -1 : 1));

    const channelName = oldChannel.name;
    console.log(`📋 Duplicating #${channelName}${oldChannel ? ` (${oldChannel.id})` : ''}`);
    const newChannel = await guild.channels.create({
      name: channelName,
      type: source.type,
      parent: parentId,
      topic: source.topic ?? undefined,
      nsfw: source.nsfw,
      permissionOverwrites: source.permissionOverwrites.cache.map((ow) => ({ id: ow.id, type: ow.type, allow: ow.allow.bitfield, deny: ow.deny.bitfield })),
      rateLimitPerUser: source.rateLimitPerUser ?? undefined,
      position: oldChannel ? oldChannel.rawPosition : undefined,
      reason: 'Daily rotation',
    });
    console.log(`✅ New channel created: ${newChannel.id}`);

    if (oldChannel) {
      // Save its media posts for the monthly top posters (utils/mediaRooms.js) before it's gone.
      let saveCounts = () => {};
      try {
        saveCounts = await require('./mediaRooms.js').countBeforeDailyDelete(oldChannel);
      } catch (e) {
        console.error('⚠️ Could not count media before the daily rotation:', e.message);
      }
      try {
        await oldChannel.delete('Daily rotation');
      } catch (e) {
        // Don't leave two chats: remove the copy and keep the old one.
        await newChannel.delete('Daily rotation: old channel could not be deleted').catch(() => {});
        throw e;
      }
      saveCounts();
      console.log(`🗑️ Old channel deleted: ${oldChannel.id}`);
    }
    saveChannelId(newChannel.id);

    // Put it back exactly where the old one was.
    if (oldChannel) {
      try {
        const base = siblings.length ? siblings[0].rawPosition : 0;
        const positions = siblings
          .map((ch, i) => ({ channel: ch.id === oldChannel.id ? newChannel.id : ch.id, position: base + i }))
          .filter((p) => guild.channels.cache.has(p.channel));
        if (positions.length) await guild.channels.setPositions(positions);
      } catch (e) {
        console.error('⚠️ Could not restore the channel order:', e.message);
      }
    }

    await newChannel.send(
      `🔄 **Channel Auto-Rotated**\n• Rotation #${rotationCount}\n• Created: <t:${Math.floor(Date.now() / 1000)}:F>\n• Next rotation: <t:${Math.floor((Date.now() + config.rotation.rotationInterval) / 1000)}:F>`
    ).catch((e) => console.error('⚠️ Could not post the rotation message:', e.message));

    // Update rotation times
    lastRotationTime = new Date();
    scheduleNextRotation();

    console.log(`🎯 Daily rotation #${rotationCount} completed successfully! #${channelName} ${oldChannel ? oldChannel.id : '(new)'} → ${newChannel.id}`);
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
  findCurrentChannel,
  setCurrentChannel,
  scheduleNextRotation,
  startRotationCycle,
  rotateChannel,
  getNextRotationTime,
  getLastRotationTime,
  getRotationCount,
  setLastRotationTime
};
