// node scripts/client/compile-effect-values.mjs [--check] [--client=.../table-TDSkillEntryTable.txt]
// 数值槽按描述中的出现顺序；客户端参数索引可能不同（例如药草大丰收）。
import { readFileSync, writeFileSync } from 'node:fs';
import { compileEffectValues } from './effect-values.mjs';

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
const payload = compileEffectValues(loadout, souls, client ? originals : undefined);
const { levels, units } = payload;
const file = 'src/data/effect-values.json';
const body = JSON.stringify(payload, null, 2).replace(/\[\s+([^[]+?)\s+\]/g, (_, s) => `[${s.replace(/\s+/g, ' ')}]`) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== body) throw Error('效果数据变化，请复核并重新生成');
} else writeFileSync(file, body, 'utf8');
console.log(`效果 ${Object.keys(units).length} 种，数值 ${Object.keys(levels).length} 档，版本 ${souls.version}`);
