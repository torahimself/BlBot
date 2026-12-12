'use strict';
// Daily safety copy of the economy database (coins, roles, titles, potions, card looks, purchases …).
//
//   • once a day (and 2 minutes after every start) a consistent snapshot is written to data/backups/economy-YYYY-MM-DD.db
//     with SQLite's own "VACUUM INTO" — safe while the bot is running, nothing is locked for long
//   • the newest 7 copies are kept, older ones are deleted
//   • it only ever READS the live database; a failed backup is logged and never stops the bot
//
// To restore: stop the bot, copy a backup over data/economy.db, start the bot.

const fs = require('fs');
const path = require('path');
const dbx = require('./engine/dbx');

const KEEP = 7;
const DIR = path.join(__dirname, '../../data/backups');

async function backupNow(now = new Date()) {
  if (process.env.BL_ECONOMY_DB) return null;            // tests / simulator use an in-memory database
  fs.mkdirSync(DIR, { recursive: true });
  const day = now.toISOString().slice(0, 10);
  const file = path.join(DIR, `economy-${day}.db`);
  if (fs.existsSync(file)) return file;                  // today's copy already exists
  const tmp = file + '.part';
  try { fs.unlinkSync(tmp); } catch (_) { /* none */ }
  await dbx.run('VACUUM INTO ?', [tmp]);
  fs.renameSync(tmp, file);                              // a half-written copy never looks like a real backup
  const old = fs.readdirSync(DIR).filter(f => /^economy-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) { try { fs.unlinkSync(path.join(DIR, f)); } catch (_) { /* ignore */ } }
  console.log(`💾 Economy database backed up → data/backups/economy-${day}.db`);
  return file;
}

function start() {
  const run = () => backupNow().catch(err => console.error('💾 Economy backup failed (the bot keeps running):', err.message));
  setTimeout(run, 2 * 60 * 1000);
  setInterval(run, 6 * 60 * 60 * 1000);                  // checks 4×/day, writes at most one copy per day
}

module.exports = { backupNow, start, DIR };
