import { buildSegments, mergeSegments, type HeroSegmentBundle } from '../logic/heroSegments';
import { compileSummons } from './formulas/summons';
import { selectedSkillLevel, type HeroSkillData } from '../logic/loadout';
import { parseSkill, type DamageComponent, type ParsedSkill } from '../logic/skills';
import { directMarks } from '../logic/team';
import { actionOf, castSequence } from './engine/timeline';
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
      parsed.damage = mergeSegments(parsed, segments, bundle, grade);
    } else {
      const summons = compileSummons(parsed, undefined, grade, new Map());
      parsed.damage = parsed.damage.flatMap(d => summons.get(d.key) ?? [d]);
    }
    return parsed.damage.length || parsed.heal.length ? [parsed] : [];
  });
}

/** 仅在编辑器新增时建议产出，不修写手填数据。子动作不能借用同页其他招式的印记。 */
export function suggestedProduction(skill: ParsedSkill, component: DamageComponent, previous: DamageComponent[]) {
  if (component.mark || component.markParent || component.secondary) return {};
  if (skill.id === '10800213') return component.key === '10800213:1' ? { 冰: 1 } : {};
  if (component.summon && !component.summonCast) return {};
  if (skill.kind === '普攻') {
    if (component.nativeElementId === 108002253 || component.nativeElementId === 108002238) return { 水: 1 };
    return {};
  }
  if (actionOf(component) !== skill.kind || !castSequence([...previous, component])[previous.length].start) return {};
  return directMarks(skill.id, skill.description);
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
