import { test, expect } from '../../support/fixtures';

/**
 * The NPC generator's engine: presets merge, queries weight rather than filter, and a draft follows
 * the rules for its type and tier. Most tests run on small made-up content, so they can't pass by luck.
 * The last one builds a real Actor from the seeded world's species and armor
 */

const ROOT = '/systems/starwarsffg/modules/helpers';
const ENGINE = `${ROOT}/npc-generator-engine.js`;
const PRESETS = `${ROOT}/npc-generator-presets.js`;

const weapon = (name, skill, range, tags, rarity = 3) => ({
  name: name,
  type: 'weapon',
  system: {
    skill: { value: skill },
    range: { value: range },
    rarity: { value: rarity },
    metadata: { tags: tags },
  },
});

const ARSENAL = [
  weapon('qa long rifle', 'Ranged: Heavy', 'Long', ['rifle', 'blaster']),
  weapon('qa carbine', 'Ranged: Heavy', 'Medium', ['carbine', 'blaster']),
  weapon('qa pistol', 'Ranged: Light', 'Short', ['pistol', 'blaster']),
  weapon('qa grenade', 'Ranged: Light', 'Short', ['grenade']),
  weapon('qa vibroknife', 'Melee', 'Engaged', ['cutting edge melee']),
];

const ability = (name, tags) => ({ name: name, type: 'ability', system: { metadata: { tags: tags } } });

const ABILITIES = [
  ability('qa command', ['npc ability', 'leader', 'tactics']),
  ability('qa rage', ['npc ability', 'brute', 'melee']),
  ability('qa second turn', ['npc ability', 'nemesis']),
  // an ability that isn't tagged for the generator, though it has an officer's tag
  ability('qa untagged order', ['leader']),
];

const TALENTS = [
  { name: 'Adversary', type: 'talent', system: { ranks: { ranked: true } } },
  { name: 'Brace', type: 'talent', system: { ranks: { ranked: true } } },
];

/** The entries of a tier table that a roll at `tier` can land on: its own percentile and one either side */
async function band(page, type, key, tier) {
  return page.evaluate(({ type, key, tier }) => {
    const table = CONFIG.FFG.npcGenerator.tiers[type][key];
    const centre = (tier - 1) * 2;
    return table.slice(Math.max(0, centre - 1), centre + 2);
  }, { type, key, tier });
}

/** Generates in the page from made-up content. `raw` holds plain item, species, talent, and ability data */
async function generate(page, options, raw = {}) {
  return page.evaluate(async ({ engine, options, raw }) => {
    const { generate, reroll, toEntry } = await import(engine);
    const content = {
      items: (raw.items ?? []).map((r, i) => toEntry(r, `qa.item.${i}`)),
      species: (raw.species ?? []).map((r, i) => toEntry(r, `qa.species.${i}`)),
      talents: new Map((raw.talents ?? []).map((r, i) => [r.name.toLowerCase(), toEntry(r, `qa.talent.${i}`)])),
      abilities: (raw.abilities ?? []).map((r, i) => toEntry(r, `qa.ability.${i}`)),
    };
    const { reroll: again, ...rest } = options;
    const draft = await generate({ content, ...rest });
    const first = JSON.parse(JSON.stringify(draft));
    if (!again) return { first };
    draft.locks = again.locks;
    await reroll(draft, again.step, content);
    return { first, rerolled: JSON.parse(JSON.stringify(draft)) };
  }, { engine: ENGINE, options, raw });
}

