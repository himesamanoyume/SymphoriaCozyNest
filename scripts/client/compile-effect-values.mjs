// node scripts/client/compile-effect-values.mjs [--check] [--client=.../table-TDSkillEntryTable.txt]
// 数值槽按描述中的出现顺序；客户端参数索引可能不同（例如药草大丰收）。
import { readFileSync } from 'node:fs';
import { checkClientEffects, compileEffectValues } from './effect-values.mjs';

const json = name => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const shared = JSON.parse(readFileSync('src/data/combat-rules.json', 'utf8'));
const loadout = { entries: shared.gear.entries, equipment: Object.values(shared.gear.items) };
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
if (client) compileEffectValues(loadout, souls, originals);
const errors = checkClientEffects(shared, souls);
if (errors.length) throw Error(errors.join('\n'));
const keys = [...Object.keys(shared.soulEffects), ...Object.keys(shared.gear.effects)];
console.log(`客户端灵子与词条 ${new Set(keys.map(key => key.split(':')[0])).size} 种，数值 ${keys.length} 档，版本 ${souls.version}`);
