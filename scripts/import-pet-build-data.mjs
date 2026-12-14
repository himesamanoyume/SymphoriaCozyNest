import { readFile, writeFile } from 'node:fs/promises';
import { dropPools } from './wiki/pet-drops.mjs';

const base = 'https://promilia.wiki/content/v2';
async function get(path) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${base}/${path}`, { signal: AbortSignal.timeout(45_000) });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}

const [catalog, model, pools] = await Promise.all([
  get('catalogs/pet.json'), get('pet-attribute-model.json'), get('pet-factor-pools.json'),
]);
const meta = JSON.parse(await readFile(new URL('../public/data/meta.json', import.meta.url), 'utf8'));
if (model.sourcePackageVersion !== meta.resourceVersion) throw Error('奇波六维与当前 Wiki 版本不符');
const ids = new Set(model.sixDimensions.map((a) => a.id));
const roster = [];
for (let i = 0; i < catalog.items.length; i += 6) {
  roster.push(...await Promise.all(catalog.items.slice(i, i + 6).map(async (item) => {
    const d = await get(`details/pet/${item.id}.json`);
    const axes = d.numeric?.attributes.filter((a) => ids.has(a.id)).map((a) => ({
      id: a.id,
      levels: d.petAttributeModel?.preciseBaseAttributes.find((p) => p.id === a.id)?.values ?? a.values,
      potentials: a.talents.map((t) => [t.level, t.interA]),
    })) ?? [];
    const facet = (name) => item.facets?.[name]?.filter((v) => v !== '无').join('、') || null;
    return [String(d.id), {
      role: facet('战斗定位'),
      alternate: item.facets?.异色?.includes('有') ?? null,
      race: facet('种族'),
      stage: facet('阶段'),
      size: facet('体型'),
      tags: item.tags ?? [],
      maxLevel: d.numeric?.maxLevel ?? null,
      recommended: d.petAttributeModel?.recommended ?? [],
      axes,
      pulse: Object.fromEntries((d.petProgress?.pulse?.stages?.at(-1)?.nodes?.at(-1)?.cumulativeBonuses ?? []).map((b) => [b.id, b.value])),
      innate: (d.petFactors?.innate ?? []).map((f) => f.id),
      suggested: (d.petFactors?.recommended ?? []).map((f) => f.id),
      drops: dropPools(d.petFactors?.randomDrops, d.id),
      unresolved: d.petFactors?.unresolvedBaseIds ?? [],
      traits: (d.petTraits ?? []).map(({ id, title, body }) => ({ id, title, body })),
      marks: item.petComparison?.marks ?? [],
    }];
  })));
}
if (roster.length !== catalog.count || new Set(roster.map(([id]) => id)).size !== catalog.count) throw new Error('奇波目录与详情未对齐');
const out = {
  version: model.sourcePackageVersion,
  axes: model.sixDimensions.map(({id, name}) => ({id, name})),
  attributes: model.attributes.map(({id, groupBaseId, groupType, isRatio}) => ({id, groupBaseId, groupType, isRatio})),
  factors: model.factors,
  pools: Object.fromEntries(pools.groups.map((g) => [g.id, g.factors.filter((f) => f.weight > 0).map((f) => f.id)])),
  pets: Object.fromEntries(roster),
};
await writeFile(new URL('../public/data/pet-builds.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${roster.length} 只奇波；${model.factors.length} 条因子；${roster.filter(([,p]) => p.alternate).length} 个有异色外观的物种`);
