import { readFileSync } from 'node:fs';
import { normalizeHeroRoster, normalizeHeroSkills, selectedSkillLevel } from '../../../src/logic/loadout';
import { buildSegments, mergeSegments, type HeroSegmentBundle } from '../../../src/logic/heroSegments';
import { parseSkill } from '../../../src/logic/skills';
import type { AxisEntry, AxisShare } from '../../../src/logic/axis';

export const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
export const data = normalizeHeroRoster(read('loadout'));
export const heroes = normalizeHeroSkills(read('hero-skills'));
export const bundle: HeroSegmentBundle = {
  local: read('hero-damage-local'), tree: read('hero-skill-tree'),
  names: read('hero-element-names'), attrs: read('hero-element-attrs'), formulas: read('hero-formulas'),
};

export function entries(axis: AxisShare): AxisEntry[] {
  const hero = heroes[axis.heroId];
  const components = new Map(hero.skills.flatMap(skill => {
    const rec = selectedSkillLevel(skill, axis.skillLevels)!;
    const parsed = parseSkill(skill, rec.description, rec.level);
    const segments = buildSegments(axis.heroId, skill.id, rec.level, parsed, bundle, hero.name);
    return mergeSegments(parsed, segments, bundle.attrs).map(d => [d.key, d] as const);
  }));
  return axis.segments.map(({ componentKey, hits, consume, produce }) => {
    const component = components.get(componentKey);
    if (!component) throw new Error(`找不到组件 ${componentKey}`);
    return { component, hits, consume, produce };
  });
}
