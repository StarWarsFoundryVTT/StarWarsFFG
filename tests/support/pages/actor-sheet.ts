import { expect, type Page } from '@playwright/test';

/**
 * Reads from a rendered actor sheet.
 */

/** Open an actor's sheet and switch to the tab holding the skill table. */
async function showSkills(page: Page, actorName: string) {
  const sheet = page.locator('.sheet', { has: page.locator(`text=${actorName}`) }).last();
  const tab = sheet.locator('.sheet-tabs [data-tab="characteristics"]');
  if (await tab.isVisible().catch(() => false)) await tab.click();
  return sheet;
}

/**
 * The dice-pool summary shown against a skill, e.g. "3 boost" or "1 Advantage".
 */
export async function skillDicePool(page: Page, actorName: string, skill: string): Promise<string> {
  const sheet = await showSkills(page, actorName);
  const entry = sheet.locator(`[data-ability="${skill}"]`).locator('.dice-pool.hover').first();
  try {
    await expect(entry).toBeAttached({ timeout: 2000 });
  } catch {
    return '';
  }
  return (await entry.textContent()) ?? '';
}

/**
 * Where each stat is rendered on the sheet.
 */
const STAT_INPUT: Record<string, string> = {
  'Soak': 'data.stats.soak.value',
  'Defence-Melee': 'data.stats.defence.melee',
  'Defence-Ranged': 'data.stats.defence.ranged',
  'Wounds': 'data.stats.wounds.max',
  'Strain': 'data.stats.strain.max',
  'Encumbrance': 'data.stats.encumbrance.value',
  'EncumbranceMax': 'data.stats.encumbrance.max',
  'ForcePool': 'data.stats.forcePool.max',
  'Brawn': 'data.characteristics.Brawn.value',
  'Agility': 'data.characteristics.Agility.value',
  'Intellect': 'data.characteristics.Intellect.value',
  'Cunning': 'data.characteristics.Cunning.value',
  'Willpower': 'data.characteristics.Willpower.value',
  'Presence': 'data.characteristics.Presence.value',
  // vehicles
  'Armor': 'data.stats.armour.value',
  'Armour': 'data.stats.armour.value',
  'Speed': 'data.stats.speed.max',
  'SpeedCurrent': 'data.stats.speed.value',
  'Handling': 'data.stats.handling.value',
  'VehicleEncumbrance': 'data.stats.encumbrance.value',
  'CustomizationHardPoints': 'data.stats.customizationHardPoints.value',
};

/** Stats that only render once a particular tab is showing. */
const STAT_TAB: Record<string, string> = {
  'Encumbrance': 'items',
  'EncumbranceMax': 'items',
};

/**
 * Read a stat off the rendered actor sheet.
 *
 * One-shot read of a surface that updates asynchronously - Foundry re-renders after an item's
 * effects change, and this can catch the previous render. Prefer `consumers.stat()`, which reads
 * the document first and only falls back here for values the document does not hold.
 */
export async function sheetStat(
  page: Page, actorName: string, stat: string,
): Promise<number | null> {
  const name = STAT_INPUT[stat];
  if (!name) throw new Error(`No sheet input mapped for "${stat}". Known: ${Object.keys(STAT_INPUT).join(', ')}.`);

  const sheet = page.locator('.sheet', { has: page.locator(`text=${actorName}`) }).last();

  const tabId = STAT_TAB[stat];
  if (tabId) {
    const tab = sheet.locator(`.sheet-tabs [data-tab="${tabId}"]`);
    if (await tab.isVisible().catch(() => false)) await tab.click();
  }

  const input = sheet.locator(`input[name="${name}"]`).first();
  if (!(await input.count())) return null;
  const value = await input.inputValue();
  return value === '' ? null : Number(value);
}

/**
 * The lines of the sources popup on a gear list value, e.g. "Superior: +1".
 */
export async function gearSources(page: Page, itemId: string, value: string): Promise<string[]> {
  const cell = page.locator(
    `li.item[data-item-id="${itemId}"]`
  ).last().locator(
    `.adjusted-value.hover[data-value="${value}"]`
  );
  if (!(await cell.count())) return [];

  return cell.locator('.tooltip2 > div').allTextContents();
}

/**
 * Type a rank into a skill's row, as a player editing the sheet would.
 */
export async function setSkillRank(page: Page, windowId: string, skill: string, rank: number): Promise<void> {
  const field = page.locator(`#${windowId} [name="data.skills.${skill}.rank"]`).first();
  // marked so the redraw that follows the update can be told apart from the field typed into
  await field.evaluate((el) => el.setAttribute('data-qa-edited', ''));
  await field.fill(String(rank));
  await field.blur();
  // the next edit would otherwise land in this field just before the redraw throws it away
  await page.locator(
    `#${windowId} [name="data.skills.${skill}.rank"]:not([data-qa-edited])`
  ).first().waitFor({ state: 'attached' });
}

/**
 * Tick or clear a minion's group skill box.
 */
export async function setGroupSkill(page: Page, windowId: string, skill: string, checked: boolean): Promise<void> {
  await page.locator(`#${windowId} [name="data.skills.${skill}.groupskill"]`).first().setChecked(checked);
}

/**
 * Point a skill at another characteristic, through the skill row's right-click menu and the dialog it opens
 */
export async function changeSkillCharacteristic(
  page: Page, windowId: string, skill: string, characteristic: string,
): Promise<void> {
  await page.locator(`#${windowId} .skillsGrid .skill[data-ability="${skill}"]`).first().click({ button: 'right' });
  await page.locator('#context-menu, dialog#menu').getByText('Change Characteristic').click();

  const dialog = page.locator('.dialog', { has: page.locator('.skill-characteristic-select-dialog') }).last();
  await dialog.locator(`input[type="radio"][value="${characteristic}"]`).check();
  await dialog.locator('[data-button="one"]').click();
}
