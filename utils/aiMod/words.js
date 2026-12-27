'use strict';
// Local text rules (no AI, no internet): the flagged words with their disguised spellings, "I'm under 18",
// "where is the +18 room", and what clearly belongs in the source room.

const DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
const LOOKALIKE = { 'ڤ': 'ف', 'ڢ': 'ف', 'ڡ': 'ف', 'ک': 'ك', 'گ': 'ك', 'ی': 'ي', 'ے': 'ي', 'ې': 'ي', 'ھ': 'ه', 'ہ': 'ه', 'ە': 'ه', 'ژ': 'ز', 'ڑ': 'ر', 'ړ': 'ر', 'ټ': 'ط', 'ٹ': 'ط', 'ں': 'ن', 'ڼ': 'ن', 'ڔ': 'ر', 'ۏ': 'و', 'ۆ': 'و', 'ٶ': 'و', 'ڨ': 'ف', 'پ': 'ب' };

/** Comparable text: one form per letter, no tashkeel, tatweel or invisible marks. */
function normalize(text) {
  return String(text || '').normalize('NFKC')
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[\u0640\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g, '')
    .replace(/[٠-٩]/g, (c) => DIGITS[c])
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/./gsu, (c) => LOOKALIKE[c] || c)
    .toLowerCase();
}

