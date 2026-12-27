'use strict';
// The five free picture models, downloaded once from Hugging Face into data/ai-models (about 370 MB in all).
// Each version is pinned and its checksum verified, so a changed or broken file is never loaded.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Readable, Transform } = require('stream');

const DIR = process.env.BL_AI_MODELS_DIR || path.join(__dirname, '../../data/ai-models');
const HF = 'https://huggingface.co';

const MODELS = {
  // Tags drawings and rates them (WD tagger v3 by SmilingWolf, small version by Smashinfries, Apache 2.0).
  tagger: { file: 'tagger.onnx', size: 111103266, sha256: '1de64bf089c186a342a27c7a48c17390e5bed0bc4aed8ae0450f356c6af05bca', url: `${HF}/Smashinfries/wd-convnext-tagger-v3-onnx-mobile/resolve/f574b1b7c24a41b275fa0169f5a6905402f58870/wd-convnext-tagger-v3-quint8.onnx` },
  // Nudity in photos (Falconsai).
  nsfw: { file: 'nsfw.onnx', size: 87333629, sha256: 'd9afb1e057104e6cc8616d174f0f6a8b8b0389c839eea7d5efa4bdf1a77efd27', url: `${HF}/onnx-community/nsfw_image_detection-ONNX/resolve/1ceb3c7fe1e9f3f2507e6df577437f23a9149fd5/onnx/model_quantized.onnx` },
  // Second opinion when the one above sees nudity: it takes close-ups of skin, fur or bed sheets for nudity (AdamCodd, Apache 2.0).
  nsfw2: { file: 'nsfw2.onnx', size: 88500985, sha256: '432763a6899ebc418c55f784b98f90565e5fc694c778d2ffcb0294b12f6a7404', url: `${HF}/AdamCodd/vit-base-nsfw-detector/resolve/8587de998f441aac03fdd57a85d2e4cb808c7d64/onnx/model_quantized.onnx` },
  // Drawing or real photo (deepghs anime_real_cls, mobilenetv3 v1.4, OpenRAIL).
  style: { file: 'style.onnx', size: 16821153, sha256: 'c02d68cc7f56dbcbcd4f41a10df190385c1f963f22c4eefb8d162869800ed3b0', url: `${HF}/deepghs/anime_real_cls/resolve/097a6c1e9e62866a435810c883a45a7cb2c7077d/mobilenetv3_v1.4_dist/model.onnx` },
  // Apparent age in photos (FairFace groups).
  age: { file: 'age.onnx', size: 87339068, sha256: '42633bffee3cb91118f90cc97311270a4f94fa9f8eb7023e277ce045b2b91223', url: `${HF}/onnx-community/fairface_age_image_detection-ONNX/resolve/fd04cddf04982f6acc1ac76fb1a31b44c9285596/onnx/model_quantized.onnx` },
};

const file = (name) => path.join(DIR, MODELS[name].file);
const ready = (name) => { try { return fs.statSync(file(name)).size === MODELS[name].size; } catch (_) { return false; } };
const allReady = () => Object.keys(MODELS).every(ready);

async function download(name) {
  const m = MODELS[name], tmp = file(name) + '.part';
  fs.mkdirSync(DIR, { recursive: true });
  const res = await fetch(m.url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const hash = crypto.createHash('sha256');
  try {
    await pipeline(Readable.fromWeb(res.body), new Transform({ transform(c, _e, cb) { hash.update(c); cb(null, c); } }), fs.createWriteStream(tmp));
    if (hash.digest('hex') !== m.sha256) throw new Error('checksum does not match');
    fs.renameSync(tmp, file(name));
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

/** Downloads what is missing. */
async function ensure() {
  for (const name of Object.keys(MODELS)) {
    if (ready(name)) continue;
    console.log(`[AiMod] downloading the ${name} model (${Math.round(MODELS[name].size / 1048576)} MB, once)…`);
    await download(name);
  }
}

module.exports = { MODELS, DIR, file, ready, allReady, ensure };
