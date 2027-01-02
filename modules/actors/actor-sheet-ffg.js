/**
 * Extend the basic ActorSheet with some very simple modifications
 * @extends {ActorSheet}
 */
import PopoutEditor from "../popout-editor.js";
import {confirmDeletes} from "../helpers/delete-confirmation.js";
import DiceHelpers from "../helpers/dice-helpers.js";
import ActorOptions from "./actor-ffg-options.js";
import ImportHelpers from "../importer/import-helpers.js";
import ModifierHelpers from "../helpers/modifiers.js";
import ActorHelpers, {xpLogEarn, xpLogSpend} from "../helpers/actor-helpers.js";
import ItemHelpers from "../helpers/item-helpers.js";
import EmbeddedItemHelpers from "../helpers/embeddeditem-helpers.js";
import EffectHelpers from "../helpers/effects.js";
import {
  change_role,
  deregister_crew,
  build_crew_roll,
  updateRoles,
  handlePilotCheck,
  buildPilotRoll
} from "../helpers/crew.js";
import {DicePoolFFG} from "../dice/pool.js";
import {get_dice_pool} from "../helpers/dice-helpers.js";
import {itemPillHover} from "../swffg-main.js";

const { DialogV2 } = foundry.applications.api;
const { renderTemplate } = foundry.applications.handlebars;
const { mergeObject } = foundry.utils;

export class ActorSheetFFG extends foundry.appv1.sheets.ActorSheet {
  constructor(...args) {
    super(...args);
    /**
     * Track the set of filters which are applied
     * @type {Set}
     */
    this._filters = {
      skills: new Set(),
    };
    this.object.setFlag("starwarsffg", "config.enableEditMode", false);
    this.object.setFlag("starwarsffg", "config.editModeActor", "");
  }

  pools = new Map();

  /** @override */
  async close(options) {
    const closed = await super.close(options);
    // edit mode does not survive the sheet (see the constructor), so restore the effects it suspended
    if (this.actor?.suspendedEffects) {
      await ActorHelpers.endEditMode(this.actor);
      // a deleted actor closes its own sheet and has no flags left to clear
      if (fromUuidSync(this.actor.uuid)) {
        await this.actor.setFlag("starwarsffg", "config.enableEditMode", false);
        await this.actor.setFlag("starwarsffg", "config.editModeActor", "");
      }
    }
    return closed;
  }

