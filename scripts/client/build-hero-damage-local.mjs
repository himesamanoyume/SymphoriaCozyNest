// 本地骨架：用客户端元素行重建「技能 → 等级 → 段」结构。
// 只写结构（元素 id + 每级倍率），标签/窗口由 hero-damage.json 按元素 id 关联。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pickVersion } from './pick-version.mjs';

const dir = process.argv[2] ?? 'tmp/runtime-dump-2.3.2';
const out = process.argv[3] ?? 'public/data/hero-damage-local.json';

const version = pickVersion(dir, process.argv[4]); // 默认取目录里最高的一批导出
const files = readdirSync(dir).filter((f) => new RegExp(`^v${version}-skill-element-values-\\d+\\.tsv$`).test(f));
if (!files.length) throw new Error(`no element rows in ${dir}`);

const rows = [];
for (const file of files) {
  for (const line of readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const cells = line.split('\t');
    const [rowId, skillId, elementId, level, , status, params] = cells;
    if (status !== 'OK') continue;
    const match = /(?:^|;)1=(-?\d+)/.exec(params ?? '');
    if (!match) continue;
    rows.push({
      rowId: Number(rowId),
      skillId: String(skillId),
      el: Number(elementId),
      level: Number(level),
      r: Number(match[1]) / 100,
    });
  }
}

rows.sort((a, b) => a.rowId - b.rowId);

const skills = {};
for (const row of rows) {
  const skill = skills[row.skillId] ?? (skills[row.skillId] = {});
  const level = skill[String(row.level)] ?? (skill[String(row.level)] = []);
  level.push([row.el, row.r]);
}

// 同一元素同等级可能重复（11 组冲突）：保留第一条，数量在 note 里说明。
let segments = 0;
let duplicate = 0;
for (const skill of Object.values(skills)) {
  for (const [key, list] of Object.entries(skill)) {
    const seen = new Set();
    const unique = [];
    for (const [el, r] of list) {
      const id = `${el}|${r}`;
      if (seen.has(id)) { duplicate += 1; continue; }
      seen.add(id);
      unique.push([el, r]);
    }
    skill[key] = unique;
    segments += unique.length;
  }
}

writeFileSync(out, JSON.stringify({
  schema: 1,
  source: 'AzurPromilia 1.0.1.1 · TDSkillsubEleValueTable（本地只读导出）',
  note: 'skills[skillId][level] = [[elementId, 百分比], ...]，顺序按客户端行号；一行 = 一次命中。段名见 hero-element-names.json，属性结构见 hero-element-attrs.json。',
  skills,
}), 'utf8');

console.log(JSON.stringify({
  skills: Object.keys(skills).length,
  levels: Object.values(skills).reduce((sum, s) => sum + Object.keys(s).length, 0),
  segments,
  duplicateDropped: duplicate,
  bytes: readFileSync(out, 'utf8').length,
}, null, 1));

for (const id of ['10700101', '10700110', '10700111', '10700112', '10700113']) {
  const skill = skills[id];
  if (!skill) { console.log(id, 'missing'); continue; }
  console.log(id, 'L12', JSON.stringify(skill['12'] ?? null));
}