test('a low-tech medic keeps the medic job and steers every gear slot away from blasters', async ({ page }) => {
  const recipe = await page.evaluate(async (path) => {
    const { resolvePreset } = await import(path);
    const r = resolvePreset('medic', ['lowTech']);
    return {
      medicine: r.skills.Medicine,
      survival: r.skills.Survival,
      rarity: r.rarity,
      slots: Object.keys(r.gear),
      blasters: Object.values(r.gear).map((slot) => slot.odds.blaster),
      tags: r.tags,
    };
  }, PRESETS);

  expect(recipe.medicine, 'the medic still leads with Medicine').toBe(5);
  expect(recipe.survival, 'low-tech adds Survival').toBe(1);
  expect(recipe.rarity, 'low-tech lowers the rarity cap by two').toBe(-2);
  expect(recipe.blasters, 'every slot avoids blasters').toEqual(recipe.slots.map(() => 0.15));
  expect(recipe.tags).toEqual(['medic', 'low-tech']);
});

test('modifiers stack in order', async ({ page }) => {
  const recipe = await page.evaluate(async (path) => {
    const { resolvePreset } = await import(path);
    const kit = { types: ['gear'], odds: { rifle: 2 } };
    const archetype = { label: 'qa', gear: { kit: kit } };
    const r = resolvePreset(archetype, [
      { restricted: true, tags: ['first'], skills: { Cool: 1 }, gear: { spare: { types: ['gear'] } } },
      { restricted: false, tags: ['second'], skills: { Cool: 2 }, odds: { rifle: 3 } },
    ]);
    return {
      restricted: r.restricted, tags: r.tags, cool: r.skills.Cool,
      slots: Object.keys(r.gear), rifle: r.gear.kit.odds.rifle, spareRifle: r.gear.spare.odds.rifle,
    };
  }, PRESETS);

  expect(recipe.restricted, 'the later modifier wins').toBe(false);
  expect(recipe.tags, 'tags from both').toEqual(['first', 'second']);
  expect(recipe.cool, 'skill weights add up').toBe(3);
  expect(recipe.slots, 'a modifier can add a slot').toEqual(['kit', 'spare']);
  expect(recipe.rifle, 'odds for the same tag multiply').toBe(6);
  expect(recipe.spareRifle, "a modifier's odds reach every slot").toBe(3);
});

test('a sniper always carries the long-range weapon for its best combat skill', async ({ page }) => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const { first } = await generate(
      page, { archetype: 'sniper', type: 'rival', tier: 3, species: false, seed: seed }, { items: ARSENAL });
    const primary = first.items.find((item) => item.slot === 'primary');
    const sidearm = first.items.find((item) => item.slot === 'sidearm');
    expect(first.skills['Ranged: Heavy'].rank, `seed ${seed}: the sniper's own skill is its best`).toBe(3);
    expect(primary?.name, `seed ${seed}: only one Ranged: Heavy weapon reaches Long`).toBe('qa long rifle');
    expect(sidearm?.name ?? 'qa pistol', `seed ${seed}: a sidearm is never a grenade`).toBe('qa pistol');
  }
});

test('abilities are picked by the archetype\'s tags, and only a nemesis gets a nemesis one', async ({ page }) => {
  const picked = async (type) => {
    const names = new Set();
    const counts = [];
    for (let seed = 1; seed <= 15; seed++) {
      const options = { archetype: 'officer', type: type, tier: 5, species: false, seed: seed };
      const { first } = await generate(page, options, { abilities: ABILITIES });
      counts.push(first.abilities.length);
      for (const { name } of first.abilities) names.add(name);
    }
    return { names: [...names].sort(), most: Math.max(...counts) };
  };
  const nemesis = await picked('nemesis');
  const rival = await picked('rival');

  expect(nemesis.names, 'an officer nemesis gets the leader one and the nemesis one, and nothing else').toEqual([
    'qa command',
    'qa second turn',
  ]);
  expect(rival.names, 'a rival never gets the nemesis one').toEqual(['qa command']);
  expect(
    nemesis.most,
    'no more than the tier table gives',
  ).toBeLessThanOrEqual(Math.max(...await band(page, 'nemesis', 'abilities', 5)));
});

