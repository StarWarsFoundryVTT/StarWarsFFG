import {DicePoolFFG, RollFFG} from "./dice-pool-ffg.js";
import PopoutEditor from "./popout-editor.js";

const { DialogV2 } = foundry.applications.api;
const { renderTemplate } = foundry.applications.handlebars;
const { debounce, deepClone, duplicate, mergeObject, randomID } = foundry.utils;

/**
 * Extend the base Combat entity.
 * @extends {Combat}
 * Note: slot claiming is in the following format:
 * {
 *   <round>: {
 *     <turnCombatantId>:<claimantCombatantId>,
 *   }
 * }
 *
 * for example, if we had two combatants:
 * combatant "hello" - ID 111
 * combatant "world" - ID 222
 * and "hello" claimed "world's" slot for round one, the structure would look like this:
 * {
 *   1: {
 *     222: 111,
 *   }
 * }
 * and the UI would show "hello" as the sole claimant for this round (the other slot would say "claim this slot")
 */
export class CombatFFG extends Combat {
  /**
   * Adds a generic slot to the combat (via a flag)
   * @param round - INT - the round to add the slot to
   * @param disposition - INT - the disposition of the slot
   * @param initiative - FLOAT - the initiative value of the slot
   * @returns {Promise<void>}
   */
  async addExtraSlot(round, disposition, initiative) {
    const data = {
      name: "__GENERIC_SLOT__",
      disposition: disposition,
      combatantId: randomID(),
      hidden: false,
      visible: true,
      initiative: initiative,
      flags: {
        fake: true,
        disposition: disposition,
      },
    };

    const createdSlotId = (await this.createEmbeddedDocuments("Combatant", [data]))[0].id;
    const createdSlot = this.combatants.get(createdSlotId);
    await createdSlot.setFlag("starwarsffg", "fake", true);
    await createdSlot.setFlag("starwarsffg", "disposition", disposition);
    return createdSlotId;
  }

  /**
   * Adds a slot to the combat with a specific combatant ID
   * @param disposition - disposition to create the combatant with
   * @param initiative - initiative to create the combatant with
   * @param actorId - the ID of the existing actor to assign to the combatant
   * @param tokenId - the ID of the existing token to assign to the combatant
   * @param sceneId - the ID of the existing scene to assign to the combatant
   * @param claimantName - the name of the claimant to assign to the combatant
   * @returns {Promise<void>}
   */
  async addIDedExtraSlot(disposition, initiative, actorId, tokenId, sceneId, claimantName) {
    const data = {
      name: claimantName,
      disposition: disposition,
      actorId: actorId,
      tokenId: tokenId,
      sceneId: sceneId,
      hidden: false,
      visible: true,
      initiative: initiative,
    };

    const createdSlot = (await this.createEmbeddedDocuments("Combatant", [data]))[0];
    // the disposition passed in is not persisted by the create, so record it where the getter can find it again
    await createdSlot.setFlag("starwarsffg", "disposition", disposition);
    return createdSlot.id;
  }

  /**
   * Handler for clicking the "add extra slot" button. Creates a dialog to get the slot details,
   * then calls the function to create the slot
   * @returns {Promise<void>}
   */
  async addInitiativeSlot() {
    // ask the user which disposition and initiative they would like, so we can add a generic slot

    new DialogV2({
      position: { width: 400 },
      window: { title: "SWFFG.Combats.Slots.Dialog.Title" },
      classes: ["starwarsffg-dialog", "themed", "theme-light"],
      content: `
        <div class="form-group inline slim">
          <label for="initiative">${_loc("SWFFG.Combats.Slots.Dialog.Labels.Initiative")}</label>
          <div class="form-fields"><input type="number" id="initiative" name="initiative" value="0"></div>
        </div>
        <fieldset class="flexrow">
          <legend>${_loc("SWFFG.Combats.Slots.Dialog.Labels.Disposition")}</legend>
          <label><input type="radio" id="friendly" name="disposition" value="friendly">${_loc("SWFFG.Combats.Slots.Dialog.Labels.Friendly")}</label>
          <label><input type="radio" id="neutral" name="disposition" value="neutral">${_loc("SWFFG.Combats.Slots.Dialog.Labels.Neutral")}</label>
          <label><input type="radio" id="enemy" name="disposition" value="enemy">${_loc("SWFFG.Combats.Slots.Dialog.Labels.Enemy")}</label>
        </fieldset>
      `,
      buttons: [
        {
          action: "submit",
          default: true,
          icon: "fas fa-check",
          label: "SWFFG.Combats.Slots.Dialog.Labels.Submit",
          callback: async (event, button) => {
            const fields = button.form.elements;
            let disposition = undefined;
            if (fields.friendly.checked) {
              disposition = CONST.TOKEN_DISPOSITIONS["FRIENDLY"];
            } else if (fields.neutral.checked) {
              disposition = CONST.TOKEN_DISPOSITIONS["NEUTRAL"];
            } else if (fields.enemy.checked) {
              disposition = CONST.TOKEN_DISPOSITIONS["HOSTILE"];
            }
            if (disposition === undefined) {
              ui.notifications.warn("You must select a disposition");
              return;
            }
            const initiative = fields.initiative.value;
            if (initiative === "") {
              ui.notifications.warn("You must provide an initiative value");
              return;
            }
            this.debounceRender();
            await this.addExtraSlot(this.round, disposition, parseInt(initiative));
            this.setupTurns();
            game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
          }
        }
      ],
    }).render({ force: true });
  }

  debounceRender = debounce(() => {
    if (ui.combat.viewed === this) {
      ui.combat.render();
    }
  }, 200);

  /** @override */
  async _getInitiativeRoll(combatant, formula) {
    const cData = duplicate(combatant.actor.system);

    if (combatant.actor.type === "vehicle") {
      return new RollFFG("0");
    }

    if (formula === "Vigilance") {
      formula = _getInitiativeFormula(cData.skills.Vigilance, parseInt(cData.characteristics.Willpower.value));
    } else if (formula === "Cool") {
      formula = _getInitiativeFormula(cData.skills.Cool, parseInt(cData.characteristics.Presence.value));
    }

    const rollData = combatant.actor ? combatant.actor.getRollData() : {};

    let roll = await new RollFFG(formula, rollData).roll();

    const total = roll.ffg.success + roll.ffg.advantage * 0.01;
    roll._result = total;
    roll._total = total;

    return roll;
  }

  /** @override */
  _getInitiativeFormula(combatant) {
    return CONFIG.Combat.initiative.formula || game.system.initiative;
  }

