import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { computePetPanel, defaultPetBuild, factorIndex, type PetBuildData } from '../../src/logic/petBuild';
import type { PetSkillsMap } from '../../src/logic/team';
import rules from '../../src/data/combat-rules.json';
import { petResourceRules, techniqueCooldownMs } from '../../src/combat/rules/petConditions';
import { selectedFactors } from '../../src/logic/petBuild';

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const builds: PetBuildData = read('pet-builds'), pets: PetSkillsMap = read('pet-skills');

it('灵巧与心急如焚对特技生效，悠闲仅提高回能，明确的固定回能不乘百分比', () => {
  const profile = builds.pets['500007'];
  const factors = selectedFactors(builds,profile,{...defaultPetBuild(profile),shiny:true,shinyFactor:'533823',innate:'532079',learned:['533042','533090']});
  const resource = petResourceRules(profile.traits,factors);
  expect(profile.traits.some(t => t.id === '5101302')).toBe(true);
  expect(resource).toMatchObject({cooldown:37.8,speed:12+8,per20Seconds:8});
  expect(techniqueCooldownMs(18000,resource.cooldown)).toBe(Math.round(18000/1.378));
  expect(techniqueCooldownMs(18000,500)).toBe(4500);
});

it('双端奇波档案和技能同批生成，名册、普通技能槽和固有特性完整', () => {
  for (const [key, data] of [['pet-builds', builds], ['pet-skills', pets]] as const) {
    expect(createHash('sha256').update(JSON.stringify(data)).digest('hex')).toBe(rules.hashes[key]);
  }
  expect(builds.version).toBe(rules.version);
  const rows = Object.values(builds.pets);
  expect(rows).toHaveLength(216);
  expect(rows.filter(r => r.stageId === 3 && r.stage === '成熟期')).toHaveLength(90);
  expect(rows.filter(r => r.stageId === 4 && r.stage === '超限体')).toHaveLength(8);
  expect(Object.keys(pets)).toEqual(Object.keys(builds.pets));
  expect(new Set(rows.flatMap(r => r.traits.map(t => t.id))).size).toBe(72);
  expect(rows.filter(r => r.traits.length === 2)).toHaveLength(22);
  expect(rows.filter(r => !r.shiny.length)).toHaveLength(21);
  expect(new Set(rows.flatMap(r => r.marks.map(t => t.skillId))).size).toBe(91);
  const skills = Object.values(pets).flatMap(p => p.skills);
  expect(new Set(skills.filter(s => s.category === '技能').map(s => s.id)).size).toBe(155);
  expect(skills.every(s => s.descriptions[0].length === 5 && s.descriptions[0].every(d => d && !/\{\d+\}/.test(d)))).toBe(true);
  expect(Object.values(pets).some(p => p.skills.filter(s => s.category === '技能' && s.slot === 2).length === 2)).toBe(true);
});

it('六维使用物种模板；暴击潜能和源脉按基点加，普通潜能不乘源脉', () => {
  for (const profile of Object.values(builds.pets)) {
    expect(profile.axes).toHaveLength(6);
    expect(profile.axes.every(a => a.levels.length === 100 && a.levels.every(Number.isFinite) && a.potentials.length === 9)).toBe(true);
  }
  const wolf = builds.pets['500001'], harvest = builds.pets['500537'];
  const panel = computePetPanel(builds, wolf, defaultPetBuild(wolf));
  expect(panel.total['7']).toBe(3919 + 1820 + 3375);
  expect(panel.total['1']).toBeCloseTo(717.2 * 1.65 + 450);
  expect(harvest.axes.find(a => a.id === '1')?.levels[99]).toBe(385.495);
  expect(computePetPanel(builds, harvest, defaultPetBuild(harvest)).total['231']).toBe(3600);
  const factors = factorIndex(builds);
  expect(factors.size).toBe(234);
  expect(builds.factors.filter(f => f.static)).toHaveLength(122);
  for (const [id, percent] of [['533803','4%'], ['533817','15%'], ['533824','提高30%']]) expect(factors.get(id)?.description).toContain(percent);
});
