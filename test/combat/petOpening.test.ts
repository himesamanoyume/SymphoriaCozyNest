import { expect, it } from 'vitest';
import { openingBonuses } from '../../src/combat/rules/petOpening';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { petTeamBuffs, type PetSkillsMap } from '../../src/logic/team';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { evaluatePetTechnique, petTechniqueDamage } from '../../src/logic/petOutput';
import { read } from './fixtures/data';

const builds: PetBuildData = read('pet-builds'), pets: PetSkillsMap = read('pet-skills');
const souls = read('soulessence');
it('逐枚伤害、末发合计、周期跳数和有前置条件的额外火焰分开', () => {
  const hits = (id: string) => petTechniqueDamage(pets[id]).map(d => d.hits);
  expect(hits('500001')).toEqual([18]);
  expect(hits('500140')).toEqual([12]);
  expect(hits('500068')).toEqual(Array(16).fill(1));
  expect(petTechniqueDamage(pets['500068']).filter(p=>p.petStage===1).reduce((sum,d) => sum+d.ratio*d.hits,0)).toBeCloseTo(2714.9);
  expect(hits('500118')).toEqual([6, 1]);
  expect(hits('500611')).toEqual([9]);
});
it('队友的友方奇波因子可作用于轴首特技，同一不可叠加来源只计一次，灵子只取搭档', () => {
  const member = { heroId: '107001', grade: 0, level: 100, equipment: [], pet: '500766' };
  const ally = { ...member, heroId: '107002', petBuild: { ...defaultPetBuild(builds.pets['500766']), shiny: true, shinyFactor: '533805' },
    soul: { id: '10197', level: 100, star: 5 } };
  expect(openingBonuses([member, ally], 0, builds, souls).attributes).toEqual({});
  // 仅在模拟允许该因子的目录中检查预留规则；当前正式物种池无影响力。
  const simulated = { ...builds, pets: { ...builds.pets, '500766': { ...builds.pets['500766'], shiny: ['533805'] } } };
  const bonus = openingBonuses([member, ally, ally], 0, simulated, souls);
  expect(bonus.attributes['21']).toBe(2000);
  const both = openingBonuses([{ ...member, soul: ally.soul }, ally], 0, simulated, souls);
  expect(both.attributes['21']).toBe(4800);
  const damage = (opening: typeof both) => evaluatePetTechnique(builds, member.pet, pets[member.pet], undefined, () => DEFAULT_TARGET, opening).total;
  expect(damage(both)).toBeGreaterThan(damage(bonus));
});
it('纯治疗特技不触发层浪；缘聚按来源强度和实际四层计算', () => {
  const buffs = (id: string) => petTeamBuffs(pets[id], { elements: ['火','水','光'] }, { data: builds, profile: builds.pets[id] });
  expect(buffs('500364').some(b => b.title.includes('层浪'))).toBe(false);
  const fate = buffs('500611').find(b => b.title.includes('缘聚'))!;
  expect(fate.attributes['52']).toBeGreaterThan(120);
  expect(fate.attributes['52']).toBeLessThanOrEqual(1200);
});