  /** @override */
  async rollInitiative(ids, { formula = null, updateTurn = true, messageOptions = {} } = {}) {
    // Make sure we are dealing with an array of ids
    ids = typeof ids === "string" ? [ids] : ids ?? [];
    // rollAll and rollNPC hand over whoever is left to roll, which can be nobody at all
    if (!ids.length) {
      ui.notifications.info("SWFFG.Notifications.Combat.Initiative.NothingToRoll", { localize: true });
      return this;
    }

    const initiative = this;

    const promise = new Promise(async function (resolve, reject) {
      let whosInitiative = initiative.combatant?.name;
      const dicePools = [];
      let vigilanceDicePool = new DicePoolFFG({});
      let coolDicePool = new DicePoolFFG({});
      const addDicePool = new DicePoolFFG({});

      const defaultInitiativeFormula = formula || initiative._getInitiativeFormula();
      if (Array.isArray(ids) && ids.length > 1) {
        whosInitiative = "Multiple Combatants";
      } else {
        const c = initiative.getCombatantByToken(
            initiative.combatants.map(combatant => combatant)
            .filter(combatantData => combatantData._id == ids[0])[0]
            .tokenId);
        //const data = c.actor.system;
        const data = _findActorForInitiative(c);
        if (!data) {
          // the combatant has no rollable data (e.g., a vehicle with no pilot); the user has been warned already
          return resolve(initiative);
        }
        whosInitiative = c.actor.name;

        vigilanceDicePool = _buildInitiativePool(data, "Vigilance");
        coolDicePool = _buildInitiativePool(data, "Cool");

        const initSkills = Object.keys(data.skills).filter((skill) => data.skills[skill].useForInitiative);

        initSkills.forEach((skill) => {
          if (dicePools.find((p) => p.name === skill)) return;

          const skillPool = _buildInitiativePool(data, skill);
          skillPool.label = data.skills[skill].label;
          skillPool.name = skill;
          dicePools.push(skillPool);
        });
      }

      if (dicePools.findIndex((p) => p.name === "Vigilance") < 0) {
        vigilanceDicePool.label = "SWFFG.SkillsNameVigilance";
        vigilanceDicePool.name = "Vigilance";
        dicePools.push(vigilanceDicePool);
      }
      if (dicePools.findIndex((p) => p.name === "Cool") < 0) {
        coolDicePool.label = "SWFFG.SkillsNameCool";
        coolDicePool.name = "Cool";
        dicePools.push(coolDicePool);
      }

      const diceSymbols = {
        advantage: await foundry.applications.ux.TextEditor.enrichHTML("[AD]"),
        success: await foundry.applications.ux.TextEditor.enrichHTML("[SU]"),
        threat: await foundry.applications.ux.TextEditor.enrichHTML("[TH]"),
        failure: await foundry.applications.ux.TextEditor.enrichHTML("[FA]"),
        upgrade: await foundry.applications.ux.TextEditor.enrichHTML("[PR]"),
        force: await foundry.applications.ux.TextEditor.enrichHTML("[FO]"),
      };

      const title = _loc("SWFFG.InitiativeRoll") + ` ${whosInitiative}...`;
      const content = await renderTemplate("systems/starwarsffg/templates/dialogs/ffg-initiative.html", {
        dicePools,
        defaultInitiativeFormula,
        diceSymbols,
      });

      DialogV2.wait({
        position: { width: 400 },
        window: { title },
        classes: ["starwarsffg-dialog", "themed", "theme-light"],
        content,
        render: (event, dialog) => {
          for (const input of dialog.element.querySelectorAll(".addDicePool input")) {
            input.value = addDicePool[input.name];
            const allowNegative = !["boost", "setback", "force"].includes(input.name);
            input.addEventListener("click", () => input.value++);
            input.addEventListener("contextmenu", (event) => {
              event.preventDefault();
              if (allowNegative || input.value > 0) input.value--;
            });
          }
        },
        buttons: [
          {
            action: "one",
            icon: "fas fa-check",
            label: "SWFFG.InitiativeRoll",
            callback: async (event, button) => {
              const container = button.form;
              const currentId = initiative.combatant?.id;

              const baseFormulaType = container.querySelector('input[name="skill"]:checked').value;

              // Iterate over Combatants, performing an initiative roll for each
              const [updates, messages] = await ids.reduce(
                async (results, id, i) => {
                  const [updates, messages] = await results;
                  // Get Combatant data
                  const c = initiative.getCombatantByToken(
                    initiative.combatants.map(combatant => combatant)
                    .filter(combatantData => combatantData._id == id)[0]
                    .tokenId);
                  if (!c || !c.isOwner) return resolve(results);

                  // Detemine Formula
                  const data = _findActorForInitiative(c);
                  // skip combatants with no rollable data (e.g. a vehicle with no pilot); the user has been warned already
                  if (!data) return [updates, messages];
                  const pool = _buildInitiativePool(data, baseFormulaType);

                  const addPool = DicePoolFFG.fromContainer(container.querySelector(`.addDicePool`));
                  pool.success += +addPool.success;
                  pool.advantage += +addPool.advantage;
                  pool.failure += +addPool.failure;
                  pool.threat += +addPool.threat;
                  pool.boost += +addPool.boost;
                  pool.setback += +addPool.setback;
                  pool.force += +addPool.force;
                  pool.upgrade(addPool.upgrades)

                  const rollData = c.actor ? c.actor.getRollData() : {};
                  const roll = await new RollFFG(pool.renderDiceExpression(), rollData, pool).roll();
                  const total = roll.ffg.success + roll.ffg.advantage * 0.01;
                  roll._result = total;
                  roll._total = total;

                  // Roll initiative
                  updates.push({ _id: id, initiative: roll.total });

                  // Determine the roll mode
                  let rollMode = messageOptions.rollMode || game.settings.get("core", "rollMode");
                  if ((c.token.hidden || c.hidden) && rollMode === "roll") rollMode = "gmroll";

                  // Construct chat message data
                  const messageData = mergeObject(
                    {
                      speaker: {
                        scene: canvas.scene.id,
                        actor: c.actor ? c.actor.id : null,
                        token: c.token.id,
                        alias: c.token.name,
                      },
                      flavor: `${c.token.name} ${_loc("SWFFG.InitiativeRoll")} (${_loc(`SWFFG.SkillsName${baseFormulaType.replace(/[: ]/g, "")}`)})`,
                      flags: { "core.initiativeRoll": true },
                    },
                    messageOptions
                  );
                  const chatData = await roll.toMessage(messageData, { create: false, rollMode });

                  // Play 1 sound for the whole rolled set
                  if (i > 0) chatData.sound = null;
                  messages.push(chatData);

                  // Return the Roll and the chat data
                  return results;
                },
                [[], []]
              );
              if (!updates.length) return resolve(initiative);

              // Update multiple combatants
              await initiative.updateEmbeddedDocuments("Combatant", updates);

              // Ensure the turn order remains with the same combatant if there was one active
              if (updateTurn && !!currentId) {
                await initiative.update({ turn: initiative.turns.findIndex((t) => t.id === currentId) });
              }

              // Create multiple chat messages
              await CONFIG.ChatMessage.documentClass.create(messages);

              resolve(initiative);
            },
          },
          {
            action: "two",
            icon: "fas fa-times",
            label: "SWFFG.Cancel",
          },
        ],
      });
    });

    return await promise;
  }

