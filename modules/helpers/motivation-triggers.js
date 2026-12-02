import ModifierHelpers from "./modifiers.js";

/**
 * Triggering Obligation or Duty from the group manager (#1590). The tables are the GM's own: the system
 * fills them from the party on request, and only suggests the threshold changes a trigger brings
 */

const KINDS = {
  obligation: {
    setting: "obligationTable",
    label: "SWFFG.DescriptionObligation",
    threshold: "Strain",
    sign: -1,
    img: "icons/svg/downgrade.svg",
  },
  duty: {
    setting: "dutyTable",
    label: "SWFFG.DescriptionDuty",
    threshold: "Wounds",
    sign: 1,
    img: "icons/svg/upgrade.svg",
  },
};

export const MOTIVATION_KINDS = Object.keys(KINDS);

/** Registers the settings holding which table each kind rolls on */
export function registerMotivationSettings() {
  for (const kind of MOTIVATION_KINDS) {
    game.settings.register("starwarsffg", KINDS[kind].setting, {
      scope: "world",
      config: false,
      default: "",
      type: String,
      onChange: async () => (await import("../groupmanager-ffg.js")).renderGroupManager(),
    });
  }
}

/**
 * The characters the group manager lists: those of active players, or every character a player owns
 */
export function getParty() {
  const pcListMode = game.settings.get("starwarsffg", "pcListMode");
  const showGM = game.settings.get("starwarsffg", "GMCharactersInGroupManager");
  const players = game.users.contents.filter((u) => {
    const isValidUser = !u.isGM || showGM;
    return pcListMode === "active" ? isValidUser && u.active : isValidUser;
  });
  if (pcListMode === "active") {
    return players.map((p) => p.character).filter((c) => c);
  }
  if (pcListMode === "owned") {
    return game.actors.filter(
      (a) => a.type === "character" && players.some((p) => a.testUserPermission(p, "OWNER")));
  }
  return [];
}

/** The table a kind rolls on, if one is set and still exists */
export function getTable(kind) {
  const uuid = game.settings.get("starwarsffg", KINDS[kind].setting);
  if (!uuid) {
    return null;
  }
  const table = fromUuidSync(uuid);
  return table instanceof RollTable ? table : null;
}

export async function setTable(kind, uuid) {
  await game.settings.set("starwarsffg", KINDS[kind].setting, uuid ?? "");
}

/** Creates a d100 table for a kind, fills it from the party, and selects it */
export async function createTable(kind, party) {
  const table = await RollTable.implementation.create({
    name: game.i18n.format("SWFFG.MotivationTrigger.TableName", { kind: game.i18n.localize(KINDS[kind].label) }),
    formula: "1d100",
    replacement: true,
    displayRoll: true,
  });
  await table.createEmbeddedDocuments("TableResult", partyRows(kind, party));
  await setTable(kind, table.uuid);
  return table;
}

/** The party's Obligation (or Duty) items of a kind, with a magnitude to roll on */
function partyItems(kind, party) {
  const items = party.flatMap((actor) => actor.items.contents);
  return items.filter((i) => i.type === "obligation" && i.system.type === kind && i.system.magnitude > 0);
}

/** One table row per party item, laid end to end from 1 */
export function partyRows(kind, party) {
  let end = 0;
  return partyItems(kind, party).map((item) => {
    const start = end + 1;
    end += item.system.magnitude;
    return {
      type: CONST.TABLE_RESULT_TYPES.DOCUMENT,
      name: `${item.parent.name}: ${item.name}`,
      documentUuid: item.uuid,
      range: [start, end],
      weight: item.system.magnitude,
    };
  });
}

/** Replaces a table's rows with the party's, asking first if it has any */
export async function buildFromParty(kind, table, party) {
  if (table.results.size > 0) {
    const confirmed = await foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("SWFFG.MotivationTrigger.Build.Title") },
      content: `<p>${game.i18n.format("SWFFG.MotivationTrigger.Build.Confirm", {
        table: Handlebars.escapeExpression(table.name),
      })}</p>`,
    });
    if (!confirmed) {
      return false;
    }
    await table.deleteEmbeddedDocuments("TableResult", table.results.map((r) => r.id));
  }
  const rows = partyRows(kind, party);
  await table.createEmbeddedDocuments("TableResult", rows);
  ui.notifications.info(game.i18n.format("SWFFG.MotivationTrigger.Build.Done", {
    table: table.name,
    count: rows.length,
  }));
  return true;
}

