'use strict';
// The CMD channel: every economy command (/buy, /daily, /quest, /gift, /trade, /myrole, /editrole,
// /rolecolor, /addmember, /removemember, /extendrole) works only here, and every
// "use this in …" message points here. Matched by ID, so renaming the channel changes nothing.
// The old casino chat and casino shop channels are gone.
const ID = '1358338555549712526';
module.exports = { ID, IDS: [ID], mention: `<#${ID}>` };
