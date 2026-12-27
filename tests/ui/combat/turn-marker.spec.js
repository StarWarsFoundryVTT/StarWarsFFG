import { test, expect } from '../../support/fixtures';
import * as api from '../../support/api';
import * as tracker from '../../support/pages/combat-tracker';

/**
 * The one place the slot model reaches the canvas.
 */

test('the turn marker follows the claimant of a slot rather than its owner', async ({ world, page }) => {
  const trackerConfig = await api.readSetting(page, 'combatTrackerConfig', 'core') ?? {};
  await world.setSetting(
    'combatTrackerConfig',
    { ...trackerConfig, turnMarker: { ...trackerConfig.turnMarker, enabled: true } },
    'core',
  );

  const encounter = await world.encounter({
    combatants: [
      { actor: 'character' },
      { actor: 'character' },
    ],
    roll: true,
  });

  await api.openCombatTracker(page);

  const order = await api.readTurnOrder(page, encounter.combat);
  await api.setTurn(page, encounter.combat, order.indexOf(encounter.combatants[0]));
  await api.controlToken(page, encounter.scene, encounter.tokens[1]);
  await tracker.claimControl(page).click();

  await expect(tracker.claimedSlots(page), 'claimed by the other combatant').toHaveCount(1);
  await expect.poll(
    () => api.readTurnMarkers(page),
    { message: 'the marker is on the claimant, not the slot it belongs to' }
  ).toEqual([encounter.tokens[1]]);
});

test('the turn marker shows on the claiming token alone, not other tokens of its actor', async ({ world, page }) => {
  const trackerConfig = await api.readSetting(page, 'combatTrackerConfig', 'core') ?? {};
  await world.setSetting(
    'combatTrackerConfig',
    { ...trackerConfig, turnMarker: { ...trackerConfig.turnMarker, enabled: true } },
    'core',
  );

  const encounter = await world.encounter({
    combatants: [
      { actor: 'character' },
    ],
  });
  const tokens = [
    await api.addToken(page, encounter.scene, encounter.actors[0], { actorLink: false }),
    await api.addToken(page, encounter.scene, encounter.actors[0], { actorLink: false }),
  ];
  const combatants = [
    await api.addCombatant(page, encounter.combat, tokens[0]),
    await api.addCombatant(page, encounter.combat, tokens[1]),
  ];
  await api.rollInitiative(page, encounter.combat);

  await api.openCombatTracker(page);

  const order = await api.readTurnOrder(page, encounter.combat);
  await api.setTurn(page, encounter.combat, order.indexOf(combatants[0]));
  await api.controlToken(page, encounter.scene, tokens[1]);
  await tracker.claimControl(page).click();

  await expect(tracker.claimedSlots(page), 'the slot is taken').toHaveCount(1);
  await expect.poll(
    () => api.readTurnMarkers(page),
    { message: 'only the token that claimed the slot carries the marker' }
  ).toEqual([tokens[1]]);
});

test('a new round clears the turn marker until a slot is claimed again', async ({ world, page }) => {
  const trackerConfig = await api.readSetting(page, 'combatTrackerConfig', 'core') ?? {};
  await world.setSetting(
    'combatTrackerConfig',
    { ...trackerConfig, turnMarker: { ...trackerConfig.turnMarker, enabled: true } },
    'core',
  );

  const encounter = await world.encounter({
    combatants: [
      { actor: 'character' },
      { actor: 'character' },
    ],
    roll: true,
  });

  await api.openCombatTracker(page);

  await api.setTurn(page, encounter.combat, 0);
  await api.controlToken(page, encounter.scene, encounter.tokens[0]);
  await tracker.claimControl(page).click();
  await expect.poll(
    () => api.readTurnMarkers(page),
    { message: 'the marker is on the claimant' }
  ).toEqual([encounter.tokens[0]]);

  await api.nextRound(page, encounter.combat);
  await expect(tracker.claimedSlots(page), 'nothing is claimed in the new round').toHaveCount(0);
  await expect.poll(
    () => api.readTurnMarkers(page),
    { message: 'the marker of the previous round is gone' }
  ).toEqual([]);

  await api.controlToken(page, encounter.scene, encounter.tokens[1]);
  await tracker.claimControl(page).click();
  await expect.poll(
    () => api.readTurnMarkers(page),
    { message: 'only the new claimant carries the marker' }
  ).toEqual([encounter.tokens[1]]);
});
