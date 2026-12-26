const db = require('./database.js');

const ROLE_PRICE = 100000;        // changed from 60000
const ADD_MEMBER_PRICE = 1000;

const ROLE_DURATION_MS = 30 * 24 * 60 * 60 * 1000;         // 30 days
const EXPIRATION_WARNING_MS = 24 * 60 * 60 * 1000;          // warn 24h before expiry

function getBalance(userId) {
  return new Promise((resolve, reject) => {
    db.get('SELECT balance FROM users WHERE userId = ?', [userId], (err, row) => {
      if (err) reject(err);
      else resolve(row ? row.balance : 0);
    });
  });
}

function updateBalance(userId, amount) {
  return new Promise((resolve, reject) => {
    db.run(
      `INSERT INTO users (userId, balance)
       VALUES (?, ?)
       ON CONFLICT(userId) DO UPDATE SET
       balance = balance + ?`,
      [userId, amount, amount],
      (err) => { if (err) reject(err); else resolve(); }
    );
  });
}

// Atomically takes `amount` coins from a user — but ONLY if they can afford
// it right now. Resolves true on success, false if the balance was too low.
// This is a single SQL statement, so two commands fired at the same instant
// can never both spend the same coins (the old "check balance, then deduct"
// pattern could, and left balances negative).
function spendCoins(userId, amount) {
  return new Promise((resolve, reject) => {
    if (!Number.isInteger(amount) || amount < 0) return resolve(false);
    if (amount === 0) return resolve(true);
    db.run(
      'UPDATE users SET balance = balance - ? WHERE userId = ? AND balance >= ?',
      [amount, userId, amount],
      function (err) { if (err) reject(err); else resolve(this.changes > 0); }
    );
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { if (err) reject(err); else resolve(this); });
  });
}

async function purchaseRole(interaction) {
  const userId = interaction.user.id;
  const balance = await getBalance(userId);
  if (balance < ROLE_PRICE) {
    return { success: false, message: `You need ${ROLE_PRICE} coins. You have ${balance}.` };
  }
  return { success: true, requiresModal: true };
}

async function createCustomRole(interaction, name, iconAttachment, colorHex, isAdmin = false) {
  const userId = interaction.user.id;
  const guild = interaction.guild;
  if (!guild) return { success: false, message: 'Guild not found' };

  if (!isAdmin) {
    const paid = await spendCoins(userId, ROLE_PRICE);
    if (!paid) {
      const balance = await getBalance(userId);
      return { success: false, message: `You need ${ROLE_PRICE} coins. You have ${balance}.` };
    }
  }

  let roleColor = 0x00ff00;
  if (colorHex) {
    const hexRegex = /^#([0-9A-Fa-f]{6})$/;
    if (hexRegex.test(colorHex)) {
      roleColor = parseInt(colorHex.replace('#', ''), 16);
    }
  }

  let role;
  try {
    role = await guild.roles.create({
      name: name,
      colors: { primaryColor: roleColor },   // ("color" is deprecated in discord.js 14.27)
      icon: iconAttachment ? iconAttachment.url : null,
      permissions: [],          // a bought role is cosmetic only: no permissions of its own (without this Discord copies @everyone's)
      hoist: false,
      mentionable: false,
      reason: `Custom role purchased by ${interaction.user.tag}`
    });
  } catch (error) {
    console.error('Role creation error:', error);
    if (!isAdmin) await updateBalance(userId, ROLE_PRICE);
    return { success: false, message: 'Failed to create role. Coins refunded.' };
  }

  // New purchased roles go directly BENEATH the "Casino roles" separator role (older roles are never moved).
  // Higher position = higher in the list, so "beneath" is position − 1. The role is created at the bottom, so
  // moving it up to separator − 1 only shifts the roles in between and never touches the separator.
  const targetRoleId = '1446128863200542933';
  try {
    const targetRole = guild.roles.cache.get(targetRoleId) || await guild.roles.fetch(targetRoleId);
    if (targetRole) await role.setPosition(Math.max(1, targetRole.position - 1), { reason: 'Custom role: placed under the casino separator' });
    else console.warn('Casino separator role not found — the new role stays at the bottom.');
  } catch (err) { console.warn('Could not set role position (is the bot role above the separator?):', err.message); }

  const now = Date.now();
  const expiration = now + ROLE_DURATION_MS;

  // The insert is awaited so a database failure really does stop here. (It
  // used to be fire-and-forget: the "Database error" return inside the
  // callback never reached the caller, so a failed insert still reported
  // success while the role was deleted and the coins refunded.)
  try {
    await dbRun(
      'INSERT INTO purchased_roles (roleId, ownerId, purchaseDate, expirationDate) VALUES (?, ?, ?, ?)',
      [role.id, userId, now, expiration]
    );
  } catch (err) {
    console.error('Role DB insert error:', err);
    await role.delete().catch(console.error);
    if (!isAdmin) await updateBalance(userId, ROLE_PRICE);
    return { success: false, message: 'Database error. Coins refunded.' };
  }

  try {
    await interaction.member.roles.add(role);
  } catch (err) {
    console.error('Could not give the new role to its buyer:', err);
    await dbRun('DELETE FROM purchased_roles WHERE roleId = ?', [role.id]).catch(console.error);
    await role.delete().catch(console.error);
    if (!isAdmin) await updateBalance(userId, ROLE_PRICE);
    return { success: false, message: 'Could not assign the role to you. Coins refunded.' };
  }

  await dbRun('INSERT INTO role_members (roleId, userId, addedBy, addedDate) VALUES (?, ?, ?, ?)',
    [role.id, userId, userId, now]).catch(console.error);

  return { success: true, role: role, message: `Role ${role.name} created!` };
}

