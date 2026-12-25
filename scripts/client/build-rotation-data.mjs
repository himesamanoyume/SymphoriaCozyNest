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
};
writeFileSync(outFile, JSON.stringify(data) + '\n', 'utf8');
console.log(JSON.stringify({ outFile, timings: timingOk, weakBreak: Object.keys(weakBreak).length,
  abyssBuffs: abyssBuffs.length, mappedBuffs: abyssBuffs.filter(b => b.effect).length,
  buffGroups: buffGroups.length, sha256: data.source.sha256 }));
