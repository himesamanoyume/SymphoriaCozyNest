// 物品（装备）维度：loadout.json 的 equipment + entries。
// 单独运行：node scripts/wiki/equipment.mjs [--accept-version]

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, guardVersion, fetchJson, fetchCatalog, downloadMedia, writeJson, printSummary, parseFlags } from './common.mjs';

const flags = parseFlags();
await guardVersion({ acceptVersion: flags.acceptVersion });

const aggregate = await fetchJson('/content/v2/hero-loadout.json');
const catalog = await fetchCatalog('equipment');
const catalogById = new Map(catalog.items.map((item) => [item.id, item]));

const equipment = [];
for (const item of aggregate.equipment) {
  const catalogItem = catalogById.get(item.id);
  const iconUrl = catalogItem?.image?.url;
  const icon = iconUrl ? await downloadMedia(iconUrl, 'equipment', item.id, { ext: '.webp' }) : null;
  equipment.push({
    id: item.id,
    name: item.name,
    slot: item.slot,
    rarityLabel: item.rarityLabel,
    professionName: item.professionName,
    maxLevel: item.maxLevel,
    maxStar: item.maxStar,
    quality: item.quality,
    main: item.main,
    attributeNames: item.attributeNames,
    entries: item.entries,
    set: item.set ?? null,
    image: item.image,
    professionMatch: null,
    icon,
  });
}

const entries = Object.values(aggregate.entries)
  .flat()
  .map(({ id, level, name, description, attributes, conditional }) => ({ id, level, name, description, attributes, conditional }));

const loadoutFile = path.join(DATA_DIR, 'loadout.json');
const existing = JSON.parse(await readFile(loadoutFile, 'utf8'));
const beforeIds = existing.equipment.map((e) => e.id);
await writeJson(loadoutFile, { attributes: existing.attributes, heroes: existing.heroes, equipment, entries });

printSummary('装备', beforeIds, equipment.map((e) => e.id));
console.log(`[词条] ${entries.length} 条`);
