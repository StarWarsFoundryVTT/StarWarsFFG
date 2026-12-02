import { test, expect } from '../../support/fixtures';

/**
 * Triggering Obligation and Duty from the group manager (#1590). The GM owns the tables: the system fills
 * them from the party on request, any row a group manager roll lands on is a trigger, and the threshold
 * changes only land once the GM picks who they apply to
 */

const MODULE = '/systems/starwarsffg/modules/helpers/motivation-triggers.js';

/** A character carrying the given Obligation, Duty and Morality items */
async function member(world, page, label, motivations) {
  const ctx = await world.build({
    actor: 'character',
    label: label,
  });
  ctx.items = await page.evaluate(async ({ uuid, motivations }) => {
    const actor = await fromUuid(uuid);
    const made = [];
    for (const [type, name, magnitude] of motivations) {
      const [item] = await actor.createEmbeddedDocuments('Item', [{
        name: name,
        type: 'obligation',
        system: { type: type, magnitude: magnitude },
      }]);
      made.push(item.uuid);
    }
    return made;
  }, { uuid: ctx.actor, motivations });
  return ctx;
}

/** A table with the given rows, cleaned up with the test */
async function table(world, page, rows) {
  return world.track(await page.evaluate(async (rows) => {
    const made = await RollTable.implementation.create({ name: 'qa obligation', formula: '1d100' });
    await made.createEmbeddedDocuments('TableResult', rows);
    return made.uuid;
  }, rows));
}

/**
 * Waits for a message's chat notification to finish animating in. Core throws if the message is deleted
 * before then, which teardown would do
 */
async function settled(page, id) {
  await page.waitForFunction((id) => {
    const card = document.querySelector(`#chat-notifications .message[data-message-id="${id}"]`);
    return card && !card.hidden;
  }, id).catch(() => null);
}

/** Rolls a table the way the group manager's button does, and returns the card it posted */
async function roll(world, page, tableUuid, kind = 'obligation') {
  const card = await page.evaluate(async ({ MODULE, tableUuid, kind }) => {
    const m = await import(MODULE);
    await m.rollTable(kind, await fromUuid(tableUuid));
    const message = game.messages.contents.at(-1);
    const html = await message.renderHTML();
    return {
      id: message.id,
      uuid: message.uuid,
      trigger: message.getFlag('starwarsffg', 'motivationTrigger') ?? null,
      button: !!html.querySelector('.motivation-trigger-apply'),
      text: html.querySelector('.message-content')?.textContent ?? '',
    };
  }, { MODULE, tableUuid, kind });
  await settled(page, card.id);
  world.track(card.uuid);
  return card;
}

/** Opens the apply dialog for a party and waits for it */
async function openApply(page, kind, party, trigger = {}) {
  await page.evaluate(async ({ MODULE, kind, party, trigger }) => {
    const m = await import(MODULE);
    const actors = await Promise.all(party.map((uuid) => fromUuid(uuid)));
    void m.openApplyDialog(kind, actors, trigger);
  }, { MODULE, kind, party, trigger });
  const dialog = page.locator('.application.motivation-trigger:not(.minimizing)');
  await dialog.waitFor();
  return dialog;
}

/** Presses a button on the open dialog asking the given question, and waits for it to close */
async function answer(page, question, action) {
  const dialog = page.locator('dialog.application:not(.minimizing)', { hasText: question });
  await dialog.locator(`button[data-action="${action}"]`).click();
  await dialog.waitFor({ state: 'detached' });
}

/** Presses Apply and waits for the dialog to close */
async function apply(dialog) {
  await dialog.locator('button[data-action="apply"]').click();
  await dialog.waitFor({ state: 'detached' });
}

/** Who the open apply dialog applies to */
const target = (dialog) => dialog.locator('select[name="target"]');

/** The effects a trigger left on an actor */
const triggerEffects = (page, uuid) => page.evaluate(async (uuid) => {
  const actor = await fromUuid(uuid);
  const flagged = actor.effects.filter((e) => e.getFlag('starwarsffg', 'motivationTrigger'));
  return flagged.map((e) => e.name);
}, uuid);

/** The GM's character before a test made it the party, to put back afterwards */
let gmCharacter;

/**
 * Makes a character the whole party: the GM's own character, listed by active users. The world's other
 * characters would otherwise shift every range and total
 */
async function joinParty(world, page, ctx) {
  await world.setSetting('pcListMode', 'active');
  await world.setSetting('GMCharactersInGroupManager', true);
  gmCharacter = await page.evaluate(async (uuid) => {
    const before = game.user.character?.id ?? null;
    await game.user.update({ character: (await fromUuid(uuid)).id });
    return before;
  }, ctx.actor);
}

