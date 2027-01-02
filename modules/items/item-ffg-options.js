import SheetOptions from "../helpers/sheet-options.js";

const { DialogV2 } = foundry.applications.api;
const { renderTemplate } = foundry.applications.handlebars;
const { randomID } = foundry.utils;

export default class ItemOptions extends SheetOptions {
  init(html) {
      const options = $(`.starwarsffg.sheet.item[data-appid='${this.data.appId}'] .ffg-sheet-options`);
      if (options.length === 0) {
        const button = $(`<a class="ffg-sheet-options"><i class="fas fa-wrench"></i>${_loc("SWFFG.SheetOptions")}</a>`);
        button.insertBefore(`.starwarsffg.sheet.item[data-appid='${this.data.appId}'] header a:first`);
        button.on("click", this.handler.bind(this));
      }
  }

  async handler(event) {
    const title = `${_loc("SWFFG.ItemSheet")} ${_loc("SWFFG.Options")}: ${this.data.item.name}`;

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
            if (!Object.keys(changes).length) return;

            const item = await fromUuid(this.data.item.uuid);
            if (!item) return ui.notifications.warn("Unable to find item");
            await item.update(changes);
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
