import { NAME_TABLES, loadIndex } from "./npc-generator-engine.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const PREFIX = "SWFFG.NpcGenerator.NameTables";
// set once the starter tables are made, so a GM who deletes them doesn't get them back on the next load
export const NAME_TABLES_SEEDED = "npcGeneratorNameTablesSeeded";
// the world compendium the starter tables go in
const NAMES_PACK = "npc-names";

/** Every preset with names as [key, preset]. The defaults' key is "", since their names are for every NPC */
function presetsWithNames(config = CONFIG.FFG.npcGenerator) {
  const presets = [["", config.defaults], ...Object.entries(config.archetypes), ...Object.entries(config.modifiers)];
  return presets.filter(([, preset]) => preset.names);
}

/** A name list's label, e.g., "Family names". A list a module added has no label, so it shows its key */
function partLabel(part) {
  const key = `${PREFIX}.Part.${part}`;
  return game.i18n.has(key) ? game.i18n.localize(key) : part;
}

/** A name list's words. A list can be a lang key holding comma-separated words, e.g., "Sergeant, Corporal" */
function wordsOf(list) {
  const words = Array.isArray(list) ? list : game.i18n.localize(list).split(",");
  return words.map((word) => word.trim()).filter(Boolean);
}

/** The world compendium the starter name tables go in, made the first time it's needed */
async function namesPack() {
  const pack = game.packs.get(`world.${NAMES_PACK}`);
  if (pack) return pack;
  return foundry.documents.collections.CompendiumCollection.createCompendium({
    name: NAMES_PACK,
    label: game.i18n.localize(`${PREFIX}.Folder`),
    type: "RollTable",
  });
}

/**
 * Makes a roll table for each preset name list, in the NPC Names compendium, under an "NPC Names" folder with a
 * subfolder per archetype and modifier. Returns the links for the name tables setting, as [{ scope, part, table }]
 */
export async function createNameTables() {
  const pack = await namesPack();
  // ids are set here, since createDocuments returns documents sorted by name rather than in the order given
  const folder = (name, parent) => ({ _id: foundry.utils.randomID(), name: name, type: "RollTable", folder: parent });
  const root = folder(game.i18n.localize(`${PREFIX}.Folder`), null);
  const folders = [];
  const tables = [];
  const links = [];
  for (const [scope, preset] of presetsWithNames()) {
    const scopeLabel = scope ? game.i18n.localize(preset.label) : null;
    const parent = scope ? folder(scopeLabel, root._id) : root;
    if (scope) folders.push(parent);
    for (const [part, list] of Object.entries(preset.names)) {
      const words = wordsOf(list);
      if (!words.length) continue;
      const name = scope
        ? game.i18n.format(`${PREFIX}.TableName`, { scope: scopeLabel, part: partLabel(part) })
        : partLabel(part);
      const table = {
        _id: foundry.utils.randomID(),
        name: name,
        folder: parent._id,
        formula: `1d${words.length}`,
        results: words.map((word, i) => ({ type: "text", name: word, range: [i + 1, i + 1] })),
      };
      tables.push(table);
      links.push({ scope: scope, part: part, table: `Compendium.${pack.collection}.RollTable.${table._id}` });
    }
  }
  const options = { pack: pack.collection, keepId: true };
  await Folder.implementation.create(root, options);
  await Folder.implementation.createDocuments(folders, options);
  await RollTable.implementation.createDocuments(tables, options);
  return links;
}

/** Makes the starter name tables the first time a GM loads the world. Runs at ready */
export async function seedNameTables() {
  if (!game.users.activeGM?.isSelf || game.settings.get("starwarsffg", NAME_TABLES_SEEDED)) return;
  const links = await createNameTables();
  await game.settings.set("starwarsffg", NAME_TABLES, [...game.settings.get("starwarsffg", NAME_TABLES), ...links]);
  await game.settings.set("starwarsffg", NAME_TABLES_SEEDED, true);
}

/**
 * The settings window that links roll tables to the generator's name lists. Each row says which list a table
 * fills (e.g., family names), and for which NPCs: every NPC, or only one archetype or modifier
 */
export class NpcNameTables extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "swffg-npc-name-tables",
    classes: ["starwarsffg", "npc-name-tables"],
    tag: "form",
    window: { title: `${PREFIX}.Title`, icon: "fa-solid fa-signature", contentClasses: ["standard-form"] },
    position: { width: 820 },
    form: { handler: NpcNameTables._onChange, submitOnChange: true, closeOnSubmit: false },
    actions: {
      addRow: NpcNameTables._onAddRow,
      removeRow: NpcNameTables._onRemoveRow,
      restore: NpcNameTables._onRestore,
      save: NpcNameTables._onSave,
    },
  };

  static PARTS = {
    form: { template: "systems/starwarsffg/templates/wizards/npc_generator/name-tables.html" },
  };

  constructor(options) {
    super(options);
    // the rows as edited, saved to the setting only by the Save button
    this._rows = foundry.utils.deepClone(game.settings.get("starwarsffg", NAME_TABLES));
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const scopes = { "": `${PREFIX}.Every` };
    for (const [scope, preset] of presetsWithNames()) if (scope) scopes[scope] = preset.label;
    // a species has no starter tables, but the GM can link one, e.g., Wookiee given names
    const species = await loadIndex("speciesCompendiums", ["species"]);
    game.i18n.sortObjects(species, "name");
    for (const { name } of species) scopes[`species:${name}`] = game.i18n.format(`${PREFIX}.Species`, { name: name });
    const parts = {};
    for (const [, preset] of presetsWithNames()) {
      for (const part of Object.keys(preset.names)) parts[part] = partLabel(part);
    }
    // the world's tables, then those in every roll table compendium, e.g., the NPC Names one
    const tables = game.tables.map((table) => ({ value: table.uuid, label: table.name }));
    for (const pack of game.packs.filter((pack) => pack.documentName === "RollTable")) {
      for (const entry of await pack.getIndex()) {
        tables.push({ value: entry.uuid, label: `${entry.name} (${pack.metadata.label})` });
      }
    }
    game.i18n.sortObjects(tables, "label");
    return Object.assign(context, { rows: this._rows, scopes: scopes, parts: parts, tables: tables });
  }

  static async _onChange(event, form, formData) {
    this._rows = Object.values(foundry.utils.expandObject(formData.object).rows ?? {});
  }

  static _onAddRow() {
    this._rows.push({ scope: "", part: "given", table: "" });
    this.render();
  }

  static _onRemoveRow(event, target) {
    this._rows.splice(Number(target.dataset.index), 1);
    this.render();
  }

  /** Makes a fresh set of the starter tables and adds their rows, for a GM who deleted or emptied the first set */
  static async _onRestore() {
    this._rows.push(...await createNameTables());
    this.render();
  }

  static async _onSave() {
    await game.settings.set("starwarsffg", NAME_TABLES, this._rows.filter((row) => row.table && row.part));
    this.close();
  }
}
