import ActorHelpers from "../helpers/actor-helpers.js";
import SheetOptions from "../helpers/sheet-options.js";

const { DialogV2 } = foundry.applications.api;
const { renderTemplate } = foundry.applications.handlebars;
const { randomID } = foundry.utils;

export default class ActorOptions extends SheetOptions {
  init(html) {
      const options = $(`.starwarsffg.sheet.actor[data-appid='${this.data.appId}'] .ffg-sheet-options`);
      if (options.length === 0) {
        const button = $(`<a class="ffg-sheet-options"><i class="fas fa-wrench"></i>${_loc("SWFFG.SheetOptions")}</a>`);
        button.insertBefore(`.starwarsffg.sheet.actor[data-appid='${this.data.appId}'] header a:first`);
        button.on("click", this.handler.bind(this));
      }
  }

  async handler(event) {
    const title = `${_loc("SWFFG.CharacterSheet")} ${_loc("SWFFG.Options")}: ${this.data.actor.name}`;

    const fields = this.prepareFields();
    return new DialogV2({
      position: { width: 400 },
      window: { title },
      classes: ["starwarsffg", "starwarsffg-dialog", "themed", "theme-light"],
      content: await renderTemplate("systems/starwarsffg/templates/dialogs/ffg-sheet-options.html", {
        fields,
        rootId: randomID(),
      }),
      buttons: [
        {
          action: "one",
          icon: "fas fa-check",
          label: "SWFFG.ButtonAccept",
          callback: async (event, button) => {
            const changes = this.getChanges(button.form, fields);
            const actor = this.data.object;
            // Another user may have entered edit mode since this dialog opened.
            const owner = actor.getFlag("starwarsffg", "config.editModeActor");
            if (owner && owner !== game.user.id) delete changes["flags.starwarsffg.config.enableEditMode"];
            if (!Object.keys(changes).length) return;

            const editMode = changes["flags.starwarsffg.config.enableEditMode"];
            if (editMode === true && !actor.suspendedEffects) {
              await ActorHelpers.beginEditMode(actor);
              changes["flags.starwarsffg.config.editModeActor"] = game.user.id;
            } else if (editMode === false) {
              await ActorHelpers.endEditMode(actor);
              changes["flags.starwarsffg.config.editModeActor"] = "";
            }
            await actor.update(changes);
          },
        },
        {
          action: "two",
          icon: "fas fa-times",
          label: "SWFFG.Cancel",
        },
      ],
    }).render({ force: true });
  }
}
