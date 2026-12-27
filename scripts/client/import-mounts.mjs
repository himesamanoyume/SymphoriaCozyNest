// node scripts/client/import-mounts.mjs tmp/client-export-4.2.1-recovered tmp/cn-35614636 [--check]
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagesFor, pickVersion } from './pick-version.mjs';
import { cnTables } from './cn-tables.mjs';

const [pc, cn] = process.argv.slice(2);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const files = readdirSync(pc), version = pickVersion(pc);
const levels = pagesFor(files, version, 'skill-levels').flatMap(page => readFileSync(join(pc, page), 'utf8')
  .trimEnd().split(/\r?\n/).slice(1).map(line => line.split('\t')));
const { table, description } = cnTables(cn, new Map(levels.map(row => [row[0], row])));
function fields(stem, field) {
  const result = new Map();
  for (const page of pagesFor(files, version, stem)) {
    const lines = readFileSync(join(pc, page), 'utf8').trimEnd().split(/\r?\n/);
    for (const line of lines.slice(1)) {
      const [id, ...cells] = line.split('\t');
      const key = `get_${field}=`;
      assert(!result.has(id), `${stem} 重复行 ${id}`);
      result.set(id, cells.find(c => c.startsWith(key))?.slice(key.length));
    }
  }
  return result;
}
const templates = fields('template-value', 'baseAttribute'), skills = fields('skill', 'name');
const mountSkills = fields('pet', 'mountSkill'), names = fields('pet', 'name'), items = fields('commonItem', 'name');
const cnTemplates = new Map(table('template_value').rows.map(r => [r.id,r.baseAttribute]));
function attributes(id) {
  const parse = text => Object.fromEntries(text.split('|').map(pair => pair.split('#')));
  const desktop = parse(templates.get(String(id))), android = parse(cnTemplates.get(id));
  for (const key of [35,46,47,48]) assert.equal(desktop[key],android[key],`${id}/${key}`);
  return desktop;
}
// 各级成长均为 1，工种的世界等级加成不参与坐骑面板。
for (let level = 1; level <= 100; level++) {
  const row = attributes(5001000 + level);
  for (const key of [35, 46, 47, 48]) assert.equal(row[key], '1', `坐骑成长变化 ${level}/${key}`);
}
const mounts = table('mount'), pets = table('pet');
const bands = table('mount_speed').rows.filter(r => r.weight > 0);
const low = Math.min(...bands.map(r => r.min)), high = Math.max(...bands.map(r => r.max));
const scale = Number(table('game').rows.find(r => r.title === 'PET_RIDERSPEEDMULT').value);
assert.deepEqual([low, high, scale], [9200, 11000, 100]);
const skillTable = table('skill'), heroes = table('hero'), exclusive = table('char_kibo');
const intro = table('game').rows.find(r => r.title === 'STARLINK_INTRO_KIBO_ID').value;
function acquisition(id, fixed) {
  const hero = heroes.rows.find(h => h.kiboId === id);
  if (hero) {
    const unlock = exclusive.rows.find(r => r.id === hero.id);
    return `${heroes.texts['zh-CN'][hero.name]}的专属奇波 · ${exclusive.texts['zh-CN'][unlock.unlockDesc]}`;
  }
  if (id === intro) return '主线星结教学 · 初始奇波';
  const rank = table('pet_rank').rows.find(r => String(r.nextPetId) === id);
  if (!rank) return;
  const materials = rank.rankBreakthroughItem.split('|').filter(Boolean).map(entry => {
    const [type,item,count] = entry.split('#');
    assert(type === '3' && items.get(item) && +count > 0);
    return `${items.get(item)}×${count}`;
  });
  const previous = names.get(String(rank.petId));
  assert(previous && rank.levelNeed > 0 && !rank.rankBreakthroughCoin);
  return `${fixed ? '特殊' : ''}${previous}进化：前置奇波达到Lv${rank.levelNeed}；${materials.join('、') || '无需材料'}。`;
}
// 滑翔伞没有独立巡航倍率，只提供面板参考。6 与 2 同取飞行倍率，骑姿不同。
const modes = { 1: ['陆行', 46], 2: ['背骑飞行', 47], 3: ['游泳', 48], 5: ['滑翔伞', null], 6: ['悬挂飞行', 47] };
const records = [];
for (const row of mounts.rows) {
  const id = String(row.id), species = pets.rows.find(p => p.id === row.id);
  if (!species.iconographyshow) continue; // 特定玩法的断牙铁鬃霸主
  const attrs = attributes(species.propertyId);
  assert.equal(names.get(id), pets.texts['zh-CN'][species.name]);
  const skillId = species.mountSkill.split('|').find(s => s.startsWith('751#')).split('#')[1];
  assert(mountSkills.get(id).slice(1,-1).split(',').includes(`751=${skillId}`),id);
  const skill = skills.get(skillId), detail = description(skillId,1);
  assert.equal(skill, skillTable.texts['zh-CN'][skillTable.rows.find(r => r.id === +skillId).name],id);
  assert(skill && detail && species.size > 0, id);
  const fixed = Boolean(row.isFixedspeed);
  assert.equal(fixed, Boolean(species.isSpecial), id);
  // 骑乘方式只取 mount.moveType。贴地悬浮属于陆行，图鉴和鞍具描述不决定分组。
  const speeds = row.moveType.split('|').map(type => {
    const [mode, key] = modes[type];
    // 基础属性、移动倍率与随机倍率均为万分比，最后才向下取整。
    const speed = ratio => Math.floor(attrs[35] * (key ? attrs[key] : 10000) * ratio * scale / 1e12);
    const min = speed(fixed ? 10000 : low), max = speed(fixed ? 10000 : high);
    assert(min > 0 && max >= min, id);
    return { mode, min, max };
  });
  const obtain = acquisition(id, fixed);
  records.push({ id, cm: species.size / 10000, fixed, speeds, skill, description: detail,
    ...(obtain ? { obtain } : {}) });
}
assert.equal(new Set(records.map(r => r.id)).size, records.length);
const file = 'src/data/mounts.json';
const data = `[\n${records.map(r => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`;
if (process.argv.includes('--check')) assert.deepEqual(json(file), records);
else writeFileSync(file, data, 'utf8');
console.log(`${records.length} 只坐骑，${records.flatMap(r => r.speeds).length} 项分模式速度`);