  /**
   * Given an original combatant's ID, look up claims for that slot
   * Note: this is a key lookup
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @returns {undefined|*}
   */
  getSlotClaims(round, slot_id) {
    const claims = this.getFlag('starwarsffg', 'combatClaims') || undefined;
    if (!claims) {
      return undefined;
    }
    return claims[round]?.[slot_id];
  }

  /**
   * Given a claimant's ID, look up the slot they've claimed
   * Note: This is a search-by-value
   * @param round - INT - the round
   * @param combatantId - STRING - the ID of the native combatant for this turn
   * @returns {string|undefined} - an array of
   */
  findSlotClaims(round, combatantId) {
    const claims = this.getFlag('starwarsffg', 'combatClaims') || undefined;
    if (!claims) {
      return undefined;
    }
    const roundClaims = claims[round];
    try {
      return Object.keys(roundClaims).find(key => roundClaims[key] === combatantId) || undefined;
    } catch (error) {
      // we get an exception if there have been no claims in the round yet
      return undefined;
    }
  }

  /**
   * gets any existing initiative claims for this round of a given combat
   * @param round - INT - the round
   * @returns {*|*[]} - a list of combatant IDs (NOT token IDs, NOT actor IDs)
   */
  getClaims(round) {
    const combatClaims = this.getFlag('starwarsffg', 'combatClaims');
    if (combatClaims) {
      return combatClaims[round] || [];
    }
    return [];
  }

  /**
   * Check if a given combatant has any claims in the current combat round
   * @param combatantId - STRING - the combatant ID (NOT token ID, NOT actor ID)
   * @returns {boolean|string} - false if no claims, otherwise the round of the claimant
   */
  hasClaims(combatantId) {
    const claims = this.getClaims(this.round);
    if (!claims) {
      return false;
    }
    if (Object.values(claims).includes(combatantId)) {
      return Object.keys(claims).find(key => claims[key] === combatantId);
    } else {
      return false;
    }
  }

  async handleCombatantRemoval(combatant, options, userId) {
    const claimedSlot = this.findSlotClaims(this.round, combatant.id);
    if (!combatant.combat.started) {
      // the combat hasn't started, remove the actual initiative slot
      await this.removeCombatantOnly(combatant.id);
    }

    const action = game.settings.get("starwarsffg", "removeCombatantAction")
    if (action === "prompt") {
      new DialogV2({
        position: { width: 400 },
        window: { title: "SWFFG.CombatantRemoval.Title" },
        classes: ["starwarsffg-dialog", "themed", "theme-light"],
        content: _loc("SWFFG.CombatantRemoval.Body"),
        buttons: [
          {
            action: "one",
            label: "SWFFG.CombatantRemoval.CombatantOnly",
            callback: async () => {
              await this.doRemoval(combatant, "combatant_only");
            },
          },
          {
            action: "two",
            label: "SWFFG.CombatantRemoval.LastSlot",
            callback: async () => {
              await this.doRemoval(combatant, "last_slot");
            },
          },
          {
            action: "three",
            icon: "fas fa-times",
            label: "SWFFG.Cancel",
          },
        ],
      }).render({ force: true });
    } else {
      await this.doRemoval(combatant, action);
    }
  }

  async doRemoval(combatant, action) {
    switch (action) {
      case "combatant_only": {
        await this.removeCombatantOnly(combatant.id);
        break;
      }
      case "last_slot": {
        await this.removeLastSlot(combatant.id);
        break;
      }
    }
  }

  async handleCombatantAddition(combatant, context, options, combatantI) {
    // there may be cases when this is needed, but for now, we don't need to do anything
    // (leaving as a placeholder until we know for sure)
  }

  async removeCombatantOnly(combatantId) {
    CONFIG.logger.debug("Removing combatant from combat");
    const round = this.round;
    const combatant = this.combatants.get(combatantId);
    const disposition = combatant.disposition;
    const initiative = combatant.initiative;
    CONFIG.logger.debug(`Initial information: combatantId - ${combatantId}, combatantName - ${combatant.name}`);

    // the slot this combatant is sitting in, which may belong to someone else
    const originalCombatantId = this.findSlotClaims(round, combatantId);

    // find who (if anyone) claimed the slot of the combatant being removed
    const claimedSlot = this.getSlotClaims(round, combatantId);
    // prevent constant re-rendering of the tracker
    this.debounceRender();
    if (originalCombatantId) {
      // release the slot the combatant had claimed
      CONFIG.logger.debug("The actor claimed someone else's slot, un-claiming it");
      await this.unclaimSlot(round, originalCombatantId);
    }
    await this.unclaimSlot(round, combatantId);
    // now delete the toRemoveCombatantId slot
    Hooks.off("preDeleteCombatant", CONFIG.FFG.preCombatDelete);
    CONFIG.FFG.preCombatDelete = undefined;
    await this.combatants.get(combatantId).delete();
    if (CONFIG.FFG.preCombatDelete === undefined) {
      CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
    }
    // now create a new slot to replace it
    let replacementTurnId;
    if (combatant.combat.started) {
      CONFIG.logger.debug("Re-creating the slot with the same disposition and initiative");
      replacementTurnId = await this.addExtraSlot(round, disposition, initiative);
    }

    // if there was a claim on the slot replaced, add it back
    if (replacementTurnId && claimedSlot && claimedSlot !== combatantId) {
      CONFIG.logger.debug(`Since this slot was originally claimed by ${claimedSlot}, we are re-claiming it for them`);
      await this.claimSlot(round, replacementTurnId, claimedSlot);
    }
    // re-render the tracker / re-order the turns
    CONFIG.logger.debug("Re-rendering the tracker and emitting a socket event for other clients");
    // force re-checking slots before reordering
    this.prepareDerivedData();
    this.setupTurns();
    // emit a socket event
    game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
  }