  /** @override */
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ["starwarsffg", "sheet", "actor"],
      template: "systems/starwarsffg/templates/actors/ffg-character-sheet.html",
      width: 710,
      height: 650,
      tabs: [{ navSelector: ".sheet-tabs", contentSelector: ".sheet-body", initial: "characteristics" }],
      scrollY: [".tableWithHeader", ".tab", ".skillsGrid", ".skillsTablesGrid"],
    });
  }

  /** @override */
  get template() {
    const path = "systems/starwarsffg/templates/actors";
    return `${path}/ffg-${this.actor.type}-sheet.html`;
  }

  /** @override */
  async _onDropItem(event, data) {
    if(!this.actor.verifyEditModeIsNotEnabled()) return false;

    if (data?.type === "Item") {
      // this is the stock implementation, except that we do not pass "true" to item.toObject
      if ( !this.actor.isOwner ) return false;
      const item = await Item.implementation.fromDropData(data);
      // do not Draw values from the underlying data source rather than transformed values - we want to use adjusted values
      const itemData = item.toObject(false);
      // prepared effects carry derived durations (Infinity) that fail validation, so they come from the source
      itemData.effects = item.toObject().effects;

      // Handle item sorting within the same Actor
      if ( this.actor.uuid === item.parent?.uuid ) return this._onSortItem(event, itemData);

      if (["character", "minion", "rival"].includes(this.actor.type) && itemData.type === "itemmodifier") {
        ui.notifications.warn("You cannot add Item Modifiers directly to actors.");
        return false;
      }

      if (this.actor.type === "character" && itemData.type === "species") {
        // add starting XP from species
        const curAvailable = parseInt(this.actor.system?.experience?.available);
        const curTotal = parseInt(this.actor.system?.experience?.total);
        const startingXP = parseInt(itemData.system?.startingXP);
        await this.actor.update(
          {
            system: {
              experience: {
                available: curAvailable + startingXP,
                total: curTotal + startingXP,
              }
            }
          }
        );
        await xpLogEarn(this.actor, startingXP, curAvailable + startingXP, curTotal + startingXP, game.i18n.format("SWFFG.GrantXPSpecies", {species: itemData.name}) );
      }

      if (this.actor.type === "character" && ["talent", "specialization", "signatureability", "forcepower"].includes(itemData.type)) {
        const cost = await this.calcPurchasePrice(itemData);
        const availableXP = this.actor.system.experience.available;
          new Dialog(
            {
              title: game.i18n.format("SWFFG.DragDrop.Title", {cost: cost, talent: itemData.name}),
              buttons: {
                purchase: {
                  icon: '<i class="fas fa-hourglass"></i>',
                  label: (cost <= availableXP) ? game.i18n.localize("SWFFG.DragDrop.PurchaseItem") : game.i18n.localize("SWFFG.DragDrop.UnableToPurchase"),
                  disabled: (cost <= availableXP) ? false : true,
                  callback: async (that) => {
                    if (!this.actor.verifyEditModeIsNotEnabled()) return false;
                    if (cost >= 0 && cost <= availableXP) {
                      if (cost >= 0) {
                        const AEState = await ActorHelpers.beginEditMode(this.actor, true);
                        const updatedAvailableXP = this.actor.system.experience.available;
                        await this.object.update({
                          system: {
                            experience: {
                              available: updatedAvailableXP - cost,
                            }
                          }
                        });
                        await xpLogSpend(
                          this.actor, `${game.i18n.localize("SWFFG.DragDrop.XPLog")} ${itemData.type} ${itemData.name}`,
                          cost,
                          this.actor.system.experience.available,
                          this.actor.system.experience.total
                        );
                        await ActorHelpers.endEditMode(this.actor, AEState, true);
                        return this._onDropItemCreate(itemData);
                      }
                    } else {
                      ui.notifications.warn(game.i18n.localize("SWFFG.DragDrop.NotEnoughXP"));
                      return false;
                    }
                  },
                },
                grant: {
                  icon: '<i class="fas fa-recycle"></i>',
                  label: game.i18n.localize("SWFFG.DragDrop.GrantItem"),
                  callback: async (that) => {
                    const messageData = {
                      speaker: `${this.actor.name}`,
                      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
                      content: `${this.actor.name} granted ${itemData.type} ${itemData.name} for free`,
                      whisper: ChatMessage.getWhisperRecipients("GM"),
                    }

                    ChatMessage.create(messageData);
                    return this._onDropItemCreate(itemData);
                  }
                },
              },
            },
          {
            classes: ["dialog", "starwarsffg"],
          }
        ).render(true);
        return false;
      }

      if (Object.keys(itemData).includes("effects") && ["armour", "weapon"].includes(itemData.type)) {
        // make sure all non-inherent AEs are disabled on the item before the drag-and-drop
        for (const effect of itemData.effects) {
          if (effect.name !== "(inherent)") {
            effect.disabled = true;
          }
        }
      }

      // a new item dropped onto a row of its own kind takes that row's place in the list
      const row = event.target?.closest(".items-list > [data-item-id]");
      const target = this.actor.items.get(row?.dataset.itemId);
      const place = target?.type === itemData.type;

      // Create the owned item
      const created = await this._onDropItemCreate(itemData);
      if (place && created?.length) await this._sortItemInto(row, created[0], true);

      // items dragged off another actor's sheet are moved, not copied - but only once the copy exists
      if (data.ffgTransfer && created?.length) {
        try {
          await item.delete();
        } catch (err) {
          CONFIG.logger.error(`Error removing item from the actor it was transferred from.`, err);
        }
      }

      return created;
    } else {
      return super._onDropItem(event, data);
    }
  }

  async calcPurchasePrice(itemData) {
    let cost = 0;
    if (itemData.type === "specialization") {
      // check if the specialization is in career
      const career = this.actor.items.find(i => i.type === "career");
      if (career) {
        const inCareerSpecializations = Object.values(career?.system?.specializations) || [];
        let inCareer = false;
        for (const careerSpecialization of inCareerSpecializations) {
          if (careerSpecialization.name === itemData.name) {
            inCareer = true;
            break;
          }
        }
        const specializationCount = (this.actor.items.filter(i => i.type === "specialization") || []).length;
        cost = (specializationCount + 1) * 10;
        if (!inCareer && !itemData.system.universal) {
          cost += 10;
        }
        return cost;
      } else {
        return -1;
      }
    } else if (itemData.type === "talent" && game.settings.get("starwarsffg", "dicetheme") === "genesys") {
      const talents = this.actor.talentList.filter(i => i.name === itemData.name);
        if (talents.length > 0) {
          cost = Math.min((talents[0].tier + 1), 5) * 5;
        } else cost = itemData.system.tier * 5;
      return cost;
    } else if (itemData.type === "signatureability") {
      return itemData.system.base_cost;
    } else if (itemData.type === "forcepower") {
      return itemData.system.base_cost;
    }
    return -1;
  }

  /* -------------------------------------------- */

  /** @override */
  async getData(options) {
    const data = await super.getData();
    data.classType = this.constructor.name;

    // Compatibility for Foundry 0.8.x with backwards compatibility (hopefully) for 0.7.x
    const actorData = this.actor.toObject(false);
    data.actor = actorData;
    data.data = actorData.system;
    data.talentList = this.actor.talentList;
    data.rollData = this.actor.getRollData.bind(this.actor);

    data.token = this.token;
    data.items = this.actor.items.contents.sort((a, b) => (a.sort || 0) - (b.sort || 0));

    if (options?.action === "update" && this.object.compendium) {
      data.item = foundry.utils.mergeObject(data.actor, options.data);
    }

    data.dtypes = ["String", "Number", "Boolean"];
    for (let attr of Object.values(data.data.attributes)) {
      attr.isCheckbox = attr.dtype === "Boolean";
    }
    data.FFG = CONFIG.FFG;

    let autoSoakCalculation = true;

    if (typeof this.actor.flags?.starwarsffg?.config?.enableAutoSoakCalculation === "undefined") {
      autoSoakCalculation = game.settings.get("starwarsffg", "enableSoakCalc");
    } else {
      autoSoakCalculation = this.actor.flags?.starwarsffg?.config?.enableAutoSoakCalculation;
    }

    data.settings = {
      enableSoakCalculation: autoSoakCalculation,
      enableCriticalInjuries: this.actor.flags?.starwarsffg?.config?.enableCriticalInjuries,
      currencyName: game.settings.get("starwarsffg", "currency-name"),
    };

    // Establish sheet width and height using either saved persistent values or default values defined in swffg-config.js
    this.position.width = this.sheetWidth || CONFIG.FFG.sheets.defaultWidth[this.actor.type];
    this.position.height = this.sheetHeight || CONFIG.FFG.sheets.defaultHeight[this.actor.type];

    switch (this.actor.type) {
      case "character":
      case "nemesis":
      case "rival":
        if (data.limited) {
          this.position.height = 165;
        }
        // we need to update all specialization talents with the latest talent information
        if (!this.actor.flags.starwarsffg?.loaded && this.actor.type !== "rival") {
          // TODO: is this actually needed?
          await this._updateSpecialization(data);
          await this.object._prepareCharacterData(data);
        }

        if (data.data.stats.credits.value > 999) {
          data.data.stats.credits.value = data.data.stats.credits.value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        }
        data.data.enrichedBio = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.biography, {secrets: !data.limited});
        data.data.general.enrichedNotes = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.general?.notes) || "";
        data.data.general.enrichedFeatures = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.general?.features) || "";
        data.maxAttribute = game.settings.get("starwarsffg", "maxAttribute");
        data.obligationItems = {
          obligations: data.items.filter(i => i.system?.type === "obligation"),
          duties: data.items.filter(i => i.system?.type === "duty"),
          moralities: data.items.filter(i => i.system?.type === "morality"),
        };
        break;
      case "vehicle":
        data.data.enrichedBio = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.biography);
        // add the crew to the items of the vehicle
        data.crew = [];
        // look up the flag data
        const crew = this.actor.getFlag('starwarsffg', 'crew');
        if (crew) {
          for (let i = 0; i < crew.length; i++) {
            try {
              // iterate over the crew members in the flag data
              const actor = game.actors.get(crew[i].actor_id);
              // pull the image from the actor to display it
              const img = actor?.img || 'icons/svg/mystery-man.svg';

              // add them to the items, so we can render them on the sheet
              let roll;
              if (actor) {
                if (crew[i].role !== "Pilot") {
                  roll = build_crew_roll(this.actor.id, crew[i].actor_id, crew[i].role);
                } else {
                  roll = (await buildPilotRoll(this.actor.id, crew[i].actor_id, 0)).renderPreview().innerHTML;
                }
              } else {
                deregister_crew(this.actor, crew[i].actor_id, crew[i].role);
              }
              if (!roll) {
                roll = 'N/A';
              }
              data.crew.push({
                'type': 'shipcrew',
                'id': crew[i].actor_id,
                'name': crew[i].actor_name,
                'role': crew[i].role,
                'img': img,
                'roll': roll,
                'link': crew[i]?.link,
              });
            } catch (e) {
              data.crew.push({
                'type': 'shipcrew',
                'id': crew[i].actor_id,
                'name': crew[i].actor_name,
                'role': crew[i].role,
                'img': '',
                'roll': '(broken role)',
                'link': '',
              });
            }
          }
        }
        break;
      case "homestead":
        data.data.enrichedBio = await foundry.applications.ux.TextEditor.enrichHTML(this.actor.system.biography);
        break;
      default:
    }

    if (this.actor.type !== "vehicle" && this.actor.type !== "homestead") {
      // Filter out skills that are not custom (manually added) or part of the current system skill list
      Object.keys(data.data.skills)
      .filter(s => !data.data.skills[s].custom && !CONFIG.FFG.skills[s])
      .forEach(s => delete data.data.skills[s]);

      // not carried by Data Model, so read off the actor itself
      data.data.skilltypes = this.actor.system.skilltypes;
      data.data.skilllist = this._createSkillColumns(data);
    }

    if (this.actor.flags?.starwarsffg?.xpLog) {
      data.xpLog = this.object.getFlag("starwarsffg", "xpLog") || [];
    }

    data.actor.items = ActorSheetFFG.sortForActorSheet(data.actor.items);
    const editModeEnabled = this.object.getFlag("starwarsffg", "config.enableEditMode");
    const editModeActor = this.object.getFlag("starwarsffg", "config.editModeActor");
    data.disabled = !(editModeEnabled && editModeActor === game.user.id);

    data.modTypeSelected = "all"; // TODO: should this be something else?
    data.modifierTypes = CONFIG.FFG.allowableModifierTypes;
    data.modifierChoices = CONFIG.FFG.allowableModifierChoices;

    // read off AEs the actor rather than the copy above: prepareDerivedData
    // builds this list, and a Data Model's toObject() carries only the fields it declares
    data.effects = this.actor.system.effects.map(EffectHelpers.transformEffects);
    // a mount's speed and handling are derived too, so they are missing from that copy as well
    if (["character", "nemesis", "rival", "minion"].includes(this.actor.type)) {
      data.data.stats.speed = this.actor.system.stats.speed;
      data.data.stats.handling = this.actor.system.stats.handling;
    }

    return data;
  }

  /**
   * Sorts actor items by name so that they are presented in a constant order
   * @param items
   * @returns {*}
   */
  static sortForActorSheet(items) {
    return items.sort(function(a, b) {
       return a.name.localeCompare(b.name);
    });
  }

  /** @override */
  _onSortItem(event, itemData) {
    const row = event.target?.closest(".items-list > [data-item-id]");
    const rows = Array.from(row?.parentElement.children ?? []);
    const own = rows.find((el) => el.dataset.itemId === itemData._id);
    // only within its own list, so a weapon can't be sorted in among the armour
    if (!own || own === row) return;
    // core judges direction by sort values, which are all 0 until a list is first sorted, so use the rows instead
    return this._sortItemInto(row, this.actor.items.get(itemData._id), rows.indexOf(own) > rows.indexOf(row));
  }

  /**
   * Core's sort of an item into the list holding the given row, before or after that row
   * @param {HTMLElement} row - the item row dropped onto
   * @param {Item} source - the item being placed
   * @param {boolean} sortBefore
   */
  async _sortItemInto(row, source, sortBefore) {
    const items = this.actor.items;
    const listed = Array.from(row.parentElement.children, (el) => items.get(el.dataset.itemId));
    const siblings = listed.filter((item) => item && item !== source);
    const target = items.get(row.dataset.itemId);
    const sorted = foundry.utils.performIntegerSort(source, {target, siblings, sortBefore});
    return this.actor.updateEmbeddedDocuments("Item", sorted.map((u) => ({...u.update, _id: u.target.id})));
  }

  /* -------------------------------------------- */

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);
    confirmDeletes(html[0]);
    // convert jquery element to HTMLElement for usage with Foundry calls
    const htmlElement = html.get(0);

    // Activate tabs
    let tabs = html.find(".tabs");
    let initial = this._sheetTab;
    new foundry.applications.ux.Tabs(tabs, {
      initial: initial,
      callback: (clicked) => {
        this._sheetTab = clicked.data("tab");
      },
    });

    html.find(".alt-tab").click((ev) => {
      const item = $(ev.currentTarget);
      this._tabs[0].activate(item.data("tab"));
    });

    html.find(".popout-editor").on("mouseover", (event) => {
      $(event.currentTarget).find(".popout-editor-button").show();
    });
    html.find(".popout-editor").on("mouseout", (event) => {
      $(event.currentTarget).find(".popout-editor-button").hide();
    });
    html.find(".popout-editor .popout-editor-button").on("click", this._onPopoutEditor.bind(this));

    // Setup dice pool image and hide filtered skills
    // build the sheet data once rather than per skill; it grows with every purchase effect
    const sheetData = this.getData({});
    html.find(".skill").each(async (_, elem) => {
      await DiceHelpers.addSkillDicePool(await sheetData, elem);
      const filters = this._filters.skills;
    });

    // Everything below here is only needed if the sheet is editable
    if (!this.isEditable) return;

    if (Hooks.events.preCreateItem === undefined) {
      Hooks.on("preCreateItem", (item, createData, options, userId) => {
        // Save persistent sheet height and width for future use.
        this.sheetWidth = this.position.width;
        this.sheetHeight = this.position.height;

        // Check that we are dealing with an Embedded Document
        if (item.isEmbedded && item.parent.documentName === "Actor") {
          const actor = item.actor
          // we only allow one species and one career, find any other species and remove them.
          if (item.type === "species" || item.type === "career") {
            if (["character", "nemesis", "rival"].includes(actor.type)) {
              const itemToDelete = actor.items.filter((i) => (i.type === item.type) && (i.id !== item.id));
              itemToDelete.forEach((i) => {
                actor.items.get(i.id).delete();
              });
            } else if (actor.type === "minion") {
              ui.notifications.warn(`Item type '${item.type}' cannot be added to 'minion' actor types.`);
              return false;
            }
          }

          // Critical Damage can only be added to "vehicle" actors and Critical Injury can only be added to "character" actors.
          if (item.type === "criticaldamage" && actor.type !== "vehicle") {
            ui.notifications.warn("Critical Damage can only be added to 'vehicle' actor types.");
            return false;
          }
          if (item.type === "criticalinjury" && !["character", "nemesis", "rival"].includes(actor.type)) {
            ui.notifications.warn("Critical Injuries can only be added to 'character' actor types.");
            return false;
          }

          // Prevent adding of character data type items to vehicles
          if (["career", "forcepower", "talent", "signatureability", "specialization", "species", "ability"].includes(item.type.toString()) && actor.type === "vehicle") {
            ui.notifications.warn(`Item type '${item.type}' cannot be added to 'vehicle' actor types.`);
            return false;
          }
        }
      });
    }

    if (Hooks.events.preDeleteItem === undefined) {
      Hooks.on("preDeleteItem", (item, createData, options, userId) => {
        // Save persistent sheet height and width for future use.
        this.sheetWidth = this.position.width;
        this.sheetHeight = this.position.height;
      });
    }

    if (Hooks.events.preUpdateItem === undefined) {
      Hooks.on("preUpdateItem", (item, createData, options, userId) => {
        // Save persistent sheet height and width for future use.
        this.sheetWidth = this.position.width;
        this.sheetHeight = this.position.height;
      });
    }

    let contextMenuOptions = [
      {
        name: game.i18n.localize("SWFFG.SkillChangeCharacteristicContextItem"),
        icon: '<i class="fas fa-wrench"></i>',
        callback: (li) => {
          this._onChangeSkillCharacteristic(li);
        },
      },
      {
        name: game.i18n.localize("SWFFG.SkillAddAsInitiative"),
        icon: '<i class="fas fa-cog"></i>',
        callback: (li) => {
          this._onInitiativeSkill(li);
        },
      },
      {
        name: game.i18n.localize("SWFFG.SkillRemoveContextItem"),
        icon: '<i class="fas fa-times"></i>',
        callback: async (li) => {
          await this._onRemoveSkill(li);
        },
      },
    ];

    if (this.actor.type === "character") {
      contextMenuOptions.push(
        {
          name: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SkillRank.ContextMenuText"),
          icon: '<i class="fa-regular fa-circle-up"></i>',
          callback: (li) => {
            if(!this.actor.verifyEditModeIsNotEnabled()) return false;
            this._buySkillRank(li);
          },
        },
      );
    }

    new foundry.applications.ux.ContextMenu(
        htmlElement,
        ".skillsGrid .skill",
        contextMenuOptions,
      {jQuery: false, fixed: true},
    );

    html.find(".skill-purchase").click(async (ev) => {
      const target = $(ev.currentTarget).parents().filter("[data-ability]");
      await this._buySkillRank(target);
    });

    html.find(".xp-adjustment").click(async (ev) => {
      await this._xpAdjustment(ev);
    });

    html.find(".xp-export").click(async (ev) => {
      await this._xpExport(ev);
    });

    html.find(".xp-import").click(async (ev) => {
      await this._xpImport(ev);
    });

    html.find(".minion-control").click(async (ev) => {
      await this._handleKillMinion(ev);
    });

    new foundry.applications.ux.ContextMenu(htmlElement, "div.skillsHeader", [
      {
        name: game.i18n.localize("SWFFG.SkillAddContextItem"),
        icon: '<i class="fas fa-plus-circle"></i>',
        callback: (li) => {
          this._onCreateSkill(li);
        },
      },
    ], {jQuery: false, fixed: true});

    html.find(".ffg-purchase").click(async (ev) => {
      await this._buyCore(ev)
    });

    html.find(".xp.purchase").click(async (ev) => {
      const purchaseId = $(ev.currentTarget).children("a").data("id");
      await this._refundPurchase(purchaseId, "purchase")
    });
    html.find(".xp.adjusted").click(async (ev) => {
      const purchaseId = $(ev.currentTarget).children("a").data("id");
      await this._refundPurchase(purchaseId, "adjustment")
    });

    // Send Item Details to chat.

    const sendToChatContextItem = {
      name: game.i18n.localize("SWFFG.SendToChat"),
      icon: '<i class="far fa-comment"></i>',
      callback: (el) => {
        let itemId = el.getAttribute("data-item-id");
        this._itemDetailsToChat(itemId);
      },
    };

    const rollForceToChatContextItem = {
      name: game.i18n.localize("SWFFG.SendForceRollToChat"),
      icon: '<i class="fas fa-dice-d20"></i>',
      callback: async (el) => {
        let itemId = el.getAttribute("data-item-id");
        let item = this.actor.items.get(itemId);
        if (!item) {
          item = game.items.get(itemId);
        }
        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
        const forcedice = this.actor.system.stats.forcePool.max - this.actor.system.stats.forcePool.value;
        if (forcedice > 0) {
          let sheet = await this.getData();
          const dicePool = new DicePoolFFG({
            force: forcedice,
          });
          DiceHelpers.displayRollDialog(sheet, dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${item.name}`, item.name, item);
        } else {
          ui.notifications.info(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
        }
      },
    };

    new foundry.applications.ux.ContextMenu(htmlElement, "li.item:not(.forcepower)", [sendToChatContextItem], {jQuery: false, fixed: true});
    new foundry.applications.ux.ContextMenu(htmlElement, "li.item.forcepower", [sendToChatContextItem, rollForceToChatContextItem], {jQuery: false, fixed: true});
    new foundry.applications.ux.ContextMenu(htmlElement, "div.item", [sendToChatContextItem], {jQuery: false, fixed: true});

    if (["nemesis", "rival"].includes(this.actor.type)) {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: game.i18n.localize("SWFFG.EnableSoakCalc"),
        hint: game.i18n.localize("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableForcePool", {
        name: game.i18n.localize("SWFFG.EnableForcePool"),
        hint: game.i18n.localize("SWFFG.EnableForcePoolHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableMount", {
        name: game.i18n.localize("SWFFG.EnableMount"),
        hint: game.i18n.localize("SWFFG.EnableMountHint"),
        type: "Boolean",
        default: false,
      });
    }
    if (this.actor.type === "character") {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: game.i18n.localize("SWFFG.EnableSoakCalc"),
        hint: game.i18n.localize("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("medicalItemName", {
        name: game.i18n.localize("SWFFG.MedicalItemName"),
        hint: game.i18n.localize("SWFFG.MedicalItemNameHint"),
        type: "String",
        default: game.settings.get("starwarsffg", "medItemName"),
      });
      this.sheetoptions.register("enableForcePool", {
        name: game.i18n.localize("SWFFG.EnableForcePool"),
        hint: game.i18n.localize("SWFFG.EnableForcePoolHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableStrainThreshold", {
        name: game.i18n.localize("SWFFG.EnableStrainThreshold"),
        hint: game.i18n.localize("SWFFG.EnableStrainThresholdHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("talentSorting", {
        name: game.i18n.localize("SWFFG.EnableSortTalentsByActivation"),
        hint: game.i18n.localize("SWFFG.EnableSortTalentsByActivationHint"),
        type: "Array",
        default: 0,
        options: [game.i18n.localize("SWFFG.UseGlobalSetting"), game.i18n.localize("SWFFG.OptionValueYes"), game.i18n.localize("SWFFG.OptionValueNo")],
      });
    }

    if (this.actor.type === "minion") {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: game.i18n.localize("SWFFG.EnableSoakCalc"),
        hint: game.i18n.localize("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableCriticalInjuries", {
        name: game.i18n.localize("SWFFG.EnableCriticalInjuries"),
        hint: game.i18n.localize("SWFFG.EnableCriticalInjuriesHint"),
        type: "Boolean",
        default: false,
      });
      this.sheetoptions.register("enableMount", {
        name: game.i18n.localize("SWFFG.EnableMount"),
        hint: game.i18n.localize("SWFFG.EnableMountHint"),
        type: "Boolean",
        default: false,
      });
      this.sheetoptions.register("talentSorting", {
        name: game.i18n.localize("SWFFG.EnableSortTalentsByActivation"),
        hint: game.i18n.localize("SWFFG.EnableSortTalentsByActivationHint"),
        type: "Array",
        default: 0,
        options: [game.i18n.localize("SWFFG.UseGlobalSetting"), game.i18n.localize("SWFFG.OptionValueYes"), game.i18n.localize("SWFFG.OptionValueNo")],
      });
    }

    if (this.actor.type === "vehicle") {
      this.sheetoptions = new ActorOptions(this, html);
      this.sheetoptions.register("enableHyperdrive", {
        name: game.i18n.localize("SWFFG.EnableHyperdrive"),
        hint: game.i18n.localize("SWFFG.EnableHyperdriveHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableSensors", {
        name: game.i18n.localize("SWFFG.EnableSensors"),
        hint: game.i18n.localize("SWFFG.EnableSensorsHint"),
        type: "Boolean",
        default: true,
      });
    }

    if (this.actor.type !== "homestead") {
      this.sheetoptions.register("enableEditMode", {
        name: game.i18n.localize("SWFFG.EnableEditMode"),
        hint: game.i18n.localize("SWFFG.EnableEditModeHint"),
        type: "Boolean",
        default: false,
      });
    }

    // activate source and tag controls for actors
    html.find(".source-control").click(async (ev) => {
      await this._handleSourceControl(ev);
    });
    html.find(".tag-control").click(async (ev) => {
      await this._handleTagControl(ev);
    });

    html.find(".medical").click(async (ev) => {
      const item = await $(ev.currentTarget);
      let prevUses = (this.object.system?.stats?.medical?.uses === undefined) ? 0 : this.object.system.stats.medical.uses;
      let updateData = {};
      let newUses = 0;
      const item_name = this.object?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
      let msg_content;
      if (item[0].className === "fas fa-plus-circle medical") {
        newUses = prevUses + 1;
        msg_content = `<i>${game.i18n.localize("SWFFG.MedicalItemUse")} ${item_name} #${newUses}</i>`;
      } else {
        newUses = prevUses - 1;
        newUses = (newUses < 0) ? 0 : newUses;
        msg_content = `<i>${game.i18n.localize("SWFFG.MedicalItemUnUse")} ${item_name} #${prevUses}</i>`;
      }

      ChatMessage.create({
        speaker: { alias: this.object.name },
        content: msg_content,
      });

      foundry.utils.setProperty(updateData, `system.stats.medical.uses`, newUses);
      this.object.update(updateData);

    });

    html.find(".resetMedical").click(async (ev) => {
      if (game.settings.get("starwarsffg", "HealingItemAction") === '0') {
          // prompt
          // show a prompt asking what the user wants to do
          new Dialog(
              {
                  title: game.i18n.localize("SWFFG.MedicalItemNameUseTitle"),
                  buttons: {
                      done: {
                          icon: '<i class="fas fa-hourglass"></i>',
                          label: game.i18n.localize("SWFFG.MedicalItemNameUseRest"),
                          callback: (that) => {
                              // rest
                              let updateData = {};
                              foundry.utils.setProperty(updateData, `system.stats.medical.uses`, 0);
                              foundry.utils.setProperty(updateData, `system.stats.strain.value`, 0);
                              foundry.utils.setProperty(updateData, `system.stats.wounds.value`, Math.max(0, this.object.system.stats.wounds.value - 1));
                              this.object.update(updateData);
                              ChatMessage.create({
                                speaker: { alias: this.object.name },
                                content: `<i>${game.i18n.localize("SWFFG.MedicalItemRest")}</i>`,
                              });
                          },
                      },
                      cancel: {
                          icon: '<i class="fas fa-recycle"></i>',
                          label: game.i18n.localize("SWFFG.MedicalItemNameUseReset"),
                          callback: (that) => {
                              // reset
                              let updateData = {};
                              foundry.utils.setProperty(updateData, `system.stats.medical.uses`, 0);
                              this.object.update(updateData);
                              const item_name = this.object?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
                              ChatMessage.create({
                                speaker: { alias: this.object.name },
                                content: `<i>${game.i18n.localize("SWFFG.MedicalItemResetStart")} ${item_name} ${game.i18n.localize("SWFFG.MedicalItemResetEnd")}</i>`,
                              });
                          },
                      },
                  },
              },
              {
                  classes: ["dialog", "starwarsffg"],
              }
          ).render(true);
      } else if (game.settings.get("starwarsffg", "HealingItemAction") === '1') {
        // rest
        let updateData = {};
        foundry.utils.setProperty(updateData, `system.stats.medical.uses`, 0);
        foundry.utils.setProperty(updateData, `system.stats.strain.value`, 0);
        foundry.utils.setProperty(updateData, `system.stats.wounds.value`, Math.max(0, this.object.system.stats.wounds.value - 1));
        this.object.update(updateData);
      } else if (game.settings.get("starwarsffg", "HealingItemAction") === '2') {
        // reset
        let updateData = {};
        foundry.utils.setProperty(updateData, `system.stats.medical.uses`, 0);
        this.object.update(updateData);
      }
    });

    // Toggle item equipped
    html.find(".items .item a.toggle-equipped").click((ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget);
      const item = this.actor.items.get(li.data("itemId"));
      if (item) {
        const equipped = !item.system.equippable.equipped;
        // equipping a stowed item takes it back out
        item.update({ "system.equippable.equipped": equipped, ...(equipped && { "system.stowed": false }) });
      }
    });

    // Toggle item stowed; stowing also unequips it
    html.find(".items .item a.toggle-stowed").click((ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const item = this.actor.items.get($(ev.currentTarget).data("itemId"));
      if (item) {
        const stowed = !item.system.stowed;
        const update = { "system.stowed": stowed };
        if (stowed && item.system.equippable?.equipped) update["system.equippable.equipped"] = false;
        item.update(update);
      }
    });

    // Toggle item details
    html.find(".items .item, .header-description-block .item, .injuries .item").click(async (ev) => {
      if (!$(ev.target).hasClass("fa-trash") && !$(ev.target).hasClass("fas") && !$(ev.target).hasClass("rollable")) {
        const li = $(ev.currentTarget);
        if (ev?.originalEvent?.target && !$(ev?.originalEvent?.target).hasClass("item-pill")) {
          let itemId = li.data("itemId");
          let item = this.actor.items.get(itemId);

          if (!item) {
            item = game.items.get(itemId);
          }
          if (!item) {
            item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
            if (!item) {
              const talentItemData = this.actor?.talentList?.find(talent => talent.itemId === itemId);
              if (talentItemData) {
                item = await ImportHelpers.findCompendiumEntityByName("Item", talentItemData.name);
              }
            }
          }
          if (item?.sheet) {
            if (item?.type == "species" || item?.type == "career" || item?.type == "specialization" || item?.type == "forcepower" || item?.type == "signatureability") item.sheet.render(true);
            else this._itemDisplayDetails(item, ev);
          }
        }
        if (ev?.originalEvent?.target && $(ev?.originalEvent?.target).hasClass("item-pill")) {
          event.preventDefault();
          event.stopPropagation();
          const li = $(ev.originalEvent.target);
          const itemType = li.attr("data-item-embed-type");
          let itemData = {};
          const newEmbed = li.attr("data-item-embed");

          if (newEmbed === "true" && itemType === "itemmodifier") {
            itemData = {
              img: li.attr('data-item-embed-img'),
              name: li.attr('data-item-embed-name'),
              type: li.attr('data-item-embed-type'),
              system: {
                description: unescape(li.attr('data-item-embed-description')),
                attributes: JSON.parse(li.attr('data-item-embed-modifiers')),
                rank: li.attr('data-item-embed-rank'),
                rank_current: li.attr('data-item-embed-rank'),
              },
              ownership: {
                default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
              }
            };
            const tempItem = await new Item(itemData, { temporary: true });
            tempItem.sheet.render(true);
          } else {
            CONFIG.logger.debug(`Unknown item type: ${itemType}, or lacking new embed system`);
            let itemId = li.dataset.itemId;
            let modifierType = li.dataset.modifierType;
            let modifierId = li.dataset.modifierId;

            await EmbeddedItemHelpers.displayOwnedItemItemModifiersAsJournal(itemId, modifierType, modifierId, this.actor.id, this.actor.compendium);
          }
        };
      }
    });

    // Toggle Force Power details
    html.find(".force-power").click(async (ev) => {
      ev.stopPropagation();
      if (!$(ev.target).hasClass("fa-trash") && !$(ev.target).hasClass("fas") && !$(ev.target).hasClass("rollable")) {
        const li = $(ev.currentTarget);
        const itemId = li.data("itemId");
        const item = this.actor.items.get(itemId);
        const desc = li.data("desc");

        if (item?.sheet) {
          if (item?.type === "forcepower") {
            await this._forcePowerDisplayDetails(desc, ev);
          }
        }
      }
    });

    // Toggle Signature Ability details
    html.find(".signature-ability").click(async (ev) => {
      ev.stopPropagation();
      if (!$(ev.target).hasClass("fa-trash") && !$(ev.target).hasClass("fas") && !$(ev.target).hasClass("rollable")) {
        const li = $(ev.currentTarget);
        const itemId = li.data("itemId");
        const item = this.actor.items.get(itemId);
        const desc = li.data("desc");

        if (item?.sheet) {
          if (item?.type === "signatureability") {
            await this._forcePowerDisplayDetails(desc, ev);
          }
        }
      }
    });

    // Add Inventory Item
    html.find(".item-add").click((ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      let itemType = "";
      switch (ev.currentTarget.classList[1]) {
        case "armour":
          itemType = game.i18n.localize("TYPES.Item.armour");
          break;
        case "weapon":
          itemType = game.i18n.localize("TYPES.Item.weapon");
          break;
        case "shipattachment":
          itemType = game.i18n.localize("TYPES.Item.shipattachment");
          break;
        case "shipweapon":
          itemType = game.i18n.localize("TYPES.Item.shipweapon");
          break;

        default:
          itemType = game.i18n.localize("TYPES.Item.gear");
          break;
      }

      let itemdata = {
        name: itemType,
        type: ev.currentTarget.classList[1]
      };

      this.actor.createEmbeddedDocuments("Item", [itemdata]);
    });

    // Delete Inventory Item
    html.find(".item-delete").click((ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget).parents(".item");
      this.actor.items.get(li.data("itemId"))?.delete();
      li.slideUp(200, () => this.render(false));
    });

    // Edit Inventory Item
    html.find(".item-edit").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }

      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);

        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
      }
      if (item?.sheet) {
        item.sheet.render(true);
      }
    });

    // Roll Force Power
    html.find(".item-fp").click(async (ev) => {
      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);
      }
      if (!item) {
        item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
      }
      const forcedice = this.actor.system.stats.forcePool.max - this.actor.system.stats.forcePool.value;
      if (forcedice > 0) {
        let sheet = await this.getData();
        const dicePool = new DicePoolFFG({
          force: forcedice,
        });
        DiceHelpers.displayRollDialog(sheet, dicePool, `${game.i18n.localize("SWFFG.Rolling")} ${item.name}`, item.name, item);
      } else {
        ui.notifications.info(game.i18n.localize("SWFFG.Roll.ForcePowers.NoDice"));
      }
    });

    // Delete Crew
    html.find(".crew-delete").click(async (ev) => {
      const crew_member_id = $(ev.currentTarget).parents(".item").data("actor-id");
      const crew_role = $(ev.currentTarget).parents(".item").data("role-name");
      const actor = this.actor;

      deregister_crew(actor, crew_member_id, crew_role);
    });

    // Edit Crew
    html.find(".crew-edit").click(async (ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }
      const crew_member_id = $(ev.currentTarget).parents(".item").data("actor-id");
      const crew_member = game.actors.get(crew_member_id);
      const registeredRoles = game.settings.get('starwarsffg', 'arrayCrewRoles');
      const actor = this.actor;
      const vehicleRoles = actor.getFlag('starwarsffg', 'crew');

      const crewMemberRoles = vehicleRoles.filter(role => role.actor_id === crew_member_id);
      const rolesInUse = crewMemberRoles.map(role => role.role);

      const content = await renderTemplate(
        "systems/starwarsffg/templates/dialogs/ffg-crew-change.html",
        {
          actor: crew_member,
          roles: registeredRoles,
          rolesInUse: rolesInUse,
        }
      );

      new DialogV2({
        position: { width: 400 },
        window: { title: "SWFFG.Crew.Title" },
        classes: ["starwarsffg-dialog", "themed", "theme-light"],
        content,
        buttons: [
          {
            action: "confirm",
            label: "SWFFG.Crew.Role.Update",
            callback: async (event, button) => {
              if(!this.actor.verifyEditModeIsNotEnabled()) {
                return;
              }
              const newRoles = button.form.querySelector("multi-select").value;
              await updateRoles(actor, crew_member_id, newRoles);
            }
          }
        ]
      }).render({ force: true });
    });

    html.find(".item-info").click((ev) => {
      if(!this.actor.verifyEditModeIsNotEnabled()) {
        return;
      }
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      const itemId = li.data("itemId");
      const itemName = li.data("itemName");

      const item = this.actor.talentList.find((talent) => {
        if (itemId) return talent.itemId === itemId;
        return talent.name === itemName;
      });

      const title = `${game.i18n.localize("SWFFG.TalentSource")} ${item.name}`;

      new Dialog(
        {
          title: title,
          content: {
            source: item.source,
          },
          buttons: {
            done: {
              icon: '<i class="fas fa-check"></i>',
              label: game.i18n.localize("SWFFG.ButtonAccept"),
              callback: (html) => {
                if(!this.actor.verifyEditModeIsNotEnabled()) {
                  return;
                }
                const talentsToRemove = $(html).find("input[type='checkbox']:checked");
                CONFIG.logger.debug(`Removing ${talentsToRemove.length} talents`);

                for (let i = 0; i < talentsToRemove.length; i += 1) {
                  const id = $(talentsToRemove[i]).val();
                  this.actor.items.get(id)?.delete();
                }
              },
            },
            cancel: {
              icon: '<i class="fas fa-times"></i>',
              label: game.i18n.localize("SWFFG.Cancel"),
            },
          },
        },
        {
          classes: ["dialog", "starwarsffg"],
          template: "systems/starwarsffg/templates/actors/dialogs/ffg-talent-selector.html",
        }
      ).render(true);
    });

    // Edit Gear Quantities

    html.find(".item-quantity .quantity.increase").click(async (ev) => {
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);

        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
      }
      item.update({ ["system.quantity.value"]: item.system.quantity.value + 1 });
    });

    html.find(".item-quantity .quantity.decrease").click(async (ev) => {
      ev.stopPropagation();
      const li = $(ev.currentTarget).parents(".item");
      let itemId = li.data("itemId");
      let item = this.actor.items.get(itemId);
      if (!item) {
        item = game.items.get(itemId);

        if (!item) {
          item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
        }
      }
      let count = item.system.quantity.value - 1 > 0 ? item.system.quantity.value - 1 : 0;
      item.update({ ["system.quantity.value"]: count });
    });

    // Roll Skill
    html
      .find(".roll-button")
      .on("click", async (event) => {
        event.stopPropagation();
        let upgradeType = null;
        if (event.ctrlKey && !event.shiftKey) {
          upgradeType = "ability";
        } else if (!event.ctrlKey && event.shiftKey) {
          upgradeType = "difficulty";
        }
        await DiceHelpers.rollSkill(this, event, upgradeType);
      });

    // Use medical/repair item
    html
      .find(".item-medical")
      .on("click", async (event) => {
        event.stopPropagation();

        // Get current item's quantity
        const li = $(event.currentTarget).parents(".item");
        const itemId = li.data("itemId");
        const item = this.actor.items.get(itemId);
        const consumeHealingItemSetting = game.settings.get("starwarsffg", "consumeHealingItem");
        // Check that current item is not empty of uses/quantity
        if (item && (item.system.quantity.value > 0 || !consumeHealingItemSetting)) {
          // Check that already used number of *stimpacks* is not maxed out
          const prevUses = this.actor.system?.stats?.medical?.uses ?? 0;

          if(consumeHealingItemSetting) {
            const count = item.system.quantity.value - 1;
            item.update({["system.quantity.value"]: count});
          }
          const newUses = prevUses + 1;
          const currentWounds = this.actor.system?.stats?.wounds?.value ?? 0;
          let woundsHealing = 0;
          if (item.flags.starwarsffg.config.medicalType == 1) { // stimpack
            woundsHealing = Math.max(5 - prevUses, 0);
          }
          else if (item.flags.starwarsffg.config.medicalType == 2) { // emergency droid patch
            woundsHealing = 3;
          }
          const newWounds = Math.max(currentWounds - woundsHealing, 0);
          this.actor.update({
            ["system.stats.medical.uses"]: newUses,
            ["system.stats.wounds.value"]: newWounds,
          });
          const itemName = this.actor?.flags?.starwarsffg?.config?.medicalItemName || game.i18n.localize("SWFFG.DefaultMedicalItemName");
          ChatMessage.create({
            speaker: { alias: this.actor.name },
            content: `<i>${game.i18n.localize("SWFFG.MedicalItemUse")} ${itemName} #${newUses}</i>`,
          });
        }
      });

    // Roll crew
    html.find(".roll-button-crew").children().on("click", async (event) => {
      const roles = $(event.currentTarget).parents(".item").data("itemId").split('-');
      const crew_id = roles[1];
      const crew_role = roles[2];
      const ship = this.actor;

      if (crew_role === 'Pilot') {
        await handlePilotCheck(ship, crew_id);
        return;
      }

      // look up the sheet for passing to the roller
      const crew_member = game.actors.get(crew_id);
      if (crew_member === undefined) {
        ui.notifications.warn("SWFFG.Crew.Actor.Removed", { localize: true });
        deregister_crew(ship, crew_id, crew_role);
        return;
      }
      const crewSheet = game.actors.get(crew_id)?.sheet;
      const starting_pool = {'difficulty': 2};

      const registeredRoles = await game.settings.get('starwarsffg', 'arrayCrewRoles');
      // look up the defined metadata for the assigned role
      const role_info = registeredRoles.filter(i => i.role_name === crew_role);
      // validate the role still exists in our settings
      if (role_info.length === 0) {
        ui.notifications.warn("SWFFG.Crew.Role.Removed", { localize: true });
        return;
      }
      // validate that it's a valid role
      if (role_info[0].role_skill === undefined) {
        ui.notifications.warn("SWFFG.Crew.Role.Invalid", { localize: true });
        return;
      }
      // check if the pool uses handling
      if (role_info[0].use_handling) {
        const handling = ship?.system?.stats?.handling?.value;
        // add modifiers from the vehicle handling
        if (handling > 0) {
          starting_pool['boost'] = handling;
        } else if (handling < 0) {
          starting_pool['setback'] = handling * -1;
        }
      }
      // create chat card data
      const card_data = {
        "crew": {
          "name": ship.name,
          "img": ship.img,
          "crew_card": true,
          "role": role_info[0].role_name,
        }
      };
      // create the starting pool
      let pool = new DicePoolFFG(starting_pool);
      if (role_info[0].use_weapons) {
        // build the dialog to select which weapon to use
        const weapons = [];
        const raw_weapons = this.actor.items.filter(i => i.type === 'shipweapon');

        for (let i = 0; i < raw_weapons.length; i++) {
          weapons.push({
            action: "weapon " + i,
            label: raw_weapons[i].name,
            callback: async () => {
              const ammoEnabled = raw_weapons[i].getFlag("starwarsffg", "config.enableAmmo");
              if (ammoEnabled && raw_weapons[i].system.ammo.value <= 0) {
                return ui.notifications.warn("Not enough ammo!");
              }
              const skill = raw_weapons[i].system.skill.value;
              let pool = new DicePoolFFG({'difficulty': 2});
              pool = get_dice_pool(crew_id, skill, pool);
              pool = await DiceHelpers.getModifiers(pool, raw_weapons[i]);
              await DiceHelpers.displayRollDialog(
                crewSheet,
                pool,
                `${_loc("SWFFG.Rolling")} ${skill}`,
                skill,
                mergeObject(raw_weapons[i], card_data)
              );
            }
          });
        }

        // actually show the dialog
        if (!weapons.length) weapons.push({ action: "cancel", label: "SWFFG.Cancel" });
        DialogV2.wait({
          position: { width: 400 },
          window: { title: "SWFFG.Crew.Roles.Gunner.Title" },
          classes: ["starwarsffg-dialog", "themed", "theme-light"],
          content: `<p>${_loc("SWFFG.Crew.Roles.Gunner.Description")}</p>`,
          buttons: weapons,
          render: (event, dialog) => {
            raw_weapons.forEach((weapon, i) => {
              const image = new Image();
              image.src = weapon.img;
              image.style.cssText = "max-width: 24px; max-height: 24px";
              dialog.element.querySelector(`button[data-action="weapon ${i}"]`).prepend(image);
            });
          },
        });
      } else {
        // update the pool with actor information
        pool = get_dice_pool(crew_id, role_info[0].role_skill, pool);
        // open the roll dialog (skill name is already localized)
        await DiceHelpers.displayRollDialog(
          crewSheet,
          pool,
          `${_loc("SWFFG.Rolling")} ${role_info[0].role_skill}`,
          `${role_info[0].role_skill}`,
          card_data
        );
      }
    });

    // roll vehicle weapon by crew member
    html.find(".roll-button-weapon").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const ship = this.actor;
      const weaponId = $(event.currentTarget).data("item-id");
      const weapon = ship.items.get(weaponId);
      // validate the weapon still exists
      if (!weapon) {
        ui.notifications.warn("SWFFG.Crew.Weapon.Removed", { localize: true });
        return;
      }
      const weaponSkill = weapon.system.skill.value;
      const crew = await ship.getFlag("starwarsffg", "crew");
      const skillRoles = game.settings.get("starwarsffg", "arrayCrewRoles").filter(role => role.role_skill === weaponSkill);
      // validate the vehicle has a crew and there is a role that matches the weapon skill
      if (!crew || crew.length === 0) {
        CONFIG.logger.warn("Could not find crew for vehicle or could not find relevant skill; presenting default roller");
        return await DiceHelpers.rollSkill(this, event, null);
      }
      const crewGunners = crew.filter(member => skillRoles.some(role => role.role_name === member.role));
      if (crewGunners.length === 0) {
        CONFIG.logger.warn("Could not find crew for this skill type; presenting default roller");
        return await DiceHelpers.rollSkill(this, event, null);
      } else if (crewGunners.length > 1) {
        // create a dialog to ask the user which crew member should use the weapon
        // build the dialog to select which gunner to use
        const crewMembers = [];
        for (let i = 0; i < crewGunners.length; i++) {
          crewMembers.push({
            action: "crew " + i,
            label: crewGunners[i].actor_name,
            callback: async () => {
              await this.vehicleCrewGunneryRoll(weapon, weaponSkill, crewGunners[i]);
            }
          });
        }
        // actually show the dialog
        DialogV2.wait({
          position: { width: 400 },
          window: { title: "SWFFG.Crew.Roles.Weapon.Title" },
          classes: ["starwarsffg-dialog", "themed", "theme-light"],
          content: `<p>${_loc("SWFFG.Crew.Roles.Weapon.Description")}</p>`,
          buttons: crewMembers,
          render: (event, dialog) => {
            crewGunners.forEach((crew, i) => {
              const image = new Image();
              image.src = game.actors.get(crew.actor_id)?.img ?? "icons/svg/mystery-man.svg";
              image.style.cssText = "max-width: 24px; max-height: 24px";
              dialog.element.querySelector(`button[data-action="crew ${i}"]`).prepend(image);
            });
          },
        });
      } else {
        await this.vehicleCrewGunneryRoll(weapon, weaponSkill, crewGunners[0]);
      }
    });

    // Roll from [ROLL][/ROLL] tag.
    html.find(".rollSkillDirect").on("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      let data = event.currentTarget.dataset;
      if (data) {
        let sheet = await this.getData();
        let skill = sheet.data.skills[data["skill"]];
        let characteristic = sheet.data.characteristics[skill.characteristic];
        let difficulty = data["difficulty"];
        await DiceHelpers.rollSkillDirect(skill, characteristic, difficulty, sheet);
      }
    });

    // Add or Remove Attribute
    html.find(".attributes").on("click", ".attribute-control", ModifierHelpers.onClickAttributeControl.bind(this));

    // transfer items between owned actor objects
    const dragDrop = new foundry.applications.ux.DragDrop({
      dragSelector: ".items-list .item",
      dropSelector: ".sheet-body",
      permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
      callbacks: {
        dragstart: this._onTransferItemDragStart.bind(this),
        dragend: (event) => event.currentTarget.classList.remove("dragging"),
      },
    });

    dragDrop.bind(html[0]);

    const dragDrop1 = new foundry.applications.ux.DragDrop({
      dragSelector: ".skill",
      dropSelector: ".macro",
      permissions: { dragstart: this._canDragStart.bind(this), drop: this._canDragDrop.bind(this) },
      callbacks: { dragstart: this._onSkillDragStart.bind(this) },
    });

    dragDrop1.bind(html[0]);

    html.find("input[type='text'][data-dtype='Number'][min][max]").on("change", (event) => {
      const a = event.currentTarget;
      const min = parseInt($(a).attr("min"), 10);
      const max = parseInt($(a).attr("max"), 10);
      const value = parseInt($(a).val(), 10) || min;

      if (value > max) {
        $(a).val(max);
      }
    });

    html.find("input[type='text'][data-dtype='Number'][pattern]").on("change", (event) => {
      const a = event.currentTarget;
      const value = $(a).val() || "2";
      const pattern = new RegExp($(a).attr("pattern"));

      if (!value.match(pattern)) {
        $(a).val("2");
      }
    });

    html.find(".edit-item").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const itemId = a.dataset["id"];
      let item = this.actor.items.get(itemId);
      if (!item) {
        return ui.notifications.warn("Unable to locate item on actor!");
      }
      if (item?.sheet) {
        item.sheet.render(true);
      }
    });

    html.find(".add-obligation").on("click", async (event) => {
      event.preventDefault();
      const itemData = {
        name: "new Obligation",
        type: "obligation",
        system: {
          type: "obligation",
          description: "Newly-created obligation",
          magnitude: 0,
        },
      };
      await this.actor.createEmbeddedDocuments("Item", [itemData]);
    });

    html.find(".add-motivation").on("click", async (event) => {
      event.preventDefault();
      const itemData = {
        name: "new Motivation",
        type: "motivation",
        system: {
          type: "Ambition",
          description: "Newly-created motivation",
        },
      };
      await this.actor.createEmbeddedDocuments("Item", [itemData]);
    });

    html.find(".add-background").on("click", async (event) => {
      event.preventDefault();
      const itemData = {
        name: "new Background",
        type: "background",
        system: {
          type: "hook",
          description: "Newly-created background",
        },
      };
      await this.actor.createEmbeddedDocuments("Item", [itemData]);
    });

    html.find(".remove-item").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const id = a.dataset["id"];
      const item = this.object.items.find(i => i.id === id);
      if (!item) {
        return ui.notifications.warn("Unable to remove item: cannot find it!");
      }
      await this.object.deleteEmbeddedDocuments("Item", [id]);
    });

    html.find(".add-duty").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const form = this.form;

      const nk = foundry.utils.randomID();
      let newKey = document.createElement("div");
      newKey.innerHTML = `<input type="text" name="data.dutylist.${nk}.type" value="" style="display:none;"/><input class="attribute-value" type="text" name="data.dutylist.${nk}.magnitude" value="0" data-dtype="Number" placeholder="0"/>`;
      form.appendChild(newKey);
      await this._onSubmit(event);
    });

    html.find(".remove-duty").on("click", async (event) => {
      event.preventDefault();
      const a = event.currentTarget;
      const id = a.dataset["id"];
      this.object.update({ "system.dutylist": { ["-=" + id]: null } });
    });

    html.find(".force-conflict .enable-dice-pool").on("click", async (event) => {
      event.preventDefault();
      await this.actor.setFlag('starwarsffg', 'config', {enableForcePool: true});
    });

    html.find(".force-conflict .remove-force-powers").on("click", async (event) => {
      event.preventDefault();
      const itemsToDelete = this.actor.items.filter((i) => (i.type === "forcepower"));
      itemsToDelete.forEach((i) => {
          this.actor.items.get(i.id).delete();
      });
    });

    html.find(".effect-row").on("click", async (event) => {
      event.preventDefault();
      let effectRow = html.find(`#${event.currentTarget.id}`);
      effectRow.toggleClass("expanded");
      if (effectRow.hasClass("expanded")) {
        html.find(`#${event.currentTarget.id} .expand-icon`).text("-");
      } else {
        html.find(`#${event.currentTarget.id} .expand-icon`).text("+");
      }
      html.find(`.change-row.${event.currentTarget.id}`).toggleClass("hidden");
    });
  }

  /**
   * Display the roll dialog for a crew member rolling a ship weapon
   * @param weapon - weapon item
   * @param weaponSkill - skill used by the weapon
   * @param selectedGunner - the crew member rolling the weapon (from the crew, not the actual actor)
   * @returns {Promise<void>}
   */
  async vehicleCrewGunneryRoll(weapon, weaponSkill, selectedGunner) {
    if (weapon.getFlag("starwarsffg", "config.enableAmmo") && weapon.system.ammo.value <= 0) {
      return ui.notifications.warn("Not enough ammo!");
    }
    const starting_pool = {'difficulty': 2};
    const ship = this.actor;
    const crewSheet = game.actors.get(selectedGunner.actor_id)?.sheet;
    // create chat card data
    const card_data = {
      "crew": {
        "name": ship.name,
        "img": ship.img,
        "crew_card": true,
        "role": selectedGunner.role,
      }
    }
    // create the starting pool
    let pool = new DicePoolFFG(starting_pool);
    // update the pool with actor data
    pool = get_dice_pool(selectedGunner.actor_id, weaponSkill, pool);
    pool = await DiceHelpers.getModifiers(pool, weapon);
    // display the roll dialog
    await DiceHelpers.displayRollDialog(
      crewSheet,
      pool,
      `${game.i18n.localize("SWFFG.Rolling")} ${weaponSkill}`,
      weaponSkill,
      foundry.utils.mergeObject(weapon, card_data)
    );
  }

  /**
   * Display details of an item.
   * @private
   */
  async _itemDisplayDetails(item, event) {
    event.preventDefault();
    let li = $(event.currentTarget);
    const itemDetails = await item.getItemDetails();

    // Toggle summary
    if (li.hasClass("expanded")) {
      let details = li.children(".item-details");
      details.slideUp(200, () => details.remove());
    } else {
      let div = $(`<div class="item-details">${await PopoutEditor.renderDiceImages(itemDetails.description, this.actor)}</div>`);
      let props = $(`<div class="item-properties"></div>`);
      itemDetails.properties.forEach((p) => props.append(`<span class="tag">${p}</span>`));
      div.append(props);
      li.append(div.hide());
      div.slideDown(200);
      // item card tooltips
      li.find(".hover-tooltip").on("mouseover", (event) => {
        itemPillHover(event);
      });
    }
    li.toggleClass("expanded");
  }

  /**
   * Display details of a Force Power.
   * @private
   */
  async _forcePowerDisplayDetails(desc, event) {
    event.preventDefault();
    let li = $(event.currentTarget);

    // Toggle summary
    if (li.hasClass("expanded")) {
      let details = li.children(".item-details");
      details.slideUp(200, () => details.remove());
    } else {
      let div = $(`<div class="item-details">${await foundry.applications.ux.TextEditor.enrichHTML(desc)}</div>`);
      li.append(div.hide());
      div.slideDown(200);
    }
    li.toggleClass("expanded");
  }

  /**
   * Send details of an item to chat.
   * @private
   */
  async _itemDetailsToChat(itemId) {
    let item = this.actor.items.get(itemId);
    if (!item) {
      item = game.items.get(itemId);
    }
    if (!item) {
      item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
      if (!item) {
        const talentItemData = this.actor?.talentList.find(talent => talent.itemId === itemId);
        if (talentItemData) {
          item = await ImportHelpers.findCompendiumEntityByName("Item", talentItemData.name);
        }
      }
    }

    let itemDetails = await item?.getItemDetails();

    if (!itemDetails) {
      // this is likely a talent from a specialization, which otherwise returns null
      const talentData = this.actor.talentList.find(i => i.itemId === itemId);
      itemDetails = {};
      item = {
        name: talentData.name,
        img: "icons/svg/mystery-man.svg",
        type: "talent",
        system: {
          description: talentData.description,
          longDesc: talentData.longDesc,
          activation: {
            value: talentData.activation,
          },
          ranks: {
            ranked: talentData.isRanked,
            current: talentData.rank,
          },
          isForceTalent: talentData.isForceTalent,
          isConflictTalent: talentData.isConflictTalent,
        }
      };
    }

    if (item.type === "talent") {
      const hasContent = (desc) => !!desc?.replace(/<(?!img|video)[^>]*>/gi, "").trim();
      itemDetails.prettyDesc = null;
      itemDetails.shortDesc = hasContent(item.system.description) ? await PopoutEditor.renderDiceImages(item.system.description, this.actor) : "";
      itemDetails.longDesc = hasContent(item.system.longDesc) ? await PopoutEditor.renderDiceImages(item.system.longDesc, this.actor) : "";
    }

    const template = "systems/starwarsffg/templates/chat/item-card.html";
    const html = await foundry.applications.handlebars.renderTemplate(template, { itemDetails, item });

    const messageData = {
      user: game.user.id,
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      content: html,
      speaker: {
        actor: this.actor.id,
        token: this.actor.token,
        alias: this.actor.name,
      },
    };
    ChatMessage.create(messageData);
  }

  /**
   * Send details of a force power to chat.
   * @private
   */
  async _forcePowerDetailsToChat(itemId, desc, name) {
    let item = this.actor.items.get(itemId);
    if (!item) {
      item = game.items.get(itemId);
    }
    if (!item) {
      item = await ImportHelpers.findCompendiumEntityById("Item", itemId);
    }

    const itemDetails = { "desc": desc, "name": name };
    const template = "systems/starwarsffg/templates/chat/force-power-card.html";
    const html = await foundry.applications.handlebars.renderTemplate(template, { itemDetails, item });

    const messageData = {
      user: game.user.id,
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      content: html,
      speaker: {
        actor: this.actor.id,
        token: this.actor.token,
        alias: this.actor.name,
      },
    };
    ChatMessage.create(messageData);
  }

  /**
   * Change skill characteristic
   * @param  {object} a - Event object
   */
  _onChangeSkillCharacteristic(a) {
    //const a = event.currentTarget;
    const characteristic = $(a).data("characteristic");
    const ability = $(a).data("ability");
    let label = ability;
    if (CONFIG.FFG.skills[ability]?.label) {
      label = CONFIG.FFG.skills[ability].label;
    }

    new Dialog(
      {
        title: `${game.i18n.localize("SWFFG.SkillCharacteristicDialogTitle")} ${game.i18n.localize(label)}`,
        content: {
          options: CONFIG.FFG.characteristics,
          char: characteristic,
        },
        buttons: {
          one: {
            icon: '<i class="fas fa-check"></i>',
            label: game.i18n.localize("SWFFG.ButtonAccept"),
            callback: (html) => {
              let newCharacteristic = $(html).find("input[type='radio']:checked").val();

              CONFIG.logger.debug(`Updating ${ability} Characteristic from ${characteristic} to ${newCharacteristic}`);

              let updateData = {};
              foundry.utils.setProperty(updateData, `system.skills.${ability}.characteristic`, newCharacteristic);

              this.object.update(updateData);
            },
          },
          two: {
            icon: '<i class="fas fa-times"></i>',
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        },
      },
      {
        classes: ["dialog", "starwarsffg"],
        template: "systems/starwarsffg/templates/actors/dialogs/ffg-skill-characteristic-selector.html",
      }
    ).render(true);
  }

  /**
   * Create new one-off skill for this actor
   * @param  {object} a - Event object
   */
  _onCreateSkill(a) {
    const group = $(a).parent().data("type");

    new Dialog(
      {
        title: `${game.i18n.localize("SWFFG.SkillAddDialogTitle")}`,
        content: {
          options: CONFIG.FFG.characteristics,
        },
        buttons: {
          one: {
            icon: '<i class="fas fa-check"></i>',
            label: game.i18n.localize("SWFFG.ButtonAccept"),
            callback: (html) => {
              const name = $(html).find("input[name='name']").val();
              const characteristic = $(html).find("select[name='characteristic']").val();

              let newSkill = {
                value: name,
                careerskill: false,
                characteristic,
                groupskill: false,
                label: name,
                max: game.settings.get("starwarsffg", "maxSkill"),
                rank: 0,
                type: group,
                custom: true,
                nontheme: true,
              };

              if (name.trim().length > 0) {
                CONFIG.logger.debug(`Creating new skill ${name} (${characteristic})`);
                let updateData = {};
                foundry.utils.setProperty(updateData, `system.skills.${name}`, newSkill);

                this.object.update(updateData);
              }
            },
          },
          two: {
            icon: '<i class="fas fa-times"></i>',
            label: game.i18n.localize("SWFFG.Cancel"),
          },
        },
      },
      {
        classes: ["dialog", "starwarsffg"],
        template: "systems/starwarsffg/templates/actors/dialogs/ffg-skill-new.html",
      }
    ).render(true);
  }

  /**
   * Handle the right click -> buy skill rank event
   * @param a - Event object
   * @returns {Promise<void>}
   * @private
   */
  async _buySkillRank(a) {
    const skill = $(a).data("ability");
    const curRank = this.object.system.skills[skill].rank;
    const availableXP = this.object.system.experience.available;
    const totalXP = this.object.system.experience.total;
    const careerSkill = this.object.system.skills[skill].careerskill;
    const cost = careerSkill ? (curRank + 1) * 5 : (curRank + 1) * 5 + 5;

    if (cost > availableXP) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
      return;
    }
    const dialog = new Dialog(
      {
        title: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SkillRank.ConfirmTitle"),
        content: game.i18n.format("SWFFG.Actors.Sheets.Purchase.SkillRank.Text", {cost: cost, skill: skill, old: curRank, new: curRank + 1}),
        buttons: {
          done: {
            icon: '<i class="fa-regular fa-circle-up"></i>',
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            callback: async (that) => {
              if(!this.actor.verifyEditModeIsNotEnabled()) return;

              const id = await this._spendXp(`system.skills.${skill}.rank`, 1, cost);
              await xpLogSpend(game.actors.get(this.object.id), `skill rank ${skill} ${curRank} --> ${curRank + 1}`, cost, availableXP - cost, totalXP, id);
            },
          },
          cancel: {
            icon: '<i class="fas fa-cancel"></i>',
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CancelPurchase"),
          },
        },
      },
      {
        classes: ["dialog", "starwarsffg"],
      }
    ).render(true);
  }

  /**
   * Creates an Active Effect for a purchased upgrade (e.g., a skill rank)
   * Using this function allows the XP log to undo purchased upgrades
   * @param boughtPath - the path to the attribute being modified by the purchase
   * @param boughtValue - the amount to change the attribute by
   * @param spentXP - the amount of XP this purchase costs
   * @returns {Promise<string>} - the ID of the Active Effect created for this purchase
   */
  async _spendXp(boughtPath, boughtValue, spentXP) {
    const spentId = foundry.utils.randomID();
    const effects = {
      name: `purchased-${spentId}`,
      changes: [
        {
          key: boughtPath,
          mode: CONST.ACTIVE_EFFECT_MODES.ADD,
          value: boughtValue,
        },
        {
          key: "system.experience.available",
          mode: CONST.ACTIVE_EFFECT_MODES.ADD,
          value: spentXP * -1,
        }
      ],
    };

    // Brawn increases Soak
    if (boughtPath === "system.characteristics.Brawn.value") {
      effects.changes.push({
        key: "system.stats.soak.value",
        mode: CONST.ACTIVE_EFFECT_MODES.ADD,
        value: 1,
      });
    }
    await this.object.createEmbeddedDocuments("ActiveEffect", [effects]);
    return spentId;
  }

  /**
   * Locates and deletes the Active Effect for a purchased upgrade (e.g., a skill rank)
   * Using this function deletes the AE and generates a lot event for the refund. It does not notify the GM
   * @param purchaseId - ID of the Active Effect created for the purchase. Tracked in the log, if you need to find it
   * @param mode - the mode of operation: a purchase or an adjustment
   * @returns {Promise<void>}
   */
  async _refundPurchase(purchaseId, mode) {
    CONFIG.logger.debug(`refunding ${mode} for ${purchaseId}`);
    const purchasedEffect = this.object.getEmbeddedCollection("ActiveEffect").find(ae => ae.name.includes(purchaseId));
    if (purchasedEffect) {
      const dialog = new Dialog(
        {
          title: game.i18n.localize("SWFFG.Actors.Sheets.Refund.DialogTitle"),
          content: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Text"),
          buttons: {
            done: {
              icon: '<i class="fa-solid fa-check"></i>',
              label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Confirm"),
              callback: async (that) => {
                if(!this.actor.verifyEditModeIsNotEnabled()) return;

                await this.object.deleteEmbeddedDocuments("ActiveEffect", [purchasedEffect.id]);
                CONFIG.logger.debug("deleted AE, updating log");
                let logEntries = this.object.getFlag("starwarsffg", "xpLog") || [];
                let cost = 0;
                let description = 'unknown';
                for (const entry of logEntries) {
                  if (entry.id === purchaseId) {
                    cost = entry.xp.cost;
                    description = entry.description;
                    entry.id = undefined;  // denotes that there is no an AE for the purchase
                  }
                }
                const date = new Date().toISOString().slice(0, 10);
                logEntries.unshift({
                  action: 'refunded',
                  id: undefined,
                  xp: {
                    cost: cost,
                    available: this.object.system.experience.available,
                    total: this.object.system.experience.total,
                  },
                  date: date,
                  description: description,
                });
                await this.object.setFlag("starwarsffg", "xpLog", logEntries);
                CONFIG.logger.debug(`completed refund for ${purchaseId}!`);
              },
            },
            cancel: {
              icon: '<i class="fas fa-cancel"></i>',
              label: game.i18n.localize("SWFFG.Actors.Sheets.Refund.Cancel"),
            },
          },
        },
        {
          classes: ["dialog", "starwarsffg"],
        }
      ).render(true);
    } else {
      CONFIG.logger.warn(`Could not locate purchase with ID ${purchaseId}`);
    }
  }

  /**
   * Remove skill from skill list
   * @param  {object} a - Event object
   */
  async _onRemoveSkill(a) {
    const ability = $(a).data("ability");
    const isCustom = $(a).data("custom");
    if (!isCustom) {
      ui.notifications.info("You can only remove custom skills");
      return;
    }
    await this.object.update({ [`system.skills.-=${ability}`]: null });
  }

  /**
   * Set skill as a skill available in the initiative dialog
   * @param  {object} a - Event object
   */
  _onInitiativeSkill(a) {
    const skill = $(a).data("ability");
    let updateData = {};

    let useSkillForInitiative = false;
    if (!this.object.system.skills[skill]?.useForInitiative) {
      useSkillForInitiative = true;
    }

    foundry.utils.setProperty(updateData, `system.skills.${skill}.useForInitiative`, useSkillForInitiative);
    this.object.update(updateData);
  }

  /**
   * Listen for click events on a filter control to modify the selected filter option.
   * @param {MouseEvent} event    The originating left click event
   * @private
   */
  async _onClickFilterControl(event) {
    event.preventDefault();
    const a = event.currentTarget;
    const filters = this._filters.skills;
    var filter = a.id;
    $(a).prop("checked", true);
    filters.filter = filter;
    await this._onSubmit(event);
  }
  /* -------------------------------------------- */

  /** @override */
  async _updateObject(event, formData) {
    const actorUpdate = ActorHelpers.updateActor.bind(this);
    // Save persistent sheet height and width for future use.
    this.sheetWidth = this.position.width;
    this.sheetHeight = this.position.height;

    await actorUpdate(event, formData);
  }

  /**
   * Drag Event function for creating Hotbar macros for skill rolls
   * @param  {} event
   */
  _onSkillDragStart(event) {
    const li = event.currentTarget;

    $(event.currentTarget).attr("data-item-actorid", this.actor.id);
    const skill = li.dataset.ability;
    const characteristic = li.dataset.characteristic;

    if (skill && characteristic) {
      const dragData = {
        type: "CreateMacro",
        actorId: this.actor.id,
        data: {
          skill,
          characteristic,
          type: "skill",
        },
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      return true;
    }
    return false;
  }

  /**
   * Drag Event function for transferring items between owned actors
   * @param  {Object} event
   */
  _onTransferItemDragStart(event) {
    const li = event.currentTarget;

    $(event.currentTarget).attr("data-item-actorid", this.actor.id);

    const item = this.actor.items.get(li.dataset.itemId);

    // limit transfer on personal weapons/armour/gear and ship weapons
    if (["weapon", "armour", "gear", "shipweapon"].includes(item.type)) {
      const dragData = {
        ...item.toDragData(),
        // flags the drop as a transfer, so the item is moved off this actor rather than copied
        ffgTransfer: true,
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
      // hides the row's unseen value popups, which would otherwise stretch the browser's drag image over other rows
      li.classList.add("dragging");
    } else {
      return false;
    }
  }

  _canDragStart(selector) {
    return this.options.editable && this.actor.isOwner;
  }

  _canDragDrop(selector) {
    return true;
  }

  /**
   * ActiveEffects are transferred to actors by default. In some cases, we don't want them transferred.
   * Suspend anything we don't want (for example, item attachment AEs shouldn't be transferred to an actor because they're holding it)
   * @param droppedItem - the fromUuid item dropped onto this object
   * @returns {Promise<void>}
   * @private
   */
  async _suspendActiveEffects(droppedItem) {
    // Note: this function is currently placeholder. I may implement it - if we get better support for holding attachments
    return;
    const droppedType = droppedItem.type;
    const myType = this.object.type;
    const toSuspend = [];

    if (["itemattachment", "itemmodifier"].includes(droppedType)) {
      CONFIG.logger.info(`Suspending AEs for drag-and-drop of ${droppedType} -> ${myType}`);
      for (const activeEffect of droppedItem.effects) {
        toSuspend.push(activeEffect);
      }
      await this.object.createEmbeddedDocuments("ActiveEffect", toSuspend);
    }
  }

  /**
   * Update specialization talents
   * @param  {Object} data
   */
  async _updateSpecialization(data) {
    CONFIG.logger.debug(`Running Actor initial load`);
    if (this.actor.flags.starwarsffg === undefined) {
        this.actor.flags.starwarsffg = {};
    }
    this.actor.flags.starwarsffg.loaded = true;

    const specializations = this.actor.items.filter((item) => {
      return item.type === "specialization";
    });

    CONFIG.logger.debug(`_updateSpecialization(): data.talentList before we start:`);
    CONFIG.logger.debug(data.talentList.slice());

    // start the talent list only with talents that did not come from a specialization
    const globalTalentList = data.talentList.filter(i => i.source.filter(s => s.type === "talent").length > 0)

    for await (const spec of specializations) {
      CONFIG.logger.debug(`_updateSpecialization(): starting work on ${spec.name}`);

      if (spec?.talentList && spec.talentList.length > 0) {
        spec.talentList.forEach((talent) => {
          const item = talent;
          item.firstSpecialization = spec.id;

          if (item.isRanked) {
            item.rank = typeof talent.rank === "number" ? talent.rank : 1;
          } else {
            item.rank = "N/A";
          }

          let index = globalTalentList.findIndex((obj) => {
            return obj.name === item.name;
          });

          if (index < 0 || !item.isRanked) {
            globalTalentList.push(item);
          } else {
            globalTalentList[index].rank += talent.rank;
          }
        });
      }
      CONFIG.logger.debug(`_updateSpecialization(): globalTalentList after current specialization:`);
      CONFIG.logger.debug(globalTalentList.slice());
    }

    data.talentList = globalTalentList;

    CONFIG.logger.debug(`_updateSpecialization(): data.talentList after update:`);
    CONFIG.logger.debug(data.talentList.slice());
  }

  /**
   * Open dialog for popout editor
   * @param  {Object} event
   */
  _onPopoutEditor(event) {
    event.preventDefault();
    const a = event.currentTarget.parentElement;
    const label = a.dataset.label;
    const key = a.dataset.target;

    const parent = $(a.parentElement);
    const parentPosition = $(parent).offset();

    const windowHeight = parseInt($(parent).height(), 10) + 100 < 200 ? 200 : parseInt($(parent).height(), 10) + 100;
    const windowWidth = parseInt($(parent).width(), 10) < 320 ? 320 : parseInt($(parent).width(), 10);
    const windowLeft = parseInt(parentPosition.left, 10);
    const windowTop = parseInt(parentPosition.top, 10);

    const title = a.dataset.label ? `Editor for ${this.object.name}: ${label}` : `Editor for ${this.object.name}`;

    new PopoutEditor(this.object, {
      name: key,
      title: title,
      height: windowHeight,
      width: windowWidth,
      left: windowLeft,
      top: windowTop,
    }).render(true);
  }

  /**
   * Creates two even columns of skills for display while also sorting them.
   * @param  {Object} data
   */
  _createSkillColumns(data) {
    const numberSkills = Object.values(data.data.skills).length;
    const totalRows = numberSkills + Object.values(data.data.skilltypes).length;

    let colRowCount = Math.ceil(totalRows / 2.0);

    const cols = [[], []];

    let currentColumn = 0;
    let rowsLeft = colRowCount;

    data.data.skilltypes.forEach((type) => {
      // filter and sort skills for current skill category
      let sortFunction = (a, b) => {
        if (a.toLowerCase() > b.toLowerCase()) return 1;
        if (a.toLowerCase() < b.toLowerCase()) return -1;
        return 0;
      };
      if (game.settings.get("starwarsffg", "skillSorting")) {
        sortFunction = (a, b) => {
          return data.data.skills[a].label.localeCompare(data.data.skills[b].label, game.i18n.lang);
        };
      }

      const skills = Object.keys(data.data.skills)
        .filter((s) => data.data.skills[s].type === type.type)
        .sort(sortFunction);

      // if the skill list is larger that the column row count then take into account the added header row.
      if (skills.length >= colRowCount) {
        if (skills.length - colRowCount > 2) {
          colRowCount = Math.ceil((totalRows + 1) / 2.0);
          rowsLeft = colRowCount;
        } else {
          colRowCount = skills.length + 1;
          rowsLeft = colRowCount;
        }
      }

      cols[currentColumn].push({ id: "header", ...type });
      rowsLeft -= 1;
      skills.forEach((s, index) => {
        cols[currentColumn].push({ name: s, ...data.data.skills[s] });
        rowsLeft -= 1;
        if (rowsLeft <= 0 && currentColumn === 0) {
          currentColumn += 1;
          rowsLeft = colRowCount;

          if (index + 1 < skills.length) {
            cols[currentColumn].push({ id: "header", ...type });
            rowsLeft -= 1;
          }
        }
      });
    });

    return cols;
  }

  async _buyCore(event) {
    if(!this.actor.verifyEditModeIsNotEnabled()) return;

    const action = $(event.target).data("buy-action");
    const template = "systems/starwarsffg/templates/dialogs/ffg-confirm-purchase.html";
    let content;
    const availableXP = this.object.system.experience.available;
    const totalXP = this.object.system.experience.total;
    let itemType;
    const groups = [];
    if (action === "specialization") {
      const inCareer = this.object.items.find(i => i.type === "career")?.system?.specializations;
      if (!inCareer) {
        ui.notifications.warn("Could not locate any specializations in your career! Please define them first");
        return;
      }
      const inCareerNames = Object.values(inCareer).map(i => i.name);
      const sources = game.settings.get("starwarsffg", "specializationCompendiums").split(",");
      let outCareer = [];
      let universal = [];
      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        const items = await pack.getDocuments();
        for (const item of items) {
          if (!inCareerNames.includes(item.name) && item.system.universal) {
            universal.push({
              name: item.name,
              id: item.id,
              source: item.uuid,
            });
          } else if (!inCareerNames.includes(item.name)) {
            outCareer.push({
              name: item.name,
              id: item.id,
              source: item.uuid,
            });
          }
        }
      }
      outCareer = sortDataBy(outCareer, "name");
      universal = sortDataBy(universal, "name");
      const baseCost = (this.object.items.filter(i => i.type === "specialization").length + 1) * 10;
      const increasedCost = baseCost + 10;
      if (baseCost > availableXP) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
        return;
      } else if (increasedCost > availableXP) {
        outCareer = [];
      }
      itemType =  game.i18n.localize("TYPES.Item.specialization");
      groups.push("Universal");
      groups.push("In Career");
      groups.push("Out of Career");
      content = await foundry.applications.handlebars.renderTemplate(template, { inCareer, outCareer, universal, baseCost, increasedCost, itemType: itemType, itemCategory: "specialization", groups: groups });
    } else if (action === "signatureability") {
      const sources = game.settings.get("starwarsffg", "signatureAbilityCompendiums").split(",");
      const career = this.object.items.find(i => i.type === "career");
      if (!career) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CareerNotSet"));
        return;
      }
      const rawSelectableItems = career.system.signatureabilities;
      const sigAbilityNames = Object.values(rawSelectableItems).map(i => i.name);
      let selectableItems = [];
      // pull items out of the world
      for (const itemId of Object.keys(rawSelectableItems)) {
        const item = rawSelectableItems[itemId];
        let retrievedItem = game.items.get(item.id);
        if (retrievedItem) {
          selectableItems.push({
            name: retrievedItem.name,
            id: retrievedItem.id,
            source: retrievedItem.uuid,
            cost: parseInt(retrievedItem.system.base_cost),
          });
        }
      }
      // pull items out of compendiums
      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        const items = await pack.getDocuments();
        for (const item of items) {
          if (sigAbilityNames.includes(item.name)) {
            selectableItems.push({
              name: item.name,
              id: item.id,
              source: item.uuid,
              cost: parseInt(item.system.base_cost),
            });
          }
        }
      }
      if (selectableItems.length === 0) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SA.NotSet"));
        return;
      }
      // filter purchasable signature abilities to those where the required specialization upgrades have been purchased
      // filter specializations to those within the career
      const permittedSpecializations = Object.values(career.system.specializations).map(i => i.name);
      const matchingSpecializations = this.object.items.filter(i => i.type === "specialization" && permittedSpecializations.includes(i.name));
      if (matchingSpecializations.length === 0) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Career.Specializations.NotSet"));
        return;
      }
      // loop through signature abilities and build a map of required upgrades
      let newSelectableItems = [];
      for (const selectableItem of selectableItems) {
        const fullItem = fromUuidSync(selectableItem.source);
        // check if any specializations match the required upgrades, discarding them if they do not
        let match;
        for (const specialization of matchingSpecializations) {
          match = true;
          for (let i = 0; i < 4; i++) {
            // if the upgrade is required, and we don't have it learned, this is not a match
            if (fullItem.system.uplink_nodes[`uplink${i}`] && !specialization.system.talents[`talent${i + 16}`].islearned) {
              match = false;
              break;
            }
          }
          if (match) {
            // if any specialization matches the required upgrades, do not check further specializations
            newSelectableItems.push(selectableItem);
            break;
          }
        }
      }
      if (newSelectableItems.length === 0) {
        ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.SA.NoMatch"));
        return;
      }

      // update the list with the filtered list
      selectableItems = newSelectableItems;

      selectableItems = sortDataBy(selectableItems, "name");
      itemType = game.i18n.localize("TYPES.Item.signatureability");
      content = await foundry.applications.handlebars.renderTemplate(template, { selectableItems, itemType: itemType, itemCategory: "signatureability" });
    } else if (action === "forcepower") {
      const sources = game.settings.get("starwarsffg", "forcePowerCompendiums").split(",");
      let selectableItems = [];
      const worldItems = game.items.filter(i => i.type === "forcepower");
      for (const worldItem of worldItems) {
        selectableItems.push({
          name: worldItem.name,
          id: worldItem.id,
          source: worldItem.uuid,
          cost: worldItem.system.base_cost,
          requiredForceRating: parseInt(worldItem.system.required_force_rating),
        });
        addIfNotExist(groups, parseInt(worldItem.system.required_force_rating));
      }
      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        const items = await pack.getDocuments();
        for (const item of items) {
          selectableItems.push({
            name: item.name,
            id: item.id,
            source: item.uuid,
            cost: item.system.base_cost,
            requiredForceRating: parseInt(item.system.required_force_rating),
          });
          addIfNotExist(groups, parseInt(item.system.required_force_rating));
        }
      }
      selectableItems = sortDataBy(selectableItems, "name");
      itemType = game.i18n.localize("TYPES.Item.forcepower");
      groups.sort();
      content = await foundry.applications.handlebars.renderTemplate(template, { selectableItems, itemType: itemType, itemCategory: "forcepower", groups: groups });
    } else if (action === "talent") {
      const purchasedItems = this.object.talentList;
      const sources = game.settings.get("starwarsffg", "talentCompendiums").split(",");
      let selectableItems = [];
      const worldItems = game.items.filter(i => i.type === "talent");
      let worldItemsPack = [];
      for (const worldItem of worldItems) {
        const purchasedItem = purchasedItems.find((pItem) => pItem.name === worldItem.name)
        if(!purchasedItem || purchasedItem.isRanked) {
          worldItemsPack.push({
            name: worldItem.name,
            id: worldItem.id,
            source: worldItem.uuid,
            cost: purchasedItem?.isRanked ? worldItem.system.tier * 5 + 5 * purchasedItem.rank: worldItem.system.tier * 5,
          });
        }
      }
      worldItemsPack = sortDataBy(worldItemsPack, "name");
      selectableItems.push({pack: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Talent.WorldItemsGroup"), items: worldItemsPack});

      for (const source of sources) {
        const pack = game.packs.get(source);
        if (!pack) {
          continue;
        }
        let packItems = [];
        const items = await pack.getDocuments();
        for (const item of items) {
          const purchasedItem = purchasedItems.find((pItem) => pItem.name === item.name)
          if(!purchasedItem || purchasedItem.isRanked) {
            packItems.push({
              name: item.name,
              id: item.id,
              source: item.uuid,
              cost: purchasedItem?.isRanked ? item.system.tier * 5 + 5 * purchasedItem.rank: item.system.tier * 5,
            });
          }
        }
        packItems = sortDataBy(packItems, "name");
        selectableItems.push({pack: pack.metadata.label, items: packItems});
      }
      itemType = game.i18n.localize("TYPES.Item.talent");
      content = await foundry.applications.handlebars.renderTemplate(template, { selectableItems, itemType: itemType, itemCategory: "talent" });
    } else if (action === "characteristic") {
      const characteristic = $(event.target).data("buy-characteristic");
      await this._buyCharacteristicRank(characteristic);
      return;
    } else if (action === "skill") {
      await this._buySkillRank(event.target.parentElement.parentElement.parentElement);
      return;
    } else {
      CONFIG.logger.debug(`Refusing purchase action ${action} since it is not registered`);
      return;
    }

    const dialog = new Dialog(
    {
        title: game.i18n.format("SWFFG.Actors.Sheets.Purchase.DialogTitle", {itemType: itemType}),
        content: content,
        buttons: {
          done: {
            icon: '<i class="fa-regular fa-circle-up"></i>',
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            callback: async (that) => {
              if(!this.actor.verifyEditModeIsNotEnabled()) return;

              const cost = $("#ffgPurchase option:selected", that).data("cost");
              const selected_id = $("#ffgPurchase option:selected", that).data("id");
              const selected_source = $("#ffgPurchase option:selected", that).data("source");
              if (cost > availableXP) {
                ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
                return;
              }
              let purchasedItem = game.items.get(selected_id);
              if (!purchasedItem) {
                purchasedItem = await fromUuid(selected_source);
              }
              if (purchasedItem.type === "forcepower") {
                const currentForceRating = parseInt(this.actor.system.stats.forcePool.max);
                const requiredForceRating = parseInt(purchasedItem.system.required_force_rating);
                if (currentForceRating < requiredForceRating) {
                  ui.notifications.warn(game.i18n.format("SWFFG.Actors.Sheets.Purchase.FP.FRTooLow", {forceRating: currentForceRating, requiredForceRating: requiredForceRating}));
                  return;
                }
              }
              await this.object.createEmbeddedDocuments("Item", [purchasedItem]);
              const AEState = await ActorHelpers.beginEditMode(this.actor, true);
              const updatedAvailableXP = this.actor.system.experience.available;
              // this does not use _spendXp as it's granting items, which AEs cannot reasonably do
              await this.object.update({
                system: {
                  experience: {
                    available: updatedAvailableXP - cost,
                  },
                },
              });
              await xpLogSpend(game.actors.get(this.object.id), `new ${action} ${purchasedItem.name}`, cost, availableXP - cost, totalXP, undefined);
              await ActorHelpers.endEditMode(this.actor, AEState, true);
            },
          },
          cancel: {
            icon: '<i class="fas fa-cancel"></i>',
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CancelPurchase"),
          },
        },
        render: (html) => {
          // hide options (and emptied groups) that don't match the search text
          $("#ffgPurchaseSearch", html).on("input", (event) => {
            const search = event.target.value.toLowerCase();
            const select = $("#ffgPurchase", html)[0];
            $("optgroup option", select).each((i, option) => {
              option.hidden = !option.text.toLowerCase().includes(search);
            });
            $("optgroup", select).each((i, group) => {
              group.hidden = !$("option:not([hidden])", group).length;
            });
            if (select.selectedOptions[0]?.hidden) select.selectedIndex = 0;
          });
        },
      },
      {
        classes: ["dialog", "starwarsffg"],
      }
    ).render(true);
  }

  async _buyCharacteristicRank(characteristic) {
    // this is the current value of the characteristic (including Active Effects)
    const characteristicValue = this.actor.system.characteristics[characteristic].value;
    // this is the value without items that modify it
    const characteristicWithoutAEs =  this.object.toObject().system.characteristics[characteristic].value;

    if (characteristicValue >= game.settings.get("starwarsffg", "maxAttribute")) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.Characteristic.Max"));
      return;
    }
    const availableXP = this.actor.system.experience.available;
    const totalXP = this.actor.system.experience.total;
    const cost = (characteristicValue + 1) * 10;
    if (cost > availableXP) {
      ui.notifications.warn(game.i18n.localize("SWFFG.Actors.Sheets.Purchase.NotEnoughXP"));
      return;
    }
    const dialog = new Dialog(
      {
        title: game.i18n.format("SWFFG.Actors.Sheets.Purchase.Characteristic.ConfirmTitle", {characteristic: characteristic}),
        content: game.i18n.format("SWFFG.Actors.Sheets.Purchase.Characteristic.ConfirmText", {cost: cost, level: characteristicValue + 1, characteristic: characteristic}),
        buttons: {
          done: {
            icon: '<i class="fa-regular fa-circle-up"></i>',
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.ConfirmPurchase"),
            callback: async (that) => {
              if(!this.actor.verifyEditModeIsNotEnabled()) return;

              const statusId = await this._spendXp(`system.characteristics.${characteristic}.value`, 1, cost);
              await xpLogSpend(game.actors.get(this.object.id), `characteristic ${characteristic} level ${characteristicValue} --> ${characteristicValue + 1}`, cost, availableXP - cost, totalXP, statusId);
              await this.render(true);
            },
          },
          cancel: {
            icon: '<i class="fas fa-cancel"></i>',
            label: game.i18n.localize("SWFFG.Actors.Sheets.Purchase.CancelPurchase"),
          },
        },
      },
      {
        classes: ["dialog", "starwarsffg"],
      }
    ).render(true);
  }

  /**
   * Handle clicking the kill minion button
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _handleKillMinion(event) {
    event.stopPropagation();
    const target = $(event.currentTarget);
    const minionHealth = this.actor.system.unit_wounds.value;
    const currentHealth = this.actor.system.stats.wounds.value;
    if (target.hasClass("kill-minion")) {
      let damageAmount = minionHealth - (currentHealth % minionHealth) + 1;
      await this.actor.update({'system.stats.wounds.value': currentHealth + damageAmount});
    } else if (target.hasClass("kill-group")) {
      await this.actor.update({'system.stats.wounds.value': this.actor.system.stats.wounds.max + 1});
    }
  }

  async _xpAdjustment(event) {
    event.preventDefault();
    event.stopPropagation();

    const content = `
    <label for="adjustAmount">${game.i18n.localize("SWFFG.XP.Adjust.Window.Amount")}</label>
    <input type="number" id="adjustAmount" name="adjustAmount" value="0" />
    <label for="adjustReason">${game.i18n.localize("SWFFG.XP.Adjust.Window.Reason")}</label>
    <input type="text" id="adjustReason" name="adjustReason" value="${game.i18n.localize("SWFFG.XP.Adjust.Window.Default")}" />
    <label for="adjustTarget">${game.i18n.localize("SWFFG.XP.Adjust.Window.ApplyTo")}</label>
    <select id="adjustTarget" name="adjustTarget">
      <option value="both">${game.i18n.localize("SWFFG.XP.Adjust.Window.ApplyBoth")}</option>
      <option value="available">${game.i18n.localize("SWFFG.XP.Adjust.Window.ApplyAvailable")}</option>
      <option value="total">${game.i18n.localize("SWFFG.XP.Adjust.Window.ApplyTotal")}</option>
    </select>
    `;

    let d = new Dialog({
      title: game.i18n.localize("SWFFG.XP.Adjust.Window.Title"),
      content: content,
      buttons: {
        one: {
          icon: '<i class="fas fa-check"></i>',
          label: game.i18n.localize("SWFFG.XP.Adjust.Confirm"),
          callback: async () => {
            const availableXPToLog = foundry.utils.deepClone(parseInt(this.actor.system.experience.available));
            const adjustAmount = parseInt($("#adjustAmount").val());
            const adjustReason = foundry.utils.deepClone($("#adjustReason").val());
            const adjustTarget = $("#adjustTarget").val();
            const availableChange = adjustTarget === "total" ? 0 : adjustAmount;
            const totalChange = adjustTarget === "available" ? 0 : adjustAmount;
            const AEState = await ActorHelpers.beginEditMode(this.actor, true);
            const startingAvailableXP =  foundry.utils.deepClone(parseInt(this.actor.system.experience.available));
            const totalXP =  foundry.utils.deepClone(parseInt(this.actor.system.experience.total));
            const updatedAvailableXP = startingAvailableXP + availableChange;
            const updatedTotalXP = totalXP + totalChange;
            await this.actor.update({ 'system.experience.available': updatedAvailableXP, 'system.experience.total': updatedTotalXP });
            await xpLogEarn(
              this.object,
              adjustAmount,
              availableXPToLog + availableChange,
              updatedTotalXP,
              adjustReason,
              "Self"
            );
            await ActorHelpers.endEditMode(this.actor, AEState, true);
          },
        },
        two: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel",
        },
      },
      default: "one",
    });
    d.render(true);
  }

  async _xpExport(event) {
    event.preventDefault();
    event.stopPropagation();
    const existingLog = this.actor.getFlag("starwarsffg", "xpLog");
    const downloadLog = [];
    for (const entry of existingLog) {
      if (Object.keys(entry).includes("id")) {
        delete entry.id;
      }
      downloadLog.push(entry);
    }
    const blob = new Blob([JSON.stringify(downloadLog)], {type: "text/plain"});
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `${this.actor.name}-xpLog.txt`;
    link.click();
    URL.revokeObjectURL(blobUrl);
  }

  async _xpImport(event) {
    event.preventDefault();
    event.stopPropagation();

    const content = `
    <label for="adjustAmount">${game.i18n.localize("SWFFG.XP.Import.Title")}</label>
    <div>
      <input type="file" name="xpLogFile" id="xpLogFile" accept=".txt" />
    </div>
    `;

    let d = new Dialog({
      title: game.i18n.localize("SWFFG.XP.Import.Title"),
      content: content,
      buttons: {
        one: {
          icon: '<i class="fas fa-check"></i>',
          label: game.i18n.localize("SWFFG.XP.Import.Title"),
          callback: async () => {
            const fileElement = $("#xpLogFile");
            const file = fileElement[0].files?.[0];
            const reader = new FileReader();
            reader.readAsText(file, 'UTF-8');
            reader.onload = async ({ target }) => {
              const parsedLog = JSON.parse(target.result);
              CONFIG.logger.debug(`Loading processed XP log: ${JSON.stringify(parsedLog)}`);
              await this.actor.setFlag("starwarsffg", "xpLog", parsedLog);
            }
            reader.onerror = function() {
              ui.notifications.error("Failed to load file contents");
            }
          },
        },
        two: {
          icon: '<i class="fas fa-times"></i>',
          label: "Cancel",
        },
      },
      default: "one",
    });
    d.render(true);
  }

  debounceRender = foundry.utils.debounce(
    (force, options) => {
      super.render(force, options);
    },
    100,
    {
      leading: true,
      maxWait: 100,
    },
  );

  /** @override **/
  render(force, options) {
    this.debounceRender(force, options);
  }

  /** @override **/
  async _onSubmit(event) {
    const formValid = event?.target?.form?.reportValidity();
    if (formValid === false) {
      return;
    }
    return await super._onSubmit(event);
  }

  /**
   * Handle adding a source to vehicles
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _handleSourceControl(event) {
    event.preventDefault();
    event.stopPropagation();
    const action = $(event.currentTarget).data("action");
    const sourceIndex = $(event.currentTarget).data("index");
    if (action === "add") {
      const addSource = new Dialog({
        title: game.i18n.localize("SWFFG.Meta.Sources.AddSource.Title"),
        content: `
          <p>${game.i18n.localize("SWFFG.Meta.Sources.AddSource.Book")} :</p>
          <input type="text" id="book" name="book" value="Force and Destiny Core Rulebook" autofocus>
          <p>${game.i18n.localize("SWFFG.Meta.Sources.AddSource.Page")}:</p>
          <input type="number" id="page" name="page" value="0">
        `,
        buttons: {
          submit: {
            icon: '<i class="fas fa-check"></i>',
            label: game.i18n.localize("SWFFG.Meta.Sources.AddSource.Submit"),
            callback: async (obj, event) => {
              const jObj = $(obj);
              const bookName = jObj.find("#book").val();
              const pageNum = jObj.find("#page").val();
              await this.object.update({"system.metadata.sources": [...this.object.system.metadata.sources, `${bookName} pg. ${pageNum}`]});
            },
          },
          cancel: {
            icon: '<i class="fas fa-x"></i>',
            label: game.i18n.localize("SWFFG.Meta.Sources.AddSource.Cancel"),
          },
        },
        default: "submit",
      });
      addSource.render(true, {focus: true, classes: ["app", "window-app", "dialog", "themed", "theme-light", "starwarsffg-dialog"]});
    } else if (action === "remove") {
      const sources = foundry.utils.deepClone(this.object.system.metadata.sources);
      sources.splice(sourceIndex, 1);
      await this.object.update({"system.metadata.sources": sources});
    }
    this.render(true);
  }

  /**
   * Handle adding a tag to actors
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _handleTagControl(event) {
    event.preventDefault();
    event.stopPropagation();
    const action = $(event.currentTarget).data("action");
    const tagIndex = $(event.currentTarget).data("index");
    if (action === "add") {
      const addTag = new Dialog({
        title: game.i18n.localize("SWFFG.Meta.Tags.AddTag.Title"),
        content: `
          <p>${game.i18n.localize("SWFFG.Meta.Tags.AddTag.Tag")} :</p>
          <input type="text" id="tag" name="tag" value="" autofocus>
        `,
        buttons: {
          submit: {
            icon: '<i class="fas fa-check"></i>',
            label: game.i18n.localize("SWFFG.Meta.Tags.AddTag.Submit"),
            callback: async (obj, event) => {
              const jObj = $(obj);
              const tag = jObj.find("#tag").val();
              const updatedTags = this.object.system.metadata.tags || [];
              updatedTags.push(tag);
              await this.object.update({"system.metadata.tags": updatedTags});
            }
          },
          cancel: {
            icon: '<i class="fas fa-x"></i>',
            label: game.i18n.localize("SWFFG.Meta.Tags.AddTag.Cancel"),
          },
        },
        default: "submit",
      });
      addTag.render(true, {focus: true, classes: ["app", "window-app", "dialog", "themed", "theme-light", "starwarsffg-dialog"]});
    } else if (action === "remove") {
      const tags = foundry.utils.deepClone(this.object.system.metadata.tags);
      tags.splice(tagIndex, 1);
      await this.object.update({"system.metadata.tags": tags});
    }
    this.render(true);
  }
}

/**
 * Sort an array of dicts by a key. Totally not AI generated. But it works :)
 * @param data
 * @param byKey
 * @returns {*}
 */
export function sortDataBy(data, byKey) {
 return data.sort((a, b) => {
    if (a[byKey] < b[byKey]) {
      return -1;
    }
    if (a[byKey] > b[byKey]) {
      return 1;
    }
    return 0;
 });
}

/**
 * Add an element to an array only if it isn't already present in that array
 * @param array
 * @param element
 * @returns {*}
 */
export function addIfNotExist(array, element) {
  let index = array.indexOf(element);
  // Check if the object with the specified property value exists in the array
  if (index === -1) {
    // If not found, push a new object with the desired properties
    array.push(element);
  }
  return array;
}
