const commandHandler = require('../handlers/commandHandler');
const blocklist = require('../utils/blocklist.js');
const shopManager = require('../utils/economy/shopManager.js');
const { activeTrades, getTrade, cancelTrade } = require('../utils/economy/tradeManager.js');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const gameHandler = require('../handlers/gameHandler.js');
const warnHistoryUI = require('../utils/warn/warnHistoryUI.js');
const partyGames = require('../utils/games/index.js');
const economyViews = require('../utils/economy/engine/views.js');
const uiCustomize = require('../utils/ui/customize.js');
const i18n = require('../utils/i18n.js');

const MODAL_COMMANDS = ['editrole'];
const processingBuyRole = new Set();

const { createCustomRole, editRole, getBalance, ROLE_PRICE, updateBalance, spendCoins } = shopManager;

// Game button/modal prefixes — routed to gameHandler
const GAME_BUTTON_PREFIXES = ['coinflip_', 'numberduel_', 'bj_', 'lms_', 'rr_', 'hp_'];
const GAME_MODAL_PREFIXES = ['numberduel_pick_'];

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (await blocklist.gateInteraction(interaction)) return;
    // ---------- /embed maker (customId "emb:…") — before the picture replies, so its panel shows the real embed ----------
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && String(interaction.customId).startsWith('emb:')) {
      await require('../utils/embedMaker/index.js').handle(interaction).catch(async (err) => {
        console.error('[EmbedMaker] failed:', err);
        const text = { content: '❌ Something went wrong. Please try again.', flags: 64 };
        await (interaction.deferred || interaction.replied ? interaction.followUp(text) : interaction.reply(text)).catch(() => {});
      });
      return;
    }
    // Replies with embeds are sent as pictures in the /profile style (utils/ui/pictureReplies.js).
    if (!interaction.isAutocomplete()) require('../utils/ui/pictureReplies.js').wrap(interaction, interaction.isChatInputCommand() ? commandHandler.commands.get(interaction.commandName) : null);
    if (interaction.isButton() && String(interaction.customId).startsWith('bpic:')) return void await require('../utils/ui/pictureReplies.js').handleButton(interaction);   // ◀ ▶ on a paged picture
    const T = i18n.T(i18n.of(interaction));   // this member's language (/settings)
    if (interaction.isChatInputCommand()) require('../utils/economy/engine/streaks.js').touch(interaction.user.id).catch(() => {});   // any command keeps the daily streak

    // ---------- AUTOCOMPLETE (option lists that fill in as you type, e.g. /gift) ----------
    if (interaction.isAutocomplete()) {
      const command = commandHandler.commands.get(interaction.commandName);
      try {
        if (command && typeof command.autocomplete === 'function') await command.autocomplete(interaction);
        else await interaction.respond([]);
      } catch (error) {
        console.error(`Autocomplete error in ${interaction.commandName}:`, error);
        if (!interaction.responded) await interaction.respond([]).catch(() => {});
      }
      return;
    }

    // ---------- SLASH COMMANDS ----------
    if (interaction.isChatInputCommand()) {
      const command = commandHandler.commands.get(interaction.commandName);
      const isModalCmd = MODAL_COMMANDS.includes(interaction.commandName);

      if (!isModalCmd) {
        try {
          // Commands may set `ephemeral: true` to get a private reply.
          await interaction.deferReply(command && command.ephemeral ? { flags: 64 } : {});
        } catch (error) {
          if (error.code === 10062) {
            console.warn('Interaction expired, cannot defer reply.');
            return;
          }
          console.error('Error deferring reply:', error);
          return;
        }
      }

      if (!command) {
        if (!isModalCmd) {
          await interaction.editReply(T('❌ Command not found!', '❌ الأمر غير موجود!'));
        } else {
          await interaction.reply({ content: T('❌ Command not found!', '❌ الأمر غير موجود!'), flags: 64 });
        }
        return;
      }

      try {
        await command.execute(interaction);
      } catch (error) {
        console.error(`Error executing command ${interaction.commandName}:`, error);
        const failText = T('❌ Something went wrong with this command. Please try again.', '❌ حدث خطأ أثناء تنفيذ الأمر. حاول مرة أخرى.');
        if (!MODAL_COMMANDS.includes(interaction.commandName)) {
          await interaction.editReply({ content: failText, embeds: [], components: [], files: [] }).catch(() => {});
        } else {
          try {
            if (interaction.replied || interaction.deferred) await interaction.followUp({ content: failText, flags: 64 });
            else await interaction.reply({ content: failText, flags: 64 });
          } catch (replyError) {
            console.error('Could not reply to interaction:', replyError);
          }
        }
      }
      return;
    }

    // ---------- PARTY GAMES (buttons, select menus, forms with customId "pg:…") ----------
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && String(interaction.customId).startsWith('pg:')) {
      await partyGames.handleInteraction(interaction);
      return;
    }

    // ---------- /help language button + section menu (customId "help:<lang>:<userId>[:…]") ----------
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && String(interaction.customId).startsWith('help:')) {
      await require('../commands/utility/help.js').handle(interaction).catch((err) => console.error('[Help] failed:', err));
      return;
    }

    // ---------- /settings panel (customId "set:<lang|dm>:<userId>") ----------
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && String(interaction.customId).startsWith('set:')) {
      await require('../commands/utility/settings.js').handle(interaction).catch(async (err) => {
        console.error('[Settings] failed:', err);
        if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: T('❌ Something went wrong.', '❌ حدث خطأ.'), flags: 64 }).catch(() => {});
      });
      return;
    }

    // ---------- SHOP: /buy menu (customId "shop:…") ----------
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && String(interaction.customId).startsWith('shop:')) {
      await require('../utils/economy/buyMenu.js').handle(interaction);
      return;
    }

    // ---------- PICTURE UI: the 🎨 Customize panel (customId "ui:…") ----------
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && String(interaction.customId).startsWith('ui:')) {
      await uiCustomize.handle(interaction);
      return;
    }

    // ---------- SELECT MENUS ----------
    if (interaction.isStringSelectMenu()) {
      if (interaction.customId.startsWith(economyViews.INV_PREFIX)) {
        try {
          await economyViews.handleInventorySelect(interaction);
        } catch (err) {
          console.error('inventory select error:', err);
          if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: T('❌ Something went wrong.', '❌ حدث خطأ.'), flags: 64 }).catch(() => {});
          }
        }
        return;
      }
      try {
        const handled = await warnHistoryUI.handleSelectMenu(interaction);
        if (handled) return;
      } catch (err) {
        console.error('warnHistoryUI.handleSelectMenu error:', err);
      }
      return;
    }

    // ---------- BUTTONS ----------
    if (interaction.isButton()) {

      // Route warning-history buttons to warnHistoryUI
      if (interaction.customId.startsWith('warnhist_')) {
        try {
          const handled = await warnHistoryUI.handleButton(interaction);
          if (handled) return;
        } catch (err) {
          console.error('warnHistoryUI.handleButton error:', err);
        }
        return;
      }

      // Route game buttons to gameHandler
      if (GAME_BUTTON_PREFIXES.some(p => interaction.customId.startsWith(p))) {
        try {
          await gameHandler.handleButton(interaction);
        } catch (err) {
          console.error('gameHandler.handleButton error:', err);
          if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: T('❌ Something went wrong.', '❌ حدث خطأ.'), flags: 64 }).catch(() => {});
          }
        }
        return;
      }

      // --- /event: Top 10 button ---
      if (interaction.customId === 'evt:top' || interaction.customId === 'evt:info') {
        await require('../commands/economy/event.js').handleButton(interaction);
        return;
      }

      // --- Trade Accept ---
      if (interaction.customId.startsWith('trade_accept_')) {
        const tradeId = interaction.customId.slice('trade_accept_'.length);
        const trade = getTrade(tradeId);

        if (!trade) {
          return interaction.reply({ content: T('❌ This trade request is no longer valid (it may have expired).', '❌ طلب التبادل هذا لم يعد صالحًا (ربما انتهى وقته).'), flags: 64 });
        }
        if (trade.targetId !== interaction.user.id) {
          return interaction.reply({ content: T('❌ This trade is not for you.', '❌ هذا التبادل ليس لك.'), flags: 64 });
        }
        if (trade.targetOffer !== null) {
          return interaction.reply({ content: T('❌ You already made an offer for this trade.', '❌ لقد قدّمت عرضك لهذا التبادل بالفعل.'), flags: 64 });
        }

        const modal = new ModalBuilder()
          .setCustomId(`trade_offer_${trade.id}`)
          .setTitle(T('Trade offer', 'عرض التبادل'))
          .addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('offer')
                .setLabel(T('How many coins do you offer?', 'كم عملة تعرض؟'))
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMinLength(1)
            )
          );

        await interaction.showModal(modal);
        return;
      }

      // --- Trade Decline ---
      if (interaction.customId.startsWith('trade_decline_')) {
        const tradeId = interaction.customId.slice('trade_decline_'.length);
        const trade = getTrade(tradeId);

        if (!trade) {
          return interaction.reply({ content: T('❌ This trade no longer exists.', '❌ هذا التبادل لم يعد موجودًا.'), flags: 64 });
        }
        if (trade.targetId !== interaction.user.id) {
          return interaction.reply({ content: T('❌ This trade is not for you.', '❌ هذا التبادل ليس لك.'), flags: 64 });
        }

        cancelTrade(trade.id, 'declined');
        const TT = i18n.T(trade.lang || i18n.of(trade.initiatorId));

        const originalMsg = await interaction.channel.messages.fetch(trade.messageId).catch(() => null);
        if (originalMsg) {
          await originalMsg.edit({ content: TT(`❌ Trade cancelled: <@${interaction.user.id}> declined.`, `❌ أُلغي التبادل: رفض <@${interaction.user.id}>.`), components: [], allowedMentions: { parse: [] } });
        }

        await interaction.reply({ content: T('✅ You declined the trade.', '✅ رفضت التبادل.'), flags: 64 });
        return;
      }

      // --- Trade Cancel (either member, at any point before the coins move) ---
      if (interaction.customId.startsWith('trade_cancel_')) {
        const tradeId = interaction.customId.slice('trade_cancel_'.length);
        const trade = getTrade(tradeId);

        if (!trade) {
          return interaction.reply({ content: T('❌ This trade no longer exists.', '❌ هذا التبادل لم يعد موجودًا.'), flags: 64 });
        }
        if (interaction.user.id !== trade.initiatorId && interaction.user.id !== trade.targetId) {
          return interaction.reply({ content: T('❌ You are not part of this trade.', '❌ أنت لست طرفًا في هذا التبادل.'), flags: 64 });
        }

        cancelTrade(trade.id, 'cancelled');
        const TT = i18n.T(trade.lang || i18n.of(trade.initiatorId));

        const originalMsg = await interaction.channel.messages.fetch(trade.messageId).catch(() => null);
        if (originalMsg) {
          await originalMsg.edit({ content: TT(`🚫 Trade cancelled by <@${interaction.user.id}>. No coins were moved.`, `🚫 ألغى <@${interaction.user.id}> التبادل. لم يُنقل أي شيء.`), components: [], allowedMentions: { parse: [] } }).catch(() => {});
        }

        await interaction.reply({ content: T('✅ You cancelled the trade.', '✅ ألغيت التبادل.'), flags: 64 });
        return;
      }

      // --- Trade Confirm ---
      if (interaction.customId.startsWith('trade_confirm_')) {
        const tradeId = interaction.customId.slice('trade_confirm_'.length);
        const trade = getTrade(tradeId);

        if (!trade) {
          return interaction.reply({ content: T('❌ This trade no longer exists.', '❌ هذا التبادل لم يعد موجودًا.'), flags: 64 });
        }

        const userId = interaction.user.id;
        if (userId !== trade.initiatorId && userId !== trade.targetId) {
          return interaction.reply({ content: T('❌ You are not part of this trade.', '❌ أنت لست طرفًا في هذا التبادل.'), flags: 64 });
        }
        if (trade.targetOffer === null) {
          return interaction.reply({ content: T('⏳ Wait for the other member to make their offer first.', '⏳ انتظر حتى يقدّم العضو الآخر عرضه أولًا.'), flags: 64 });
        }
        const TT = i18n.T(trade.lang || i18n.of(trade.initiatorId));

        const confirmed = trade.confirm(userId);

        if (confirmed) {
          // Coins are only moved if BOTH sides can still afford their offer
          // right now. (Balances used to be checked only when the offers were
          // made, so someone could spend their coins in between and the trade
          // would push them below zero.) Each deduction is atomic; if the
          // second one fails, the first is handed back.
          const initiatorPaid = await spendCoins(trade.initiatorId, trade.initiatorOffer);
          let targetPaid = false;
          if (initiatorPaid) {
            targetPaid = await spendCoins(trade.targetId, trade.targetOffer);
            if (!targetPaid) await updateBalance(trade.initiatorId, trade.initiatorOffer);
          }

          if (!initiatorPaid || !targetPaid) {
            const brokeId = !initiatorPaid ? trade.initiatorId : trade.targetId;
            const failMsg = TT(`❌ Trade cancelled — <@${brokeId}> no longer has enough coins. Nothing was transferred.`, `❌ أُلغي التبادل — لم يعد لدى <@${brokeId}> عملات كافية. لم يُنقل أي شيء.`);
            const failedMsg = await interaction.channel.messages.fetch(trade.messageId).catch(() => null);
            if (failedMsg) await failedMsg.edit({ content: failMsg, components: [], allowedMentions: { parse: [] } }).catch(() => {});
            await interaction.reply({ content: T(`❌ Trade cancelled — <@${brokeId}> no longer has enough coins.`, `❌ أُلغي التبادل — لم يعد لدى <@${brokeId}> عملات كافية.`), flags: 64 });
            return;
          }

          await updateBalance(trade.targetId, trade.initiatorOffer);
          await updateBalance(trade.initiatorId, trade.targetOffer);

          const a = `<@${trade.initiatorId}>`, b = `<@${trade.targetId}>`;
          const successMsg = TT(
            `✅ Trade completed!\n${a} gave **${trade.initiatorOffer}** coins to ${b}\n${b} gave **${trade.targetOffer}** coins to ${a}`,
            `✅ تم التبادل!\n${a} أعطى **${trade.initiatorOffer}** عملة إلى ${b}\n${b} أعطى **${trade.targetOffer}** عملة إلى ${a}`);

          const originalMsg = await interaction.channel.messages.fetch(trade.messageId).catch(() => null);
          if (originalMsg) {
            await originalMsg.edit({ content: successMsg, components: [], allowedMentions: { parse: [] } });
          } else {
            await interaction.channel.send({ content: successMsg, allowedMentions: { parse: [] } });
          }

          await interaction.reply({ content: T('✅ Trade completed!', '✅ تم التبادل!'), flags: 64 });
        } else {
          await interaction.reply({ content: T('✅ You confirmed. Waiting for the other member…', '✅ أكّدت. بانتظار العضو الآخر…'), flags: 64 });
        }
        return;
      }
    }

    // ---------- MODALS ----------
    if (interaction.isModalSubmit()) {

      // Route warning-history edit modal to warnHistoryUI
      if (interaction.customId.startsWith('warnhist_')) {
        try {
          const handled = await warnHistoryUI.handleModal(interaction);
          if (handled) return;
        } catch (err) {
          console.error('warnHistoryUI.handleModal error:', err);
        }
        return;
      }

      // Route game modals to gameHandler
      if (GAME_MODAL_PREFIXES.some(p => interaction.customId.startsWith(p))) {
        try {
          await gameHandler.handleModal(interaction);
        } catch (err) {
          console.error('gameHandler.handleModal error:', err);
          if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: T('❌ Something went wrong.', '❌ حدث خطأ.'), flags: 64 }).catch(() => {});
          }
        }
        return;
      }

      // --- Trade Offer Modal ---
      if (interaction.customId.startsWith('trade_offer_')) {
        const tradeId = interaction.customId.slice('trade_offer_'.length);
        const trade = getTrade(tradeId);

        if (!trade) {
          return interaction.reply({ content: T('❌ This trade no longer exists.', '❌ هذا التبادل لم يعد موجودًا.'), flags: 64 });
        }

        if (interaction.user.id !== trade.targetId) {
          return interaction.reply({ content: T('❌ This trade is not for you.', '❌ هذا التبادل ليس لك.'), flags: 64 });
        }
        const rawOffer = String(interaction.fields.getTextInputValue('offer') || '').trim();
        const targetOffer = require('../utils/games/index.js').parseAmount(rawOffer);   // accepts ١٠٠, 1,000, 2k …

        if (targetOffer === null || !Number.isSafeInteger(targetOffer) || targetOffer < 0) {
          return interaction.reply({ content: T('❌ Invalid amount. Please enter a whole number (0 or more).', '❌ مبلغ غير صحيح. اكتب رقمًا صحيحًا (0 أو أكثر).'), flags: 64 });
        }

        const targetBalance = await getBalance(interaction.user.id);
        if (targetOffer > targetBalance) {
          return interaction.reply({ content: T(`❌ You only have ${targetBalance} coins. You cannot offer ${targetOffer}.`, `❌ لديك ${targetBalance} عملة فقط، لا يمكنك عرض ${targetOffer}.`), flags: 64 });
        }
        if (trade.targetOffer !== null) {
          return interaction.reply({ content: T('❌ You already made an offer for this trade.', '❌ لقد قدّمت عرضك لهذا التبادل بالفعل.'), flags: 64 });
        }

        trade.setTargetOffer(targetOffer);

        const originalMsg = await interaction.channel.messages.fetch(trade.messageId).catch(() => null);
        if (originalMsg) {
          const TT = i18n.T(trade.lang || i18n.of(trade.initiatorId));
          const a = `<@${trade.initiatorId}>`, b = `<@${trade.targetId}>`;
          const tradeSummary = TT(
            `**Trade summary**\n${a} offers: **${trade.initiatorOffer}** coins\n${b} offers: **${trade.targetOffer}** coins\n\nBoth members must click **Confirm trade** below, or either can cancel.`,
            `**ملخص التبادل**\n${a} يعرض: **${trade.initiatorOffer}** عملة\n${b} يعرض: **${trade.targetOffer}** عملة\n\nيجب على العضوين الضغط على **تأكيد التبادل** بالأسفل، ويمكن لأي منهما الإلغاء.`);

          const confirmRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`trade_confirm_${trade.id}`)
              .setLabel(TT('Confirm trade', 'تأكيد التبادل'))
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId(`trade_cancel_${trade.id}`)
              .setLabel(TT('Cancel trade', 'إلغاء التبادل'))
              .setStyle(ButtonStyle.Danger)
          );

          await originalMsg.edit({ content: tradeSummary, components: [confirmRow], allowedMentions: { parse: [] } });
        }

        await interaction.reply({ content: T('✅ Your offer is in. Both members must now click "Confirm trade".', '✅ تم تسجيل عرضك. يجب على العضوين الآن الضغط على "تأكيد التبادل".'), flags: 64 });
        return;
      }

      // --- Buy Role Modal ---
      if (interaction.customId === 'buyRoleModal') {
        const userId = interaction.user.id;

        if (processingBuyRole.has(userId)) {
          await interaction.reply({ content: T('❌ Your role is already being created. Please wait.', '❌ رتبتك قيد الإنشاء بالفعل. انتظر قليلًا.'), flags: 64 });
          return;
        }

        processingBuyRole.add(userId);

        try {
          const roleName = interaction.fields.getTextInputValue('roleName');
          let iconUrl = interaction.fields.getTextInputValue('roleIcon');
          let colorHex = interaction.fields.getTextInputValue('roleColor');
          let attachment = null;

          if (iconUrl && iconUrl.trim() !== '') {
            attachment = { url: iconUrl };
          }

          if (colorHex && colorHex.trim() !== '') {
            const hexRegex = /^#([0-9A-Fa-f]{6})$/;
            if (!hexRegex.test(colorHex)) {
              await interaction.reply({ content: T('❌ Invalid colour. Use #RRGGBB (for example #FF0000).', '❌ لون غير صحيح. استخدم الصيغة #RRGGBB (مثل #FF0000).'), flags: 64 });
              return;
            }
          } else {
            colorHex = '#00FF00';
          }

          const db = require('../utils/economy/database.js');
          const existingRole = await new Promise((resolve) => {
            db.get('SELECT roleId FROM purchased_roles WHERE ownerId = ?', [userId], (err, row) => {
              resolve(row);
            });
          });

          if (existingRole) {
            await interaction.reply({ content: T('❌ You already own a custom role. Use /myrole to manage it.', '❌ لديك رتبة خاصة بالفعل. استخدم /myrole لإدارتها.'), flags: 64 });
            return;
          }

          const isAdmin = interaction.member.permissions.has('Administrator');
          const balance = await getBalance(userId);

          if (!isAdmin && balance < ROLE_PRICE) {
            await interaction.reply({ content: T(`❌ You need ${ROLE_PRICE} coins. You have ${balance}.`, `❌ تحتاج ${ROLE_PRICE} عملة، ولديك ${balance}.`), flags: 64 });
            return;
          }

          const result = await createCustomRole(interaction, roleName, attachment, colorHex, isAdmin);

          if (result.success) {
            await interaction.reply({ content: T(`✅ Role **${result.role.name}** created!`, `✅ تم إنشاء الرتبة **${result.role.name}**!`), flags: 64 });
          } else {
            await interaction.reply({ content: result.message, flags: 64 });
          }
        } catch (error) {
          console.error('Error in buyRoleModal:', error);
          try {
            await interaction.reply({ content: T('❌ Something went wrong. Please try again.', '❌ حدث خطأ غير متوقع. حاول مرة أخرى.'), flags: 64 });
          } catch (replyError) {
            console.error('Could not reply to modal:', replyError);
          }
        } finally {
          processingBuyRole.delete(userId);
        }
        return;
      }

      // --- Edit Role Modal ---
      if (interaction.customId.startsWith('editRoleModal_')) {
        const roleId = interaction.customId.split('_')[1];
        const newName = interaction.fields.getTextInputValue('newName');
        const newIcon = interaction.fields.getTextInputValue('newIcon');
        const newColor = interaction.fields.getTextInputValue('newColor');
        // Older open forms (sent before this update) have no second-colour box.
        let newColor2 = '';
        try { newColor2 = interaction.fields.getTextInputValue('newColor2') || ''; } catch (_) { newColor2 = ''; }

        let attachment = null;
        if (newIcon && newIcon.trim() !== '') {
          attachment = { url: newIcon.trim() };
        }

        const hexRegex = /^#?([0-9A-Fa-f]{6})$/;
        const normHex = (v) => { const m = hexRegex.exec(String(v || '').trim()); return m ? '#' + m[1] : null; };
        let colorHex = null, colorHex2 = null;
        if (newColor && newColor.trim() !== '') {
          colorHex = normHex(newColor);
          if (!colorHex) {
            await interaction.reply({ content: T('❌ Invalid colour. Use #RRGGBB.', '❌ لون غير صحيح. استخدم الصيغة #RRGGBB.'), flags: 64 });
            return;
          }
        }
        if (newColor2 && newColor2.trim() !== '') {
          colorHex2 = normHex(newColor2);
          if (!colorHex2) {
            await interaction.reply({ content: T('❌ Invalid second colour. Use #RRGGBB.', '❌ اللون الثاني غير صحيح. استخدم الصيغة #RRGGBB.'), flags: 64 });
            return;
          }
          if (!colorHex) {
            await interaction.reply({ content: T('❌ Fill in the first colour too for a gradient (or use **/rolecolor**).', '❌ اكتب اللون الأول أيضًا للتدرّج (أو استخدم **/rolecolor**).'), flags: 64 });
            return;
          }
        }

        // Role edits can take a few seconds (several Discord calls) — defer so the form never times out.
        await interaction.deferReply({ flags: 64 });
        const result = await editRole(interaction, roleId, newName ? newName.trim() : null, attachment, colorHex, colorHex2);
        await interaction.editReply({ content: result.message, allowedMentions: { parse: [] } });
        return;
      }
    }
  },
};
