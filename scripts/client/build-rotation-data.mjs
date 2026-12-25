// 从数据导出模组 4.1.0 的 state 目录生成排轴模拟使用的紧凑静态数据。
// 用法：node scripts/client/build-rotation-data.mjs <导出目录> [输出文件]
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pagesFor } from './pick-version.mjs';

const dir = process.argv[2];
if (!dir) throw Error('缺少 4.1.0 导出目录');
const outFile = process.argv[3] ?? 'public/data/rotation.json';
const version = '4.1.0';
const files = readdirSync(dir);
const rows = stem => pagesFor(files, version, stem).flatMap(file =>
  readFileSync(join(dir, file), 'utf8').replace(/\r/g, '').trimEnd().split('\n').slice(1).map(line => line.split('\t')));
const hash = value => createHash('sha256').update(value).digest('hex');

const timings = {};
let timingOk = 0;
for (const [id, state, , , , , fpsText, frameText, , , , limited] of rows('skill-timing')) {
  if (state !== 'OK' || limited === 'true') continue;
  const fps = Number(fpsText);
  if (!Number.isInteger(fps) || fps <= 0) continue;
  const frames = frameText.split('|').filter(Boolean).map(part => part.split(':').map(Number));
  const count = Math.max(0, ...frames.map(part => part[3] || 0));
  if (!count) continue;
  timings[id] = { fps, frames: count, seconds: Math.round(count / fps * 1000) / 1000 };
  timingOk++;
}

const formulas = JSON.parse(readFileSync('public/data/hero-formulas.json', 'utf8'));
const weakBreak = {};
for (const [elementId, row] of Object.entries(formulas.elements)) {
  if (!row.unresolved && Number.isFinite(row.weakBreak) && row.weakBreak > 0) weakBreak[elementId] = row.weakBreak;
}

// 深渊增益先按静态正文直观归类；只有能以本站现有乘区明确表达的才给出建议字段，
// 其余保留原文供查看，不伪造精确效果。数值单位：百分比字段为百分点，防御降低同。
const fields = row => Object.fromEntries(row.slice(1).filter(cell => cell.includes('=')).map(cell => {
  const at = cell.indexOf('=');
  return [cell.slice(0, at), cell.slice(at + 1)];
}));
const abyssBuffs = rows('abbysBuff').map(row => {
  const f = fields(row), id = row[0], name = f.get_name ?? id;
  const desc = f.get_simpleDesc1 || f.get_simpleDesc2 || '';
  const text = desc.replace(/<[^>]+>/g, '');
  const percent = Number(/(\d+(?:\.\d+)?)\s*%/.exec(text)?.[1] ?? 0);
  const element = /(火|风|地|木|冰|水|雷|光|暗)属性/.exec(text)?.[1];
  let effect = null;
  if (percent) {
    if (/敌方.*易伤|受到.*伤害提升/.test(text)) effect = element
      ? { kind: 'vulnerabilityElement', element, value: percent } : { kind: 'vulnerability', value: percent };
    else if (/全队.*伤害提升|全队.*伤害提高|造成伤害提升|造成伤害提高/.test(text)) effect =
      { kind: 'damage', value: percent };
    else if (/超限伤害提升|超限伤害提高/.test(text)) effect = { kind: 'overloadDamage', value: percent };
    else if (/全属性伤害提升|全属性伤害提高/.test(text)) effect = { kind: 'allElement', value: percent };
  }
  const breakPercent = Number(/架势破坏效率(?:提升|提高)\s*(\d+(?:\.\d+)?)\s*%/.exec(text)?.[1] ?? 0);
  if (!effect && breakPercent) effect = { kind: 'efficiency', value: breakPercent };
  return { id, name: name.trim(), text: text.trim(), ...(effect ? { effect } : {}) };
});
const buffGroups = rows('abbysBuffGroup').map(row => {
  const f = fields(row), id = row[0], list = f.get_buffList ?? '';
  return { id, buffs: list.replace(/^\[|\]$/g, '').split('|').filter(Boolean) };
}).filter(group => group.buffs.length);

const numberList = text => String(text ?? '').replace(/^\[|\]$/g, '').trim()
  .split('|').map(Number).filter(value => Number.isFinite(value) && value > 0);

// 敌人狂暴阶段：来自敌人表的多血条权重（get_hpIndex）与敌人包固定特性（狂暴 402）。
// 血条权重按总生命比例划分；每耗尽一条血条进入下一阶段，不假设固定血量百分比。
const enemyProps = new Map(rows('enemyPropertyskill').map(row => {
  const f = fields(row), id = row[0];
  return [Number(id), { id, name: f.get_propertySkillName ?? '', description: f.get_propertySkillDescribe ?? '', elementId: f.get_elementId ?? '' }];
}));
const rageProp = [...enemyProps.values()].find(prop => prop.name === '狂暴') ?? {
  id: '402', name: '狂暴',
  description: '自身攻击力提高，防御力降低，同时获得「吸血」效果。「吸血」：对目标造成伤害后，恢复生命值。',
};
const fixedProps = new Map();
for (const row of rows('enemyPack')) {
  const f = fields(row), enemyId = f.get_enemyId ?? '';
  if (!enemyId) continue;
  if (!fixedProps.has(enemyId)) fixedProps.set(enemyId, new Set());
  for (const id of numberList(f.get_fixPropertySkillList)) fixedProps.get(enemyId).add(id);
}
const enemyPhases = {};
for (const row of rows('enemy')) {
  const id = row[0], f = fields(row);
  if (!id) continue;
  const weights = numberList(f.get_hpIndex);
  const hpBars = weights.length ? weights : [1];
  const rageStages = [];
  if (fixedProps.get(id)?.has(Number(rageProp.id))) {
    rageStages.push({ id: 'start', name: '狂暴（固定特性）', description: rageProp.description, trigger: 'start' });
  }
  if (hpBars.length > 1) {
    const total = hpBars.reduce((sum, value) => sum + value, 0);
    for (let barIndex = 1; barIndex < hpBars.length; barIndex += 1) {
      const remaining = hpBars.slice(barIndex).reduce((sum, value) => sum + value, 0);
      rageStages.push({
        id: `bar-${barIndex}`, name: `狂暴 · 第 ${barIndex + 1} 阶段`, description: rageProp.description,
        trigger: 'bar', barIndex, thresholdRatio: Math.round(remaining / total * 10000) / 10000,
      });
    }
  }
  enemyPhases[id] = { hpBars, rageStages };
}

const data = {
  schema: 1,
  source: {
    exportVersion: version,
    gameVersion: formulas.source?.gameVersion,
    sha256: hash(readFileSync(join(dir, 'export-4.1.0.txt'))),
    timingRows: timingOk,
  },
  skills: timings,
  weakBreak,
  abyssBuffs,
  buffGroups,
  enemyPhases,
};
writeFileSync(outFile, JSON.stringify(data) + '\n', 'utf8');
console.log(JSON.stringify({ outFile, timings: timingOk, weakBreak: Object.keys(weakBreak).length,
  abyssBuffs: abyssBuffs.length, mappedBuffs: abyssBuffs.filter(b => b.effect).length,
  buffGroups: buffGroups.length, enemyPhases: Object.keys(enemyPhases).length,
  multiBarEnemies: Object.values(enemyPhases).filter(item => item.hpBars.length > 1).length,
  rageEnemies: Object.values(enemyPhases).filter(item => item.rageStages.length > 0).length,
  sha256: data.source.sha256 }));