test.afterEach(async ({ page }) => {
  if (gmCharacter === undefined) {
    return;
  }
  await page.evaluate((id) => game.user.update({ character: id }), gmCharacter);
  gmCharacter = undefined;
});

/** Opens the group manager and returns its Obligation panel */
async function openGroupManager(page) {
  await page.evaluate(async () => {
    const { GroupManager } = await import('/systems/starwarsffg/modules/groupmanager-ffg.js');
    new GroupManager().render(true);
  });
  const panel = page.locator('#group-manager .obligation-section');
  await panel.waitFor();
  return panel;
}

const closeGroupManager = (page) => page.evaluate(async () => {
  const { GroupManager } = await import('/systems/starwarsffg/modules/groupmanager-ffg.js');
  await Object.values(ui.windows).find((app) => app instanceof GroupManager)?.close();
});

/** The rows a panel lists, as the text of each cell */
const panelRows = (panel) => panel.locator('tbody tr').evaluateAll(
  (trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())));

test('build from party creates each item', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10], ['duty', 'Recon', 15]]);
  const leia = await member(world, page, 'qa leia', [['obligation', 'Family', 5], ['morality', 'Pride', 0]]);
  const tableUuid = await table(world, page, []);

  const rows = await page.evaluate(async ({ MODULE, party, tableUuid }) => {
    const m = await import(MODULE);
    const actors = await Promise.all(party.map((uuid) => fromUuid(uuid)));
    const made = await fromUuid(tableUuid);
    await m.buildFromParty('obligation', made, actors);
    const sorted = made.results.contents.sort((a, b) => a.range[0] - b.range[0]);
    return sorted.map((r) => ({ uuid: r.documentUuid, range: r.range }));
  }, { MODULE, party: [han.actor, leia.actor], tableUuid });

  const expected = [
    { uuid: han.items[0], range: [1, 10] },
    { uuid: leia.items[0], range: [11, 15] },
  ];
  expect(rows, 'one row per obligation, nothing past the party\'s total').toEqual(expected);
});

test('build from party asks before replacing rows the table already has', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10]]);
  const tableUuid = await table(world, page, [{ name: 'qa hutt bounty', range: [1, 50] }]);

  const build = () => page.evaluate(async ({ MODULE, party, tableUuid }) => {
    const m = await import(MODULE);
    const actors = await Promise.all(party.map((uuid) => fromUuid(uuid)));
    void m.buildFromParty('obligation', await fromUuid(tableUuid), actors);
  }, { MODULE, party: [han.actor], tableUuid });
  const names = () => page.evaluate(async (uuid) => (await fromUuid(uuid)).results.map((r) => r.name), tableUuid);

  await build();
  await answer(page, 'Replace every row', 'no');
  expect(await names(), 'declining keeps the GM\'s rows').toEqual(['qa hutt bounty']);

  await build();
  await answer(page, 'Replace every row', 'yes');
  await expect.poll(names, { message: 'confirming replaces them' }).toEqual([expect.stringContaining('Debt')]);
});

test('the stale hint compares only rows linked to the party', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10]]);
  const tableUuid = await table(world, page, []);

  const staleness = () => page.evaluate(async ({ MODULE, party, tableUuid }) => {
    const m = await import(MODULE);
    const actors = await Promise.all(party.map((uuid) => fromUuid(uuid)));
    return m.staleness('obligation', await fromUuid(tableUuid), actors);
  }, { MODULE, party: [han.actor], tableUuid });

  await page.evaluate(async ({ MODULE, party, tableUuid }) => {
    const m = await import(MODULE);
    const actors = await Promise.all(party.map((uuid) => fromUuid(uuid)));
    const made = await fromUuid(tableUuid);
    await m.buildFromParty('obligation', made, actors);
    await made.createEmbeddedDocuments('TableResult', [{ name: 'qa hutt bounty', range: [11, 30] }]);
  }, { MODULE, party: [han.actor], tableUuid });
  expect(await staleness(), 'a row the GM added is not drift').toBeNull();

  await page.evaluate(async (uuid) => (await fromUuid(uuid)).update({ 'system.magnitude': 15 }), han.items[0]);
  expect(await staleness(), 'a grown obligation is').toEqual({ party: 15, table: 10 });
});

test('a roll on a row linked to an obligation triggers its owner', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10]]);
  const row = {
    type: 'document',
    name: 'Debt',
    documentUuid: han.items[0],
    range: [1, 100],
  };
  const tableUuid = await table(world, page, [row]);

  const card = await roll(world, page, tableUuid);

  expect(card.trigger?.actorUuid, 'the owner is the one triggered').toBe(han.actor);
});

test('a roll on a row linked to a character triggers them', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', []);
  const row = {
    type: 'document',
    name: 'qa han',
    documentUuid: han.actor,
    range: [1, 100],
  };
  const tableUuid = await table(world, page, [row]);

  const card = await roll(world, page, tableUuid);

  expect(card.trigger?.actorUuid, 'the character is the one triggered').toBe(han.actor);
});

