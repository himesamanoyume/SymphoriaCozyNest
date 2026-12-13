// 从 2.5.1 的元素名导出生成 public/data/hero-element-names.json（只留元素 id → 名字/描述）。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? 'D:/SymphoriaLuaModLoader/state/sym.data.export';
const files = readdirSync(dir).filter((f) => /^v2\.5\.1-element-names-\d+\.tsv$/.test(f));
if (!files.length) throw new Error(`no element-names pages in ${dir}`);

const names = {};
let rows = 0;
for (const file of files) {
  for (const line of readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const cells = line.split('\t');
    if (cells.length < 4) continue;
    rows += 1;
    const elementId = cells[1];
    const name = cells[2];
    const describe = cells[3];
    if (!name) continue;
    if (!names[elementId]) names[elementId] = [name, describe ?? ''];
  }
}

writeFileSync('public/data/hero-element-names.json', JSON.stringify({
  schema: 1,
  source: 'AzurPromilia 1.0.1.1 · ConfigTDamageElementParams.elementName / describe（本地只读）',
  note: 'elements[elementId] = [elementName, describe]；只含客户端元素表里存在的元素',
  elements: names,
}), 'utf8');

const size = readFileSync('public/data/hero-element-names.json', 'utf8').length;
console.log(JSON.stringify({ rows, named: Object.keys(names).length, bytes: size }, null, 1));
for (const id of ['107001001', '107001010', '107001081', '107001285', '107001170', '107001090', '107001187']) {
  console.log(id, JSON.stringify(names[id] ?? null));
}
