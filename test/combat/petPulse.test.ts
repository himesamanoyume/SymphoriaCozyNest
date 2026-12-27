import { expect, it } from 'vitest';
import { computePetPanel, defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { evaluatePetTechnique } from '../../src/logic/petOutput';
import { petTeamBuffs, type PetSkillsMap } from '../../src/logic/team';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { read } from './fixtures/data';

const data: PetBuildData = read('pet-builds'), pets: PetSkillsMap = read('pet-skills');

it('源脉暴击与超限会心分别核算，33.75% 不能当作33.75基点或再乘潜能', () => {
  const totals = [0, 0];
  for (const [id, profile] of Object.entries(data.pets)) {
    const raw = profile.axes.find(a => a.id === '7')!.levels.at(-1)!;
    const crit = profile.pulse?.['7'] !== undefined;
    totals[crit ? 0 : 1]++;
    for (const [rank, bonus] of [[1, 0], [7, 1200], [9, 1820]]) {
      const { base, total } = computePetPanel(data, profile, { ...defaultPetBuild(profile), potentials: { 7: rank } });
      expect(base['7'], id).toBe(raw + bonus + (crit ? 3375 : 0));
      expect(base['231'], id).toBe(crit ? 0 : 3600);
      expect(total).toEqual(base);
    }
  }
  expect(totals).toEqual([164, 52]);
});

it('六档会心因子不要求源脉先有会心值，只加到付费超限和火附伤，不能提高普通暴击率', () => {
  for (const id of ['500039', '500118']) {
    const profile = data.pets[id];
    const mark = profile.marks.find(m => m.action === '消耗')!;
    const payment = { skill: mark.skillId, count: 1, element: mark.element };
    for (const [index, bonus] of [500, 750, 1000, 250, 370, 500].entries()) {
      const learned = [String(index < 3 ? 533070 + index : 533100 + index - 3)];
      const build = { ...defaultPetBuild(profile), learned };
      const { base, total } = computePetPanel(data, profile, build);
      expect(total['231']).toBe((id === '500039' ? 0 : 3600) + bonus);
      expect(total['7']).toBe(base['7']);
      const result = evaluatePetTechnique(data, id, pets[id], build, () => DEFAULT_TARGET, { attributes: {}, allElement: 0, payment });
      const paid = result.parts.filter(p => p.component.type === 'overload');
      expect(paid).toHaveLength(id === '500039' ? 2 : 1);
      expect(paid.every(p => p.outcomes[0].result.critRate === total['231'] / 10000)).toBe(true);
      if (id === '500118') expect(result.parts.at(-1)!.outcomes[0].result.critRate).toBe(0);
    }
  }
});

it('资源版本相同而培养档案或因子表更新时，不沿用之前的团队增益', () => {
  const id = '500260', profile = data.pets[id];
  const noPulse = { ...profile, pulse: {} };
  const build = { ...defaultPetBuild(profile), potentials: { 7: 1 }, learned: ['533003'] };
  const updated = { ...data, factors: data.factors.map(f => f.id === '533003' ? { ...f, attributes: { 7: 100 } } : f) };
  const rate = (table: PetBuildData, pet = profile) => petTeamBuffs(pets[id], {}, { data: table, profile: pet, build })
    .find(b => b.id === '50026001')!.attributes['7'];
  expect(rate(data)).toBe(900);
  expect(rate(data, noPulse)).toBeCloseTo(90 + (3156 + 1340) * 1157 / 10000);
  expect(rate(updated, noPulse)).toBeCloseTo(90 + (3156 + 100) * 1157 / 10000);
  expect(rate(data)).toBe(900);
});

it('萝冠之息按实际来源暴击率封顶，不把源脉作为团队平加或重复计入', () => {
  const id = '500260', profile = data.pets[id];
  const rate = (rank: number) => petTeamBuffs(pets[id], {}, { data, profile,
    build: { ...defaultPetBuild(profile), potentials: { 7: rank } } }).find(b => b.id === '50026001')!.attributes['7'];
  expect(rate(1)).toBeCloseTo(90 + (3156 + 3375) * 1157 / 10000);
  expect(rate(9)).toBe(900);
});