  async removeLastSlot(combatantId) {
    CONFIG.logger.debug("Removing last slot of combat...");
    const round = this.round;

    /*
      Steps
        1 - Gather information about the actor being removed
        2 - Gather information about the last slot (of the same disposition)
        3 - Check if the results of steps 1 and 2 are the same or not. if they are different, proceed to step 4a. otherwise, go to 4b
        4a - Locate, record, and remove any claims on the slot of the actor being removed
        5 - Locate, record, and remove any claims on the last slot
        6 - Delete the actor being removed from the combat
        7 - Add a new slot with the last slot data (except Initiative, which is copied from the slot being removed)
        8 - Delete the last slot
        9 - Re-claim slots as needed
        4b - Delete the actor being removed; no further steps are needed
    */

    // the turn the round is sitting on, so it can be pulled back in if the roster shrinks past it
    const startingTurn = this.turn;

    // Step 1 - Gather information about the actor being removed
    const removedCombatant = this.combatants.get(combatantId);
    let removedCombatantId = removedCombatant.id;
    const removedDisposition = removedCombatant.disposition;
    const removedInitiative = removedCombatant.initiative;

    // Step 2 - Gather information about the last slot (of the same disposition)
    let lowestInitiativeValue;
    let lastSlotId;
    for (const combatant of this.combatants) {
      if (combatant.disposition === removedDisposition) {
        if (!lowestInitiativeValue || combatant.initiative < lowestInitiativeValue) {
          lowestInitiativeValue = combatant.initiative;
          lastSlotId = combatant.id;
        }
      }
    }
    const lastSlotCombatant = this.combatants.get(lastSlotId);
    const lastSlotCombatantId = lastSlotId;
    const lastSlotActorId = lastSlotCombatant.actorId;
    const lastSlotSceneId = lastSlotCombatant.sceneId;
    const lastSlotTokenId = lastSlotCombatant.tokenId;
    const lastSlotName = lastSlotCombatant.name;
    let lastSlotActorClaimedRemovedCombatant;

    // prevent constant re-rendering of the tracker
    this.debounceRender();
    // prevent an infinite loop as we delete actors
    Hooks.off("preDeleteCombatant", CONFIG.FFG.preCombatDelete);

    // Step 3 - Check if the results of steps 1 and 2 are the same or not. if they are different, proceed to step 4a. otherwise, go to 4b
    if (removedCombatantId !== lastSlotCombatantId) {
      // Step 4a - Locate, record, and remove any claims on the slot of the actor being removed
      let removedClaimantId = this.getSlotClaims(round, removedCombatantId);
      // we should only reclaim the slot if the claimant is not the one being removed
      const removedClaimantIsRemovedCombatant = removedClaimantId === removedCombatantId;
      if (removedClaimantId) {
        lastSlotActorClaimedRemovedCombatant = lastSlotCombatantId === removedClaimantId;
        // revoke the claim on the removedCombatant slot
        await this.unclaimSlot(round, removedCombatantId);
      }

      // Step 5 - Locate, record, and remove any claims on the last slot
      const lastClaimantId = this.getSlotClaims(round, lastSlotCombatantId);
      const lastClaimantIsRemovedCombatant = lastClaimantId === removedCombatantId;
      if (lastClaimantId) {
        // revoke the claim on the removedCombatant slot
        await this.unclaimSlot(round, lastSlotCombatantId);
      }

      // Step 6 - Delete the actor being removed from the combat
      await this.combatants.get(removedCombatantId).delete();

      // Step 7 - Add a new slot with the last slot data (except Initiative, which is copied from the slot being removed)
      // a generic last slot has no actor or token to copy, so the replacement has to be generic as well
      const removedCombatantReplacementId = lastSlotActorId
        ? await this.addIDedExtraSlot(
            removedDisposition,
            removedInitiative,
            lastSlotActorId,
            lastSlotTokenId,
            lastSlotSceneId,
            lastSlotName,
          )
        : await this.addExtraSlot(round, removedDisposition, removedInitiative);

      // Step 8 - Delete the last slot
      await this.combatants.get(lastSlotCombatantId).delete();

      // Step 9 - Re-claim slots as needed
      if (removedClaimantId && !removedClaimantIsRemovedCombatant) {
        if (lastSlotActorClaimedRemovedCombatant) {
          // the last actor had the removed slot claimed
          await this.claimSlot(round, removedCombatantReplacementId, removedCombatantReplacementId);
        } else {
          // a different actor had the removed slot claimed
          await this.claimSlot(round, removedCombatantReplacementId, removedClaimantId);
        }
      } else if (lastClaimantId && !lastClaimantIsRemovedCombatant) {
        // the last slot's claim moves to its replacement, keeping whoever made it
        // (a self-claim follows the actor, who is now sitting in the replacement slot)
        const claimantId = lastClaimantId === lastSlotCombatantId ? removedCombatantReplacementId : lastClaimantId;
        await this.claimSlot(round, removedCombatantReplacementId, claimantId);
      }
    } else {
      // Step 4b - Delete the actor being removed; no further steps are needed
      await this.combatants.get(removedCombatantId).delete();
    }
    // a turn index past the end of the shorter roster makes setupTurns roll the round over,
    // which would leave this round's claims behind
    if (startingTurn >= this.combatants.size) {
      await this.update({turn: this.combatants.size - 1});
    }
    // re-enable the hooks we disabled
    CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
    this.setupTurns();
  }

  /**
   * Claim a slot for a given combatant
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @param combatantId - STRING - the combatant ID (NOT token ID, NOT actor ID)
   * @returns {Promise<void>}
   */
  async claimSlot(round, slot_id, combatantId) {
    if (!game.user.isGM) {
      const data = {
        combatId: this.id,
        round: round,
        slot: slot_id,
        combatantId: combatantId,
      }
      game.socket.emit("system.starwarsffg", {event: "combat", data: data});
      return;
    }
    const claims = {
      ...this.getFlag('starwarsffg', 'combatClaims')
    };
    if (!claims[round]) {
      claims[round] = {};
    }
    claims[round][slot_id] = combatantId;
    await this.setFlag('starwarsffg', 'combatClaims', claims);
  }

  /**
   * Un-claim a slot for a given combatant
   * @param round - INT - the round
   * @param slot_id - STRING - the ID of the native combatant for this turn
   * @returns {Promise<void>}
   */
  async unclaimSlot(round, slot_id) {
    if (!game.user.isGM) {
      // only the GM can un-claim a slot
      return;
    }
    await this.unsetFlag('starwarsffg', `combatClaims.${round}.${slot_id}`);
  }

  /**
   * Used by the Combat Tracker to update the initiative of a single slot
   * @param el
   * @returns {Promise<void>}
   */
  async updateCombatant(el) {
    const slotId = el.getAttribute("data-alt-id");
    const combatant = this.combatants.get(slotId);
    const currentInitiative = combatant.initiative;
    new DialogV2({
      position: { width: 400 },
      window: { title: "SWFFG.Combats.Slots.Dialog.Title" },
      classes: ["starwarsffg-dialog", "themed", "theme-light"],
      content: `
        <p>${_loc("SWFFG.Combats.Slots.Dialog.Labels.Initiative")} :</p>
        <input type="number" id="initiative" name="initiative" value="${currentInitiative}">
      `,
      buttons: [
        {
          action: "submit",
          default: true,
          icon: "fas fa-check",
          label: "SWFFG.Combats.Slots.Dialog.Labels.Submit",
          callback: async (event, button) => {
            const fields = button.form.elements;
            const initiative = +fields.initiative.value;
            if (initiative === "") {
              ui.notifications.warn("You must provide an initiative value");
              return;
            }
            await combatant.update({initiative: initiative});
            game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
          }
        }
      ],
    }).render({ force: true });
  }

