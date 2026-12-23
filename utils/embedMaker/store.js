'use strict';
// Embed maker storage: data/embed-maker/store.json (drafts, posts, column pictures, recent emotes) and data/embed-maker/files (uploads).
// data/ is git-ignored, so updates never touch it. Nothing here is read at start-up to post anything.
const fs = require('fs');
const path = require('path');

const DIR = process.env.BL_EMBED_MAKER_DIR || path.join(__dirname, '..', '..', 'data', 'embed-maker');
const FILE = path.join(DIR, 'store.json');
const FILES = path.join(DIR, 'files');
const DAY = 24 * 60 * 60 * 1000;

let data = null;

function load() {
  if (data) return data;
  fs.mkdirSync(FILES, { recursive: true });
  let saved = {};
  if (fs.existsSync(FILE)) {
    try { saved = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (err) {
      const bad = `${FILE}.broken-${Date.now()}`;
      fs.renameSync(FILE, bad);
      console.error(`[EmbedMaker] store.json could not be read, moved to ${bad}:`, err.message);
    }
  }
  data = { drafts: {}, posts: {}, icons: {}, recent: [], ...saved };
  return data;
}

function save() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(load()));
  fs.renameSync(tmp, FILE);
}

const filePath = (name) => path.join(FILES, path.basename(name));

/** Deletes uploads no draft or post uses any more (only when older than a day). */
function prune() {
  const d = load();
  const used = new Set();
  for (const x of [...Object.values(d.drafts), ...Object.values(d.posts)]) {
    for (const b of x.blocks) for (const f of b.files || []) used.add(f);
  }
  for (const name of fs.readdirSync(FILES)) {
    try { if (!used.has(name) && Date.now() - fs.statSync(filePath(name)).mtimeMs > DAY) fs.unlinkSync(filePath(name)); } catch (_) { /* next time */ }
  }
}

module.exports = { load, save, prune, filePath, _reset: () => { data = null; } };