async function addMemberToRole(interaction, roleId, targetUser) {
  const ownerId = interaction.user.id;
  const roleData = await getRoleOwner(roleId);
  if (!roleData || roleData.ownerId !== ownerId) {
    return { success: false, message: 'You do not own this role.' };
  }

  const role = interaction.guild.roles.cache.get(roleId);
  if (!role) return { success: false, message: 'Role not found. It may have been deleted.' };

  let targetMember;
  try {
    targetMember = await interaction.guild.members.fetch(targetUser.id);
  } catch (error) {
    return { success: false, message: 'User not found in this server.' };
  }

  await freeLeftMembers(interaction.guild, roleId);
  const memberCount = await getRoleMemberCount(roleId);
  if (memberCount >= 11) {
    return { success: false, message: 'Role already has maximum 10 members (excluding owner).' };
  }

  if (targetMember.roles.cache.has(roleId)) {
    return { success: false, message: 'User already has this role.' };
  }

  const paid = await spendCoins(ownerId, ADD_MEMBER_PRICE);
  if (!paid) {
    return { success: false, message: `You need ${ADD_MEMBER_PRICE} coins to add a member.` };
  }

  try {
    await targetMember.roles.add(role);
  } catch (err) {
    // Typically a role-hierarchy / permissions problem. Don't keep the coins.
    console.error('addMemberToRole: roles.add failed:', err.message);
    await updateBalance(ownerId, ADD_MEMBER_PRICE);
    return { success: false, message: 'Could not add that user to the role (check my role permissions). You were not charged.' };
  }

  await dbRun('INSERT INTO role_members (roleId, userId, addedBy, addedDate) VALUES (?, ?, ?, ?)',
    [roleId, targetUser.id, ownerId, Date.now()]).catch(console.error);

  return { success: true, message: `Added ${targetUser.tag} to role.` };
}

async function removeMemberFromRole(interaction, roleId, targetUser) {
  const ownerId = interaction.user.id;
  const roleData = await getRoleOwner(roleId);
  if (!roleData || roleData.ownerId !== ownerId) {
    return { success: false, message: 'You do not own this role.' };
  }

  if (targetUser.id === ownerId) {
    return { success: false, message: 'You cannot remove yourself from your own role.' };
  }

  const role = interaction.guild.roles.cache.get(roleId);
  if (!role) return { success: false, message: 'Role not found. It may have been deleted.' };

  let targetMember;
  try {
    targetMember = await interaction.guild.members.fetch(targetUser.id);
  } catch (error) {
    return { success: false, message: 'User not found in this server.' };
  }

  if (!targetMember.roles.cache.has(roleId)) {
    return { success: false, message: 'User does not have this role.' };
  }

  await targetMember.roles.remove(role);
  db.run('DELETE FROM role_members WHERE roleId = ? AND userId = ?', [roleId, targetUser.id]);

  return { success: true, message: `Removed ${targetUser.tag} from role.` };
}

// ── Role colour styles ──────────────────────────────────────────────────────
// Discord roles have three colour styles: Solid (one colour), Gradient (two colours) and Holographic
// (Discord's fixed shimmer). Gradient and Holographic only work in servers with the "Enhanced Role Colors"
// perk (server boost level 2). The old role.setColor() can only ever write ONE colour, which is why the
// style could never be changed before — role.setColors() sends all three.
const HOLO = { primaryColor: 11127295, secondaryColor: 16759788, tertiaryColor: 16761760 }; // discord.js Constants.HolographicStyle
const HEX6 = /^#?([0-9A-Fa-f]{6})$/;
const hexToInt = (h) => { const m = HEX6.exec(String(h || '').trim()); return m ? parseInt(m[1], 16) : null; };
const intToHex = (n) => '#' + (Number(n) >>> 0).toString(16).padStart(6, '0').slice(-6).toUpperCase();

