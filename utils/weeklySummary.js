'use strict';
// A staff summary of the week (Sunday to Saturday, Riyadh time), posted every Sunday from 10:00 as searchable text.
// Settings: config.js → weeklySummary. The last week posted is saved, so a restart never posts it twice.
// The first time it runs it only remembers the current week and starts with the next one.

const config = require('../config.js');
const time = require('./economy/engine/time.js');
const dbx = require('./economy/engine/dbx.js');
const staff = require('./staffText.js');

const POST_HOUR = 10;
const query = (db, sql, params) => new Promise((resolve, reject) => db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows))));

/** Numbers for the week that starts on `week` ('YYYY-MM-DD', a Sunday). */
async function collect(guildId, week) {
  const from = time.startOfDayTs(week), to = time.startOfDayTs(time.addDays(week, 7));
  const warnDb = require('./warn/database.js'), jailDb = require('./jail/database.js');
  const [warns, removed, past, current] = await Promise.all([
    query(warnDb, 'SELECT userId, issuedBy, punishmentType FROM warnings WHERE guildId = ? AND issuedAt >= ? AND issuedAt < ?', [guildId, from, to]),
    query(warnDb, 'SELECT id FROM warnings WHERE guildId = ? AND removed = 1 AND removedAt >= ? AND removedAt < ?', [guildId, from, to]),
    query(jailDb, 'SELECT userId, jailedBy, jailedAt, unjailedAt, wasAuto FROM jail_history WHERE guildId = ? AND unjailedAt >= ?', [guildId, from]),
    query(jailDb, 'SELECT userId, jailedBy, jailedAt FROM jailed_users WHERE guildId = ?', [guildId]),
  ]);
  const jails = [...past, ...current].filter((j) => j.jailedAt >= from && j.jailedAt < to);
  const released = past.filter((j) => j.unjailedAt < to);
  return { from, to, warns, removed: removed.length, jails, released, jailedNow: current.length };
}

const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const tally = (rows, key) => {
  const m = new Map();
  for (const r of rows) if (r[key]) m.set(r[key], (m.get(r[key]) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};

function embed(d) {
  const punished = (type) => d.warns.filter((w) => w.punishmentType === type).length;
  const auto = d.released.filter((j) => j.wasAuto).length;
  const byStaff = new Map();
  for (const [id, c] of tally(d.warns, 'issuedBy')) byStaff.set(id, { warns: c, jails: 0 });
  for (const [id, c] of tally(d.jails, 'jailedBy')) byStaff.set(id, { warns: 0, ...byStaff.get(id), jails: c });
  // The bot itself can be the one who warned or jailed (filters, warning punishments); ids that are not a member's are skipped.
  const staffLines = [...byStaff].filter(([id]) => /^\d{5,25}$/.test(id)).sort((a, b) => (b[1].warns + b[1].jails) - (a[1].warns + a[1].jails)).slice(0, 10)
    .map(([id, c]) => `• <@${id}> · ${many(c.warns, 'warning')}, ${many(c.jails, 'jail')}`);
  const most = tally(d.warns, 'userId').filter(([, c]) => c > 1).slice(0, 5).map(([id, c]) => `• ${staff.who(id)} · ${many(c, 'warning')}`);

  const text = [
    `**${time.dayKey(d.from)}** to **${time.dayKey(d.to - 1000)}**`, '',
    '**Warnings**', `Given: **${d.warns.length}** · Removed: **${d.removed}**`,
    `Led to: ${many(punished('timeout'), 'timeout')}, ${many(punished('jail'), 'jail')}, ${many(punished('ban'), 'ban')}`, '',
    '**Jail**', `Jailed: **${d.jails.length}** · Released: **${d.released.length}** (${auto} when the time ran out)`,
    `In jail right now: **${d.jailedNow}**`,
    ...(staffLines.length ? ['', '**By staff member**', ...staffLines] : []),
    ...(most.length ? ['', '**Warned more than once**', ...most] : []),
    ...(!d.warns.length && !d.jails.length ? ['', 'A quiet week.'] : []),
  ].join('\n');
  return staff.card({ title: '📋 Weekly staff summary', color: staff.COLORS.blue, text, time: false });
}

let busy = false;
/** Call every few minutes. Posts last week's summary once, on Sunday from 10:00 (or later that week if the bot was off). */
async function tick(client, now = Date.now()) {
  const cfg = config.weeklySummary;
  if (!cfg || !cfg.enabled || busy) return false;
  busy = true;
  try {
    const week = time.weekStartKey(now);
    await dbx.run('CREATE TABLE IF NOT EXISTS weekly_summary (id INTEGER PRIMARY KEY CHECK (id = 1), week TEXT NOT NULL)');
    const saved = await dbx.get('SELECT week FROM weekly_summary WHERE id = 1');
    if (!saved) { await dbx.run('INSERT INTO weekly_summary (id, week) VALUES (1, ?)', [week]); return false; }
    if (saved.week >= week) return false;
    if (time.dayKey(now) === week && time.localHour(now) < POST_HOUR) return false;
    const channel = await client.channels.fetch(cfg.channelId);
    const data = await collect(channel.guildId || channel.guild.id, time.addDays(week, -7));
    await channel.send({ embeds: [embed(data)], allowedMentions: { parse: [] } });
    await dbx.run('UPDATE weekly_summary SET week = ? WHERE id = 1', [week]);
    return true;
  } finally { busy = false; }
}

module.exports = { tick, collect, embed };
