// node scripts/client/check-recovery.mjs <原始 Wiki 角色详情目录> [隔离批次根目录]
// 可选的跨来源校验，生产构建不依赖临时 Wiki 缓存。只检查同版本、同归属、同等级的元素。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBatch } from './combat-data.mjs';

const [dir, root = '.'] = process.argv.slice(2);
if (!dir) throw Error('请指定 Wiki 角色原始详情目录');
const batch = readBatch(root);
const formulas = batch['hero-formulas'];
const seen = new Set(), elements = new Set();
let matches = 0;
for (const hero of Object.keys(batch['hero-skills'])) {
  const data = JSON.parse(readFileSync(join(dir, `${hero}.json`), 'utf8'));
  if (String(data.id) !== hero) throw Error(`Wiki 角色文件与 ID 不符 ${hero}`);
  for (const skill of data.skills) for (const level of skill.levels) {
    for (const g of level.breakInfo?.damageDetails?.groups ?? []) {
      const el = g.sourceIds?.[0];
      const key = `${g.actionSkillId}:${g.parameterLevel}:${el}`;
      if (!formulas.overrides[key] || formulas.elements[el]?.unresolved || !g.energy) continue;
      if (g.nativeEvidence?.sourceVersion !== batch.meta.resourceVersion) throw Error(`Wiki 版本不匹配 ${key}`);
      const values = [g.energy.role * 10000, g.energy.pet * 10000, g.energy.intervalSeconds * 1000];
      const row = formulas.elements[el].recovery;
      if (!row || values.some((v, i) => !Number.isFinite(v) || Math.abs(v - row[i]) > 1e-6)) throw Error(`回能差异 ${key}: ${values} / ${row}`);
      seen.add(key);
      elements.add(el);
      matches++;
    }
  }
}
if (!matches) throw Error('没有可交叉核对的等级记录');
console.log(`Wiki ${batch.meta.resourceVersion} · 回能三元组 ${matches} 行，去重 ${seen.size} 个技能等级元素键、${elements.size} 个元素，差异 0`);
