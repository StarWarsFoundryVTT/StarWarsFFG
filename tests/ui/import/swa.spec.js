import { test, expect } from '../../support/fixtures';

/**
 * What the SWA adversaries importer produced, from a zip built in the page.
 */

const ZIP_NAME = 'qa-swa-2368.zip';

const LABEL = ZIP_NAME.replace(/\.zip$/, '');
const ABILITIES_PACK = 'world.star-wars-adversary-abilities';

test.afterEach(async ({ page }) => {
  // the importer closes itself without waiting, and the next one would find its form
  await expect(page.locator('#swa-importer'), 'the importer has closed').toHaveCount(0);
  await page.evaluate(async ({ label, abilitiesPack }) => {
    await game.packs.find((p) => p.metadata.label === label)?.deleteCompendium();
    await game.packs.get(abilitiesPack)?.deleteCompendium();
  }, { label: LABEL, abilitiesPack: ABILITIES_PACK });
});

/** Runs the importer on a zip built in the page from `abilities` and `adversaries` */
async function runImport(page, { abilities, adversaries }) {
  await page.evaluate(async ({ zipName, abilities, adversaries }) => {
    const load = (p) => import(/* @vite-ignore */ `/systems/starwarsffg/modules/${p}`);
    const SWAImporter = (await load('importer/swa-importer.js')).default;

    const zip = new JSZip();
    for (const name of ['skills', 'weapons', 'force-powers', 'talents', 'mods', 'qualities']) {
      zip.file(`data/${name}.json`, '[]');
    }
    zip.file('data/abilities.json', JSON.stringify(abilities));
    zip.file('data/adversaries/qa.json', JSON.stringify(adversaries));
    const blob = await zip.generateAsync({ type: 'blob' });

    const app = new SWAImporter();
    await app._render(true);
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], zipName));
    document.querySelector('form.data-importer-window input[name=data]').files = transfer.files;

    const event = {
      preventDefault() {},
      stopPropagation() {},
      currentTarget: { dataset: { button: 'import' } },
    };
    await app._dialogButton(event);
  }, { zipName: ZIP_NAME, abilities, adversaries });
}

/** Import one adversary with `fields` laid over a stock rival, and read back what it became. */
async function importAdversary(page, fields) {
  const adversary = { name: 'QA Thug', type: 'rival', characteristics: { Brawn: 3 }, ...fields };
  // as in the real data, which the importer cannot run without when an adversary names an ability
  await runImport(page, { abilities: [{ name: 'Silhouette', description: 'Its size.' }], adversaries: [adversary] });
  return page.evaluate(async (label) => {
    const [actor] = await game.packs.find((p) => p.metadata.label === label).getDocuments();
    const weapons = actor.items.filter((item) => item.type === 'weapon').map((item) => ({
      name: item.name,
      useBrawn: item.system.skill.useBrawn,
      characteristic: item.system.characteristic.value,
    }));
    return { weapons, silhouette: actor.system.stats.silhouette.value };
  }, LABEL);
}

test('#2368 a Brawn-based SWA weapon adds Brawn to its damage', async ({ page }) => {
  const { weapons: imported } = await importAdversary(page, { weapons: [
    { name: 'QA Fists', skill: 'Brawl', 'plus-damage': '1', critical: '5', range: 'Engaged' },
    { name: 'QA Blaster', skill: 'Ranged (Light)', damage: '6', critical: '3', range: 'Medium' },
  ] });
  const byName = Object.fromEntries(imported.map((weapon) => [weapon.name, weapon]));

  expect(byName['QA Fists'].useBrawn, 'a Brawl weapon with no base damage is flagged').toBe(true);
  expect(byName['QA Fists'].characteristic, 'and Brawn is the characteristic it adds').toBe('Brawn');
  expect(byName['QA Blaster'].characteristic, 'while a blaster adds none').toBe('');
});

test('the abilities go in their own compendium', async ({ page }) => {
  const abilities = [
    { name: 'Tactical Direction', description: 'Directs a minion group.' },
    { name: 'QA Bad Knee', description: 'One trooper\'s bad knee.' },
    { name: 'QA Unused', description: 'No adversary has it.' },
  ];
  const adversary = {
    name: 'QA Captain',
    type: 'nemesis',
    characteristics: { Brawn: 3 },
    tags: ['empire', 'pilot', 'book:qa'],
    abilities: ['Tactical Direction', 'QA Bad Knee'],
  };
  await runImport(page, { abilities, adversaries: [adversary] });
  const imported = await page.evaluate(async (id) => {
    const items = await game.packs.get(id).getDocuments();
    return Object.fromEntries(items.map((item) => [item.name, { type: item.type, tags: item.system.metadata.tags }]));
  }, ABILITIES_PACK);

  expect(imported, 'every ability in the file, with the tags of the adversaries that use it').toEqual({
    'Tactical Direction': { type: 'ability', tags: ['npc ability', 'leader', 'tactics'] },
    'QA Bad Knee': { type: 'ability', tags: ['empire', 'pilot'] },
    'QA Unused': { type: 'ability', tags: [] },
  });
});
