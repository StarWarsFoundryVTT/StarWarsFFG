import {xpLogEarn} from "./helpers/actor-helpers.js";
import ActorHelpers from "./helpers/actor-helpers.js";
import {
  MOTIVATION_KINDS, buildFromParty, clearTriggers, createTable, getParty, getTable, openApplyDialog, rollTable,
  setTable, staleness, triggeredActor,
} from "./helpers/motivation-triggers.js";

const CanvasLayerClass = foundry?.canvas?.layers?.CanvasLayer || CanvasLayer;
export class GroupManagerLayer extends CanvasLayerClass {
  constructor() {
    super();
  }

  static get layerOptions() {
    return foundry.utils.mergeObject(super.layerOptions, {
      canDragCreate: false,
    });
  }
  /* -------------------------------------------- */
  /*  Methods
  /* -------------------------------------------- */

  activate() {
    super.activate();
  }

  deactivate() {
    super.deactivate();
  }

  async draw() {
    super.draw();
  }

  /* -------------------------------------------- */
}

export class GroupManager extends FormApplication {
  constructor(options) {
    super();
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ["starwarsffg", "form", "group-manager"],
      closeOnSubmit: false,
      submitOnChange: true,
      submitOnClose: true,
      popOut: true,
      editable: game.user.isGM,
      resizable: true,
      width: 330,
      height: 900,
      template: "systems/starwarsffg/templates/group-manager.html",
      id: "group-manager",
      title: "Group Manager",
    });
  }

  /* -------------------------------------------- */

  /**
   * Obtain module metadata and merge it with game settings which track current module visibility
   * @return {Object}   The data provided to the template when rendering the form
   */
  getData() {
    const pcListMode = game.settings.get("starwarsffg", "pcListMode");
    const players = game.users.contents.filter((u) => {
    const isValidUser = !u.isGM || game.settings.get("starwarsffg", "GMCharactersInGroupManager");
    //if active mode is selected, only return users actively playing a character, otherwise return all valid users
    if (pcListMode === "active") {
      return isValidUser && u.active;
    }
    return isValidUser;
    });
    if (players.length > 0) {
      players.connected = true;
    }
    const characters = getParty();

    const dPool = { light: game.settings.get("starwarsffg", "dPoolLight"), dark: game.settings.get("starwarsffg", "dPoolDark") };
    const initiative = CONFIG.Combat.initiative.formula;
    const isGM = game.user.isGM;
    const theme = CONFIG.FFG.theme;
    if (!isGM) this.position.height = 470;

    const labels = {
      light: game.settings.get("starwarsffg", "destiny-pool-light"),
      dark: game.settings.get("starwarsffg", "destiny-pool-dark"),
    };
    const motivations = MOTIVATION_KINDS.map((kind) => this._motivationData(kind, characters, isGM));

    return { dPool, players, initiative, isGM, pcListMode, characters, motivations, theme, labels };
  }

  /**
   * What the group manager shows for one kind's table: its rows, and for the GM the table picker
   */
  _motivationData(kind, party, isGM) {
    const table = getTable(kind);
    const visible = isGM || table?.testUserPermission(game.user, "OBSERVER");
    if (!visible) {
      return { kind, visible: false };
    }
    const results = table ? table.results.contents.sort((a, b) => a.range[0] - b.range[0]) : [];
    const rows = results.map((result) => ({
      range: result.range[0] === result.range[1] ? result.range[0] : `${result.range[0]}-${result.range[1]}`,
      name: result.name || result.description,
      actor: triggeredActor(kind, result)?.name ?? "",
    }));
    const stale = table ? staleness(kind, table, party) : null;
    const tables = game.tables.contents.map((t) => ({ uuid: t.uuid, name: t.name }));
    return {
      kind,
      visible: true,
      title: `SWFFG.${kind === "obligation" ? "ObligationTable" : "DutyTable"}`,
      table: table ? { uuid: table.uuid, name: table.name } : null,
      tables,
      rows,
      stale: stale && game.i18n.format("SWFFG.MotivationTrigger.Stale", stale),
    };
  }

  /* -------------------------------------------- */

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);

    // Everything below here is only needed if the sheet is editable
    if (!this.options.editable) return;

    // Flip destiny pool DARK to LIGHT
    html.find(".destiny-flip-dtl").click((ev) => {
      let LightPool = this.form.elements["dPool.light"].value;
      let DarkPool = this.form.elements["dPool.dark"].value;
      if (DarkPool > 0) {
        LightPool++;
        DarkPool--;
        this.form.elements["dPool.light"].value = LightPool;
        this.form.elements["dPool.dark"].value = DarkPool;
      }
    });

    // Flip destiny pool LIGHT to DARK
    html.find(".destiny-flip-ltd").click((ev) => {
      let LightPool = this.form.elements["dPool.light"].value;
      let DarkPool = this.form.elements["dPool.dark"].value;
      if (LightPool > 0) {
        LightPool--;
        DarkPool++;
        this.form.elements["dPool.light"].value = LightPool;
        this.form.elements["dPool.dark"].value = DarkPool;
      }
    });

    // Listen for initiative dropdown change and update initiative formula accordingly.
    html.find(".initiative-mode").change((ev) => {
      const init_value = ev.target.value.charAt(0).toLowerCase();
      game.settings.set("starwarsffg", "initiativeRule", init_value);
      ui.notifications.info(`Initiative mode changed to: ${ev.target.value}`);
    });

    // Add individual character to combat tracker.
    html.find(".add-to-combat").click((ev) => {
      const character = ev.currentTarget.dataset.character;
      this._addCharacterToCombat(character, game.combat);
    });
    // Add all characters to combat tracker.
    html.find(".group-to-combat").click((ev) => {
      const characters = [];
      const groupmanager = document.getElementById("group-manager");
      const charlist = groupmanager.querySelectorAll('tr[class="player-character"]');
      const tokens = canvas.tokens.controlled;
      charlist.forEach((element) => {
        characters.push(element.dataset["character"]);
      });
      this._addGroupToCombat(characters, tokens, game.combat);
    });

    // Add XP to individual character.
    html.find(".add-XP").click((ev) => {
      const character = ev.currentTarget.dataset.character;
      const c = game.actors.get(character);
      this._grantXP(c);
    });
    // Add XP to all characters.
    html.find(".bulk-XP").click((ev) => {
      const characters = [];
      const groupmanager = document.getElementById("group-manager");
      const charlist = groupmanager.querySelectorAll('tr[class="player-character"]');
      charlist.forEach((element) => {
        characters.push(element.dataset["character"]);
      });
      this._bulkXP(characters);
    });

    // Obligation and Duty tables (#1590)
    const kindOf = (ev) => ev.currentTarget.closest("[data-kind]").dataset.kind;
    html.find(".motivation-table-select").change(async (ev) => {
      await setTable(kindOf(ev), ev.currentTarget.value);
    });
    html.find(".motivation-create").click(async (ev) => {
      await createTable(kindOf(ev), getParty());
    });
    html.find(".motivation-open").click((ev) => {
      getTable(kindOf(ev))?.sheet.render(true);
    });
    html.find(".motivation-build").click(async (ev) => {
      const kind = kindOf(ev);
      const table = getTable(kind);
      if (table) {
        await buildFromParty(kind, table, getParty());
      }
    });
    html.find(".motivation-roll").click(async (ev) => {
      const kind = kindOf(ev);
      const table = getTable(kind);
      if (table) {
        await rollTable(kind, table);
      }
    });
    html.find(".motivation-manual").click((ev) => {
      openApplyDialog(kindOf(ev), getParty());
    });
    html.find(".motivation-clear").click(() => {
      clearTriggers();
    });

    // Open character sheet on row click.
    html.find(".player-character").click((ev) => {
      if (!$(ev.target).hasClass("fas") && ev.target.localName !== "button") {
        const li = $(ev.currentTarget);
        const actorId = li.data("character");
        const actor = game.actors.get(actorId);
        if (actor?.sheet) {
          actor.sheet.render(true);
        }
      }
    });
  }

  /**
   * This method is called upon form submission after form data is validated
   * @param event {Event}       The initial triggering submission event
   * @param formData {Object}   The object of validated form data with which to update the object
   * @private
   */
  _updateObject(event, formData) {
    const formDPool = foundry.utils.expandObject(formData).dPool || {};
    game.settings.set("starwarsffg", "dPoolLight", formDPool.light);
    game.settings.set("starwarsffg", "dPoolDark", formDPool.dark);
    return formData;
  }

  async _addGroupToCombat(characters, targets, cbt) {
    await this._setupCombat(cbt);
    let tokens = targets.filter((t) => !t.inCombat);
    await Promise.all(
      characters.map(async (c) => {
        let token = await this._getCharacterToken(game.actors.get(c));
        if (token) {
          if (!token._controlled && !token.inCombat) {
            tokens.push(token);
          }
        } else {
          ui.notifications.warn(`${c.name} has no active Token in the current scene.`);
        }
      })
    );
    const createData = tokens.map((t) => {
      return { tokenId: t.id };
    });
    await game.combat.createEmbeddedDocuments('Combatant', createData);
  }

  async _addCharacterToCombat(character, cbt) {
    await this._setupCombat(cbt);
    let token = await this._getCharacterToken(game.actors.get(character));
    if (token && !token.inCombat) {
        await game.combat.createEmbeddedDocuments('Combatant', [{ tokenId: token.id }]);
      //await game.combat.createCombatant({ tokenId: token.id });
    } else {
      ui.notifications.warn(`User has no active Token in the current scene.`);
    }
  }

  async _getCharacterToken(character) {
    let activeTokens = character.getActiveTokens();
    return activeTokens.length ? activeTokens[0] : null;
  }

  async _setupCombat(cbt) {
    // If no combat encounter is active, create one.
    if (!cbt) {
      cbt = await Combat.create({scene: canvas.scene.id, active: true});
    }
  }

  async _grantXP(character) {
    if (character?.type !== "character") {
      return;
    }
    const id = foundry.utils.randomID();
    const description = game.i18n.localize("SWFFG.GrantXPTo") + ` ${character.name}...`;
    const content = await foundry.applications.handlebars.renderTemplate("systems/starwarsffg/templates/grant-xp.html", {
      id,
    });

    new Dialog({
      title: description,
      content,
      buttons: {
        one: {
          icon: '<i class="fas fa-check"></i>',
          label: game.i18n.localize("SWFFG.GrantXP"),
          callback: async () => {
            // read the inputs first since the dialog closes while effects are being suspended
            const container = document.getElementById(id);
            const amount = container.querySelector('input[name="amount"]');
            const note = container.querySelector('input[name="note"]').value;
            const state = await ActorHelpers.beginEditMode(character, true);
            const available = +character.system.experience.available + +amount.value;
            const total = +character.system.experience.total + +amount.value;
            character.update({ ["system.experience.total"]: +character.system.experience.total + +amount.value });
            character.update({ ["system.experience.available"]: +character.system.experience.available + +amount.value });
            await xpLogEarn(character, amount.value, available, total, note);
            await ActorHelpers.endEditMode(character, state, true);
            ui.notifications.info(`Granted ${amount.value} XP to ${character.name}.`);
          },
        },
        two: {
          icon: '<i class="fas fa-times"></i>',
          label: game.i18n.localize("SWFFG.Cancel"),
        },
      },
    }).render(true);
  }

  async _bulkXP(characters) {
    const id = foundry.utils.randomID();
    const description = game.i18n.localize("SWFFG.GrantXPToAllCharacters");
    const content = await foundry.applications.handlebars.renderTemplate("systems/starwarsffg/templates/grant-xp.html", {
      id,
    });

    new Dialog({
      title: description,
      content,
      buttons: {
        one: {
          icon: '<i class="fas fa-check"></i>',
          label: game.i18n.localize("SWFFG.GrantXP"),
          callback: async () => {
            const container = document.getElementById(id);
            const amount = container.querySelector('input[name="amount"]');
            const note = container.querySelector('input[name="note"]').value;
            for (const c of characters) {
              const character = game.actors.get(c);
              if (character?.type !== "character") {
                continue;
              }
              const state = await ActorHelpers.beginEditMode(character, true);
              const available = +character.system.experience.available + +amount.value;
              const total = +character.system.experience.total + +amount.value;
              character.update({ ["system.experience.total"]: +character.system.experience.total + +amount.value });
              character.update({ ["system.experience.available"]: +character.system.experience.available + +amount.value });
              await xpLogEarn(character, amount.value, available, total, note);
              await ActorHelpers.endEditMode(character, state, true);
              ui.notifications.info(`Granted ${amount.value} XP to ${character.name}.`);
            }
          },
        },
        two: {
          icon: '<i class="fas fa-times"></i>',
          label: game.i18n.localize("SWFFG.Cancel"),
        },
      },
    }).render(true);
  }
}

// Catch updates to connected players and update the group manager window if necessary.
Hooks.on("renderPlayerList", (playerList) => {
  renderGroupManager();
});
// Catch updates to actors and update the group manager window if necessary.
Hooks.on("updateActor", (actor, data, options, id) => {
  renderGroupManager();
});
/** Re-renders the group manager, if it's open */
export function renderGroupManager() {
  Object.values(ui.windows).find((app) => app instanceof GroupManager)?.render();
}

// Table rows and Obligation items feed the Obligation and Duty panels
for (const hook of [
  "createTableResult", "updateTableResult", "deleteTableResult", "updateRollTable", "deleteRollTable",
  "createItem", "updateItem", "deleteItem",
]) {
  Hooks.on(hook, (document) => {
    if (document.documentName === "Item" && document.type !== "obligation") {
      return;
    }
    renderGroupManager();
  });
}
Hooks.on("renderActorSheet", (actor, data, options, id) => {
  renderGroupManager();
});
