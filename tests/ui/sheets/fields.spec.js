import { test, expect } from '../../support/fixtures';
import * as api from '../../support/api';
import * as oggdude from '../../support/oggdude';
import * as itemSheet from '../../support/pages/item-sheet';

/**
 * Whether a sheet shows what its document carries.
 */

test('#2268 an imported talent shows its source on the sheet', async ({ world, page }) => {
  const grit = await oggdude.record(page, 'Talents.xml', 'GRIT');
  const talent = await world.imported('talent');
  const first = grit.Sources.Source[0];
  const book = `${first._} pg.${first.$Page}`;

  const recorded = await api.read(page, talent, 'system.metadata.sources');

  expect(recorded, 'the import recorded the books').toContain(book);

  await api.openSheet(page, talent);

  expect(await itemSheet.sources(page, 'Grit'), 'and the sources tab lists them').toContain(book);
});

test('#2454 a species made in the sidebar saves its edits', async ({ world, page }) => {
  const species = world.track(await api.createItem(page, { name: 'Sidebar species', type: 'species' }));
  const id = await api.openSheet(page, species);

  await itemSheet.setFieldValue(page, id, 'data.attributes.Brawn.value', '3');
  await expect.poll(() => api.read(page, species, 'system.attributes.Brawn.value'), 'the edit is saved').toBe(3);

  const { effects } = await api.readModifierEffects(page, species);
  const inherent = effects.find((effect) => effect.name === '(inherent)');

  expect(inherent?.changes['system.characteristics.Brawn.value'], 'and reaches the species effect').toBe(3);
});
