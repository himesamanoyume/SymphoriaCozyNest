// 奇波维度：pet-skills.json（技能/因子）与 pet-builds.json（六维/因子池/培养底子）。
// 单独运行：node scripts/wiki/pets.mjs [--accept-version]

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DATA_DIR, guardVersion, fetchJson, fetchCatalog, fetchDetail, downloadMedia, writeJson, printSummary, parseFlags,
} from './common.mjs';

import { dropPools } from './pet-drops.mjs';
import { applyShinyPools } from '../client/shiny-pools.mjs';
import { pulseBonuses } from './pet-pulse.mjs';
import { collectPetTracks, writePetTracks } from './pet-tracks.mjs';

const flags = parseFlags();
const version = await guardVersion({ acceptVersion: flags.acceptVersion });

const [catalog, model, pools] = await Promise.all([
  fetchCatalog('pet'),
  fetchJson('/content/v2/pet-attribute-model.json'),
  fetchJson('/content/v2/pet-factor-pools.json'),
]);

if (model.sourcePackageVersion !== version.resourceVersion) throw Error('奇波六维与当前 Wiki 版本不符');
const readIds = async (name, selector) => {
  try { return selector(JSON.parse(await readFile(path.join(DATA_DIR, name), 'utf8'))); } catch { return []; }
};
const beforeSkills = await readIds('pet-skills.json', (j) => Object.keys(j));
const beforeBuilds = await readIds('pet-builds.json', (j) => Object.keys(j.pets));

/* ---------- pet-skills.json ---------- */
const skillsById = {}, tracks = {};
for (const item of catalog.items) {
  const id = item.id;
  const detail = await fetchDetail('pet', id);
  const factors = detail.petFactors ?? {};
  collectPetTracks(tracks, detail, version.resourceVersion);

  if (item.image?.url) await downloadMedia(item.image.url, 'pets', id, { ext: '.webp' });

  const innate = (factors.innate ?? []).map(({ id: fid, name, rarity, type, description }) => ({ id: fid, name, rarity, type, description }));
  const specialFactors = (factors.specialInnate ?? []).map(({ name, factor }) => ({ name, description: factor?.description ?? '' }));
  const skills = (detail.petSkills?.battle ?? []).map((s) => ({
    id: s.id,
    title: s.title,
    slot: s.slot,
    category: s.category,
    cooldown: s.cooldownSeconds,
    descriptions: (s.variants ?? []).map((v) => (v.levels ?? []).map((l) => l.description)),
  }));

  skillsById[id] = { name: detail.title ?? item.title, element: detail.category ?? item.category, factors: innate, specialFactors, skills };
}
if (Object.keys(skillsById).length !== catalog.count) {
  throw new Error(`奇波技能数量对不上：${Object.keys(skillsById).length} / ${catalog.count}`);
}

/* ---------- pet-builds.json ---------- */
const sixDimensionIds = new Set(model.sixDimensions.map((a) => a.id));
const roster = [];
for (let i = 0; i < catalog.items.length; i += 6) {
  roster.push(
    ...(await Promise.all(
      catalog.items.slice(i, i + 6).map(async (item) => {
        const d = await fetchDetail('pet', item.id);
        const axes = d.numeric?.attributes
          .filter((a) => sixDimensionIds.has(a.id))
          .map((a) => ({
            id: a.id,
            levels: d.petAttributeModel?.preciseBaseAttributes.find((p) => p.id === a.id)?.values ?? a.values,
            potentials: a.talents.map((t) => [t.level, t.interA]),
          })) ?? [];
        const facet = (name) => item.facets?.[name]?.filter((v) => v !== '无').join('、') || null;
        return [
          String(d.id),
          {
            role: facet('战斗定位'),
            alternate: item.facets?.异色?.includes('有') ?? null,
            race: facet('种族'),
            stage: facet('阶段'),
            size: facet('体型'),
            tags: item.tags ?? [],
            maxLevel: d.numeric?.maxLevel ?? null,
            recommended: d.petAttributeModel?.recommended ?? [],
            axes,
            pulse: pulseBonuses(d),
            innate: (d.petFactors?.innate ?? []).map((f) => f.id),
            suggested: (d.petFactors?.recommended ?? []).map((f) => f.id),
            drops: dropPools(d.petFactors?.randomDrops, d.id),
            unresolved: d.petFactors?.unresolvedBaseIds ?? [],
            traits: (d.petTraits ?? []).map(({ id, title, body }) => ({ id, title, body })),
            marks: item.petComparison?.marks ?? [],
          },
        ];
      }),
    )),
  );
}
if (roster.length !== catalog.count || new Set(roster.map(([id]) => id)).size !== catalog.count) {
  throw new Error('奇波目录与详情未对齐');
}
const builds = {
  version: model.sourcePackageVersion,
  axes: model.sixDimensions.map(({ id, name }) => ({ id, name })),
  attributes: model.attributes.map(({ id, groupBaseId, groupType, isRatio }) => ({ id, groupBaseId, groupType, isRatio })),
  factors: model.factors,
  pools: Object.fromEntries(pools.groups.map((g) => [g.id, g.factors.filter((f) => f.weight > 0).map((f) => f.id)])),
  pets: Object.fromEntries(roster),
};

applyShinyPools(builds, JSON.parse(await readFile(new URL('../client/shiny-pools.json', import.meta.url), 'utf8')));
writePetTracks(tracks, version.resourceVersion);
await writeJson(path.join(DATA_DIR, 'pet-skills.json'), skillsById);
await writeJson(path.join(DATA_DIR, 'pet-builds.json'), builds);
printSummary('奇波技能', beforeSkills, Object.keys(skillsById));
printSummary('奇波培养', beforeBuilds, Object.keys(builds.pets));
