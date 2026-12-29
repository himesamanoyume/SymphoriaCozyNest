import { expect, it } from 'vitest';
import { DEFAULT_TARGET, type TargetProfile } from '../../src/logic/damage';
import { defaultPetBuild, type PetBuildData } from '../../src/logic/petBuild';
import { evaluatePetTechnique, petOutputPanel, petTechniqueDamage } from '../../src/logic/petOutput';
import { petTeamBuffs, type PetSkillsMap } from '../../src/logic/team';
import { read } from './fixtures/data';

const pets: PetSkillsMap = read('pet-skills'), builds: PetBuildData = read('pet-builds');
function run(id: string, target: Partial<TargetProfile> = {}, shinyFactor: string | null = null) {
  const build = { ...defaultPetBuild(builds.pets[id]), shiny: !!shinyFactor, shinyFactor };
  return evaluatePetTechnique(builds, id, pets[id], build, () => ({ ...DEFAULT_TARGET, ...target }));
}

it('潜行系列轴首未高热，水伤和替换火伤不会同时结算；蒜鸟按原始三次跳砸顺序结算', () => {
  for (const [id, hits] of [['500293', 1], ['500294', 2], ['500295', 2]] as const) {
    const parts = petTechniqueDamage(pets[id]);
    expect(parts.map(p => p.element)).toEqual(Array(hits).fill('水'));
    expect(run(id).parts).toHaveLength(hits);
  }
  expect(petTechniqueDamage(pets['500897']).map(p => [p.hitFrames?.[0],p.hits,p.ratio])).toEqual([[128,1,166.1],[181,1,221.5],[235,1,166.1]]);
});

it('同一施放的两段共用聪慧眼神和闪光因子概率分支，不把概率增益当成必定触发', () => {
  const { parts } = run('500933', {}, '533824');
  expect(parts.map(p=>p.component.nativeElementId)).toEqual([500933000,500933000,500933005,500933005,500933006,...Array(4).fill(500933001)]);
  for (const { outcomes, damage } of parts) {
    const successes=Array.from({length:10000},(_,n)=>n).filter(n=>n>9000).length;
    const pass=Array.from({length:10000},(_,n)=>n).filter(n=>n<=Math.fround(Math.fround(2000/10000)*10000)).length;
    expect(outcomes.map(o=>Math.round(o.probability*1e8))).toEqual([(10000-pass)*(10000-successes),(10000-pass)*successes,pass*(10000-successes),pass*successes]);
    expect(outcomes.map(o => o.labels.length)).toEqual([1, 2, 2, 3]);
    expect(outcomes[2].labels.join('')).toContain('聪慧眼神');
    expect(outcomes[1].result.critMultiplier - outcomes[0].result.critMultiplier).toBeCloseTo(0.3);
    expect(outcomes[1].result.breakdown.strength - outcomes[0].result.breakdown.strength)
      .toBeCloseTo(petOutputPanel(builds, '500933')!.base['229'] * 0.3 / 4000);
    expect(outcomes[2].result.breakdown.generic).toBe(outcomes[0].result.breakdown.generic);
    expect(outcomes[2].result.breakdown.base-outcomes[0].result.breakdown.base).toBeCloseTo(petOutputPanel(builds,'500933')!.base[1]*0.2*outcomes[0].result.component.ratio/100,2);
    const hits=outcomes[0].result.component.hits;
    expect(damage).toBe(hits*Math.round(outcomes.reduce((n,o)=>n+o.probability*(o.result.expected/hits),0)));
    expect(damage).toBeGreaterThan(outcomes[0].result.expected);
    expect(damage).toBeLessThan(outcomes[3].result.expected);
  }
});

it('角斗重锤先按永久面板缩放，再加首领与破架势条件，不能把自身增益发给其他元素搭档', () => {
  const id = '500042';
  const base = petOutputPanel(builds, id)!;
  const normal = run(id).parts[0].outcomes[0].result;
  const expected = base.totals['1'] + base.base['1'] * Math.min(1500, 150 + base.totals['1'] * 5192 / 10000) / 10000;
  expect(normal.breakdown.base).toBeCloseTo(expected * normal.component.ratio / 100, 5);
  const buffs = (element: string) => petTeamBuffs(pets[id], { isPartner: true, elements: [element] }, { data: builds, profile: builds.pets[id] });
  expect(buffs('风').some(b => b.id === '50004202')).toBe(false);
  expect(buffs('地').some(b => b.id === '50004202')).toBe(true);
  expect(run(id, { broken: true, canBreak: false }).total).toBe(run(id).total);
  const both = run(id, { enemyCategory: 'Boss', broken: true }).parts[0].outcomes[0].result;
  expect(both.breakdown.base - normal.breakdown.base).toBeCloseTo(base.base['1'] * 0.25 * normal.component.ratio / 100, 5);
  expect(run(id, { enemyCategory: '精英' }, '533811').total).toBe(run(id).total);
  // 遇强则强不在当前角斗蜥闪光池，即便目标是首领也不能生效。
  expect(run(id, { enemyCategory: 'Boss' }, '533811').total).toBe(run(id, { enemyCategory: 'Boss' }).total);
});

it('辉瞳看目标属性而非克制；獠牙看实际破架势，冰牙暴击先于首击', () => {
  expect(run('500313', { enemyElements: ['火', '暗'] }).total).toBeGreaterThan(run('500313', { enemyElements: ['火'] }).total);
  const id = '500256';
  const first = run(id).parts[0].outcomes[0].result;
  expect(first.critRate).toBeCloseTo((petOutputPanel(builds, id)!.totals['7'] + 250) / 10000);
  expect(run(id, { broken: true }).parts[0].outcomes[0].result.critMultiplier - first.critMultiplier).toBeCloseTo(0.32);
  expect(run(id, { broken: true, canBreak: false }).total).toBe(run(id).total);
  expect(run(id, {}, '533801').total).toBe(run(id).total);
});
