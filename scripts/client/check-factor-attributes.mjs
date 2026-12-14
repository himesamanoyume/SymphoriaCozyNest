// node scripts/client/check-factor-attributes.mjs tmp/runtime-dump-1.0.0/table-TDSkillsubAttrupTable.txt
// 只核对静态属性表与 Wiki 数值。原表可以来自旧版，不能将其等同于当前版本触发行为的实证。
import { readFileSync } from 'node:fs';
const file = process.argv[2];
if (!file) throw Error('请指定 TDSkillsubAttrupTable 文本');
const text = readFileSync(file, 'utf8');
if (!text.startsWith('===== TABLE TDSkillsubAttrupTable ')) throw Error('不是静态技能属性表');
const builds = JSON.parse(readFileSync('public/data/pet-builds.json', 'utf8'));
const factors = new Map(builds.factors.map(f => [f.id, f]));
const seen = new Set();
for (const row of text.split('===== ROW ').slice(1)) {
  const id = row.match(/^\d+/)?.[0];
  if (!factors.has(id)) continue;
  const factor = factors.get(id);
  const value = /get_attributeList = ([^\r\n]+)/.exec(row)?.[1];
  if (!factor.static || !value || seen.has(id) || /get_id = (\d+)/.exec(row)?.[1] !== id) throw Error(`因子引用异常 ${id}`);
  const attrs = {};
  for (const pair of value.split('|')) {
    const match = /^(\d+)#(-?\d+)$/.exec(pair);
    if (!match || match[1] in attrs) throw Error(`因子参数异常 ${id}/${pair}`);
    attrs[match[1]] = Number(match[2]);
  }
  if (JSON.stringify(attrs) !== JSON.stringify(factor.attributes)) throw Error(`静态属性差异 ${id}: ${value} / ${JSON.stringify(factor.attributes)}`);
  seen.add(id);
}
for (const { id, static: active } of factors.values()) if (active && !seen.has(id)) throw Error(`静态因子缺失 ${id}`);
if (!seen.size) throw Error('没有可核对的静态因子');
console.log(`原表 ${file} · Wiki ${builds.version} · 静态因子 ${seen.size} 条，数值差异 0，正文和触发另行核验`);