/** Mentions, custom emoji and links are not words. */
const stripMarkup = (t) => String(t || '').replace(/<a?:\w+:\d+>|<[@#][!&]?\d+>|https?:\/\/\S+/g, ' ');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PREFIX_AR = '(?:[وف]?(?:ال|لل|بال|كال|هال|[بلكه])?)';
const SUFFIX_AR = '(?:ه|ها|هم|ي|ك|كم|نا|ين|ات|تين|يه)?';

// One word → a pattern that also catches repeated letters (طفففل), symbols between letters (ط.ف-ل)
// and every letter spaced out (ط ف ل). "ب زر" (= "with a button") is not بزر: spaces only count when they split all letters.
function wordPattern(word) {
  const ar = /[\u0600-\u06FF]/.test(word);
  const letters = [...normalize(word)].map((c) => esc(c) + '+');
  const joined = letters.join('[^\\p{L}\\p{N}\\s]*');
  const spaced = letters.join('[^\\p{L}\\p{N}]*\\s[^\\p{L}\\p{N}]*');
  const pre = ar ? PREFIX_AR : '', suf = ar ? SUFFIX_AR : 's?';
  return `(?<![\\p{L}\\p{N}])(?:${pre}${joined}${suf}|${spaced})(?![\\p{L}\\p{N}])`;
}

const cache = new Map();
function matcher(word) {
  if (!cache.has(word)) cache.set(word, new RegExp(wordPattern(word), 'u'));
  return cache.get(word);
}

/** The first flagged word found in the text (as written in config), or null. */
function findFlagged(text, words) {
  const t = normalize(stripMarkup(text));
  return (words || []).find((w) => matcher(w).test(t)) || null;
}

// ─── "I am under 18" ────────────────────────────────────────────────────────
const NUM = '(?:[89]|1[0-7])', END = '(?![\\p{N}\\p{L}/:%])';
const MINOR = [
  new RegExp(`(?:عمري|سني)\\s*(?:هو|الحين|حاليا|صار)?\\s*:?\\s*${NUM}${END}`, 'u'),
  new RegExp(`(?<!\\p{L})(?:و?انا|توني|لسا|لسه)\\s+(?:عندي\\s+)?${NUM}\\s*(?:سنه|سنين|سنوات|عام)(?!\\p{L})`, 'u'),
  /(?<!\p{L})(?:و?انا|لاني|اني)\s+(?:لسا\s+|لسه\s+)?(?:قاصر|تحت\s*(?:ال)?\s*18|اقل\s+من\s+18)/u,
  new RegExp(`\\b(?:i'?m|i am|im)\\s+(?:only\\s+)?${NUM}\\b(?!\\s*(?:min|hour|sec|day|%|/))`, 'u'),
  new RegExp(`\\bi(?:'?m| am)\\s+(?:a minor|under\\s*18|underage)\\b`, 'u'),
];
const saysMinor = (text) => { const t = normalize(stripMarkup(text)).replace(/[’‘]/g, "'"); return MINOR.some((r) => r.test(t)); };

// ─── Newcomers looking for the +18 rooms ────────────────────────────────────
const ASK = /(?<!\p{L})(?:و?وين|فين|كيف|شلون|ازاي|كيفيه|ابي|ابغي|ابغا|ابا|عايز|بدي|اريد|محتاج|دلوني|دلني|دلوين|ارسلوا|هات|عطوني|فيه|في|ليش|ليه|مو\s*قادر|ما\s*(?:يطلع|يفتح|اقدر|تطلع|تفتح|اشوف|القي)|where|how|cant|can't|need|want|show|any)(?!\p{L})|[?؟]/u;
const ADULT = /18|(?<!\p{L})(?:(?:ال)?(?:فساد|محتوي|اباحي|اباحيه|سكس|نودز?|جنس|جنسي|بورن|مقاطع|كبار|بالغين|قذر|منحرف|منحرفين|nsfw|porn|nudes?|sex|smut|hentai|adult|18\+|age\s*-?\s*restricted|content))(?!\p{L})/u;
const PLACE = /(?<!\p{L})(?:ال|لل|بال)?(?:روم|رومات|قناه|قنوات|شات|شاتات|القسم|مكان|مقفل|مقفله|يفتح|افتح|تفعيل|افعل|channels?|rooms?|unlock|locked|access)(?!\p{L})/u;

// "How do I get in", "I can't see it": a question like this may be about the rooms even when it doesn't name them.
const LOOK = /(?<!\p{L})(?:ا|ن|ت|ي)?(?:دخل|شوف|لقي|لقا|لاقي|حصل|وصل|فتح|طلع|شترك|get in|enter|join|see|find|open)(?:ه|ها|هم|هن|لي)?(?!\p{L})/u;

/** Worth asking the AI about: a word about rooms or adult content, or a question about getting in somewhere. An ordinary
 *  question is not: the free plan has only a few hundred requests a day. */
const maybeLost = (text) => { const t = normalize(stripMarkup(text)); return /\p{L}{2}/u.test(t) && (ADULT.test(t) || PLACE.test(t) || (ASK.test(t) && LOOK.test(t))); };
/** Clear enough to answer without AI: asks, and names adult content. */
const clearlyWantsAdult = (text) => { const t = normalize(stripMarkup(text)); return ASK.test(t) && ADULT.test(t); };

// ─── Source room ────────────────────────────────────────────────────────────
const SOURCE = /(?<!\p{L})(?:ال|لل|بال|و)?(?:سورس|سورسه|سورسات|صورس|مصدر|مصدره|مصدرها|مصادر|اسم|اسمه|اسمها|وش\s*اسم|source|sauce|src|name|title|artist|author)(?!\p{L})/u;
const looksLikeSource = (text) => /https?:\/\//i.test(text || '') || SOURCE.test(normalize(stripMarkup(text)));

// ─── Emoji and sticker names ────────────────────────────────────────────────
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' };
/** Custom emojis in a text, each once: [{ name, id, animated }] */
const emojis = (text) => [...new Map([...String(text || '').matchAll(/<(a?):(\w+):(\d+)>/g)].map((m) => [m[3], { name: m[2], id: m[3], animated: !!m[1] }])).values()];

/** The first word of the list ({ whole, part }) found in an emoji or sticker name, or null. */
function findInName(name, list) {
  if (!list) return null;
  const parts = normalize(String(name || '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/(\p{L})\1{2,}/gu, '$1$1').trim().split(' ');
  const plain = parts.map((p) => p.replace(/^\d+|\d+$/g, '')), read = parts.map((p) => (/[a-z]/.test(p) ? p.replace(/\d/g, (d) => LEET[d] || d) : p));      // boobs2, b00bs
  const all = [...plain, ...read, ...plain.map((p) => p.replace(/\d/g, (d) => LEET[d] || d))], joined = [plain.join(''), read.join('')];
  return (list.whole || []).find((w) => all.includes(normalize(w))) || (list.part || []).find((w) => joined.some((j) => j.includes(normalize(w)))) || null;
}

/** Evidence text for staff: links are taken out, so nothing in it can open or preview media. */
const evidence = (text, max = 900) => {
  const t = String(text || '').replace(/(?:https?:\/\/|www\.|discord\.gg\/)\S+/gi, '[link removed]').replace(/`/g, 'ˋ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
};

module.exports = { normalize, findFlagged, saysMinor, maybeLost, clearlyWantsAdult, looksLikeSource, evidence, emojis, findInName, stripMarkup };
