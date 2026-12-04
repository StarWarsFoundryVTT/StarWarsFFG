import { test, expect } from '../../support/fixtures';
import * as api from '../../support/api';

/**
 * The Foundry native UI theme, whose sheets follow each user's light or dark color scheme
 */

/** Put the user's application color scheme at 'light' or 'dark' */
async function useScheme(world, page, scheme) {
  const config = await api.readSetting(page, 'uiConfig', 'core');
  await world.setSetting('uiConfig', {
    ...config,
    colorScheme: {
      ...config.colorScheme,
      applications: scheme,
    },
  }, 'core');
}

/** The scheme a window carries, its background picture, and two colors as resolved inside it */
async function look(page, id) {
  return page.evaluate((id) => {
    const app = document.getElementById(id);
    const resolve = (color) => {
      const probe = document.createElement('div');
      probe.style.color = color;
      app.append(probe);
      const resolved = getComputedStyle(probe).color;
      probe.remove();
      return resolved;
    };
    return {
      scheme: ['theme-light', 'theme-dark'].filter((c) => app.classList.contains(c)),
      image: getComputedStyle(app.querySelector('.window-content')).backgroundImage,
      foundryText: resolve('var(--color-text-primary)'),
      sheetText: resolve('var(--swffg-text)'),
    };
  }, id);
}

test('#1718 a sheet follows the user from light to dark under the native theme', async ({ world, page }) => {
  await world.setSetting('ui-uitheme', 'native');
  await useScheme(world, page, 'light');

  const character = await world.actor({ actor: 'character' });
  const id = await api.openSheet(page, character);

  const light = await look(page, id);
  expect(light.scheme, 'the sheet takes the light scheme').toEqual(['theme-light']);
  expect(light.image, 'light sheets sit on foundry\'s parchment').toContain('ui/parchment.jpg');
  expect(light.sheetText, 'sheet text is foundry\'s text colour').toBe(light.foundryText);

  await useScheme(world, page, 'dark');
  const another = await world.actor({ actor: 'character' });
  const opened = await api.openSheet(page, another);

  const dark = await look(page, opened);
  expect(dark.scheme, 'the sheet takes the dark scheme').toEqual(['theme-dark']);
  expect(dark.image, 'dark sheets have no background picture').toBe('none');
  expect(dark.sheetText, 'sheet text is foundry\'s text colour').toBe(dark.foundryText);
  expect(dark.sheetText, 'dark sheet text is not the light sheet\'s').not.toBe(light.sheetText);
});

test('#1718 an open sheet switches when the user changes scheme', async ({ world, page }) => {
  await world.setSetting('ui-uitheme', 'native');
  await useScheme(world, page, 'light');

  const character = await world.actor({ actor: 'character' });
  const id = await api.openSheet(page, character);

  await useScheme(world, page, 'dark');

  const dark = await look(page, id);
  expect(dark.scheme, 'the open sheet takes the dark scheme').toEqual(['theme-dark']);
});
