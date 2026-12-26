'use strict';
// /givecoins and /removecoins: change the balance, answer the admin, and DM a record to config.ownerUserId.

const config = require('../../config.js');
const staff = require('../staffText.js');
const { getBalance, updateBalance, spendCoins } = require('./shopManager.js');

const num = (n) => Number(n).toLocaleString('en-US');

async function changeCoins(interaction, sign) {
  if (!interaction.member.permissions.has('Administrator')) return interaction.editReply(staff.fail('You do not have permission to use this command.'));
  const user = interaction.options.getUser('user');
  const amount = interaction.options.getInteger('amount');
  const give = sign > 0;

  if (give) await updateBalance(user.id, amount);
  else if (!(await spendCoins(user.id, amount))) {      // one step, so the balance can't go below zero
    return interaction.editReply(staff.fail(`${staff.who(user.id)} only has **${num(await getBalance(user.id))}** coins, so I cannot remove ${num(amount)}.`));
  }
  const balance = await getBalance(user.id);

  const title = give ? '💰 Coins given' : '💸 Coins removed';
  const color = give ? staff.COLORS.green : staff.COLORS.red;
  const lines = [['Member', staff.who(user.id)], ['Amount', `**${give ? '+' : '-'}${num(amount)}**`], ['Balance now', num(balance)]];
  await interaction.editReply(staff.reply({ title, color, lines }));

  const sent = await require('./engine/notify.js').dm(interaction.client, config.ownerUserId, {
    embeds: [staff.card({ title, color, lines: [['By', staff.who(interaction.user.id)], ...lines, ['Where', `<#${interaction.channelId}>`]] })],
  });
  if (!sent) console.error(`[Coins] could not DM the log to ${config.ownerUserId}: ${interaction.user.id} ${give ? 'gave' : 'removed'} ${amount} (${user.id})`);
}

module.exports = { changeCoins };