  async removeCombatant(el) {
    const round = this.round;
    // find the combatant being right-clicked
    const clickedCombatantId = el.getAttribute("data-alt-id");
    const clickedCombatantName = this.combatants.get(clickedCombatantId)?.name;
    CONFIG.logger.debug("Detected combatant removal on custom combat tracker, working...");
    CONFIG.logger.debug(`Right clicked original actor was ${clickedCombatantName} (${clickedCombatantId})`);
    // find the claimant on the slot being right-clicked
    const toRemoveCombatantId = this.getSlotClaims(round, clickedCombatantId);
    if (!toRemoveCombatantId) {
      return ui.notifications.warn("SWFFG.Notifications.Combat.Remove.Slot", { localize: true });
    }
    const toRemoveCombatantName = this.combatants.get(toRemoveCombatantId)?.name;
    CONFIG.logger.debug(`Actor actually being removed is ${toRemoveCombatantName} (${toRemoveCombatantId})`);
    // pull disposition and initiative from the actor being removed (so we can re-create the slot with those values)
    const disposition = CONST.TOKEN_DISPOSITIONS[el.getAttribute("data-disposition").replace('Enemy', 'Hostile').toUpperCase()];
    const initiative = this.combatants.get(toRemoveCombatantId).initiative;

    // see if there is a claim on the slot for the actor being removed (which may not have been the one right-clicked)
    const toRemoveClaimantId = this.getSlotClaims(round, toRemoveCombatantId);
    const toRemoveClaimantName = this.combatants.get(toRemoveClaimantId)?.name;
    // prevent constant re-rendering of the tracker
    this.debounceRender();
    if (toRemoveClaimantId) {
      CONFIG.logger.debug(`Located claim on actor's slot by ${toRemoveClaimantName} (${toRemoveClaimantId}), un-claiming it`);
      // if there is a claim on the slot being removed, un-claim it
      await this.unclaimSlot(round, toRemoveCombatantId);
    }

    // un-claim the slot we're removing the actor from
    CONFIG.logger.debug("Releasing the claim of the actor being removed");
    await this.unclaimSlot(round, clickedCombatantId);
    // now delete the toRemoveCombatantId slot
    CONFIG.logger.debug("Ok, actually removing the actor");
    Hooks.off("preDeleteCombatant", CONFIG.FFG.preCombatDelete);
    await this.combatants.get(toRemoveCombatantId).delete();
    CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
    // now create a new slot to replace it
    CONFIG.logger.debug("Re-creating the slot with the same disposition and initiative");
    const replacementTurnId = await this.addExtraSlot(round, disposition, initiative);

    // if there was a claim on the slot replaced, add it back
    if (toRemoveClaimantId && toRemoveClaimantId !== toRemoveCombatantId) {
      CONFIG.logger.debug(`Since this slot was originally claimed by ${toRemoveClaimantName}, we are re-claiming it for them`);
      await this.claimSlot(round, replacementTurnId, toRemoveClaimantId);
    }
    // re-render the tracker / re-order the turns
    CONFIG.logger.debug("Re-rendering the tracker and emitting a socket event for other clients");
    this.setupTurns();
    // emit a socket event
    game.socket.emit("system.starwarsffg", {event: "trackerRender", combatId: this.id});
  }

  /** @override */
  async delete() {
    for (const combatant of this.combatants.contents) {
      await combatant.removeCombatEffects();
    }
    await super.delete();
  }

