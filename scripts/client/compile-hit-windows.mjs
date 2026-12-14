// 只编译有逐级倍率、归属、元素及命中窗口交叉证据的候选。运行时仍须对齐正文总倍率。
import { readFileSync, writeFileSync } from 'node:fs';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const wiki = read('data-wiki/hero-damage.json');
const local = read('public/data/hero-formulas.json');
const meta = read('public/data/meta.json');
if (wiki.resourceVersion !== meta.resourceVersion) throw Error('动作证据和当前 Wiki 资源版本不匹配');
const rows = {};
// 正文键 → 子动作归属、按动作顺序列出的元素。接触窗不是命中记录，运行时仍须逐级核对合计。
// hitOnly 只用明确的命中帧，排除同一技能里并列的未确认轨道，不将两种形态相加。
const contacts = {};
const tracks = {
  '10800512:0': [10800512, [108005065, 108005100, 108005129]],
  '10800513:0': [10800513, [108005152, 108005154, 108005158]],
  '10800312:0': [10800312, [108003155, 108003133, 108003134]],
  '19900112:0': [19900112, [199001013, 199001218]],
  '10100701:1': [10100710, [101007098, 101007029, 101007104], true],
  '10100701:2': [10100705, [101007022, 101007188, 101007123]],
  '10100701:3': [10100715, [101007130], true],
  '10800121:1': [10800125, [108001209, 108001210]],
  '10800121:2': [10800149, [108001233, 108001236]],
  '10800501:3': [10800515, [108005082]],
  '10800522:0': [10800522, [108005086]],
  '10800522:1': [10800525, [108005119, 108005122, 108005130]],
  '19900813:0': [19900813, [199008039, 199008040]],
  '19900822:1': [19900825, [199008009]],
  '19900101:2': [19900110, [199001151, 199001152]],
};
const conflicts = new Set();
for (const hero of Object.values(wiki.heroes)) for (const [skill, record] of Object.entries(hero.skills)) {
  for (const [level, entry] of Object.entries(record.levels)) {
    for (const [key, [ownerId, ids, hitOnly]] of Object.entries(tracks)) {
      if (!key.startsWith(`${skill}:`)) continue;
      const owner = String(ownerId);
      const groups = ids.map(el => entry.groups.find(g => g.s === owner && g.el === el));
      const selected = g => hitOnly ? g.w.filter(w => w[3] === 1 && w[2] != null) : g.w;
      const frames = new Set();
      const valid = groups.every(g => {
        const config = local.elements[g?.el];
        const row = local.overrides[`${owner}:${level}:${g?.el}`];
        if (!g?.w.length || !config || config.unresolved || !row || ![1, 2].includes(config.type)
          || g.y !== config.type || g.e !== config.element || Math.round(g.r * 100) !== row.params[1]) return false;
        const windows = selected(g);
        if (!windows.length || (hitOnly && windows.length !== g.h)) return false;
        return windows.every(([start, width, , hits]) => {
          if (!Number.isInteger(start) || !Number.isInteger(width) || width < 1 || (hits !== 1 && !(width <= 2 && hits === null))) return false;
          for (let f = start; f < start + width; f++) {
            if (frames.has(f)) return false;
            frames.add(f);
          }
          return true;
        });
      });
      if (!valid) throw Error(`候选接触窗证据已变化 ${key} Lv${level}`);
      const sequence = groups.map(g => [g.el, selected(g).length]);
      const track = contacts[key] ??= { owner, sequence, levels: 0 };
      if (JSON.stringify(track.sequence) !== JSON.stringify(sequence)) throw Error(`接触窗跨级冲突 ${key}`);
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
