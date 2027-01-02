import DataImporter from "../importer/data-importer.js";

class CharacterTour extends foundry.nue.Tour {
  #originalDeactivate = null;

  async start() {
    await this.createActor();
    // fix for tooltips sometimes dismissing the tour
    // Store the original deactivate method and replace it with one that respects tour state
    this.#originalDeactivate = game.tooltip.deactivate.bind(game.tooltip);
    game.tooltip.deactivate = () => {
      // Don't deactivate tooltips during the tour
      if (foundry.nue.Tour.tourInProgress) return;
      this.#originalDeactivate();
    };
    await super.start();
  }

  /** override */
  async _preStep() {

    const currentStep = this.currentStep;

    if (currentStep.id === "roll-dice") {
      await this.giveActorStats();
    } else if (currentStep.id === "dice-pool") {
      // render the dice roller for info about it
      $("[data-ability=\"Athletics\"] .pure-u-6-24 .dice-pool").trigger("click");
      await delay(100);
    } else if (currentStep.id === "spending-xp-1") {
      // close the dice roller
      $("#roll-builder .control.close").trigger("click");
      await delay(100);
    }

    await super._preStep();
  }

  /** override */
  async _postStep() {
    await super._postStep();
    if (this.currentStep?.id === "spending-xp-3") {
      await this.deleteActor();
    }
  }

  /** override */
  async exit() {
    // Restore original tooltip deactivate method
    if (this.#originalDeactivate) {
      game.tooltip.deactivate = this.#originalDeactivate;
      this.#originalDeactivate = null;
    }
    await this.deleteActor();
    await super.exit();
  }

  async createActor() {
    this.tempActor = await createActor();
    this.tempActor.sheet.bringToTop();
    await delay(100);
  }

  async deleteActor() {
    await this.tempActor.delete()
  }

  async giveActorStats() {
    await this.tempActor.update({"system.characteristics.Brawn.value": 3});
    await delay(100);
  }
}

class EditModeTour extends foundry.nue.Tour {
  #originalDeactivate = null;

  async start() {
    await this.createActor();
    await this.giveActorAE();
    // fix for tooltips sometimes dismissing the tour
    // Store the original deactivate method and replace it with one that respects tour state
    this.#originalDeactivate = game.tooltip.deactivate.bind(game.tooltip);
    game.tooltip.deactivate = () => {
      // Don't deactivate tooltips during the tour
      if (foundry.nue.Tour.tourInProgress) return;
      this.#originalDeactivate();
    };
    await super.start();
  }

  /** override */
  async _preStep() {
    const currentStep = this.currentStep;

    if (currentStep.id === "enable-edit-mode") {
      this.optionsDialog = await this.tempActor.sheet.sheetoptions.handler();
    } else if (currentStep.id === "stat-changes") {
      await this.enableEditMode();
    }

    await super._preStep();
  }

  /** override */
  async _postStep() {
    await super._postStep();
    if (this.currentStep?.id === "disable-edit-mode") {
      await this.deleteActor();
    }
  }

  /** override */
  async exit() {
    // Restore original tooltip deactivate method
    if (this.#originalDeactivate) {
      game.tooltip.deactivate = this.#originalDeactivate;
      this.#originalDeactivate = null;
    }
    await this.deleteActor();
    await super.exit();
  }

  async createActor() {
    this.tempActor = await createActor();
    this.tempActor.sheet.bringToTop();
    await delay(100);
  }

  async deleteActor() {
    await this.tempActor.delete()
  }

  /**
   * Give the actor an AE so it can be suspended when we enable Edit Mode
   * @returns {Promise<void>}
   */
  async giveActorAE() {
    const AEData = {
      changes: [{
        key: "system.characteristics.Brawn.value",
        mode: CONST.ACTIVE_EFFECT_MODES.ADD,
        value: 3,
      }],
      name: "example",
      disabled: false,
    };
    await this.tempActor.createEmbeddedDocuments("ActiveEffect", [AEData]);
    await delay(100);
  }

  /**
   * Trigger Edit Mode on the actor so we can show changes with it on
   * @returns {Promise<void>}
   */
  async enableEditMode() {
    const control = this.optionsDialog.element.querySelector('[name="config.enableEditMode"]');
    if (!control.checked) control.click();
    control.form.querySelector('button[data-action="one"]').click();
    await delay(300);
  }
}

class ImportDataTour extends foundry.nue.Tour {
  #importer = null;

  /** override */
  async _preStep() {
    const step = this.currentStep;
    if (step.sidebarTab) await ui[step.sidebarTab]?.activate();

    if (step.selector?.startsWith("#data-importer")) {
      await this.openImporter();
    } else {
      await this.closeImporter();
    }

    await super._preStep();
  }

  /** override */
  async exit() {
    await this.closeImporter();
    await super.exit();
  }

  async openImporter() {
    if (foundry.applications.instances.get("data-importer")) return;
    this.#importer = await new DataImporter().render(true);
    // the importer repositions itself just after rendering
    await delay(100);
  }

  /** Close the importer, but only if this tour opened it */
  async closeImporter() {
    await this.#importer?.close();
    this.#importer = null;
  }
}

/**
 * Register our tours for Foundry to see
 * @returns {Promise<void>}
 */
export async function register_system_tours() {
  const registered = registerTours();
  Hooks.once("ready", () => offerImportTour(registered));
  await registered;
}

async function registerTours() {
  try {
    game.tours.register("starwarsffg", 'character', await CharacterTour.fromJSON('/systems/starwarsffg/modules/tours/character.json'));
    game.tours.register("starwarsffg", 'edit-mode', await EditModeTour.fromJSON('/systems/starwarsffg/modules/tours/edit-mode.json'));
    const importTour = await ImportDataTour.fromJSON("/systems/starwarsffg/modules/tours/import-data.json");
    game.tours.register("starwarsffg", "import-data", importTour);
  } catch (error) {
    console.error("MyTour | Error registering tours: ",error);
  }
}

/**
 * Show the GM the import tour the first time they load a world
 * @param {Promise<void>} registered resolves once the tours are registered
 * @returns {Promise<void>}
 */
async function offerImportTour(registered) {
  if (!game.user.isGM) return;
  // same test core uses to show its welcome tour, which has to finish before ours can start
  const newWorld = !(game.actors.size + game.scenes.size + game.items.size + game.journal.size);
  await registered;

  const tour = game.tours.get("starwarsffg.import-data");
  if (tour?.status !== foundry.nue.Tour.STATUS.UNSTARTED) return;
  const welcome = game.tours.get("core.welcome");
  if (newWorld && welcome?.status === foundry.nue.Tour.STATUS.UNSTARTED) {
    const suggested = welcome.config.suggestedNextTours ?? [];
    welcome.config.suggestedNextTours = ["starwarsffg.import-data", ...suggested];
  } else if (!foundry.nue.Tour.tourInProgress) {
    await tour.start();
  }
}

const delay = (delayInMs) => {
  return new Promise(resolve => setTimeout(resolve, delayInMs));
};

/**
 * Create an actor for showing the tour within
 * @returns {Promise<Document|Document[]|undefined>}
 */
async function createActor() {
  const tempActorData = {
    name: "Tutorial Character",
    type: "character",
  };
  const tempActor = await Actor.create(tempActorData);

  await tempActor.sheet.render(true);
  // wait for the rendering to actually finish
  await new Promise(async resolve => {
    while (!tempActor.sheet.rendered) {
      await delay(5);
    }
    resolve();
  });
  return tempActor;
}
