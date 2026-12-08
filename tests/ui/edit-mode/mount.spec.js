import { test, expect } from '../../support/fixtures';
import * as api from '../../support/api';
import * as itemSheet from '../../support/pages/item-sheet';

/**
 * A mount's speed limit and handling are derived from its characteristics until edited by hand - #2460.
 */

async function mount(world, page, type) {
  // there is no rival fixture, and every characteristic the mount reads is set below
  const ctx = type === 'minion'
    ? await world.build({ actor: type })
    : { actor: world.track(await api.createActor(page, { name: 'QA Mount', type: type })) };
  await api.update(page, ctx.actor, {
    'flags.starwarsffg.config.enableMount': true,
    'system.characteristics.Agility.value': 3,
    'system.characteristics.Willpower.value': 2,
    'system.stats.silhouette.value': 1,
  });
  await api.setEditMode(page, ctx.actor, true);
  const sheet = await api.openSheet(page, ctx.actor);
  return { ctx, sheet };
}

for (const type of ['rival', 'minion']) {
  test(`#2460 a ${type} mount's speed limit and handling can be edited in edit mode`, async ({ world, page }) => {
    const { ctx, sheet } = await mount(world, page, type);

    await itemSheet.setFieldValue(page, sheet, 'data.stats.speed.max', '4');
    await expect.poll(
      () => api.read(page, ctx.actor, 'system.stats.speed.max'),
      { message: 'the speed limit is saved' }
    ).toBe(4);

    await itemSheet.setFieldValue(page, sheet, 'data.stats.handling', '-3');
    await expect.poll(
      () => api.read(page, ctx.actor, 'system.stats.handling'),
      { message: 'the handling is saved' }
    ).toBe(-3);

    await api.setEditMode(page, ctx.actor, false);

    expect(await api.read(page, ctx.actor, 'system.stats.speed.max'), 'the speed limit survived').toBe(4);
    expect(await api.read(page, ctx.actor, 'system.stats.handling'), 'and so did the handling').toBe(-3);
  });
}

test('#2460 an untouched mount speed limit and handling follow agility', async ({ world, page }) => {
  const { ctx, sheet } = await mount(world, page, 'rival');

  expect(await api.read(page, ctx.actor, 'system.stats.speed.max'), 'half agility, rounded up').toBe(2);
  expect(await api.read(page, ctx.actor, 'system.stats.handling'), 'agility less silhouette and willpower').toBe(0);

  await itemSheet.setFieldValue(page, sheet, 'data.characteristics.Agility.value', '5');
  await expect.poll(
    () => api.read(page, ctx.actor, 'system.stats.speed.max'),
    { message: 'the speed limit follows the new agility' }
  ).toBe(3);

  expect(await api.read(page, ctx.actor, 'system.stats.handling'), 'and so does the handling').toBe(2);
});
