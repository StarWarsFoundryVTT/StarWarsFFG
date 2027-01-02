import { renderGroupManager } from "../groupmanager-ffg.js";
import {
  rulesetSettings,
  uiSettings,
  combatSettings,
  actorSettings,
  xpSpendingSettings,
  localizationSettings,
  groupManagerSettings,
} from "./ui-settings.js";
import { NAME_TABLES } from "../helpers/npc-generator-engine.js";
import { NAME_TABLES_SEEDED, NpcNameTables } from "../helpers/npc-generator-names.js";

export default class SettingsHelpers {
  // Initialize System Settings after the Init Hook
  static initLevelSettings() {
    // System Migration Version
    game.settings.register("starwarsffg", "systemMigrationVersion", {
      name: "Current Version",
      scope: "world",
      default: null,
      config: false,
      type: String,
    });

    game.settings.registerMenu("starwarsffg", "rulesetSettings", {
      name: _loc("SWFFG.Settings.ruleset.Name"),
      hint: "SWFFG.Settings.ruleset.Hint",
      label: "SWFFG.Settings.ruleset.Label",
      icon: "fa-solid fa-scroll",
      type: rulesetSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", "uiSettings", {
      name: _loc("SWFFG.Settings.ui.Name"),
      hint: "SWFFG.Settings.ui.Hint",
      label: "SWFFG.Settings.ui.Label",
      icon: "fas fa-palette",
      type: uiSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", "combatSettings", {
      name: _loc("SWFFG.Settings.combat.Name"),
      hint: "SWFFG.Settings.combat.Hint",
      label: "SWFFG.Settings.combat.Label",
      icon: "fa-solid fa-swords",
      type: combatSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", "actorSettings", {
      name: _loc("SWFFG.Settings.actor.Name"),
      hint: "SWFFG.Settings.actor.Hint",
      label: "SWFFG.Settings.actor.Label",
      icon: "fas fa-user-alt",
      type: actorSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", "xpSpendingSettings", {
      name: _loc("SWFFG.Settings.xpSpending.Name"),
      hint: "SWFFG.Settings.xpSpending.Hint",
      label: "SWFFG.Settings.xpSpending.Label",
      icon: "fa-solid fa-treasure-chest",
      type: xpSpendingSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", "localizationSettings", {
      name: _loc("SWFFG.Settings.localization.Name"),
      hint: "SWFFG.Settings.localization.Hint",
      label: "SWFFG.Settings.localization.Label",
      icon: "fa-solid fa-font",
      type: localizationSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", "groupManagerSettings", {
      name: _loc("SWFFG.Settings.groupManager.Name"),
      hint: "SWFFG.Settings.groupManager.Hint",
      label: "SWFFG.Settings.groupManager.Label",
      icon: "fa-solid fa-user-group",
      type: groupManagerSettings,
      restricted: true,
    });

    game.settings.registerMenu("starwarsffg", NAME_TABLES, {
      name: _loc("SWFFG.NpcGenerator.NameTables.Name"),
      hint: "SWFFG.NpcGenerator.NameTables.Hint",
      label: "SWFFG.NpcGenerator.NameTables.Label",
      icon: "fa-solid fa-signature",
      type: NpcNameTables,
      restricted: true,
    });

    // the roll tables the NPC generator draws names from, as [{ scope, part, table }]
    game.settings.register("starwarsffg", NAME_TABLES, {
      name: _loc("SWFFG.NpcGenerator.NameTables.Name"),
      hint: "SWFFG.NpcGenerator.NameTables.Hint",
      scope: "world",
      config: false,
      default: [],
      type: Array,
    });

    // whether this world has had its starter name tables made
    game.settings.register("starwarsffg", NAME_TABLES_SEEDED, {
      name: "NPC Name Tables Made",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
    });

    // Register dice theme setting
    game.settings.register("starwarsffg", "dicetheme", {
      name: _loc("SWFFG.SettingsDiceTheme"),
      hint: "SWFFG.SettingsDiceThemeHint",
      scope: "world",
      config: false,
      default: "starwars",
      type: String,
      onChange: (rule) => {
        if (rule === "starwars") {
          game.settings.set("starwarsffg", "enableForceDie", true);
        }
        return this.debouncedReload();
      },
      choices: {
        starwars: "starwars",
        genesys: "genesys",
      },
    });

    // Register vehicle range bands
    game.settings.register("starwarsffg", "vehicleRangeBand", {
      name: _loc("SWFFG.SettingsVehicleRange"),
      hint: "SWFFG.SettingsVehicleRangeHint",
      scope: "world",
      config: false,
      default: "starwars",
      type: String,
      onChange: () => {
        return this.debouncedReload();
      },
      choices: {
        starwars: "starwars",
        genesys: "genesys",
      },
    });

    // Enable auto Soak calculation
    game.settings.register("starwarsffg", "enableSoakCalc", {
      name: _loc("SWFFG.EnableSoakCalc"),
      hint: "SWFFG.EnableSoakCalcHint",
      scope: "world",
      config: false,
      default: true,
      type: Boolean,
      onChange: this.debouncedReload,
    });

    // Characteristic dice and result modifiers (#2372)
    game.settings.register("starwarsffg", "characteristicDiceMods", {
      name: _loc("SWFFG.Settings.CharacteristicDiceMods.Name"),
      hint: "SWFFG.Settings.CharacteristicDiceMods.Hint",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
    });

    // Register grouping talents so people can let them be ordered by purchase history
    game.settings.register("starwarsffg", "talentSorting", {
      name: _loc("SWFFG.EnableSortTalentsByActivationGlobal"),
      hint: "SWFFG.EnableSortTalentsByActivationHint",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
      onChange: this.debouncedReload,
    });

    // Register skill sorting by localised value setting
    game.settings.register("starwarsffg", "skillSorting", {
      name: _loc("SWFFG.SettingsSkillSorting"),
      hint: "SWFFG.SettingsSkillSortingHint",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
      onChange: this.debouncedReload,
    });

    // Register setting for group manager Player Character List display mode
    game.settings.register("starwarsffg", "pcListMode", {
      name: _loc("SWFFG.SettingsPCListMode"),
      hint: "SWFFG.SettingsPCListModeHint",
      scope: "world",
      config: false,
      default: "active",
      type: String,
      choices: {
        active: "SWFFG.SettingsPCListModeActive",
        owned: "SWFFG.SettingsPCListModeOwned",
      },
      onChange: (rule) => {
        renderGroupManager();
      },
    });

    // Register placeholder settings to store Destiny Pool values for the group manager.
    game.settings.register("starwarsffg", "dPoolLight", {
      name: "Destiny Pool Light",
      scope: "world",
      default: 0,
      config: false,
      type: Number,
      onChange: (rule) => {
        renderGroupManager();
        const destinyLight = game.settings.get("starwarsffg", "dPoolLight");
        document.getElementById("destinyLight").setAttribute("data-value", destinyLight);
        document.getElementById("destinyLight").innerHTML = destinyLight + `<span>${_loc(game.settings.get("starwarsffg", "destiny-pool-light"))}</span>`;
      },
    });
    game.settings.register("starwarsffg", "dPoolDark", {
      name: "Destiny Pool Dark",
      scope: "world",
      default: 0,
      config: false,
      type: Number,
      onChange: (rule) => {
        renderGroupManager();
        const destinyDark = game.settings.get("starwarsffg", "dPoolDark");
        document.getElementById("destinyDark").setAttribute("data-value", destinyDark);
        document.getElementById("destinyDark").innerHTML = destinyDark + `<span>${_loc(game.settings.get("starwarsffg", "destiny-pool-dark"))}</span>`;
      },
    });

    // Register settings for UI Themes
    game.settings.register("starwarsffg", "ui-uitheme", {
      module: "starwarsffg",
      name: _loc("SWFFG.SettingsUITheme"),
      hint: "SWFFG.SettingsUIThemeHint",
      scope: "world",
      config: false,
      default: "mandar",
      type: String,
      onChange: this.debouncedReload,
      choices: {
        default: "Default (retired; expect issues)",
        mandar: "Mandar",
        native: "Foundry native (better accessibility)",
      },
    });

    // Register setting for token healthy
    game.settings.register("starwarsffg", "ui-token-healthy", {
      name: _loc("SWFFG.Settings.Tokens.Bar.Healthy.Name"),
      hint: "SWFFG.Settings.Tokens.Bar.Healthy.Hint",
      scope: "world",
      config: false,
      default: "#63b712",
      type: String,
    });
    // Register setting for token wounded
    game.settings.register("starwarsffg", "ui-token-wounded", {
      name: _loc("SWFFG.Settings.Tokens.Bar.Wounded.Name"),
      hint: "SWFFG.Settings.Tokens.Bar.Wounded.Hint",
      scope: "world",
      config: false,
      default: "#c70039",
      type: String,
    });
    // Register setting for token over-wounds
    game.settings.register("starwarsffg", "ui-token-overwounded", {
      name: _loc("SWFFG.Settings.Tokens.Bar.Overwounded.Name"),
      hint: "SWFFG.Settings.Tokens.Bar.Overwounded.Hint",
      scope: "world",
      config: false,
      default: "#e3963e",
      type: String,
    });
    game.settings.register("starwarsffg", "ui-token-stamina-ok", {
      name: _loc("SWFFG.Settings.Tokens.Bar.Stamina.Name"),
      hint: "SWFFG.Settings.Tokens.Bar.Stamina.Hint",
      scope: "world",
      config: false,
      default: "#59a1f6",
      type: String,
    });
    // Register setting for token wounded
    game.settings.register("starwarsffg", "ui-token-stamina-damaged", {
      name: _loc("SWFFG.Settings.Tokens.Bar.StaminaDamaged.Name"),
      hint: "SWFFG.Settings.Tokens.Bar.StaminaDamaged.Hint",
      scope: "world",
      config: false,
      default: "#092A7EFF",
      type: String,
    });
    // Register setting for token over-wounds
    game.settings.register("starwarsffg", "ui-token-stamina-over", {
      name: _loc("SWFFG.Settings.Tokens.Bar.StaminaOver.Name"),
      hint: "SWFFG.Settings.Tokens.Bar.StaminaOver.Hint",
      scope: "world",
      config: false,
      default: "#bd1ad0",
      type: String,
    });

    game.settings.register("starwarsffg", "ui-pausedImage", {
      module: "starwarsffg",
      name: _loc("SWFFG.SettingsPausedImage"),
      hint: "SWFFG.SettingsPausedImageHint",
      scope: "world",
      config: false,
      default: "",
      type: String,
      valueType: "FilePicker",
      onChange: this.debouncedReload,
    });

    game.settings.register("starwarsffg", "destiny-pool-light", {
      name: _loc("SWFFG.SettingsDestinyLight"),
      hint: "SWFFG.SettingsDestinyLightHint",
      scope: "world",
      config: false,
      default: "SWFFG.Lightside",
      type: String,
      onChange: (rule) => {
        if (rule === "") {
          game.settings.set("starwarsffg", "destiny-pool-light", "SWFFG.Lightside");
        }
        return this.debouncedReload();
      },
    });

    game.settings.register("starwarsffg", "destiny-pool-dark", {
      name: _loc("SWFFG.SettingsDestinyDark"),
      hint: "SWFFG.SettingsDestinyDarkHint",
      scope: "world",
      config: false,
      default: "SWFFG.Darkside",
      type: String,
      onChange: (rule) => {
        if (rule === "") {
          game.settings.set("starwarsffg", "destiny-pool-dark", "SWFFG.Darkside");
        }
        return this.debouncedReload();
      },
    });

    game.settings.register("starwarsffg", "currency-name", {
      name: _loc("SWFFG.SettingsCurrencyName"),
      hint: "SWFFG.SettingsCurrencyNameHint",
      scope: "world",
      config: false,
      default: "SWFFG.DescriptionCredits",
      type: String,
      onChange: (rule) => {
        if (rule === "") {
          game.settings.set("starwarsffg", "currency-name", "SWFFG.DescriptionCredits");
        }
        return this.debouncedReload();
      },
    });

    game.settings.register("starwarsffg", "enableForceDie", {
      name: _loc("SWFFG.SettingsEnableForceDie"),
      hint: "SWFFG.SettingsEnableForceDieHint",
      scope: "world",
      config: false,
      default: true,
      type: Boolean,
      onChange: (rule) => {
        if (game.settings.get("starwarsffg", "dicetheme") === "starwars") {
          if (!rule) {
            game.settings.set("starwarsffg", "enableForceDie", true);
          }
        }
        return this.debouncedReload();
      },
    });

    // Increase compatibility with old versions (likely to make new games kinda weird as it updates items from chat data)
    game.settings.register("starwarsffg", "oldWorldCompatability", {
      name: _loc("SWFFG.OldWorld.CompatLabel"),
      hint: "SWFFG.OldWorld.CompatHint",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
      onChange: this.debouncedReload,
    });

    game.settings.register("starwarsffg", "RivalTokenPrepend", {
      name: _loc("SWFFG.Settings.actor.RivalTokenPrepend.Name"),
      hint: "SWFFG.Settings.actor.RivalTokenPrepend.Hint",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
    });

    // Allow GM characters in Group manager
    game.settings.register("starwarsffg", "GMCharactersInGroupManager", {
      name: _loc("SWFFG.Settings.groupManager.GMCharactersInGroupManager.Name"),
      hint: "SWFFG.Settings.groupManager.GMCharactersInGroupManager.Hint",
      scope: "world",
      config: false,
      default: false,
      type: Boolean,
    });

  }