/** 'solid' | 'gradient' | 'holographic' for a discord.js Role. */
function roleColorStyle(role) {
  const c = (role && role.colors) || {};
  if (c.tertiaryColor != null) return 'holographic';
  if (c.secondaryColor != null) return 'gradient';
  return 'solid';
}

function guildHasEnhancedColors(guild) {
  return !!(guild && Array.isArray(guild.features) && guild.features.includes('ENHANCED_ROLE_COLORS'));
}

// A readable reason for a failed role edit, instead of a bare "Failed to update role."
function roleErrorText(error, what = 'update the role') {
  const code = error && error.code;
  if (code === 50013) return `❌ I could not ${what}: my bot role must be ABOVE your role in Server Settings → Roles, and needs Manage Roles.`;
  if (code === 50101 || /ROLE_ICONS|feature/i.test(String(error && error.message))) return `❌ I could not ${what}: this server is missing the boost perk for that (role icons and gradient colours need boost level 2).`;
  if (code === 50035) return `❌ Discord refused that value. Check the colour (#RRGGBB) or the icon link, then try again.`;
  return `❌ I could not ${what}. Please try again in a minute.`;
}

/**
 * Sets a role's colour style. style: 'solid' | 'gradient' | 'holographic'. color1 / color2: '#RRGGBB' or empty.
 * Empty colours keep what the role has now (or a sensible default).
 */
async function setRoleColorStyle(interaction, roleId, style, color1, color2) {
  const ownerId = interaction.user.id;
  const roleData = await getRoleOwner(roleId);
  if (!roleData || roleData.ownerId !== ownerId) return { success: false, message: 'You do not own this role.' };
  const role = interaction.guild.roles.cache.get(roleId) || await interaction.guild.roles.fetch(roleId).catch(() => null);
  if (!role) return { success: false, message: 'Role not found.' };

  for (const c of [color1, color2]) {
    if (c && String(c).trim() && hexToInt(c) == null) return { success: false, message: '❌ Colours must look like `#FF8A1F`.' };
  }
  if (style !== 'solid' && !guildHasEnhancedColors(interaction.guild)) {
    return { success: false, message: '❌ Gradient and Holographic role colours need the server to be at **boost level 2** (Discord\'s "Enhanced Role Colors" perk). Solid colours still work.' };
  }

  const cur = role.colors || {};
  const curStyle = roleColorStyle(role);
  // When coming from holographic, the stored colours are Discord's fixed shimmer values, not the member's own.
  const keep1 = curStyle === 'holographic' ? null : cur.primaryColor;
  const keep2 = curStyle === 'gradient' ? cur.secondaryColor : null;
  const p = hexToInt(color1) ?? keep1 ?? 0x00ff00;

  let colors;
  if (style === 'holographic') colors = { ...HOLO };
  else if (style === 'gradient') {
    let s = hexToInt(color2) ?? keep2;
    if (s == null) s = lighten(p);           // no second colour given: a lighter shade of the first
    colors = { primaryColor: p, secondaryColor: s, tertiaryColor: null };
  } else colors = { primaryColor: p, secondaryColor: null, tertiaryColor: null };

  try {
    await role.setColors(colors, `Colour style changed to ${style} by ${interaction.user.tag}`);
  } catch (error) {
    console.error('setRoleColorStyle failed:', error);
    return { success: false, message: roleErrorText(error, 'change the colour') };
  }
  const desc = style === 'holographic' ? 'Holographic ✨'
    : style === 'gradient' ? `Gradient \`${intToHex(colors.primaryColor)}\` → \`${intToHex(colors.secondaryColor)}\``
    : `Solid \`${intToHex(colors.primaryColor)}\``;
  return { success: true, message: `✅ <@&${roleId}> is now **${desc}**.`, style, colors };
}

// A lighter version of a colour (mixed 45% towards white) — the default second gradient colour.
function lighten(n) {
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mix = (v) => Math.round(v + (255 - v) * 0.45);
  return (mix(r) << 16) | (mix(g) << 8) | mix(b);
}

