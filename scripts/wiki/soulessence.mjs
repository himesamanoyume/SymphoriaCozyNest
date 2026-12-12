// 灵子维度：soulessence.json（基础生命/攻击/防御 1–100 级、一条副属性、一个技能 1–5 星）。
// 单独运行：node scripts/wiki/soulessence.mjs [--accept-version]

import { guardVersion, fetchCatalog, fetchDetail, downloadMedia, writeJson, printSummary, parseFlags, DATA_DIR } from './common.mjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const flags = parseFlags();
const meta = await guardVersion({ acceptVersion: flags.acceptVersion });
const outFile = path.join(DATA_DIR, 'soulessence.json');
let beforeIds = [];
try { beforeIds = Object.keys(JSON.parse(await readFile(outFile, 'utf8')).items); } catch { /* 首次生成 */ }

const catalog = await fetchCatalog('soulessence');
const items = {};
for (const item of catalog.items) {
  const id = item.id;
  const detail = await fetchDetail('soulessence', id);
  const attr = (aid) => detail.numeric?.attributes.find((a) => a.id === aid);
  const substat = detail.numeric?.attributes.find((a) => !['1', '3', '5'].includes(a.id));
  const facets = item.facets ?? {};
  const icon = item.image?.url
    ? await downloadMedia(item.image.url, 'soulessence', id, { ext: '.webp' })
    : null;
  items[id] = {
    name: detail.title ?? item.title,
    rarity: Number(String(facets['稀有度']?.[0] ?? '5星').replace(/[^\d]/g, '')) || 5,
    profession: facets['职业']?.[0] ?? detail.category ?? null,
    icon,
    maxLevel: detail.numeric?.maxLevel ?? 100,
    base: {
      1: attr('1')?.values ?? [],
      3: attr('3')?.values ?? [],
      5: attr('5')?.values ?? [],
    },
    substat: substat ? { id: substat.id, name: substat.name, ratio: !!substat.isRatio, values: substat.values } : null,
    skill: detail.skills?.[0]
      ? {
          id: detail.skills[0].id,
          title: detail.skills[0].title,
          levels: detail.skills[0].levels?.map((l) => ({ level: l.level, description: l.description })) ?? [],
        }
      : null,
  };
}

if (Object.keys(items).length !== catalog.count) {
  throw new Error(`灵子数量对不上：${Object.keys(items).length} / ${catalog.count}`);
}
await writeJson(outFile, { version: meta.resourceVersion, maxStar: 5, items });
printSummary('灵子', beforeIds, Object.keys(items));
