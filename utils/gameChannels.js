'use strict';
// The ONLY channels where games can be played (slash games and the "." party games).
// Change the list here and every game follows.
const IDS = ['1494784455871565904', '1357267422369026198', '1358338555549712526']; // the last one is the CMD channel (it replaced the old casino chat)
const mention = IDS.map((id) => `<#${id}>`).join(' or ');
module.exports = { IDS, mention };
