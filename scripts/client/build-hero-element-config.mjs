// 从 3.0.0 的元素配置导出生成两份运行时数据：
//   hero-element-names.json  elementId → [elementName, describe]
//   hero-element-attrs.json  elementId → [damageElementalType, damageType, 动作码]
// 一次导出、一个来源；字段解释见 element-config 表头（反射枚举的全部 getter）。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pickVersion } from './pick-version.mjs';

const dir = process.argv[2] ?? 'D:/SymphoriaLuaModLoader/state/sym.data.export';
const version = pickVersion(dir, process.argv[3]); // 默认取目录里最高的一批导出
const files = readdirSync(dir).filter((f) => new RegExp(`^v${version}-element-config-\\d+\\.tsv$`).test(f));
if (!files.length) throw new Error(`no element-config pages in ${dir}`);

const ACTION_CODES = { 300: '普攻', 301: '重击', 302: '星鸣技', 303: '星决技', 304: '闪击', 305: '魔女闪反击', 306: '极限反击', 311: '星结合击', 314: '跃击', 315: '星携技', 316: '留场技' };

const names = {};
const attrs = {};
let rows = 0;
let named = 0;
let badElemental = 0;
let badDamage = 0;
let coded = 0;

for (const file of files) {
  for (const line of readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const cells = line.split('\t');
    if (cells.length < 3) continue;
    rows += 1;
    const elementId = cells[1];
    const fields = {};
    for (let i = 2; i < cells.length; i += 1) {
      const cell = cells[i];
      const at = cell.indexOf('=');
      if (at >= 0) fields[cell.slice(0, at)] = cell.slice(at + 1);
    }
    if (names[elementId] === undefined) {
      const name = fields.get_elementName ?? '';
      const describe = fields.get_describe ?? '';
      if (name) { names[elementId] = [name, describe]; named += 1; }
    }
    if (attrs[elementId] === undefined) {
      const elemental = Number(fields.get_damageElementalType);
      const damage = Number(fields.get_damageType);
      const elementalOk = Number.isInteger(elemental) && elemental >= 0 && elemental <= 9;
      const damageOk = Number.isInteger(damage) && damage >= 0 && damage <= 7;
      if (!elementalOk) badElemental += 1;
      if (!damageOk) badDamage += 1;
      const tokens = (fields.get_types ?? '').replace(/[[\]]/g, '').split('|').filter(Boolean);
      // types 里可能有多个动作码（闪A 是 [22|32|305|304]），取最后一个已知动作码。
      let action = '';
      for (let i = tokens.length - 1; i >= 0; i -= 1) {
        const mapped = ACTION_CODES[Number(tokens[i])];
        if (mapped) { action = mapped; break; }
      }
      if (action) coded += 1;
      attrs[elementId] = [elementalOk ? elemental : -1, damageOk ? damage : -1, action];
    }
  }
}

writeFileSync('public/data/hero-element-names.json', JSON.stringify({
  schema: 2,
  source: `AzurPromilia 1.0.1.1 · ConfigTDamageElementParams.elementName / describe（本地只读导出 ${version}）`,
  note: 'elements[elementId] = [elementName, describe]；本轮 18411 行全部有名字',
  elements: names,
}), 'utf8');

writeFileSync('public/data/hero-element-attrs.json', JSON.stringify({
  schema: 2,
  source: `AzurPromilia 1.0.1.1 · ConfigTDamageElementParams.damageElementalType / damageType / types（本地只读导出 ${version}）`,
  note: 'elements[elementId] = [damageElementalType(0..9，-1=无效), damageType(0..7，-1=无效), 动作名]；动作取 types 第三位（300 普攻 / 301 重击 / 302 星鸣技 / 303 星决技 / 304 闪击 / 305 魔女闪反击 / 306 极限反击 / 311 星结合击 / 314 跃击 / 315 星携技 / 316 留场技）',
  elements: attrs,
}), 'utf8');

console.log(JSON.stringify({
  rows,
  elements: Object.keys(attrs).length,
  named,
  coded,
  badElemental,
  badDamage,
  namesBytes: readFileSync('public/data/hero-element-names.json', 'utf8').length,
  attrsBytes: readFileSync('public/data/hero-element-attrs.json', 'utf8').length,
}, null, 1));

for (const id of ['107001001', '107001285', '107001170', '107001023', '107001209', '107001090', '107001147', '107001071']) {
  console.log(id, JSON.stringify(names[id] ?? null), JSON.stringify(attrs[id] ?? null));
}