/**
 * Compares the rows linked to party items with the items themselves. Rows the GM added are left out
 * @returns {{party: number, table: number}|null} each side's total, or null when they agree
 */
export function staleness(kind, table, party) {
  const items = partyItems(kind, party);
  const linked = new Map(table.results.filter((r) => r.documentUuid).map((r) => [r.documentUuid, r]));
  const agrees = items.every((item) => {
    const row = linked.get(item.uuid);
    return row && row.range[1] - row.range[0] + 1 === item.system.magnitude;
  });
  if (agrees) {
    return null;
  }
  const rows = items.map((item) => linked.get(item.uuid)).filter((r) => r);
  return {
    party: items.reduce((total, item) => total + item.system.magnitude, 0),
    table: rows.reduce((total, row) => total + row.range[1] - row.range[0] + 1, 0),
  };
}

/** Doubles on a d100: 11, 22 and so on, with 100 read as 00 */
export function isDoubles(roll) {
  if (!roll || !/^\s*1d100\s*$/i.test(roll.formula)) {
    return false;
  }
  return roll.total === 100 || roll.total % 11 === 0;
}

/**
 * The character a row points at: one of their items of this kind, or the character themselves
 */
export function triggeredActor(kind, result) {
  if (!result?.documentUuid) {
    return null;
  }
  const linked = fromUuidSync(result.documentUuid);
  if (linked instanceof Actor) {
    return linked.type === "character" ? linked : null;
  }
  if (linked?.type === "obligation" && linked.system.type === kind && linked.parent?.type === "character") {
    return linked.parent;
  }
  return null;
}

/**
 * Rolls a kind's table. Any row it lands on is a trigger, and its card offers the GM the Apply button.
 * A roll that lands on no row triggers nothing
 */
export async function rollTable(kind, table) {
  // core's draw rerolls until it lands on a row, so a gap in the table would never mean nothing triggered
  const roll = await Roll.create(table.formula || "1d100").evaluate();
  const results = table.getResultsForRoll(roll.total);
  if (results.length) {
    // marks the row drawn, for tables without replacement
    await table.draw({ roll, results, displayChat: false });
  }
  const label = game.i18n.localize(KINDS[kind].label);
  if (!results.length) {
    await ChatMessage.implementation.create({
      author: game.user.id,
      speaker: ChatMessage.implementation.getSpeaker(),
      flavor: `${game.i18n.localize("SWFFG.Rolling")} ${label}...`,
      content: `<p>${game.i18n.format("SWFFG.MotivationTrigger.Nothing", { kind: label })}</p>`,
      rolls: [roll],
      sound: CONFIG.sounds.dice,
    });
    return null;
  }
  const trigger = {
    kind: kind,
    actorUuid: triggeredActor(kind, results[0])?.uuid ?? null,
    doubled: isDoubles(roll),
  };
  await table.toMessage(results, { roll, messageData: { flags: { starwarsffg: { motivationTrigger: trigger } } } });
  return trigger;
}

/** The suggested threshold change for one character */
export function suggestedChange(kind, triggered, doubled) {
  return KINDS[kind].sign * (triggered ? 2 : 1) * (doubled ? 2 : 1);
}

/**
 * Asks the GM who a trigger applies to, starting from the character the roll found
 * @param kind obligation or duty
 * @param party the characters to offer
 * @param trigger what the roll found, if there was one
 */