test('a seed repeats its NPC', async ({ page }) => {
  const options = { archetype: 'soldier', type: 'rival', tier: 3, species: false, seed: 77 };
  const { first: once } = await generate(page, options, { items: ARSENAL });
  const { first: again, rerolled } = await generate(
    page, { ...options, reroll: { step: 'skills', locks: { gear: true } } }, { items: ARSENAL });

  expect(again, 'the same seed rolls the same NPC').toEqual(once);
  expect(rerolled.characteristics, 'steps before the rerolled one are kept').toEqual(once.characteristics);
  expect(rerolled.items, 'a locked section is kept').toEqual(once.items);
  expect(rerolled.rolls, 'the reroll is counted against its step').toEqual({ skills: 1 });
});


test('a created NPC holds its abilities', async ({ page, world }) => {
  const source = world.track(await page.evaluate(async () => {
    const system = { metadata: { tags: ['npc ability', 'leader'] } };
    const made = await Item.implementation.create({ name: 'qa command', type: 'ability', system: system });
    return made.uuid;
  }));
  const made = await page.evaluate(async ({ engine, source }) => {
    const { generate, createActor, toEntry } = await import(engine);
    const raw = (await fromUuid(source)).toObject();
    const content = { items: [], species: [], talents: new Map(), abilities: [toEntry(raw, source)] };
    const draft = await generate({ content, archetype: 'officer', type: 'nemesis', tier: 5, species: false, seed: 3 });
    const actor = await createActor(draft);
    return {
      uuid: actor.uuid,
      drafted: draft.abilities.map((a) => a.name),
      held: actor.items.filter((item) => item.type === 'ability').map((item) => item.name),
    };
  }, { engine: ENGINE, source });
  world.track(made.uuid);

  expect(made.drafted, 'the draft has the ability').toEqual(['qa command']);
  expect(made.held, 'and so does the NPC').toEqual(['qa command']);
});

test('a created NPC holds its species and shows the stats it was rolled with', async ({ page, world }) => {
  const made = await page.evaluate(async (path) => {
    const g = await import(path);
    const content = await g.loadContent();
    const human = content.species.find((s) => s.name === 'Human');
    const draft = await g.generate({
      content, archetype: 'soldier', type: 'rival', tier: 3, species: human.uuid, seed: 11,
    });
    const actor = await g.createActor(draft);
    const s = actor.system;
    return {
      uuid: actor.uuid,
      wanted: { characteristics: draft.characteristics, ...draft.stats },
      prepared: {
        characteristics: Object.fromEntries(Object.entries(s.characteristics).map(([k, v]) => [k, v.value])),
        soak: s.stats.soak.value,
        defence: s.stats.defence.ranged,
        wounds: s.stats.wounds.max,
      },
      species: actor.items.filter((i) => i.type === 'species').map((i) => i.name),
      armour: actor.items.filter((i) => i.type === 'armour').map((i) => i.system.equippable.equipped),
      items: draft.items.length + draft.talents.length + draft.abilities.length + 1,
      held: actor.items.size,
    };
  }, ENGINE);
  world.track(made.uuid);

  expect(made.species, 'the species item is attached').toEqual(['Human']);
  expect(made.prepared, 'species and armour effects do not stack on top of the roll').toEqual(made.wanted);
  expect(made.armour, 'armour is worn').toEqual([true]);
  expect(made.held, 'every rolled item, talent, and ability, plus the species').toBe(made.items);
});

const NAMES = `${ROOT}/npc-generator-names.js`;

/**
 * The world's starter name tables, as loadNameTables() reads them. A GM makes them at ready without waiting,
 * so this waits for them
 */
async function starterTables(page) {
  await expect.poll(
    () => page.evaluate(() => game.settings.get('starwarsffg', 'npcGeneratorNameTablesSeeded')),
    'the starter name tables are made',
  ).toBe(true);
  return page.evaluate(async (engine) => (await import(engine)).loadNameTables(), ENGINE);
}