test('a roll that lands in a gap triggers nothing', async ({ world, page }) => {
  const tableUuid = await table(world, page, [{ name: 'qa hutt bounty', range: [1, 1] }]);

  // a one-in-a-hundred row, so five rolls missing it every time rules out rerolling into it
  const cards = [];
  for (let i = 0; i < 5; i++) {
    cards.push(await roll(world, page, tableUuid));
  }
  const missed = cards.find((card) => !card.trigger);

  expect(missed, 'some roll missed the row').toBeDefined();
  expect(missed.button, 'and offers no apply button').toBe(false);
  expect(missed.text, 'and says so').toContain('No Obligation triggered');
});

test('rolling the table outside the group manager triggers nothing', async ({ world, page }) => {
  const tableUuid = await table(world, page, [{ name: 'qa hutt bounty', range: [1, 100] }]);

  const card = await page.evaluate(async (tableUuid) => {
    await (await fromUuid(tableUuid)).draw();
    const message = game.messages.contents.at(-1);
    const html = await message.renderHTML();
    return { id: message.id, uuid: message.uuid, button: !!html.querySelector('.motivation-trigger-apply') };
  }, tableUuid);
  await settled(page, card.id);
  world.track(card.uuid);

  expect(card.button, 'a plain draw gets no apply button').toBe(false);
});

test('doubles are 11 through 99 by elevens, and 100', async ({ page }) => {
  const doubles = await page.evaluate(async (MODULE) => {
    const m = await import(MODULE);
    const totals = [1, 10, 11, 55, 99, 100];
    const d100 = totals.filter((total) => m.isDoubles({ formula: '1d100', total: total }));
    const other = m.isDoubles({ formula: '1d20', total: 11 });
    return { d100, other };
  }, MODULE);

  expect(doubles).toEqual({ d100: [11, 55, 99, 100], other: false });
});

test('applying an obligation lowers the party\'s strain threshold', async ({ world, page, consumers }) => {
  const han = await member(world, page, 'qa han', []);
  const leia = await member(world, page, 'qa leia', []);

  const dialog = await openApply(page, 'obligation', [han.actor, leia.actor], { actorUuid: han.actor });
  await expect(target(dialog), 'the one the roll found').toHaveValue(han.actor);
  await expect(dialog.locator('.motivation-trigger-doubled'), 'no doubles').toHaveCount(0);
  await apply(dialog);

  await expect.poll(() => consumers.stat(leia, 'Strain'), { message: 'the rest of the party' }).toBe(13 - 1);
  expect(await consumers.stat(han, 'Strain'), 'the triggered one').toBe(13 - 2);
});

test('applying doubled duty raises the party\'s wound threshold', async ({ world, page, consumers }) => {
  const han = await member(world, page, 'qa han', []);
  const leia = await member(world, page, 'qa leia', []);

  const trigger = { actorUuid: leia.actor, doubled: true };
  const dialog = await openApply(page, 'duty', [han.actor, leia.actor], trigger);
  await expect(dialog.locator('.motivation-trigger-doubled'), 'the GM is told').toBeVisible();
  await apply(dialog);

  await expect.poll(() => consumers.stat(leia, 'Wounds'), { message: 'the triggered one' }).toBe(12 + 4);
  expect(await consumers.stat(han, 'Wounds'), 'the rest of the party').toBe(12 + 2);
});

test('the apply dialog offers the party and each character', async ({ world, page, consumers }) => {
  const han = await member(world, page, 'qa han', []);
  const leia = await member(world, page, 'qa leia', []);

  let dialog = await openApply(page, 'obligation', [han.actor, leia.actor]);
  await expect(target(dialog).locator('option'), 'the choices').toHaveText([
    'Party',
    han.actorName,
    leia.actorName,
  ]);
  await expect(target(dialog), 'the party when the roll found no one').toHaveValue('party');
  await apply(dialog);
  await expect.poll(() => consumers.stat(leia, 'Strain'), { message: 'the party' }).toBe(13 - 1);
  expect(await consumers.stat(han, 'Strain'), 'all of it').toBe(13 - 1);

  dialog = await openApply(page, 'obligation', [han.actor, leia.actor]);
  await target(dialog).selectOption(leia.actor);
  await apply(dialog);
  await expect.poll(() => consumers.stat(leia, 'Strain'), { message: 'the one picked' }).toBe(13 - 2);
  expect(await consumers.stat(han, 'Strain'), 'the rest of the party').toBe(13 - 1);
});