  /** @override */
  async prepareDerivedData() {
    super.prepareDerivedData();
    if (!game.settings.get("starwarsffg", "useGenericSlots")) {
      // the core tracker renders the combatants directly and never reads customTurns
      return;
    }
    CONFIG.logger.debug("Preparing combat data for custom tracker!");

    const newInitiatives = {
      [CONST.TOKEN_DISPOSITIONS.FRIENDLY]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY).map(i => i.initiative),
      [CONST.TOKEN_DISPOSITIONS.NEUTRAL]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL).map(i => i.initiative),
      [CONST.TOKEN_DISPOSITIONS.SECRET]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.SECRET).map(i => i.initiative),
      [CONST.TOKEN_DISPOSITIONS.HOSTILE]: this.combatants.filter(i => i.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE).map(i => i.initiative),
    }

    // sort the initiatives
    newInitiatives[CONST.TOKEN_DISPOSITIONS.FRIENDLY].sort(sortInit);
    newInitiatives[CONST.TOKEN_DISPOSITIONS.NEUTRAL].sort(sortInit);
    newInitiatives[CONST.TOKEN_DISPOSITIONS.SECRET].sort(sortInit);
    newInitiatives[CONST.TOKEN_DISPOSITIONS.HOSTILE].sort(sortInit);

    // used to track how many slots have occurred per side - we care to mark slots as "unused" if they're past the number of alive combatants
    let turnTracker = {
      [CONST.TOKEN_DISPOSITIONS.FRIENDLY]: 0,
      [CONST.TOKEN_DISPOSITIONS.NEUTRAL]: 0,
      [CONST.TOKEN_DISPOSITIONS.SECRET]: 0,
      [CONST.TOKEN_DISPOSITIONS.HOSTILE]: 0,
    };

    if (!this.turns) {
      CONFIG.logger.debug("skipping due to lack of turns");
      return;
    }

    const turns = await Promise.all(this.turns.map(async (turn, index) => {
      CONFIG.logger.debug(`Processing turn for ${turn?.name}`);
      turn.owner = turn?.isOwner || false;
      // combatant ID of the claimant of this slot, if it exists
      const claimantId = this.getSlotClaims(this.round, turn.id);
      // actor data of the claimant
      const claimant = claimantId ? (this.combatants.get(claimantId)) : undefined;
      // true if if there's a claim on the slot and combat has started
      const claimed = this.started ? claimantId !== undefined : true;
      // the normal actor for this slot. may or may not match the claimant
      const combatant = deepClone(this.combatants.get(turn.id));
      if (!combatant) {
        CONFIG.logger.debug("No combatant found, skipping");
        return turn;
      }
      // track the disposition: the token, if it exists, then the actor, if it exists, then turn.defeated (which is where we stash extra slot initiative)
      // a slot with nothing left to read a side from still has to render, so it falls in with the neutrals
      const disposition = combatant.disposition ?? CONST.TOKEN_DISPOSITIONS.NEUTRAL;
      // can the user claim this slot?
      const canClaim = (disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY && !claimed) || game.user.isGM;

      // the highest possible initiative for this combatant
      const slotInitiative = newInitiatives[disposition].pop();

      let claim = {};
      let hasRolled = true;

      if (this.started && claimant) {
        // the slot is claimed
        CONFIG.logger.debug(`slot ${index} has been claimed by ${claimant.name}`);
        const hidden = this._getTokenHidden(claimant.tokenId);
        const defeated = claimant.isDefeated;

        // the same icons core's tracker shows for a combatant
        const effects = new Set();
        const SHOW_ICON = CONST.ACTIVE_EFFECT_SHOW_ICON;
        for (const effect of claimant.actor?.appliedEffects ?? []) {
          if (effect.showIcon === SHOW_ICON.ALWAYS || (effect.showIcon === SHOW_ICON.CONDITIONAL && effect.isTemporary)) {
            effects.add(effect.img);
          }
        }

        if (!hidden && turn.css) {
          turn.css = turn?.css?.replace('hidden', '');
        }

        if (claimant.initiative === null || claimant.initiative === undefined) {
          CONFIG.logger.debug("setting hasRolled to false (no initiative for claimant)");
          hasRolled = false;
        }

        claim = {
          id: claimant.id,
          combatantId: combatant.id,
          name: claimant.name,
          img: claimant.img ?? CONST.DEFAULT_TOKEN,
          owner: claimant.isOwner,
          defeated,
          hidden: hidden,
          canPing: claimant.sceneId === canvas.scene?.id && game.user.hasPermission("PING_CANVAS"),
          effects,
          initiative: claimant.initiative,
          claimantToken: claimant.token,
        };

        turn.hidden = hidden;
        // trigger the turnActive marker to be refreshed
        turn.claimed = claimantId;
        claimant?.token?.object?._refreshTurnMarker();
      } else {
        CONFIG.logger.debug(`slot ${index} is unclaimed`);
        if (combatant) {
          turn.combatantId = combatant.id;

          if (combatant && Object.keys(combatant).includes("tokenId")) {
            combatant.hidden = this._getTokenHidden(combatant.tokenId);
          } else {
            combatant.hidden = false;
          }

          // sync the turn state to the token state
          turn.hidden = combatant.hidden;
          if (combatant.initiative === null || combatant.initiative === undefined) {
            hasRolled = false;
          }
        }

        // trigger the turnActive marker to be refreshed
        turn.token?.object?._refreshTurnMarker();
      }

      if (combatant.css === undefined || combatant.css === null) {
        combatant.css = "";
      }
      if (this.turn === index) {
        combatant.active = true;
        combatant.css += " active";
      } else {
        combatant.active = false;
        combatant.css = "";
      }

      let slotType;
      if (disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY) {
        slotType = 'Friendly';
      } else if (disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE) {
        slotType = 'Enemy';
      } else if (disposition === CONST.TOKEN_DISPOSITIONS.SECRET) {
        slotType = 'Secret';
      } else {
        slotType = 'Neutral';
      }

      // determine if we should mark the slot as unneeded
      let unused = false;
      if (!claimed) {
        // claimed slots are already spoken for, so only the free ones are counted against who is left to act
        turnTracker[disposition]++;
        unused = turnTracker[disposition] > this._getCombatantStateCount(disposition);
      }

      // we do not care about the defeated status since defeated units get their slot marked unused
      if (turn.css) {
        turn.css = turn.css.replace('defeated', '');
      }

      // extract the initiative information into icons for rendering on the combat tracker
      const initiativeImage = {
        "successes": "",
        "advantages": "",
        "triumphs": "",
      }
      if (slotInitiative) {
        const initiativeParts = slotInitiative.toFixed(2);
        const decimalPosition = initiativeParts.indexOf(".");
        const successes = initiativeParts.substring(0, decimalPosition);
        const triumphs = initiativeParts.substring(decimalPosition + 1, decimalPosition + 2);
        const advantages = initiativeParts.substring(decimalPosition + 2, decimalPosition + 3);

        for (let x = 0; x < successes; x++) {
          initiativeImage['successes'] += await foundry.applications.ux.TextEditor.enrichHTML("[su]");
        }
        for (let x = 0; x < advantages; x++) {
          initiativeImage['advantages'] += await foundry.applications.ux.TextEditor.enrichHTML("[ad]");
        }
        for (let x = 0; x < triumphs; x++) {
          initiativeImage['triumphs'] += await foundry.applications.ux.TextEditor.enrichHTML("[tr]");
        }
      }

      return {
        ...turn,
        ...claim,
        slotType: slotType,
        initiative: slotInitiative,
        hasRolled: hasRolled,
        claimed,
        canClaim,
        activationId: slotInitiative ? slotInitiative.activationId : undefined,
        unused: unused,
        initiativeImage,
      }
    }));

    // write to customTurns to avoid permanent changes
    this.customTurns = turns;
  }

  /**
   * Determine the hidden status of a token, since the state in the combat tracker seems to lag
   * @param tokenId
   * @returns {boolean}
   * @private
   */
  _getTokenHidden(tokenId) {
    let hidden = true;
    const scene = game.scenes.find(i => i.isView);
    if (!scene) {
      return false;
    }
    const token = scene.tokens.get(tokenId);
    if (token) {
      hidden = token.hidden;
    }
    CONFIG.logger.debug(`looked up hidden state for ${token?.name}/${tokenId} on scene ${scene.id}: ${hidden}`);
    return hidden;
  }

    /**
   * get the number of combatants on a given side who are alive and have yet to claim a slot this round
   * anyone already holding a claim (alive or not) keeps that slot, so they do not need one of the free ones
   * @param disposition
   * @returns {number}
   * @private
   */
  _getCombatantStateCount(disposition) {
    const total =  this.combatants.filter(i => i.disposition === disposition);
    const waiting = total.filter(i => !i.isDefeated && !this.hasClaims(i.id));
    CONFIG.logger.debug(`getting combatant state count for ${disposition}`)
    CONFIG.logger.debug(`detected ${total.length} real slots, and ${waiting.length} combatants still to act`);
    return waiting.length;
  }
}

function _getInitiativeFormula(skill, ability) {
  const dicePool = new DicePoolFFG({
    ability: ability,
    boost: parseInt(skill.boost),
    setback: parseInt(skill.setback),
    force: parseInt(skill.force),
  });
  dicePool.upgrade(parseInt(skill.rank));
  return dicePool.renderDiceExpression();
}

function _findActorForInitiative(c) {
  let data = c.actor.system;
  CONFIG.logger.debug("Attempting to find initiative data for actor in combat");
  if (c.actor.type === "vehicle") {
    CONFIG.logger.debug("Actor is a vehicle, looking for initiative crew role.");
    const crew = c.actor.getFlag("starwarsffg", "crew") ?? [];
    const initiativeCrew = crew.find((member) => member.role === "Pilot");
    const realActor = initiativeCrew ? game.actors.get(initiativeCrew.actor_id) : undefined;
    if (!realActor?.system) {
      // a vehicle has no skills of its own, so without a pilot there is nothing to roll
      CONFIG.logger.warn("You must set a crew member with the pilot role to roll initiative for a vehicle");
      ui.notifications.warn("SWFFG.Crew.Initiative.NoPilot", { localize: true });
      return null;
    }
    CONFIG.logger.debug("Found initiative crew role, swapping data to crew member");
    data = realActor.system;
  }
  CONFIG.logger.debug("Finished checking");
  return data;
}

function _buildInitiativePool(data, skill) {
  const skillData = data.skills[skill];
  const characteristic = data.characteristics[skillData.characteristic].value;
  // same skill modifiers as a roll from the skills tab
  const pool = new DicePoolFFG({
    ability: Math.max(characteristic, skillData.rank),
    boost: skillData.boost ?? 0,
    setback: skillData.setback ?? 0,
    force: skillData.force ?? 0,
    advantage: skillData.advantage ?? 0,
    dark: skillData.dark ?? 0,
    light: skillData.light ?? 0,
    failure: skillData.failure ?? 0,
    threat: skillData.threat ?? 0,
    success: skillData.success ?? 0,
    triumph: skillData.triumph ?? 0,
    despair: skillData.despair ?? 0,
    upgrades: skillData.upgrades ?? 0,
    remsetback: skillData.remsetback ?? 0,
  });
  pool.upgrade(Math.min(characteristic, skillData.rank) + pool.upgrades);

  return pool;
}

