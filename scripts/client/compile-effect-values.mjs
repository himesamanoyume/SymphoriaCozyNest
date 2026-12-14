// node scripts/client/compile-effect-values.mjs [--check] [--client=.../table-TDSkillEntryTable.txt]
// 数值槽按描述中的出现顺序；客户端参数索引可能不同（例如药草大丰收）。
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const json = name => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const loadout = json('loadout');
const souls = json('soulessence');
const client = process.argv.find(arg => arg.startsWith('--client='))?.slice(9);
const originals = new Map();
if (client) {
  for (const row of readFileSync(client, 'utf8').split('===== ROW ').slice(1)) {
    const id = /get_skillEntryId = (\d+)/.exec(row)?.[1];
    const level = /get_skillLv = (\d+)/.exec(row)?.[1];
    const section = row.split('    get_skillParam ')[1] ?? '';
    const values = Array.from(section.matchAll(/get_value = ([^\r\n]+)/g), m => m[1]);
    originals.set(`${id}:${level}`, values);
  }
}
const levels = {}, units = {}, templates = {};
const digest = createHash('sha256');
function record(id, level, text, check = false) {
  const slotUnits = [];
  const values = [];
  const template = text.replace(/([\d.]+)(%|点)/g, (_, n, unit) => {
    slotUnits.push(unit === '%' ? 'bp' : 'flat');
    values.push(unit === '%' ? Math.round(Number(n) * 100) : Number(n));
    return `#${unit}`;
  });
  const key = `${id}:${level}`;
  if (check && client) {
    const raw = originals.get(key);
    if (!raw || raw.length !== values.length) throw Error(`${key} 参数数量不匹配`);
    const normalized = raw.map(v => v.endsWith('%') ? Math.round(parseFloat(v) * 100)
      : slotUnits[0] === 'bp' ? Math.round(Number(v) * 10000) : Number(v));
    if (normalized.sort().join() !== [...values].sort().join()) throw Error(`${key} 客户端数值不同`);
  }
  if (templates[id] && templates[id] !== template) throw Error(`${key} 描述结构变化，请重新核对触发条件`);
  if (levels[key] || !values.length || values.some(v => !Number.isFinite(v))) throw Error(`无效效果 ${key}`);
  templates[id] = template;
  units[id] = slotUnits;
  levels[key] = values;
  digest.update(key).update(text);
}
for (const item of Object.values(souls.items)) {
  for (const lv of item.skill.levels) {
    const entry = loadout.entries.find(e => e.id === item.skill.id && e.level === lv.level);
    if (entry?.description !== lv.description) throw Error(`${item.name} 与词条表不一致`);
    record(item.skill.id, lv.level, lv.description, true);
  }
}
const used = new Set(loadout.equipment.flatMap(e => e.entries.map(r => r.id)));
for (const e of loadout.entries) if (used.has(e.id) && e.conditional) record(e.id, e.level, e.description);
const sets = new Map(loadout.equipment.flatMap(e => e.set?.effects.map(s => [s.id, s]) ?? []));
for (const e of sets.values()) if (e.pieces === 4) record(e.id, e.pieces, e.description);
const payload = { source: { version: souls.version, sha256: digest.digest('hex') }, units, levels };
const file = 'src/data/effect-values.json';
const body = JSON.stringify(payload, null, 2).replace(/\[\s+([^[]+?)\s+\]/g, (_, s) => `[${s.replace(/\s+/g, ' ')}]`) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== body) throw Error('效果数据变化，请复核并重新生成');
} else writeFileSync(file, body, 'utf8');
console.log(`效果 ${Object.keys(units).length} 种，数值 ${Object.keys(levels).length} 档，版本 ${souls.version}`);
