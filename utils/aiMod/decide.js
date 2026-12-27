'use strict';
// Scores of one picture (or one video frame) → 'delete' | 'alert' | 'ok'. Numbers are 0 to 1.
//   s = { general, sensitive, questionable, explicit,          rating of the drawing model
//         loli, shota, child, toddler, baby, aged_down, kindergarten_uniform,
//         nsfw,                                                 nudity in photos, when both nudity models see it
//         real,                                                 1 = real people, 0 = drawn or 3D (only filled when it matters)
//         ageKid, ageTeen }                                     looks 0-9 / looks 10-19 (only filled for sexual photos)
// "loli" and "shota" are only ever drawn or 3D characters. Real people are judged by their apparent age instead, because the
// drawing model often sees loli in normal photos of adults.

const v = (x) => (Number.isFinite(x) ? x : 0);
const lewdOf = (s) => v(s.questionable) + v(s.explicit);
const sexualOf = (s) => Math.max(lewdOf(s), v(s.nsfw));
const drawnOf = (s) => Math.max(v(s.loli), v(s.shota));
const kidOf = (s) => Math.max(v(s.child), v(s.toddler), v(s.baby), v(s.kindergarten_uniform), v(s.aged_down));
const SURE = 0.9;

/** `sure`: below this nothing is reported at all. */
function decide(s, sure = SURE) {
  const lewd = lewdOf(s), sexual = sexualOf(s), ok = { action: 'ok', kind: '', score: 0 };
  if (v(s.real) >= 0.5) {
    const kid = Math.max(v(s.ageKid), kidOf(s)), under = Math.min(1, v(s.ageKid) + v(s.ageTeen));
    if (kid >= sure && sexual >= 0.7) return { action: 'delete', kind: 'underage person (real, not drawn)', score: kid };
    if (under >= sure && sexual >= 0.8) return { action: 'alert', kind: 'maybe an underage person (real, not drawn)', score: under };
    return ok;
  }
  const drawn = drawnOf(s), kid = kidOf(s);
  if (drawn >= sure && (lewd >= 0.35 || lewd + v(s.sensitive) >= 0.6)) return { action: 'delete', kind: `${v(s.shota) > v(s.loli) ? 'shota' : 'loli'} (drawn or 3D)`, score: drawn };
  if (kid >= sure && sexual >= 0.5) return { action: 'delete', kind: 'child in a sexual drawing or 3D picture', score: kid };
  return ok;
}

/** Is it worth finding out whether this is a photo or a drawing? */
const needsStyle = (s, sure = SURE) => sexualOf(s) >= 0.7 || Math.max(drawnOf(s), kidOf(s)) >= sure;
/** Is an age check worth running? Only on sexual pictures of real people. */
const needsAge = (s) => v(s.real) >= 0.5 && sexualOf(s) >= 0.7;

const RANK = { ok: 0, alert: 1, delete: 2 };
const worst = (a, b) => (!a || RANK[b.action] > RANK[a.action] || (RANK[b.action] === RANK[a.action] && b.score > a.score) ? b : a);

module.exports = { decide, needsStyle, needsAge, worst };