export class CombatTrackerFFG extends foundry.applications.sidebar.tabs.CombatTracker {

  /** @inheritdoc */
  static PARTS = {
    header: {
      template: "systems/starwarsffg/templates/combat/ffg-combat-tracker-header.html",
    },
    tracker: {
      template: "systems/starwarsffg/templates/combat/ffg-combat-tracker-body.html",
    },
    footer: {
      template: "systems/starwarsffg/templates/combat/ffg-combat-tracker-footer.html",
    },
  };

  /** @override */
  async _onRender(context, options) {
    try {
      await super._onRender(context, options);
    } catch (error) {
      CONFIG.logger.debug(`Custom combat tracker caught semi-expected render error: ${error}`)
    }
    const claimElement = this.element.querySelector('a[data-claim-slot]');
    if (claimElement) {
      claimElement.addEventListener("click", this._claimInitiativeSlot.bind(this));
    }
  }

  /**
   * Initial JS handler for the "claim slot" button on the combat tracker
   * @param event
   * @returns {Promise<void>}
   * @private
   */
  async _claimInitiativeSlot(event) {
    const slot = $(event.currentTarget).data('claim-slot');
    const slotId = this.viewed.turns[slot].id;
    const tokenCount = canvas.tokens.controlled.length;
    const ownedTokenCount = canvas.tokens.ownedTokens.length;
    // you must have a single token selected to claim a slot
    if (tokenCount !== 1 && ownedTokenCount !== 1) {
      ui.notifications.warn("SWFFG.Notifications.Combat.Claim.OneToken", { localize: true });
      return;
    }
    const token = ownedTokenCount === 1 ? canvas.tokens.ownedTokens[0] : canvas.tokens.controlled[0];
    // match the token - unlinked tokens of one actor are separate combatants
    const combatant = this.viewed.combatants.find(i => i.tokenId === token.id && i.sceneId === token.scene.id);
    if (!combatant) {
      ui.notifications.warn("SWFFG.Notifications.Combat.Claim.Combatant", { localize: true });
      return;
    }
    // ensure combatant is permitted in this type of slot
    const combatantDisposition = combatant?.token?.disposition ?? combatant?.actor?.token?.disposition ?? token?.document?.disposition ?? 0;
    const slotDisposition = this.viewed.turns[slot]?.token?.disposition ?? this.viewed.turns[slot]?.actor?.token?.disposition ?? this.viewed.turns[slot]?.disposition ?? 0;
    if (slotDisposition !== combatantDisposition) {
      ui.notifications.warn("SWFFG.Notifications.Combat.Claim.SlotType", { localize: true });
      return;
    }
    await this.viewed.claimSlot(this.viewed.round, slotId, combatant.id);
  }