export async function openApplyDialog(kind, party, { actorUuid = null, doubled = false } = {}) {
  const triggered = actorUuid ? await fromUuid(actorUuid) : null;
  const members = triggered && !party.includes(triggered) ? [...party, triggered] : party;
  const label = game.i18n.localize(KINDS[kind].label);
  const content = await foundry.applications.handlebars.renderTemplate(
    "systems/starwarsffg/templates/dialogs/ffg-motivation-trigger.html",
    {
      triggered: triggered?.uuid ?? null,
      doubled: doubled,
      members: members.map((actor) => ({ uuid: actor.uuid, name: actor.name })),
    }
  );
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: game.i18n.format("SWFFG.MotivationTrigger.Apply.Title", { kind: label }) },
    classes: ["starwarsffg", "themed", "theme-light", "motivation-trigger"],
    position: { width: 420 },
    content: content,
    buttons: [
      {
        action: "apply",
        label: "SWFFG.MotivationTrigger.Apply.Button",
        icon: "fas fa-check",
        default: true,
        callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object,
      },
      {
        action: "cancel",
        label: "SWFFG.Cancel",
        icon: "fas fa-times",
      },
    ],
  });
  if (!result || result === "cancel") {
    return false;
  }
  await applyTrigger(kind, targetChanges(kind, members, result.target, doubled), result.replace);
  return true;
}

/**
 * The threshold change each character gets: the party gets the base amount, and a chosen character gets
 * double that while the rest of the party gets the base
 */
export function targetChanges(kind, members, target, doubled = false) {
  return members.map((actor) => ({
    actor: actor,
    value: suggestedChange(kind, actor.uuid === target, doubled),
  }));
}

/** Effects a trigger left on an actor, of one kind or of either */
function triggerEffects(actor, kind) {
  return actor.effects.filter((effect) => {
    const flag = effect.getFlag("starwarsffg", "motivationTrigger");
    return flag && (!kind || flag.kind === kind);
  });
}

/**
 * Puts a trigger's threshold changes on the party as ordinary Active Effects
 * @param kind obligation or duty
 * @param changes {actor, value} for each character; a zero leaves that character alone
 * @param replace whether to remove earlier effects of this kind first
 */
export async function applyTrigger(kind, changes, replace = true) {
  const key = ModifierHelpers.getModKeyPath("Threshold", KINDS[kind].threshold);
  const name = game.i18n.format("SWFFG.MotivationTrigger.EffectName", { kind: game.i18n.localize(KINDS[kind].label) });
  for (const { actor, value } of changes) {
    if (replace) {
      const old = triggerEffects(actor, kind).map((effect) => effect.id);
      if (old.length) {
        await actor.deleteEmbeddedDocuments("ActiveEffect", old);
      }
    }
    if (!value) {
      continue;
    }
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: name,
      img: KINDS[kind].img,
      changes: [{ key: key, mode: CONST.ACTIVE_EFFECT_MODES.ADD, value: String(value) }],
      flags: { starwarsffg: { motivationTrigger: { kind: kind } } },
    }]);
  }
}

/** Removes every trigger effect in the world, asking first */
export async function clearTriggers() {
  const actors = game.actors.filter((actor) => triggerEffects(actor).length);
  if (!actors.length) {
    ui.notifications.info(game.i18n.localize("SWFFG.MotivationTrigger.Clear.None"));
    return false;
  }
  const confirmed = await foundry.applications.api.DialogV2.confirm({
    window: { title: game.i18n.localize("SWFFG.MotivationTrigger.Clear.Title") },
    content: `<p>${game.i18n.localize("SWFFG.MotivationTrigger.Clear.Confirm")}</p>`,
  });
  if (!confirmed) {
    return false;
  }
  for (const actor of actors) {
    await actor.deleteEmbeddedDocuments("ActiveEffect", triggerEffects(actor).map((effect) => effect.id));
  }
  return true;
}

/** Gives a trigger's chat card the GM's Apply button */
export function addApplyButton(message, html) {
  const trigger = message.getFlag("starwarsffg", "motivationTrigger");
  if (!trigger || !game.user.isGM || !KINDS[trigger.kind]) {
    return;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.classList.add("motivation-trigger-apply");
  button.innerHTML = `<i class="fas fa-bolt"></i> ${game.i18n.localize("SWFFG.MotivationTrigger.Apply.Button")}`;
  button.addEventListener("click", () => openApplyDialog(trigger.kind, getParty(), trigger));
  html.querySelector(".message-content")?.append(button);
}