/** The names generate() gives for each seed, from no other content so only the naming matters */
async function namesFor(page, options, seeds, nameTables) {
  return page.evaluate(async ({ engine, options, seeds, nameTables }) => {
    const { generate } = await import(engine);
    const content = { items: [], species: [], talents: new Map(), nameTables: nameTables };
    const names = [];
    for (const seed of seeds) names.push((await generate({ content, species: false, ...options, seed })).name);
    return names;
  }, { engine: ENGINE, options, seeds, nameTables });
}

/** The entries of the loaded tables for one list, e.g., every NPC's family names */
function entries(tables, scope, part) {
  const linked = tables.filter((table) => table.scope === scope && table.part === part);
  return linked.flatMap((table) => table.names.map((name) => name.text));
}

const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

test('a GM\'s first load makes a starter roll table for each name list in a compendium', async ({ page }) => {
  const tables = await starterTables(page);
  const made = await page.evaluate(async () => {
    const links = game.settings.get('starwarsffg', 'npcGeneratorNameTables');
    const docs = await Promise.all(links.map((link) => fromUuid(link.table)));
    // the table linked to one list, e.g., the soldier's titles
    const linked = (scope, part) => docs[links.findIndex((link) => link.scope === scope && link.part === part)];
    return {
      packs: [...new Set(docs.map((doc) => doc?.pack))],
      folders: [...new Set(docs.map((doc) => doc?.folder?.folder?.name ?? doc?.folder?.name))],
      soldierTitles: game.i18n.localize('SWFFG.NpcGenerator.Names.Soldier.Title').split(',').map((w) => w.trim()),
      familyNames: CONFIG.FFG.npcGenerator.defaults.names.family,
      family: { name: linked('', 'family')?.name, formula: linked('', 'family')?.formula },
      soldierTitlesName: linked('soldier', 'title')?.name,
      // each archetype's and modifier's tables, by the subfolder they are in
      misfiled: links.filter((link, i) => {
        const config = CONFIG.FFG.npcGenerator;
        const preset = config.archetypes[link.scope] ?? config.modifiers[link.scope];
        return preset && docs[i]?.folder?.name !== game.i18n.localize(preset.label);
      }),
    };
  });

  expect(made.packs, 'every table is in the NPC Names compendium, not the world').toEqual(['world.npc-names']);
  expect(made.folders, 'under its NPC Names folder').toEqual(['NPC Names']);
  expect(made.misfiled, 'and in the subfolder for its archetype or modifier').toEqual([]);
  expect(entries(tables, '', 'family'), 'the shared family names').toEqual(made.familyNames);
  expect(
    entries(tables, 'soldier', 'title'),
    'a soldier\'s titles, one entry per word',
  ).toEqual(made.soldierTitles);
  expect(made.family, 'a table Foundry can roll on as well, named for its list').toEqual({
    name: 'Family names',
    formula: `1d${made.familyNames.length}`,
  });
  expect(made.soldierTitlesName, 'an archetype\'s table is named for both').toBe('Soldier: Titles');
});

test('a rival is named from its archetype\'s titles and the shared names', async ({ page }) => {
  const tables = await starterTables(page);
  const names = await namesFor(page, { archetype: 'soldier', type: 'rival' }, SEEDS, tables);

  for (const name of names) {
    const [first, family] = name.split(' ');
    expect(
      [...entries(tables, 'soldier', 'title'), ...entries(tables, '', 'given')],
      `${name}: a soldier's title or a given name`,
    ).toContain(first);
    expect(entries(tables, '', 'family'), `${name}: then a family name`).toContain(family);
  }
  const again = await namesFor(page, { archetype: 'soldier', type: 'rival' }, SEEDS, tables);
  expect(again, 'a seed repeats its name').toEqual(names);
  expect(
    await namesFor(page, { archetype: 'soldier', type: 'rival', name: 'qa typed name' }, [1], tables),
    'a typed name wins',
  ).toEqual(['qa typed name']);
});

