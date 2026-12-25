import { describe, expect, it } from 'vitest';
import {
  computePetPanel, defaultPetBuild, matchPetPotentialRank, petAxisDisplayAtPotential,
  type PetBuildData,
} from '../src/logic/petBuild';
import { read } from './combat/fixtures/data';

const builds: PetBuildData = read('pet-builds');
const profile = builds.pets['500039'];
const base = defaultPetBuild(profile);

describe('奇波六维数值与潜能联动', () => {
  it('各潜能档位均有对应下限，且忽略该维度手填覆盖', () => {
    expect(petAxisDisplayAtPotential(builds, profile, base, '1', 1)).toBe(1046.11);
    expect(petAxisDisplayAtPotential(builds, profile, base, '1', 9)).toBe(1679.48);
    // 暴击率潜能直接加百分点（面板按万分比整数存），源脉同样计入。
    expect(petAxisDisplayAtPotential(builds, profile, base, '7', 1)).toBe(7447);
    expect(petAxisDisplayAtPotential(builds, profile, base, '7', 9)).toBe(9267);
    const overridden = { ...base, dimensionOverrides: { '1': 1200 } };
    expect(petAxisDisplayAtPotential(builds, profile, overridden, '1', 9)).toBe(1679.48);
    const panel = computePetPanel(builds, profile, overridden);
    expect(panel.total['1']).toBe(1200);
  });

  it('手填数值匹配到不超过该数值的最高潜能档位，低于最低档时落在最低档', () => {
    expect(matchPetPotentialRank(builds, profile, base, '1', 1200)).toBe(3);
    expect(matchPetPotentialRank(builds, profile, base, '1', 1100)).toBe(1);
    expect(matchPetPotentialRank(builds, profile, base, '1', 2000)).toBe(9);
    expect(matchPetPotentialRank(builds, profile, base, '1', 100)).toBe(1);
    expect(matchPetPotentialRank(builds, profile, base, '7', 8000)).toBe(5);
    expect(matchPetPotentialRank(builds, profile, base, '7', 5000)).toBe(1);
  });
});
