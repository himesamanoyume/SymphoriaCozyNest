// 技能树：TDSkillTable 的 id / 名称 / 父技能，用来把子技能（极限反击、合击技…）挂回主技能。
// 只保留本地元素表覆盖到的角色前缀，避免把整张技能表搬进前端。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pickVersion } from './pick-version.mjs';

const dir = process.argv[2] ?? 'D:/SymphoriaLuaModLoader/state/sym.data.export';
const out = process.argv[3] ?? 'public/data/hero-skill-tree.json';
const localPath = process.argv[4] ?? 'public/data/hero-damage-local.json';

const local = JSON.parse(readFileSync(localPath, 'utf8')).skills ?? {};
const prefixes = new Set(Object.keys(local).map((id) => id.slice(0, 6)));

const version = pickVersion(dir, process.argv[5]); // 默认取目录里最高的一批导出
const wanted = readdirSync(dir).filter((f) => new RegExp(`^v${version}-skill-\\d+\\.tsv$`).test(f) && !/skill-(element|level)/.test(f));
if (!wanted.length) throw new Error(`no skill table pages in ${dir} (looked for v*-skill-####.tsv)`);
console.log('pages', wanted.length);

const skills = {};
const withLevels = new Set();
for (const file of readdirSync(dir).filter((f) => new RegExp(`^v${version}-skill-levels-\\d+\\.tsv$`).test(f))) {
  for (const line of readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const cells = line.split('\t');
    const id = cells[1];
    if (id && cells[6] === 'OK' && /displayValues|%/.test(line)) withLevels.add(id);
  }
}
for (const file of wanted) {
  for (const line of readFileSync(path.join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1)) {
    if (!line) continue;
    const cells = line.split('\t');
    if (cells.length < 3) continue;
    const body = cells.slice(1).join(' ');
    const id = /get_id=(\d+)/.exec(body);
    if (!id) continue;
    const value = id[1];
    if (!/^\d{8,9}$/.test(value) || !prefixes.has(value.slice(0, 6))) continue;
    const name = /get_name=([^\t ]*)/.exec(body);
    const parent = /get_parentSkill=(\d+)/.exec(body);
    skills[value] = [name?.[1] ?? '', parent?.[1] ?? '0', withLevels.has(value) ? 1 : 0];
  }
}

writeFileSync(out, JSON.stringify({
  schema: 1,
  source: 'AzurPromilia 1.0.1.1 · TDSkillTable（get_id / get_name / get_parentSkill，本地只读）',
  note: 'skills[skillId] = [名称, 父技能 id]；只含元素表覆盖到的角色',
  skills,
}), 'utf8');

const heroes = new Set(Object.keys(skills).map((id) => id.slice(0, 6)));
console.log(JSON.stringify({ skills: Object.keys(skills).length, heroes: heroes.size, bytes: readFileSync(out, 'utf8').length }));
for (const id of ['10700101', '10700112', '10700121', '10700125', '10700126', '10700122', '10700149']) {
  console.log(id, JSON.stringify(skills[id] ?? null));
}