test('a droid is named by its model and a serial number', async ({ page }) => {
  const tables = await starterTables(page);
  const names = await namesFor(page, { archetype: 'soldier', modifiers: ['droid'], type: 'rival' }, SEEDS, tables);
  const serial = new RegExp(`^(${entries(tables, 'droid', 'model').join('|')})-\\d[A-Z]$`);
  for (const name of names) expect(name, 'e.g., KX-4B').toMatch(serial);
});

test('a name an Actor already has is rolled again', async ({ page, world }) => {
  const tables = await starterTables(page);
  const options = { archetype: 'soldier', type: 'rival' };
  const [first] = await namesFor(page, options, [5], tables);
  world.track(await page.evaluate(async (name) => {
    const actor = await Actor.implementation.create({ name, type: 'rival' });
    return actor.uuid;
  }, first));

  const [again] = await namesFor(page, options, [5], tables);
  expect(again, 'the same seed now gives another name').not.toBe(first);
});

test('a linked roll table adds its entries to the NPCs it is linked for', async ({ page, world }) => {
  const tables = await page.evaluate(async () => {
    const make = (name, results) => RollTable.implementation.create({
      name: name, results: results.map((result, i) => ({ type: 'text', range: [i + 1, i + 1], ...result })),
    });
    // older worlds keep a result's text as HTML in its description
    const every = await make('qa names for everyone', [
      { name: 'Qa-Zorbin', weight: 3 },
      { description: '<p>Qa-Brell</p>' },
    ]);
    const medics = await make('qa names for medics', [{ name: 'Qa-Medic' }]);
    return { every: every.uuid, medics: medics.uuid };
  });
  world.track(tables.every);
  world.track(tables.medics);

  const loaded = await page.evaluate(async ({ engine, tables }) => {
    const { loadNameTables } = await import(engine);
    const before = game.settings.get('starwarsffg', 'npcGeneratorNameTables');
    try {
      await game.settings.set('starwarsffg', 'npcGeneratorNameTables', [
        { scope: '', part: 'qaPart', table: tables.every },
        { scope: 'medic', part: 'qaPart', table: tables.medics },
      ]);
      return await loadNameTables();
    } finally {
      await game.settings.set('starwarsffg', 'npcGeneratorNameTables', before);
    }
  }, { engine: ENGINE, tables });
  expect(loaded, 'each table\'s entries and weights, read as plain text').toEqual([
    {
      scope: '',
      part: 'qaPart',
      names: [
        { text: 'Qa-Zorbin', weight: 3 },
        { text: 'Qa-Brell', weight: 1 },
      ],
    },
    { scope: 'medic', part: 'qaPart', names: [{ text: 'Qa-Medic', weight: 1 }] },
  ]);

  // a made-up archetype whose only name is the linked list, so every name must come from a table
  const archetype = { label: 'qa', namePatterns: { rival: ['{qaPart}'] } };
  const names = await namesFor(page, { archetype, type: 'rival' }, SEEDS, loaded);
  expect(new Set(names), 'only the table for every NPC, since this NPC is no medic').toEqual(
    new Set(['Qa-Zorbin', 'Qa-Brell']),
  );
});

test('a species\' name table replaces the shared one', async ({ page }) => {
  const starter = await starterTables(page);
  const given = await page.evaluate(async ({ engine, starter }) => {
    const { generate, loadContent } = await import(engine);
    const content = await loadContent();
    content.nameTables = [
      ...starter,
      { scope: 'species:Kaminoan', part: 'given', names: [{ text: 'Qa-Kamino', weight: 1 }] },
    ];
    // a nemesis' name always has a given name, as its second word or its first
    const givenNames = async (speciesName) => {
      const species = content.species.find((entry) => entry.name === speciesName).uuid;
      const names = [];
      for (let seed = 1; seed <= 10; seed++) {
        const draft = await generate({ content, archetype: 'soldier', type: 'nemesis', species, seed });
        names.push(draft.name);
      }
      return names;
    };
    return { kaminoan: await givenNames('Kaminoan'), human: await givenNames('Human') };
  }, { engine: ENGINE, starter });

  for (const name of given.kaminoan) expect(name, 'a Kaminoan\'s given name is its own').toContain('Qa-Kamino');
  for (const name of given.human) expect(name, 'a human keeps the shared given names').not.toContain('Qa-Kamino');
});

