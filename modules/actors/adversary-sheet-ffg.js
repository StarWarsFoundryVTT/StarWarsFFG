import { ActorSheetFFG } from "./actor-sheet-ffg.js";
import ActorOptions from "./actor-ffg-options.js";

export class AdversarySheetFFG extends ActorSheetFFG {
  constructor(...args) {
    super(...args);
  }

  /** @override */
  get template() {
    const path = "systems/starwarsffg/templates/actors";
    return `${path}/ffg-adversary-sheet.html`;
  }

  /** @override */
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ["starwarsffg", "sheet", "actor", "adversary"],
      template: "systems/starwarsffg/templates/actors/ffg-adversary-sheet.html",
      width: 710,
      height: 650,
      tabs: [{ navSelector: ".sheet-tabs", contentSelector: ".sheet-body", initial: "characteristics" }],
      scrollY: [".tableWithHeader", ".tab", ".skillsGrid", ".skillsTablesGrid"],
    });
  }

  getData() {
    const data = super.getData();
    switch (this.actor.type) {
      case "character":
        this.position.width = 595;
        this.position.height = 783;
        if (data.limited) {
          this.position.height = 165;
        }

        // we need to update all specialization talents with the latest talent information
        if (!this.actor.flags.starwarsffg?.loaded) {
          super._updateSpecialization(data);
        }

        break;
      default:
    }

    data.items = this.actor.items.map((item) => item);

    return data;
  }

  /** @override */
  activateListeners(html) {
    super.activateListeners(html);

    if (!this.options.editable) return;

    if (this.actor.type === "character") {
      this.sheetoptions.clear();
      this.sheetoptions.register("enableAutoSoakCalculation", {
        name: _loc("SWFFG.EnableSoakCalc"),
        hint: _loc("SWFFG.EnableSoakCalcHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableForcePool", {
        name: _loc("SWFFG.EnableForcePool"),
        hint: _loc("SWFFG.EnableForcePoolHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("enableStrainThreshold", {
        name: _loc("SWFFG.EnableStrainThreshold"),
        hint: _loc("SWFFG.EnableStrainThresholdHint"),
        type: "Boolean",
        default: true,
      });
      this.sheetoptions.register("talentSorting", {
        name: _loc("SWFFG.EnableSortTalentsByActivation"),
        hint: _loc("SWFFG.EnableSortTalentsByActivationHint"),
        type: "Array",
        default: 0,
        options: [_loc("SWFFG.UseGlobalSetting"), _loc("SWFFG.OptionValueYes"), _loc("SWFFG.OptionValueNo")],
      });
    }
  }
}
