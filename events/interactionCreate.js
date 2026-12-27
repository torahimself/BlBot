const commandHandler = require('../handlers/commandHandler');
const blocklist = require('../utils/blocklist.js');
const shopManager = require('../utils/economy/shopManager.js');
const gameHandler = require('../handlers/gameHandler.js');
const warnHistoryUI = require('../utils/warn/warnHistoryUI.js');
const partyGames = require('../utils/games/index.js');
const economyViews = require('../utils/economy/engine/views.js');
const uiCustomize = require('../utils/ui/customize.js');
const i18n = require('../utils/i18n.js');

const MODAL_COMMANDS = ['editrole'];
const processingBuyRole = new Set();

const { createCustomRole, editRole, getBalance, ROLE_PRICE } = shopManager;

// Game button/modal prefixes — routed to gameHandler
const GAME_BUTTON_PREFIXES = ['coinflip_', 'numberduel_', 'bj_', 'lms_', 'rr_', 'hp_'];
const GAME_MODAL_PREFIXES = ['numberduel_pick_'];

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (await blocklist.gateInteraction(interaction)) return;
    // ---------- AI moderator: the newcomer's private guide (customId "aimod:guide:<userId>") ----------
    if (interaction.isButton() && String(interaction.customId).startsWith('aimod:guide:')) return void await require('../utils/aiMod').handleButton(interaction).catch((err) => console.error('[AiMod] button failed:', err.message));
    // ---------- /embed maker (customId "emb:…") — before the picture replies, so its panel shows the real embed ----------
    if ((interaction.isMessageComponent() || interaction.isModalSubmit()) && String(interaction.customId).startsWith('emb:')) {
      await require('../utils/embedMaker/index.js').handle(interaction).catch(async (err) => {
        console.error('[EmbedMaker] failed:', err);
        const text = { content: '❌ Something went wrong. Please try again.', flags: 64 };
        await (interaction.deferred || interaction.replied ? interaction.followUp(text) : interaction.reply(text)).catch(() => {});
      });
      return;
    }
    // Staff history buttons: real text, never a picture.
    const staffUI = !interaction.isChatInputCommand() && !interaction.isAutocomplete() && /^(warnhist_|jailhist:)/.test(String(interaction.customId));
    // Replies with embeds are sent as pictures in the /profile style (utils/ui/pictureReplies.js).
    if (!interaction.isAutocomplete() && !staffUI) require('../utils/ui/pictureReplies.js').wrap(interaction, interaction.isChatInputCommand() ? commandHandler.commands.get(interaction.commandName) : null);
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

      // Wrong channel: plain text only the member sees, with a link they can tap.
      if (command && command.onlyIn && !command.onlyIn.includes(interaction.channelId)) {
        await interaction.reply({ content: i18n.onlyIn(command.english ? 'en' : i18n.of(interaction), command.onlyIn), flags: 64, textEmbeds: true }).catch(() => {});
        return;
      }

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

      if (interaction.customId.startsWith('jailhist:')) {
        await require('../commands/admin/jailhistory.js').handleButton(interaction);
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

      // --- /trade (utils/economy/trades.js) and /daily (utils/economy/daily.js) ---
      if (interaction.customId.startsWith('trade:') || interaction.customId.startsWith('daily:')) {
        const file = interaction.customId.startsWith('trade:') ? '../utils/economy/trades.js' : '../utils/economy/daily.js';
        try {
          await require(file).handleButton(interaction);
        } catch (err) {
          console.error(`${interaction.customId.split(':')[0]} button failed:`, err);
          const text = { content: T('❌ Something went wrong. Please try again.', '❌ حدث خطأ. حاول مرة أخرى.'), flags: 64 };
          await (interaction.deferred || interaction.replied ? interaction.followUp(text) : interaction.reply(text)).catch(() => {});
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

      // --- Buy Role Modal ---
      if (interaction.customId === 'buyRoleModal') {
        const userId = interaction.user.id;
        await interaction.deferReply({ flags: 64 });     // making a role takes several Discord calls: answer first

        if (processingBuyRole.has(userId)) {
          await interaction.editReply({ content: T('❌ Your role is already being created. Please wait.', '❌ رتبتك قيد الإنشاء بالفعل. انتظر قليلًا.') });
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
              await interaction.editReply({ content: T('❌ Invalid colour. Use #RRGGBB (for example #FF0000).', '❌ لون غير صحيح. استخدم الصيغة #RRGGBB (مثل #FF0000).') });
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
            await interaction.editReply({ content: T('❌ You already own a custom role. Use /myrole to manage it.', '❌ لديك رتبة خاصة بالفعل. استخدم /myrole لإدارتها.') });
            return;
          }

          const isAdmin = interaction.member.permissions.has('Administrator');
          const balance = await getBalance(userId);

          if (!isAdmin && balance < ROLE_PRICE) {
            await interaction.editReply({ content: T(`❌ You need ${ROLE_PRICE} coins. You have ${balance}.`, `❌ تحتاج ${ROLE_PRICE} عملة، ولديك ${balance}.`) });
            return;
          }

          const result = await createCustomRole(interaction, roleName, attachment, colorHex, isAdmin);

          if (result.success) {
            await interaction.editReply({ content: T(`✅ Role **${result.role.name}** created!`, `✅ تم إنشاء الرتبة **${result.role.name}**!`) });
          } else {
            await interaction.editReply({ content: result.message });
          }
        } catch (error) {
          console.error('Error in buyRoleModal:', error);
          try {
            await interaction.editReply({ content: T('❌ Something went wrong. Please try again.', '❌ حدث خطأ غير متوقع. حاول مرة أخرى.') });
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
