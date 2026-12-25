'use strict';
// Shop item texts in the member's language. Items carry name / blurb (English) and nameAr / blurbAr (Arabic) in
// settings.js (seasonal) and ui/cosmetics.js (permanent); an item without an Arabic text shows the English one.

const nameOf = (item, lang) => (lang === 'ar' && item.nameAr) || item.name;
const blurbOf = (item, lang) => (lang === 'ar' && item.blurbAr) || item.blurb;

/** The label of a theme / background / frame: when it is sold in a shop and Arabic is wanted, the shop item's name. */
function labelOf(look, lang) {
  const id = look.shop || (look.unlock && look.unlock.shop);
  if (lang !== 'ar' || !id) return look.label;
  const hit = require('../ui/cosmetics').catalogItem(id) || (require('./seasonalShop').itemById(id) || {}).item;
  return (hit && hit.nameAr) || look.label;
}

/** Puts the item's name in `lang` into a result line written with its English name. */
const localise = (line, item, lang) => (line && item ? String(line).replace(`**${item.name}**`, () => `**${nameOf(item, lang)}**`) : line);

module.exports = { nameOf, blurbOf, labelOf, localise };
