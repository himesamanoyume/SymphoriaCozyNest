// 只编译有逐级倍率、归属、元素及命中窗口交叉证据的候选。运行时仍须对齐正文总倍率。
import { readFileSync, writeFileSync } from 'node:fs';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const wiki = read('data-wiki/hero-damage.json');
const local = read('public/data/hero-formulas.json');
const meta = read('public/data/meta.json');
if (wiki.resourceVersion !== meta.resourceVersion) throw Error('动作证据和当前 Wiki 资源版本不匹配');
const rows = {};
const conflicts = new Set();
for (const hero of Object.values(wiki.heroes)) for (const [skill, record] of Object.entries(hero.skills)) {
  for (const [level, entry] of Object.entries(record.levels)) {
    for (const g of entry.groups) {
      const config = local.elements[g.el];
      const override = local.overrides[`${g.s}:${level}:${g.el}`];
      if (!config || config.unresolved || !override || ![1, 2, 6, 7].includes(config.type)) continue;
      if (g.y !== config.type || g.e !== config.element || !g.r || Math.round(g.r * 100) !== override.params[1]) continue;
      if (g.st !== 'confirmed' || !(g.h > 0) || !g.w.length) continue;
      const windows = new Set(g.w.map(window => JSON.stringify(window)));
      // 同一动作在不同形态中有完全相同的窗口，不能把所有形态累加为本次攻击。
      if (g.h !== g.w.length || g.w.some(window => window[3] !== 1)) continue;
      const key = `${skill}:${g.s}:${g.el}`;
      const count = windows.size;
      const row = rows[key] ??= { hits: count, levels: 0 };
      if (row.hits !== count) conflicts.add(key);
      if (Number(level) > 30) throw Error(`等级超出掩码 ${level}`);
      row.levels |= 1 << Number(level);
    }
  }
}
for (const key of conflicts) delete rows[key];
const result = { wiki: wiki.resourceVersion, client: local.source.sha256, rows };
const dest = 'src/data/hit-windows.json';
const output = JSON.stringify(result, null, 2).replace(/\{\s+"hits": (\d+),\s+"levels": (\d+)\s+\}/g, '{"hits": $1, "levels": $2}') + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(dest, 'utf8').replace(/\r\n/g, '\n') !== output) throw Error('动作窗口证据变化，请重新复核');
} else writeFileSync(dest, output, 'utf8');
console.log(`动作窗口 ${Object.keys(rows).length} 组；冲突 ${conflicts.size} 组`);