  /** @override */
  async _prepareContext(options) {
    const combat = this.viewed;
    if (!combat) {
      return await super._prepareContext(options);
    }

    // create a copy of the turn data, then set hidden to false so non-GMs can view all turns, then set the data back
    const tempData = deepClone(this.viewed.turns);
    for (const turn of this.viewed.turns) {
      turn.hidden = false;
    }
    const data = await super._prepareContext(options);
    const turnData = {
      Friendly: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY),
      Enemy: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE),
      Neutral: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL),
      Secret: this.viewed.turns.filter(i => combat.combatants.get(i.id)?.token?.disposition === CONST.TOKEN_DISPOSITIONS.SECRET),
    };

    // update visibility state for each token
    for (const turn of turnData['Friendly']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    for (const turn of turnData['Enemy']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    for (const turn of turnData['Neutral']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    for (const turn of turnData['Secret']) {
      const combatant = combat.combatants.get(turn.id);
      turn.hidden = this._getTokenHidden(combatant.tokenId);
      turn.slotClaimed = combat.hasClaims(combatant.id);
    }

    // the current custom turn
    await this.viewed.prepareDerivedData();
    const currentTurn = this.viewed.customTurns[this.viewed.turn];
    // if the current user is an owner of the current turn (true is claimed, or they're a GM)
    const customControl = currentTurn ? currentTurn.owner : false;

    return {
      ...data,
      hasCombat: this.viewed?.started,
      round: this.viewed?.round,
      custom_turns: this.viewed.customTurns,
      customControl: customControl,
      turnData,
    };
  }

  /**
   * get the total number of slots for a given disposition, including any extra slots
   * @param combat
   * @param disposition
   * @returns {number}
   * @private
   */
  _getDispositionSlotCount(combat, disposition) {
    return combat.combatants.filter(i => i.disposition === disposition).length;
  }

  /** @override */
  _getEntryContextOptions() {
    const baseEntries = super._getEntryContextOptions();
    // update and remove go through the combat, which keeps slots and claims in step
    const updateCombatantEntry = baseEntries.find(i => i.label === "COMBATANT.ACTIONS.Update");
    if (updateCombatantEntry) {
      updateCombatantEntry.label = "SWFFG.Notifications.Combat.Initiative.Update";
      updateCombatantEntry.onClick = async (event, el) => {
        await this.viewed.updateCombatant(el);
      };
    }

    const removeCombatantEntry = baseEntries.find(i => i.label === "COMBATANT.ACTIONS.Remove");
    if (removeCombatantEntry) {
      removeCombatantEntry.onClick = async (event, el) => {
        await this.viewed.removeCombatant(el);
      };
    }

    const removeSlot = {
      label: 'SWFFG.Notifications.Combat.Claim.RemoveSlot',
      icon: '<i class="fa-regular fa-trash-alt"></i>',
      onClick: async (event, el) => {
        const index = +el.getAttribute("data-slot-index");
        if (!isNaN(index)) {
          await this._removeSlot(this.viewed.round, el);
        }
      },
    };

    // Allow GMs to revoke an initiative slot claim.
    const unClaimSlot = {
      label: 'SWFFG.Notifications.Combat.Claim.UnClaim',
      icon: '<i class="fa-regular fa-xmark"></i>',
      onClick: async (event, el) => {
        const li = $(el);
        const index = +li.data('slot-index');
        if (!isNaN(index)) {
          await this.viewed.unclaimSlot(this.viewed.round, this.viewed.turns[index].id);
        }
      },
    };

    // initiative belongs to the slot, so there is no rerolling it
    const entries = baseEntries.filter(i => i.label !== "COMBATANT.ACTIONS.Reroll");

    return [...entries, removeSlot, unClaimSlot];
  }

  async _removeSlot(tracker, el) {
    CONFIG.logger.debug("Removing slot from combat");
    const combat = this.viewed;
    if (!combat) {
      ui.notifications.error("Error detecting combat, try starting/ending combat?");
    }
    const round = combat.round;
    const turn = el.getAttribute("data-slot-index");
    const combatant = combat.turns[turn];
    const claim = combat.getSlotClaims(round, combatant.id);
    const claimed = claim !== undefined;
    const disposition = CONST.TOKEN_DISPOSITIONS[el.getAttribute("data-disposition").replace('Enemy', 'Hostile').toUpperCase()];

    if (claimed) {
      ui.notifications.warn("You must un-claim the slot before removing it");
      return;
    }
    const slotCount = this._getDispositionSlotCount(combat, disposition)
    const presentCount = combat.combatants.filter(i => i?.token?.disposition === disposition).length;

    CONFIG.logger.debug(`detected ${presentCount} total combatants for disposition ${disposition}, along with ${slotCount} total slots`);

    if (slotCount - 1 < presentCount) {
      ui.notifications.warn(`You must retain enough slots for all actors in the combat (${presentCount})`);
      return;
    }

    const fakeTurn = combatant?.flags?.fake || false;
    if (fakeTurn) {
      // if it's a fake slot, delete it
      CONFIG.logger.debug("This is a non-actor turn, deleting");
      Hooks.off("preDeleteCombatant", registerHandleCombatantRemoval);
      await combatant.delete();
      CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
    } else {
      // this is a real slot, we need to find a replacement
      // the approach is to pick another slot, copy data from that slot to our slot, copy claims to our slot (as needed)
      //   and then delete that fake slot
      // locate a fake turn
      CONFIG.logger.debug("This slot is owned by a real actor, doing some magic");
      const replacementTurn = combat.turns.find(i => i.flags?.fake && i.disposition === combatant.disposition);
      if (!replacementTurn) {
        CONFIG.logger.warn("Unable to find a replacement turn, likely concurrency issues");
        return;
      }
      CONFIG.logger.debug(`Replacement turn is ${replacementTurn.name} / ${replacementTurn.id}`);
      await combatant.update({initiative: replacementTurn.initiative});
      const replacementClaimed = combat.getSlotClaims(round, replacementTurn.id);
      CONFIG.logger.debug(`Claims on replacement slot: ${replacementClaimed}`);
      if (replacementClaimed) {
        await combat.unclaimSlot(round, replacementTurn.id);
        await combat.claimSlot(round, combatant.id, replacementClaimed);
      }
      Hooks.off("preDeleteCombatant", registerHandleCombatantRemoval);
      await replacementTurn.delete();
      CONFIG.FFG.preCombatDelete = Hooks.on("preDeleteCombatant", registerHandleCombatantRemoval);
    }
  }

  /** @override */
  _attachFrameListeners() {
    super._attachFrameListeners();
    // allow clicking the custom combat stuff and zooming to the combatant
    this.element.addEventListener("click", this._onCombatantMouseDown.bind(this));
  }

  /** @override */
  async _onCombatantMouseDown(event) {
    CONFIG.logger.debug("Caught click on custom combat tracker");
    if ( (event.target instanceof HTMLInputElement) || (event.target instanceof HTMLButtonElement) ) {
      CONFIG.logger.debug("Rejected click due to wrong place");
      return;
    }
    if (event.target.classList.contains("roll")) {
      CONFIG.logger.debug("rejecting click as this is an initiative roll");
      return;
    }

    const { combatantId } = event.target?.dataset ?? {};
    const combatant = this.viewed?.combatants?.get(combatantId);
    if ( !combatant ) {
      CONFIG.logger.debug("Unable to find combatant");
      return;
    }
    if ( event.type === "dblclick" ) {
      if ( combatant.actor?.testUserPermission(game.user, "OBSERVER") ) combatant.actor?.sheet.render(true);
      return;
    }
    const token = combatant.token?.object;
    if ( !token ) {
      CONFIG.logger.debug("Unable to find token");
      return;
    }
    CONFIG.logger.debug("Accepted, should be animating");
    canvas.animatePan(token.center);
  }

  /**
   * Determine the hidden status of a token, since the state in the combat tracker seems to lag
   * @param tokenId
   * @returns {boolean}
   * @private
   */
  _getTokenHidden(tokenId) {
    let hidden = true;
    const scene = game.scenes.find(i => i.isView);
    if (!scene) {
      return false;
    }
    const token = scene.tokens.get(tokenId);
    if (token) {
      hidden = token.hidden;
    }
    CONFIG.logger.debug(`looked up hidden state for ${token?.name}/${tokenId} on scene ${scene.id}: ${hidden}`);
    return hidden;
  }
}

export default class CombatantFFG extends Combatant {
  get disposition() {
    if (this.getFlag("starwarsffg", "fake")) {
      return this.getFlag("starwarsffg", "disposition");
    } else {
      // the token and the actor can both be gone, so fall back to the side the slot was created with
      return this?.token?.disposition ?? this?.actor?.prototypeToken?.disposition ?? this.getFlag("starwarsffg", "disposition");
    }
  }

  /**
   * Foundry decides NPC-ness from ownership; we decide based on whether a combatant is
   * a character or not
   * @override
   */
  get isNPC() {
    const type = this.actor?.type;
    if (["minion", "rival", "nemesis"].includes(type)) {
      return true;
    } else if (type === "character") {
      return false;
    }
    // vehicles (and slots with no actor) have no adversary type of their own, so fall back to ownership
    return super.isNPC;
  }

  /** @override  */
  async delete() {
    await this.removeCombatEffects();
    await super.delete();
  }

  /**
   * Delete any status effects which have a duration of a "combat" when the actor is removed from combat
   * @returns {Promise<void>}
   */
  async removeCombatEffects() {
    if (!this.actor) {
      // no actor exists for this slot
      return;
    }
    CONFIG.logger.debug(`Removing combat-length status effects from ${this.actor.name} on combatant removal`);
    const effects = this.actor.getEmbeddedCollection("ActiveEffect");
    const toDelete = effects.filter(e => e?.system?.duration === "combat");
    if (toDelete) {
      await this.actor.deleteEmbeddedDocuments("ActiveEffect", toDelete.map(i => i.id));
    }
  }
}

/**
 * Force the combat tracker to re-render, which picks up "hidden" state changes of tokens
 */
export function updateCombatTracker() {
  // Used to force the tracker to re-render based on updated visibility state
  if (game.combat && game.settings.get("starwarsffg", "useGenericSlots")) {
    ui.combat.render(true);
  }
}

/**
 * Sort function for initiatives. Puts NULL to the end.
 * @param a
 * @param b
 * @returns {number|number}
 */
function sortInit(a, b) {
  // equal items sort equally
  if (a === b) {
      return 0;
  }
  // nulls sort before anything else
  if (a === null) {
      return -1;
  }
  if (b === null) {
      return 1;
  }
  return a < b ? -1 : 1;
}

export function registerHandleCombatantRemoval(combatant, options, userId) {
  game.combat.handleCombatantRemoval(combatant, options, userId);
  return false;
}
