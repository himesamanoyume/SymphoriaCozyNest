import { buildSegments, mergeSegments, type HeroSegmentBundle } from '../logic/heroSegments';
import { selectedSkillLevel, type HeroSkillData } from '../logic/loadout';
import { parseSkill, type ParsedSkill } from '../logic/skills';
import type { AxisSegmentState } from '../logic/axis';

export function compileSkills(heroId: string, hero: HeroSkillData | undefined,
  levels: Readonly<Record<string, number>> | undefined, bundle: HeroSegmentBundle | null, grade: number): ParsedSkill[] {
  if (!hero) return [];
  return hero.skills.flatMap(skill => {
    const rec = selectedSkillLevel(skill, levels);
    if (!rec) return [];
    const parsed = parseSkill(skill, rec.description, rec.level);
    if (bundle) {
      const segments = buildSegments(heroId, skill.id, rec.level, parsed, bundle, hero.name, grade);
      if (segments.length) parsed.damage = mergeSegments(parsed, segments, bundle.attrs);
    }
    return parsed.damage.length || parsed.heal.length ? [parsed] : [];
  });
}

/** 未识别的旧轴键必须保留且阻止部分求解，不能从剩余段生成貌似完整的排名。 */
export function resolveAxis(axis: readonly AxisSegmentState[], skills: readonly ParsedSkill[]) {
  const byKey = new Map(skills.flatMap(skill => skill.damage.map(component =>
    [component.key, { component, skillTitle: skill.title }] as const)));
  for (const entry of [...byKey.values()]) {
    const alias = entry.component.legacyKey;
    if (alias && !byKey.has(alias)) byKey.set(alias, entry);
  }
  const unresolvedAxis: AxisSegmentState[] = [];
  const resolvedAxis = axis.flatMap(segment => {
    const found = byKey.get(segment.componentKey);
    if (found) return [{ ...segment, ...found }];
    unresolvedAxis.push(segment);
    return [];
  });
  const axisEntries = unresolvedAxis.length ? [] : resolvedAxis.map(({ component, hits, consume, produce }) =>
    ({ component, hits: hits ?? 1, consume, produce }));
  return { resolvedAxis, unresolvedAxis, axisEntries };
}