test('restoring the starter tables makes a fresh set', async ({ page, world }) => {
  await starterTables(page);
  const made = await page.evaluate(async (names) => {
    const links = await (await import(names)).createNameTables();
    const tables = await Promise.all(links.map((link) => fromUuid(link.table)));
    // the root is tracked first, so teardown deletes it last, once its subfolders are gone
    const folders = new Set(tables.flatMap((table) => [table.folder.folder?.uuid, table.folder.uuid]));
    return { links: links, folders: [...folders].filter(Boolean) };
  }, NAMES);
  for (const folder of made.folders) world.track(folder);
  for (const link of made.links) world.track(link.table);

  const existing = await page.evaluate(() => game.settings.get('starwarsffg', 'npcGeneratorNameTables'));
  expect(
    made.links.map(({ scope, part }) => ({ scope, part })),
    'a table for every list the first set had',
  ).toEqual(existing.map(({ scope, part }) => ({ scope, part })));
  expect(
    made.links.filter((link) => existing.some((old) => old.table === link.table)),
    'and none of them are the first set\'s tables',
  ).toEqual([]);
});

test('generating reads the linked tables from the world, edits included', async ({ page, world }) => {
  const starter = await starterTables(page);
  const table = world.track(await page.evaluate(async () => {
    const made = await RollTable.implementation.create({
      name: 'qa imperial factions',
      results: [{ type: 'text', name: 'Qa-Legion', range: [1, 1] }],
    });
    return made.uuid;
  }));

  // the minion names an Imperial soldier group gets, with no content passed in, so generate() loads it
  const minionNames = () => page.evaluate(async (engine) => {
    const { generate } = await import(engine);
    const names = [];
    for (let seed = 1; seed <= 20; seed++) {
      const options = { archetype: 'soldier', modifiers: ['imperial'], type: 'minion', species: false, seed };
      names.push((await generate(options)).name);
    }
    return names;
  }, ENGINE);
  // a minion is "{faction} {group}" or just "{group}", so the factions are the first words that aren't a group's
  const groups = entries(starter, 'soldier', 'group').map((group) => group.split(' ')[0]);
  const factions = (names) => {
    const first = names.map((name) => name.split(' ')[0]);
    return [...new Set(first)].filter((word) => !groups.includes(word)).sort();
  };

  const before = await page.evaluate(() => game.settings.get('starwarsffg', 'npcGeneratorNameTables'));
  try {
    // the qa table is the only Imperial faction list
    await page.evaluate(async ({ before, table }) => {
      const others = before.filter((link) => !(link.scope === 'imperial' && link.part === 'faction'));
      await game.settings.set('starwarsffg', 'npcGeneratorNameTables', [
        ...others,
        { scope: 'imperial', part: 'faction', table: table },
      ]);
    }, { before, table });
    expect(factions(await minionNames()), 'every faction comes from the linked table').toEqual(['Qa-Legion']);

    await page.evaluate(async (uuid) => {
      const doc = await fromUuid(uuid);
      await doc.createEmbeddedDocuments('TableResult', [{ type: 'text', name: 'Qa-Cohort', range: [2, 2] }]);
    }, table);
    expect(factions(await minionNames()), 'an entry added to the table is rolled too').toEqual([
      'Qa-Cohort',
      'Qa-Legion',
    ]);
  } finally {
    await page.evaluate((value) => game.settings.set('starwarsffg', 'npcGeneratorNameTables', value), before);
  }
});
