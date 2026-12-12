// 灵子（Soul Essence）数据导入：promilia.wiki 内容接口
// 每件灵子：基础生命/攻击/防御（1–100 级）、一条副属性、一个技能（1–5 星）
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const base = 'https://promilia.wiki/content/v2';
const outDir = new URL('../public/data/media/soulessence/', import.meta.url);
await mkdir(outDir, { recursive: true });

async function get(path, asJson = true) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(`${base}/${path}`, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return asJson ? await response.json() : Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}

async function getImage(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(`https://promilia.wiki${url}`, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`icon ${url}: HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
}

const catalog = await get('catalogs/soulessence.json');
const items = {};
const ids = catalog.items.map((i) => i.id);
for (let i = 0; i < ids.length; i += 6) {
  const batch = ids.slice(i, i + 6);
  await Promise.all(batch.map(async (id) => {
    const item = catalog.items.find((x) => x.id === id);
    const d = await get(`details/soulessence/${id}.json`);
    const attr = (aid) => d.numeric?.attributes.find((a) => a.id === aid);
    const substat = d.numeric?.attributes.find((a) => !['1', '3', '5'].includes(a.id));
    const facets = item.facets ?? {};
    const iconUrl = item.image?.url;
    const iconPath = `/data/media/soulessence/${id}.webp`;
    if (iconUrl) await writeFile(new URL(`../public/data/media/soulessence/${id}.webp`, import.meta.url), await getImage(iconUrl));
    items[id] = {
      name: d.title ?? item.title,
      rarity: Number(String(facets['稀有度']?.[0] ?? '5星').replace(/[^\d]/g, '')) || 5,
      profession: facets['职业']?.[0] ?? d.category ?? null,
      icon: iconPath,
      maxLevel: d.numeric?.maxLevel ?? 100,
      base: {
        '1': attr('1')?.values ?? [],
        '3': attr('3')?.values ?? [],
        '5': attr('5')?.values ?? [],
      },
      substat: substat ? { id: substat.id, name: substat.name, ratio: !!substat.isRatio, values: substat.values } : null,
      skill: d.skills?.[0] ? {
        id: d.skills[0].id,
        title: d.skills[0].title,
        levels: d.skills[0].levels?.map((l) => ({ level: l.level, description: l.description })) ?? [],
      } : null,
    };
  }));
  process.stdout.write(`\r${Math.min(i + 6, ids.length)}/${ids.length}`);
}

if (Object.keys(items).length !== catalog.count) throw new Error(`灵子数量对不上：${Object.keys(items).length} / ${catalog.count}`);
const out = {
  version: '3217420',
  maxStar: 5,
  items,
};
await writeFile(new URL('../public/data/soulessence.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`\n导入 ${Object.keys(items).length} 件灵子 → public/data/soulessence.json`);
console.log(`图标目录：${dirname(fileURLToPath(outDir))}`);
