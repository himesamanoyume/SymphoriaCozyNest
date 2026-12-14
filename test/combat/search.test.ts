import { expect, it } from 'vitest';
import { axisWeights, factorVariants, supportSets } from '../../src/combat/optimizer/gearSearch';
import { recommendPetBuild } from '../../src/logic/petRecommend';
import { selectedFactors, type PetBuildData } from '../../src/logic/petBuild';
import { data, entries, read } from './fixtures/data';
import { original } from './fixtures/symphoria';

it('初排按全轴倍率和目标人数加权，旧轴木印记不能继续按风伤算', () => {
  const weights = axisWeights(entries(original));
  expect(weights.reduce((sum, r) => sum + r.weight, 0)).toBeCloseTo(1);
  expect(weights[36].parts[0][0].element).toBe('木');
  expect(weights[12].weight / weights[0].weight).toBeCloseTo(25);
});
it('辅助套装包含治疗和超限套装，所有候选均有完整的四个部位', () => {
  const sets = supportSets(data);
  expect(sets.map(s => s[0].set!.id)).toEqual(expect.arrayContaining(['11', '12', '15']));
  for (const set of sets) {
    expect(set.map(e => e.slot)).toEqual([2, 3, 4, 5]);
    expect(new Set(set.map(e => e.set!.id)).size).toBe(1);
  }
});
it('闪光和先天因子复搜不改变已学习槽数，不引入未解析因子', () => {
  const builds: PetBuildData = read('pet-builds');
  const id = '500209', profile = builds.pets[id];
  const current = recommendPetBuild(builds, profile, read('pet-skills')[id], entries(original)[0].component, { isPartner: true });
  const variants = factorVariants(builds, id, current);
  expect(variants.length).toBeGreaterThan(0);
  for (const build of variants) {
    expect(build.learned).toEqual(current.learned);
    const factors = selectedFactors(builds, profile, build);
    expect(factors).toHaveLength(selectedFactors(builds, profile, current).length);
    expect(factors.some(f => f.unresolved)).toBe(false);
  }
});
