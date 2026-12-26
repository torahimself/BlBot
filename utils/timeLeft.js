'use strict';
// Words for an amount of time, in both languages: "3 days" / "3 أيام", "1 hour" / "ساعة واحدة".

//             English            one            two        3–10     11+
const UNITS = {
  day:    { en: 'day',    ar: ['يوم واحد', 'يومين', 'أيام', 'يومًا'] },
  hour:   { en: 'hour',   ar: ['ساعة واحدة', 'ساعتين', 'ساعات', 'ساعة'] },
  minute: { en: 'minute', ar: ['دقيقة واحدة', 'دقيقتين', 'دقائق', 'دقيقة'] },
  second: { en: 'second', ar: ['ثانية واحدة', 'ثانيتين', 'ثوانٍ', 'ثانية'] },
};

function count(n, unit, lang) {
  if (lang !== 'ar') return `${n} ${unit.en}${n === 1 ? '' : 's'}`;
  if (n === 1) return unit.ar[0];
  if (n === 2) return unit.ar[1];
  const tail = n % 100;
  return `${n} ${tail >= 3 && tail <= 10 ? unit.ar[2] : unit.ar[3]}`;
}

/** Time left in its biggest unit: days, then hours on the last day, then minutes, then seconds. */
function timeLeft(ms, lang) {
  const s = Math.max(1, Math.floor(ms / 1000));
  if (s >= 86400) return count(Math.floor(s / 86400), UNITS.day, lang);
  if (s >= 3600) return count(Math.floor(s / 3600), UNITS.hour, lang);
  if (s >= 60) return count(Math.floor(s / 60), UNITS.minute, lang);
  return count(s, UNITS.second, lang);
}

module.exports = { UNITS, count, timeLeft };
