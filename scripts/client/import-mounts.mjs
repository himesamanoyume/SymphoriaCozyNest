// node scripts/client/import-mounts.mjs <PC 导出> <国服表目录> <Wiki 奇波详情目录> [--check]
// 2026-12-17: AzurPromiliaData@8f6c5dde（35089360），promilia.wiki/content/v2/details/pet/{id}.json
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagesFor, pickVersion } from './pick-version.mjs';

const [pc, cn, details] = process.argv.slice(2);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const table = name => json(join(cn, `${name}.json`));
const files = readdirSync(pc), version = pickVersion(pc);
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
function attributes(id) {
  return Object.fromEntries(templates.get(String(id)).split('|').map(pair => pair.split('#')));
}
// 各级成长均为 1，工种的世界等级加成不参与坐骑面板。
for (let level = 1; level <= 100; level++) {
  const row = attributes(5001000 + level);
  for (const key of [35, 46, 47, 48]) assert.equal(row[key], '1', `坐骑成长变化 ${level}/${key}`);
}
const mounts = table('mount'), pets = table('pet'), saddles = table('mount_saddle');
const bands = table('mount_speed').rows.filter(r => r.weight > 0);
const low = Math.min(...bands.map(r => r.min)), high = Math.max(...bands.map(r => r.max));
const scale = Number(table('game').rows.find(r => r.title === 'PET_RIDERSPEEDMULT').value);
assert.deepEqual([low, high, scale], [9200, 11000, 100]);
const catalog = new Map(json('src/data/pets.json').map(p => [p.id, p]));
// 滑翔伞没有独立巡航倍率，只提供面板参考。6 与 2 同取飞行倍率，骑姿不同。
const modes = { 1: ['陆行', 46], 2: ['背骑飞行', 47], 3: ['游泳', 48], 5: ['滑翔伞', null], 6: ['悬挂飞行', 47] };
const records = [];
for (const row of mounts.rows) {
  const id = String(row.id), species = pets.rows.find(p => p.id === row.id);
  if (!species.iconographyshow) continue; // 特定玩法的断牙铁鬃霸主
  const pet = catalog.get(id), attrs = attributes(species.propertyId);
  assert.equal(pet.name, pets.texts['zh-CN'][species.name]);
  const { petEcology, petAcquisition } = json(join(details, `${id}.json`));
  const { mount } = petEcology;
  const { skill, displaySpeed } = mount;
  assert.equal(species.mountSkill.split('|')[0], `751#${skill.id}`, id);
  assert.equal(skills.get(skill.id), skill.name, id);
  assert(skill.description && species.size > 0, id);
  const fixed = Boolean(row.isFixedspeed);
  assert.equal(fixed, mount.fixedSpeed, id);
  assert.equal(fixed, Boolean(species.isSpecial), id);
  assert.equal(Number(attrs[35]), displaySpeed.baseAttribute, id);
  const saddle = saddles.rows.find(s => s.id === row.unlock);
  const speeds = row.moveType.split('|').map(type => {
    const [mode, key] = modes[type];
    if (type === '6' || type === '5') assert.match(saddles.texts['zh-CN'][saddle.specialDesc], /悬挂/, id);
    // 基础属性、移动倍率与随机倍率均为万分比，最后才向下取整。
    const speed = ratio => Math.floor(attrs[35] * (key ? attrs[key] : 10000) * ratio * scale / 1e12);
    const min = speed(fixed ? 10000 : low), max = speed(fixed ? 10000 : high);
    assert(min > 0 && max >= min, id);
    const ref = key ? displaySpeed.byMode[mode.endsWith('飞行') ? '飞行' : mode] : displaySpeed;
    if (id === '500263' && type === '3') {
      // 河狸大师：图鉴缺游泳，移动、技能映射与水中倍率均支持。
      assert(row.skillCastType.includes('3#') && attrs[48] === '12000' && !ref);
    } else if (['500358', '500820'].includes(id) && type === '1') {
      assert.deepEqual([min, max], [displaySpeed.byMode.飞行.min, displaySpeed.byMode.飞行.max]);
    } else if (id === '500295' && type === '3') {
      assert.deepEqual([min, max, ref.min, ref.max], [837, 1001, 837, 1000]);
    } else assert.deepEqual([min, max], [ref.min, ref.max], `${id} ${mode}`);
    return { mode, min, max };
  });
  // 角色专属和教学个体没有野外点位，不能套用家园候选的孵蛋标签。
  const source = petAcquisition.sources[0];
  let obtain;
  if (fixed || pet.avail === 3) {
    if (source.kind === '进化') obtain = `${fixed ? '特殊' : ''}${source.title}：${source.description}`;
    else if (source.kind === '主线星结教学') obtain = `${source.kind} · ${source.title}`;
    else {
      assert(['角色剧情获得', '角色牵绊奖励'].includes(source.kind), id);
      obtain = `${source.title} · ${source.description}`;
    }
  }
  records.push({ id, cm: species.size / 10000, fixed, speeds, skill: skill.name, description: skill.description,
    ...(obtain ? { obtain } : {}) });
}
assert.equal(new Set(records.map(r => r.id)).size, records.length);
const file = 'src/data/mounts.json';
const data = `[\n${records.map(r => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`;
if (process.argv.includes('--check')) assert.deepEqual(json(file), records);
else writeFileSync(file, data, 'utf8');
console.log(`${records.length} 只坐骑，${records.flatMap(r => r.speeds).length} 项分模式速度`);
