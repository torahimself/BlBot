'use strict';
// Scores of one picture (or one video frame) → 'delete' | 'alert' | 'ok'. Numbers are 0 to 1.
//   s = { general, sensitive, questionable, explicit,          rating of the drawing model
//         loli, shota, child, toddler, baby, aged_down, kindergarten_uniform,
//         nsfw,                                                 second opinion on nudity (photos)
//         ageKid, ageTeen }                                     looks 0-9 / looks 10-19 (only filled for sexual pictures)

const v = (x) => (Number.isFinite(x) ? x : 0);

function decide(s, limits = {}) {
  const L = { drawn: 0.55, child: 0.5, photo: 0.6, teen: 0.85, maybe: 0.35, ...limits };
  const lewd = v(s.questionable) + v(s.explicit);
  const suggestive = lewd + v(s.sensitive);
  const sexual = Math.max(lewd, v(s.nsfw));
  const drawn = Math.max(v(s.loli), v(s.shota));
  const kid = Math.max(v(s.child), v(s.toddler), v(s.baby), v(s.kindergarten_uniform), v(s.aged_down));

  if (drawn >= L.drawn && (lewd >= 0.35 || suggestive >= 0.6)) return { action: 'delete', kind: v(s.shota) > v(s.loli) ? 'shota' : 'loli', score: drawn };
  if (kid >= L.child && sexual >= 0.5) return { action: 'delete', kind: 'child in a sexual picture', score: kid };
  if (v(s.ageKid) >= L.photo && sexual >= 0.7) return { action: 'delete', kind: 'child in a sexual photo', score: s.ageKid };

  if (drawn >= L.maybe && suggestive >= 0.5) return { action: 'alert', kind: 'possible loli/shota', score: drawn };
  if (kid >= L.maybe && sexual >= 0.4) return { action: 'alert', kind: 'possible child in a sexual picture', score: kid };
  if (v(s.ageTeen) >= L.teen && sexual >= 0.8) return { action: 'alert', kind: 'may be under 18', score: s.ageTeen };
  return { action: 'ok', kind: '', score: 0 };
}

/** Is an age check worth running? Only on sexual pictures. */
const needsAge = (s) => Math.max(v(s.questionable) + v(s.explicit), v(s.nsfw)) >= 0.7;

const RANK = { ok: 0, alert: 1, delete: 2 };
const worst = (a, b) => (!a || RANK[b.action] > RANK[a.action] || (RANK[b.action] === RANK[a.action] && b.score > a.score) ? b : a);

module.exports = { decide, needsAge, worst };
