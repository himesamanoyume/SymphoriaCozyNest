// 敌人维度：enemies.json（等级表 防御/生命、世界等级点位、图标）。
// 单独运行：node scripts/wiki/enemies.mjs [--accept-version]

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, guardVersion, fetchCatalog, fetchDetail, downloadMedia, writeJson, printSummary, parseFlags } from './common.mjs';

const flags = parseFlags();
await guardVersion({ acceptVersion: flags.acceptVersion });

const catalog = await fetchCatalog('enemy');
let beforeIds = [];
try { beforeIds = Object.values(JSON.parse(await readFile(path.join(DATA_DIR, 'enemies.json'), 'utf8'))).map((e) => e.id); } catch { /* 首次生成 */ }

const enemies = [];
for (const item of catalog.items) {
  const id = item.id;
  const detail = await fetchDetail('enemy', id);
  const stats = detail.enemyStats ?? {};
  const iconUrl = item.image?.url;
  const icon = iconUrl && !iconUrl.startsWith('/api/dataset') ? await downloadMedia(iconUrl, 'enemies', id, { ext: '.webp' }) : null;
  const world = (stats.presets ?? [])
    .filter((p) => p.kind === 'world')
    .map((p) => ({ map: p.mapId, wl: p.worldLevel, lv: p.level }));
  enemies.push({
    id,
    name: detail.title ?? item.title,
    category: detail.category ?? item.category,
    element: detail.attributes?.find((a) => a.label === '元素')?.value ?? null,
    icon,
    // 三条占位敌人没有 enemyStats：沿用当前版本的游戏等级上限 110。
    maxLevel: stats.maxLevel ?? 110,
    critRate: stats.critRate ?? 0,
    critDamage: stats.critDamage ?? 0,
    levels: (stats.levels ?? []).map((l) => [l.level, l.defense, l.hp]),
    world,
  });
}

if (enemies.length !== catalog.count) {
  throw new Error(`敌人数量对不上：${enemies.length} / ${catalog.count}`);
}
await writeJson(path.join(DATA_DIR, 'enemies.json'), enemies);
printSummary('敌人', beforeIds, enemies.map((e) => e.id));
