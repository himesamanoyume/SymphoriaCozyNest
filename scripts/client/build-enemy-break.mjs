// 敌人架势（Break）数据：从本地 TDEnemyTable 导出生成。
//   enemy-break.json  id → { break: 架势条上限, canBreak: 能否破架势, kins: kinsAtkPoint 原值, property: 抗性表 id }
// 只写这一份运行时数据；其余敌人信息（名字/元素/等级血量）仍用 enemies.json。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pickVersion } from './pick-version.mjs';

const dir = process.argv[2] ?? 'D:/SymphoriaLuaModLoader/state/sym.data.export';
const out = process.argv[3] ?? 'public/data/enemy-break.json';
const version = pickVersion(dir, process.argv[4]);

const files = readdirSync(dir).filter((f) => new RegExp(`^v${version}-enemy-\\d+\\.tsv$`).test(f));
if (!files.length) throw new Error(`no enemy pages in ${dir} (version ${version})`);

const enemies = {};
const parseList = (text) => {
  const inner = String(text ?? '').replace(/^\[|\]$/g, '').trim();
  if (!inner) return [];
  return inner.split('|').map((item) => Number(item)).filter((value) => Number.isFinite(value));
};

let rows = 0;
for (const file of files) {
  for (const line of readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const cells = line.split('\t');
    const fields = {};
    for (const cell of cells.slice(1)) {
      const at = cell.indexOf('=');
      if (at > 0) fields[cell.slice(0, at)] = cell.slice(at + 1);
    }
    const id = fields.get_id ?? cells[0];
    if (!id) continue;
    rows += 1;
    const breakPoint = Number(fields.get_breakPoint ?? 0);
    enemies[id] = {
      break: Number.isFinite(breakPoint) ? breakPoint : 0,
      canBreak: fields.get_isCanBreak === 'true',
      kins: parseList(fields.get_kinsAtkPoint),
      property: fields.get_propertyId ?? '',
    };
  }
}

const payload = {
  schema: 1,
  source: `AzurPromilia 1.0.1.1 · TDEnemyTable.get_breakPoint / get_isCanBreak / get_kinsAtkPoint / get_propertyId（本地只读导出 ${version}）`,
  note: 'enemies[id] = { break: 架势条上限（0 = 不能破）, canBreak: 能否破架势, kins: get_kinsAtkPoint 原值, property: 抗性表 id（对应 enemyPropertyskill） }',
  enemies,
};

writeFileSync(out, `${JSON.stringify(payload)}\n`, 'utf8');

const breakable = Object.values(enemies).filter((enemy) => enemy.canBreak).length;
const withBar = Object.values(enemies).filter((enemy) => enemy.break > 0).length;
console.log(JSON.stringify({ version, rows, written: Object.keys(enemies).length, breakable, withBar, out }, null, 1));