async function editRole(interaction, roleId, newName, newIconAttachment, newColorHex, newColorHex2 = null) {
  const ownerId = interaction.user.id;
  const roleData = await getRoleOwner(roleId);
  if (!roleData || roleData.ownerId !== ownerId) {
    return { success: false, message: 'You do not own this role.' };
  }

  const role = interaction.guild.roles.cache.get(roleId);
  if (!role) return { success: false, message: 'Role not found.' };

  const done = [];
  try {
    if (newName) { await role.setName(newName.slice(0, 100)); done.push('name'); }
  } catch (error) { console.error('editRole name failed:', error); return { success: false, message: roleErrorText(error, 'rename the role') }; }
  try {
    if (newIconAttachment) { await role.setIcon(newIconAttachment.url); done.push('icon'); }
  } catch (error) { console.error('editRole icon failed:', error); return { success: false, message: roleErrorText(error, 'change the icon') + (done.length ? ` (Your ${done.join(' and ')} did change.)` : '') }; }
  if (newColorHex) {
    if (hexToInt(newColorHex) == null || (newColorHex2 && hexToInt(newColorHex2) == null)) {
      return { success: false, message: 'Invalid color format. Use #RRGGBB.' };
    }
    // Two colours → gradient. One colour → keep a gradient a gradient (new first colour), otherwise solid.
    const style = newColorHex2 || roleColorStyle(role) === 'gradient' ? 'gradient' : 'solid';
    if (style === 'gradient' && !guildHasEnhancedColors(interaction.guild) && newColorHex2) {
      return { success: false, message: '❌ Two colours (a gradient) need server boost level 2. Enter one colour for a solid role.' + (done.length ? ` (Your ${done.join(' and ')} did change.)` : '') };
    }
    const r = await setRoleColorStyle(interaction, roleId, guildHasEnhancedColors(interaction.guild) ? style : 'solid', newColorHex, newColorHex2);
    if (!r.success) return r;
    done.push('colour');
  }
  return { success: true, message: done.length ? `✅ Role updated (${done.join(', ')}).` + (newColorHex ? '\n-# Tip: use **/rolecolor** to switch between Solid, Gradient and Holographic.' : '') : 'Nothing to change — all fields were empty.' };
}

async function extendRole(roleId, ownerId) {
  const paid = await spendCoins(ownerId, ROLE_PRICE);
  if (!paid) {
    return { success: false, message: `You need ${ROLE_PRICE} coins to extend.` };
  }
  const newExpiration = Date.now() + ROLE_DURATION_MS;
  try {
    // expiryWarned goes back to 0 so the owner gets a fresh warning before the NEXT expiry.
    // Only extend while the role is still inside the 24h window. Two /extendrole
    // commands fired together both pass the command's own checks; the second
    // one finds the role already extended here (changes === 0) and is refunded.
    const res = await dbRun('UPDATE purchased_roles SET expirationDate = ?, extendedCount = extendedCount + 1, expiryWarned = 0 WHERE roleId = ? AND expirationDate <= ?',
      [newExpiration, roleId, Date.now() + EXPIRATION_WARNING_MS]);
    if (res.changes === 0) {
      await updateBalance(ownerId, ROLE_PRICE);
      return { success: false, message: 'Your role was just extended already. You were not charged again.' };
    }
  } catch (err) {
    console.error('extendRole DB update failed:', err);
    await updateBalance(ownerId, ROLE_PRICE);
    return { success: false, message: 'Database error. You were not charged.' };
  }
  return { success: true, message: `Role extended for 30 days.` };
}

function getRoleOwner(roleId) {
  return new Promise((resolve, reject) => {
    db.get('SELECT ownerId FROM purchased_roles WHERE roleId = ?', [roleId], (err, row) => {
      if (err) reject(err); else resolve(row);
    });
  });
}

function getActiveRoleForOwner(ownerId) {
  return new Promise((resolve, reject) => {
    db.get('SELECT roleId, expirationDate FROM purchased_roles WHERE ownerId = ?', [ownerId], (err, row) => {
      if (err) reject(err); else resolve(row);
    });
  });
}

/** Members who left the server give their place in a shared role back (events/guildMemberRemove.js does it as they leave). */
async function freeLeftMembers(guild, roleId) {
  const rows = await new Promise((resolve, reject) => {
    db.all('SELECT userId FROM role_members WHERE roleId = ?', [roleId], (err, r) => (err ? reject(err) : resolve(r)));
  });
  for (const { userId } of rows) {
    if (guild.members.cache.has(userId)) continue;
    const gone = await guild.members.fetch(userId).then(() => false, (err) => err.code === 10007 || err.code === 10013);   // unknown member / user
    if (gone) await dbRun('DELETE FROM role_members WHERE roleId = ? AND userId = ?', [roleId, userId]);
  }
}

