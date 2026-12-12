const { SlashCommandBuilder } = require('discord.js');
const { startDuel } = require('../../utils/economy/duelStart.js');

/** A shuffled 52-card deck (Fisher–Yates; sorting with a random comparator is biased). */
function createDeck(rng = Math.random) {
  const suits = ['♠', '♥', '♦', '♣'];
  const faces = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const deck = [];
  for (const suit of suits) {
    for (const face of faces) {
      const value = face === 'A' ? 11 : ['J', 'Q', 'K'].includes(face) ? 10 : parseInt(face, 10);
      deck.push({ display: `${face}${suit}`, value });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('blackjack')
    .setDescription('Challenge someone to a blackjack duel / تحدَّ عضوًا في بلاك جاك')
    .addUserOption(o => o.setName('user').setDescription('Who to challenge / من تتحدى').setRequired(true))
    .addIntegerOption(o => o.setName('bet').setDescription('Bet (empty = free game) / الرهان (فارغ = مجاني)').setRequired(false).setMinValue(1)),

  async execute(interaction) {
    await startDuel(interaction, {
      type: 'blackjack', prefix: 'bj',
      extra: { deck: createDeck(), hands: {}, standing: {}, busted: {} },
      setup: (duel) => {
        for (const id of [duel.initiatorId, duel.targetId]) { duel.hands[id] = []; duel.standing[id] = false; duel.busted[id] = false; }
      },
      text: (T, { a, b, betText }) => T(
        `🃏 ${a} challenges ${b} to **Blackjack** ${betText}!\nGet closer to 21 than your opponent without going over.`,
        `🃏 ${a} يتحدى ${b} في **بلاك جاك** ${betText}!\nاقترب من 21 أكثر من خصمك بدون أن تتجاوزها.`),
    });
  },
  createDeck,
};
