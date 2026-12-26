import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { DEFAULT_TARGET } from '../src/logic/damage';
import type { HeroSkillsMap } from '../src/logic/loadout';
import type { PetBuildData } from '../src/logic/petBuild';
import { evaluatePetTechnique } from '../src/logic/petOutput';
import { owlLayers, soulSkillText, soulTeamContribution, type SoulessenceData } from '../src/logic/soulessence';
import { layersFromCasts, petTeamBuffs, petTechniqueCasts, teammateCasts, type PetSkillsMap } from '../src/logic/team';

const read = <T,>(name: string): T => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const pets = read<PetSkillsMap>('pet-skills');
const heroes = read<HeroSkillsMap>('hero-skills');
const builds = read<PetBuildData>('pet-builds');

it('队友只施放星鸣与星决；末音、璐璐卡的星鸣明确充能两次', () => {
  for (const id of ['109001', '108002']) {
    const plan = teammateCasts(heroes[id].skills);
    expect(plan.map(s => [s.kind, s.times])).toEqual([['星鸣技', 2], ['星决技', 1]]);
  }
  expect(teammateCasts(heroes['102001'].skills, { '10200112': 1 }).map(s => [s.level, s.times, s.produces]))
    .toEqual([[1, 1, { 风: 1 }], [12, 1, {}]]);
});

it('只安排奇波特技；越战越勇计这一发，不计普通技能和合击', () => {
  const profile = builds.pets['500001'];
  const wolf = pets['500001'];
  const plan = petTechniqueCasts(wolf, profile);
  expect(layersFromCasts(plan).casts).toBe(1);
  expect(plan.map(c => c.title)).toEqual(['迅风刃']);
  expect(evaluatePetTechnique(builds, '500001', wolf, undefined, () => DEFAULT_TARGET).parts[0].component.hits).toBe(18);
  const bonuses = petTeamBuffs(wolf, { isPartner: true }, {
    data: builds, profile: { ...profile, shiny: ['533820'] }, // 模拟开放越战越勇，正式物种池没有此档
    build: { level: 100, potentials: {}, innate: null, shiny: true, shinyFactor: '533820', learned: [] },
  });
  expect(bonuses.find(b => b.title === '因子 · 越战越勇')?.attributes['8']).toBe(1000);
});

it('夜栖鸮语用星决前星鸣技获得的印记，按星级逐层给会心', () => {
  const item = read<SoulessenceData>('soulessence').items['10241'];
  const choice = { id: '10241', star: 2, level: 100 };
  const layers = { marksBeforeUltimate: 2, marksGained: 5, castsByKind: { 星决技: 1 } };
  expect(owlLayers(soulSkillText(item, 2), layers).layers).toBe(2);
  expect(soulTeamContribution(item, choice, {}, true, undefined, layers).attributes).toEqual({ '231': 750 });
  expect(soulTeamContribution(item, choice, {}, true, undefined, { ...layers, marksBeforeUltimate: 0 }).attributes).toEqual({});
  expect(soulTeamContribution(item, choice, {}, true, undefined, { ...layers, castsByKind: {} }).attributes).toEqual({});
  expect(soulTeamContribution(item, { ...choice, star: 5 }, {}, true, undefined, { ...layers, marksBeforeUltimate: 9 }).attributes).toEqual({ '231': 3000 });
});

it('燎焰炽龙三段特技直伤合计，并保留它给火属性主控的增益', () => {
  const pet = pets['500766'];
  const result = evaluatePetTechnique(builds, '500766', pet, undefined, () => DEFAULT_TARGET);
  const stages=[0,1,2].map(stage=>result.parts.filter(p=>p.component.petStage===stage));
  expect(stages.map(parts=>parts.reduce((n,p)=>n+p.component.hits,0))).toEqual([5,15,5]);
  expect(stages.map(parts=>parts.reduce((n,p)=>n+Math.round(p.component.ratio*10)*p.component.hits,0)/10)).toEqual([814.3,1086.1,814.4]);
  expect(result.total).toBe(result.parts.reduce((n, p) => n + p.damage, 0));
  expect(result.total).toBeGreaterThan(0);
  expect(petTeamBuffs(pet, { elements: ['火'], isPartner: true }, { data: builds, profile: builds.pets['500766'] })
    .find(b => b.title === '龙炎降世')?.attributes).toEqual({ '7': 1600, '8': 3000 });
});