test('applying again replaces the earlier effect unless told not to', async ({ world, page, consumers }) => {
  const han = await member(world, page, 'qa han', []);

  let dialog = await openApply(page, 'obligation', [han.actor]);
  await apply(dialog);
  await expect.poll(() => triggerEffects(page, han.actor)).toHaveLength(1);

  dialog = await openApply(page, 'obligation', [han.actor]);
  await apply(dialog);
  await expect.poll(() => consumers.stat(han, 'Strain'), { message: 'replaced, not stacked' }).toBe(13 - 1);

  dialog = await openApply(page, 'obligation', [han.actor]);
  await dialog.locator('input[name="replace"]').uncheck();
  await apply(dialog);
  await expect.poll(() => consumers.stat(han, 'Strain'), { message: 'stacked when asked' }).toBe(13 - 2);
});

test('clearing removes trigger effects and nothing else', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', []);
  await page.evaluate(async ({ MODULE, uuid }) => {
    const m = await import(MODULE);
    const actor = await fromUuid(uuid);
    await actor.createEmbeddedDocuments('ActiveEffect', [{ name: 'qa other effect' }]);
    await m.applyTrigger('obligation', [{ actor: actor, value: -1 }]);
    await m.applyTrigger('duty', [{ actor: actor, value: 1 }]);
    void m.clearTriggers();
  }, { MODULE, uuid: han.actor });
  await answer(page, 'Remove every Obligation and Duty effect', 'yes');

  await expect.poll(() => triggerEffects(page, han.actor), { message: 'both kinds go' }).toEqual([]);
  const names = await page.evaluate(async (uuid) => (await fromUuid(uuid)).effects.map((e) => e.name), han.actor);
  expect(names, 'other effects stay').toContain('qa other effect');
});

test('creating a table fills it from the party and selects it', async ({ world, page }) => {
  await world.setSetting('obligationTable', '');
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10]]);

  const made = await page.evaluate(async ({ MODULE, party }) => {
    const m = await import(MODULE);
    const actors = await Promise.all(party.map((uuid) => fromUuid(uuid)));
    const created = await m.createTable('obligation', actors);
    return {
      uuid: created.uuid,
      selected: m.getTable('obligation')?.uuid,
      rows: created.results.map((r) => r.documentUuid),
    };
  }, { MODULE, party: [han.actor] });
  world.track(made.uuid);

  expect(made.selected, 'the new table is the one rolled').toBe(made.uuid);
  expect(made.rows, 'filled from the party').toEqual([han.items[0]]);
});

test('the group manager lists the selected table and flags drift', async ({ world, page }) => {
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10]]);
  const row = {
    type: 'document',
    name: 'Debt',
    documentUuid: han.items[0],
    range: [1, 5],
  };
  const tableUuid = await table(world, page, [row, { name: 'qa hutt bounty', range: [6, 20] }]);
  await world.setSetting('obligationTable', tableUuid);
  await joinParty(world, page, han);

  const panel = await openGroupManager(page);
  await panel.locator('.motivation-stale').waitFor();
  const rows = await panelRows(panel);
  const stale = await panel.locator('.motivation-stale').textContent();
  await closeGroupManager(page);

  expect(rows, 'rows in roll order, linked ones naming their character').toEqual([
    ['1-5', 'Debt', han.actorName],
    ['6-20', 'qa hutt bounty', ''],
  ]);
  expect(stale, 'the shrunken row is drift').toContain('(5 vs 10)');
});

test('the group manager\'s buttons keep its panel current', async ({ world, page }) => {
  await world.setSetting('obligationTable', '');
  const han = await member(world, page, 'qa han', [['obligation', 'Debt', 10]]);
  await joinParty(world, page, han);

  const panel = await openGroupManager(page);
  try {
    await panel.locator('.motivation-create').click();
    const select = panel.locator('.motivation-table-select option:checked');
    await expect(select, 'the new table is picked').toHaveText('Party Obligation');
    world.track(await page.evaluate(() => game.settings.get('starwarsffg', 'obligationTable')));
    await expect.poll(() => panelRows(panel), { message: 'and listed' }).toEqual([
      ['1-10', `${han.actorName}: Debt`, han.actorName],
    ]);

    await page.evaluate(async (uuid) => (await fromUuid(uuid)).update({ 'system.magnitude': 15 }), han.items[0]);
    await expect(panel.locator('.motivation-stale'), 'a grown obligation shows as drift').toBeVisible();

    await panel.locator('.motivation-build').click();
    await answer(page, 'Replace every row', 'yes');
    await expect.poll(() => panelRows(panel), { message: 'rebuilding lists the new range' }).toEqual([
      ['1-15', `${han.actorName}: Debt`, han.actorName],
    ]);
    await expect(panel.locator('.motivation-stale'), 'and the drift is gone').toHaveCount(0);
  } finally {
    await closeGroupManager(page);
  }
});
