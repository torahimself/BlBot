'use strict';
// Embed maker text: heading sizes and mixed Arabic / English lines. Blocks keep the text as it was typed; this only
// changes what is sent.
//
// Sizes, from big to small: the title (#), "# big" typed in the text (##), "## medium" (###), normal, "-# small".
// Typed headings go one step down, so nothing in the text is ever as big as a title.

const RLI = '\u2067', PDI = '\u2069';     // "this stretch reads right to left"
const bare = (s) => s.replace(/<(?:a?:\w+:|@&?|@!|#)\d+>/g, '').replace(/https?:\/\/\S+/g, '');
const count = (s, re) => (s.match(re) || []).length;
const isArabic = (s) => { const t = bare(s); const ar = count(t, /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/g); return ar > 0 && ar >= count(t, /[a-z]/gi); };

const PREFIX = /^(\s*(?:>\s+)?(?:#{1,3}\s+|-#\s+|[-*]\s+|\d+\.\s+)?)(.*)$/;
/**
 * Discord lays every line out left to right, so in an Arabic line a "!" or an English word lands on the wrong side.
 * Mostly-Arabic lines are marked as right to left (after "# " and the like, which must stay first).
 */
function direction(text) {
  let code = false;
  return text.split('\n').map(line => {
    if (count(line, /```/g) % 2) { code = !code; return line; }
    if (code || !isArabic(line)) return line;
    const [, prefix, rest] = PREFIX.exec(line);
    return `${prefix}${RLI}${rest}${PDI}`;
  }).join('\n');
}

/** A title without the # signs somebody typed around it: its size is always set here. */
const title = (s) => direction(s.replace(/^\s*#{1,3}\s+/, '').replace(/\s+#{1,3}\s*$/, ''));

/** Headings typed in the text, one size smaller. Columns only know bold: Discord prints "#" and "-#" there as they are. */
function body(text, inColumn) {
  return direction(text.split('\n').map(line => {
    if (inColumn) line = line.replace(/^-#\s+/, '');
    const m = /^(#{1,3})\s+(.+)$/.exec(line);
    if (!m) return line;
    return inColumn ? `**${m[2].replace(/\*\*/g, '')}**` : `${'#'.repeat(Math.min(3, m[1].length + 1))} ${m[2]}`;
  }).join('\n'));
}

/** Title and text of a full-width part. */
const heading = (b) => [b.title && `# ${title(b.title)}`, b.text && body(b.text)].filter(Boolean).join('\n');
/** Title and text of a column. */
const column = (b) => [b.title && `**${title(b.title).replace(/\*\*/g, '')}**`, b.text && body(b.text, true)].filter(Boolean).join('\n');

/** Does this part need sizes (a title, "# " or "-# ")? Those only work outside of columns. */
const hasSizes = (b) => !!b.title || /^(#{1,3}|-#)\s/m.test(b.text || '');

module.exports = { hasSizes, direction, title, body, heading, column };