/** The member left: their places in other people's roles are free again. */
const memberLeft = (userId) => dbRun(
  'DELETE FROM role_members WHERE userId = ? AND roleId NOT IN (SELECT roleId FROM purchased_roles WHERE ownerId = ?)', [userId, userId]);

function getRoleMemberCount(roleId) {
  return new Promise((resolve, reject) => {
    db.get('SELECT COUNT(*) as count FROM role_members WHERE roleId = ?', [roleId], (err, row) => {
      if (err) reject(err); else resolve(row.count);
    });
  });
}

async function checkExpiredRoles(client, logChannelId) {
  const now = Date.now();
  db.all('SELECT roleId, ownerId, expirationDate, expiryWarned FROM purchased_roles', async (err, rows) => {
    if (err) return console.error(err);
    for (const row of rows) try {
      const ar = require('../i18n.js').of(row.ownerId) === 'ar';
      const timeLeft = row.expirationDate - now;
      if (timeLeft <= 0) {
        let role = null, unsure = !client.guilds.cache.size;
        for (const guild of client.guilds.cache.values()) {
          // not cached yet (e.g. right after a restart) → ask Discord, so the role is really deleted
          role = guild.roles.cache.get(row.roleId) || await guild.roles.fetch(row.roleId).catch((e) => { if (e.code !== 10011) unsure = true; return null; });
          if (role) break;
        }
        // Discord didn't answer, or refused the delete: keep the record, so the next check (every 6 hours) tries again.
        if (!role && unsure) continue;
        if (role) {
          const deleted = await role.delete().then(() => true, (e) => e.code === 10011 || void console.error(`[Shop] could not delete expired role ${row.roleId}, trying again later:`, e.message));
          if (!deleted) continue;
          const owner = await client.users.fetch(row.ownerId).catch(() => null);
          if (owner) owner.send(ar ? `انتهت مدة رتبتك الخاصة **${role.name}** وتم حذفها.` : `Your custom role **${role.name}** has expired and been deleted.`).catch(() => {});
        }
        db.run('DELETE FROM purchased_roles WHERE roleId = ?', [row.roleId]);
        db.run('DELETE FROM role_members WHERE roleId = ?', [row.roleId]);
        if (logChannelId) {
          const logChannel = client.channels.cache.get(logChannelId);
          if (logChannel) logChannel.send({ content: `Expired role <@&${row.roleId}> owned by <@${row.ownerId}> has been deleted.`, allowedMentions: { parse: [] } }).catch(() => {});
        }
        console.log(`🗑️ Expired role ${row.roleId} deleted.`);
      } else if (timeLeft <= EXPIRATION_WARNING_MS && timeLeft > 0 && !row.expiryWarned) {
        // Mark as warned first so this check (every 6h, and on every
        // restart) sends the warning ONCE per expiry window instead of
        // DMing the owner again and again.
        db.run('UPDATE purchased_roles SET expiryWarned = 1 WHERE roleId = ?', [row.roleId]);
        const owner = await client.users.fetch(row.ownerId).catch(() => null);
        if (owner) {
          // NOTE: buttons sent via DM are unreliable — Discord doesn't
          // consistently deliver DM component interactions to bots unless
          // the app is specifically configured for DM contexts. Using a
          // plain-text pointer to an in-server command instead, which always
          // works regardless of DM interaction settings.
          owner.send({
            content: ar
              ? `⚠️ رتبتك <@&${row.roleId}> ستنتهي خلال أقل من 24 ساعة.\n\nلتمديدها 30 يومًا أخرى (**${ROLE_PRICE}** عملة)، استخدم \`/extendrole\` في <#${require('../cmdChannel.js').ID}>.`
              : `⚠️ Your role <@&${row.roleId}> expires in less than 24 hours.\n\nTo extend it for another 30 days (**${ROLE_PRICE}** coins), run \`/extendrole\` in <#${require('../cmdChannel.js').ID}>.`,
          }).catch(() => {});
        }
      }
    } catch (e) { console.error('[Shop] role expiry check failed for', row.roleId, e); }
  });
}

module.exports = {
  purchaseRole, createCustomRole,
  getBalance, updateBalance, spendCoins,
  addMemberToRole, removeMemberFromRole,
  memberLeft, editRole, extendRole, checkExpiredRoles, getActiveRoleForOwner,
  setRoleColorStyle, roleColorStyle, guildHasEnhancedColors, intToHex,
  ROLE_PRICE, ADD_MEMBER_PRICE, ROLE_DURATION_MS
};
