import { test, expect } from '../../support/fixtures';

/**
 * The tour that walks a GM through the data importers, and starts on their first load of a world.
 */

const TOUR = 'starwarsffg.import-data';

test.afterEach(async ({ page }) => {
  // the suite's browser has it marked done, so later reloads do not start it over every test
  await page.evaluate(async (id) => {
    const tour = game.tours.get(id);
    if (foundry.nue.Tour.activeTour === tour) await tour.exit();
    await tour.complete();
  }, TOUR);
});

/** Each step's id, whether its target was on the page, and whether the importer was open */
async function walkTour(page) {
  return page.evaluate(async (id) => {
    const tour = game.tours.get(id);
    await tour.reset();
    const seen = [];
    await tour.start();
    while (foundry.nue.Tour.activeTour === tour) {
      seen.push({
        id: tour.currentStep.id,
        found: !tour.currentStep.selector || !!tour.targetElement,
        importer: !!foundry.applications.instances.get('data-importer'),
      });
      await tour.next();
    }
    return seen;
  }, TOUR);
}

test('every step points at something on the page', async ({ page }) => {
  const steps = await walkTour(page);

  expect(steps.map((step) => step.id), 'it walks every step').toHaveLength(7);
  expect(steps.filter((step) => !step.found).map((step) => step.id), 'no step loses its target').toEqual([]);
});

test('the importer is open only for the steps about it', async ({ page }) => {
  const steps = await walkTour(page);
  const open = steps.filter((step) => step.importer).map((step) => step.id);

  expect(open, 'opened for its own steps').toEqual(['choose-file', 'load-file', 'choose-data', 'start-import']);
  expect(await page.locator('#data-importer').count(), 'and closed once the tour ends').toBe(0);
});

test('leaving the tour part-way closes the importer it opened', async ({ page }) => {
  await page.evaluate(async (id) => {
    const tour = game.tours.get(id);
    await tour.reset();
    await tour.start();
    await tour.next();
    await tour.next();
  }, TOUR);
  await expect(page.locator('#data-importer'), 'the tour opened it').toHaveCount(1);

  await page.evaluate(async (id) => game.tours.get(id).exit(), TOUR);

  await expect(page.locator('#data-importer'), 'and closed it on the way out').toHaveCount(0);
});

test('a GM who has never seen it gets it on loading the world', async ({ world, page }) => {
  await page.evaluate(async (id) => game.tours.get(id).reset(), TOUR);

  await world.reload();

  await expect.poll(
    () => page.evaluate(() => foundry.nue.Tour.activeTour?.id),
    { message: 'the tour started by itself' }
  ).toBe('import-data');
});

test('a GM who has seen it does not get it again', async ({ world, page }) => {
  await page.evaluate(async (id) => game.tours.get(id).complete(), TOUR);

  await world.reload();
  // the tour waits on its own registration, so give it the chance to start before looking
  await page.waitForTimeout(1_000);

  expect(await page.evaluate(() => foundry.nue.Tour.activeTour?.id), 'nothing started').toBeUndefined();
});
