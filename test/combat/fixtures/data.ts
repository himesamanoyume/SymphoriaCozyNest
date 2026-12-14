import { readFileSync } from 'node:fs';
import { normalizeHeroRoster, normalizeHeroSkills } from '../../../src/logic/loadout';
import type { HeroSegmentBundle } from '../../../src/logic/heroSegments';
import type { AxisEntry, AxisShare } from '../../../src/logic/axis';
import { compileSkills, resolveAxis } from '../../../src/combat/axisCompiler';

export const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
export const data = normalizeHeroRoster(read('loadout'));
export const heroes = normalizeHeroSkills(read('hero-skills'));
export const bundle: HeroSegmentBundle = {
  local: read('hero-damage-local'), tree: read('hero-skill-tree'),
  names: read('hero-element-names'), attrs: read('hero-element-attrs'), formulas: read('hero-formulas'),
};

export function entries(axis: AxisShare, grade = 0): AxisEntry[] {
  const skills = compileSkills(axis.heroId, heroes[axis.heroId], axis.skillLevels, bundle, grade);
  const { axisEntries, unresolvedAxis } = resolveAxis(axis.segments, skills);
  if (unresolvedAxis.length) throw Error(`找不到组件 ${unresolvedAxis[0].componentKey}`);
  return axisEntries;
}