  // Initialize System Settings after the Ready Hook
  static readyLevelSetting() {
    // Allow Users to Roll Audio
    game.settings.register("starwarsffg", "allowUsersAddRollAudio", {
      name: _loc("SWFFG.EnableRollAudio"),
      hint: "SWFFG.EnableRollAudioHint",
      scope: "world",
      default: false,
      config: true,
      type: Boolean,
    });

    // generate a list of playlists
    const playlists = {};
    playlists["None"] = "";
    game.playlists.contents.forEach((playlist, index) => {
      playlists[playlist.id] = `${index}-${playlist.name}`;
    });

    // Playlist users can user for audio
    game.settings.register("starwarsffg", "allowUsersAddRollAudioPlaylist", {
      name: _loc("SWFFG.EnableRollAudioPlaylist"),
      hint: "SWFFG.EnableRollAudioPlaylistHint",
      scope: "world",
      default: "None",
      config: true,
      type: String,
      choices: playlists,
    });

    // Automatically apply "remove setback" modifiers when rolling
    game.settings.register("starwarsffg", "ApplyRemoveSetbackMods", {
      name: _loc(
        "SWFFG.Settings.dice.ApplyRemoveSetbackMods.Name"
      ),
      hint: "SWFFG.Settings.dice.ApplyRemoveSetbackMods.Hint",
      scope: "world",
      config: true,
      default: false,
      type: Boolean,
    });

    // Name default healing item
    game.settings.register("starwarsffg", "medItemName", {
      name: _loc("SWFFG.MedicalItemName"),
      hint: "SWFFG.MedicalItemNameHint",
      scope: "world",
      config: false,
      default: _loc("SWFFG.DefaultMedicalItemName"),
      type: String,
      onChange: this.debouncedReload,
    });

    game.settings.register("starwarsffg", "consumeHealingItem", {
      name: _loc("SWFFG.ConsumeHealingItem"),
      hint: "SWFFG.ConsumeHealingItemHint",
      scope: "world",
      config: true,
      default: false,
      type: Boolean,
    });

    const stimpackChoices = [
      "SWFFG.MedicalItemNameUsePrompt",
      "SWFFG.MedicalItemNameUseRest",
      "SWFFG.MedicalItemNameUseReset",
    ];
    game.settings.register("starwarsffg", "HealingItemAction", {
      name: _loc("SWFFG.MedicalItemSetting"),
      scope: "world",
      default: "0",
      config: false,
      type: String,
      choices: stimpackChoices,
    });
  }

  static debouncedReload = foundry.utils.debounce(() => window.location.reload(), 100);
}
