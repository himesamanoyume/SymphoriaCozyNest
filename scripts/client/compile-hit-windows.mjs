// 只编译有逐级倍率、归属、元素及命中窗口交叉证据的候选。运行时仍须对齐正文总倍率。
import { readFileSync, writeFileSync } from 'node:fs';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const wiki = read('data-wiki/hero-damage.json');
const local = read('public/data/hero-formulas.json');
const meta = read('public/data/meta.json');
if (wiki.resourceVersion !== meta.resourceVersion) throw Error('动作证据和当前 Wiki 资源版本不匹配');
const rows = {};
// 部分原生接触窗只有单帧起点，没有 hitCount。仅收录人工核过的同一动作、互不重叠的轨道，
// 另存为候选而非 confirmed。运行时整组按同级正文复核，不把单个窗口当成已证实命中。
const contacts = {};
const tracks = {
  '10800512': [108005065, 108005100, 108005129],
  '10800513': [108005152, 108005154, 108005158],
  '10800312': [108003155, 108003133, 108003134],
  '19900112': [199001013, 199001218],
};
const conflicts = new Set();
for (const hero of Object.values(wiki.heroes)) for (const [skill, record] of Object.entries(hero.skills)) {
  for (const [level, entry] of Object.entries(record.levels)) {
    if (tracks[skill]) {
      const groups = tracks[skill].map(el => entry.groups.find(g => g.s === skill && g.el === el));
      const frames = new Set();
      const valid = groups.every(g => {
        const config = local.elements[g?.el];
        const row = local.overrides[`${skill}:${level}:${g?.el}`];
        if (!g?.w.length || !config || config.unresolved || !row || ![1, 2].includes(config.type)
          || g.y !== config.type || g.e !== config.element || Math.round(g.r * 100) !== row.params[1]) return false;
        return g.w.every(([start, width, , hits]) => {
          if (!Number.isInteger(start) || (hits !== 1 && !(width === 1 && hits === null))) return false;
          for (let f = start; f < start + width; f++) {
            if (frames.has(f)) return false;
            frames.add(f);
          }
          return true;
        });
      });
      if (!valid) throw Error(`候选接触窗证据已变化 ${skill} Lv${level}`);
      const sequence = groups.map(g => [g.el, g.w.length]);
      const track = contacts[skill] ??= { sequence, levels: 0 };
      if (JSON.stringify(track.sequence) !== JSON.stringify(sequence)) throw Error(`接触窗跨级冲突 ${skill}`);
      track.levels |= 1 << Number(level);
    }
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
const result = { wiki: wiki.resourceVersion, client: local.source.sha256, rows, contacts };
const dest = 'src/data/hit-windows.json';
const output = JSON.stringify(result, null, 2).replace(/\{\s+"hits": (\d+),\s+"levels": (\d+)\s+\}/g, '{"hits": $1, "levels": $2}') + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(dest, 'utf8').replace(/\r\n/g, '\n') !== output) throw Error('动作窗口证据变化，请重新复核');
} else writeFileSync(dest, output, 'utf8');
console.log(`动作窗口 ${Object.keys(rows).length} 组；冲突 ${conflicts.size} 组；候选接触轨道 ${Object.keys(contacts).length} 套`);
