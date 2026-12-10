import type { DamageComponent, ParsedSkill } from './skills';

export interface OutputAction {
  parts: DamageComponent[][];
  weight: number;
}

/** 每类动作的权重相同；同类有多种动作时平分，不按解析出的行数加权。 */
export function buildOutputActions(skills: ParsedSkill[]): OutputAction[] {
  const buckets = new Map<string, DamageComponent[][]>();
  for (const skill of skills) {
    const byCategory = new Map<string, DamageComponent[]>();
    for (const d of skill.damage) {
      // 描述明确为移动派生／持续自动攻击的段，不与普通连段假设同时命中。
      if (skill.id === '10700101' && d.category === '普攻' && (d.name === '派生攻击' || d.name === '露米')) continue;
      const list = byCategory.get(d.category) ?? [];
      list.push(d);
      byCategory.set(d.category, list);
    }
    for (const [category, parts] of byCategory) {
      const list = buckets.get(category) ?? [];
      list.push(parts);
      buckets.set(category, list);
    }
  }
  return [...buckets.values()].flatMap(actions => actions.map(action => {
    const parts: DamageComponent[][] = [];
    const alternatives = new Map<string, DamageComponent[]>();
    for (const d of action) {
      if (!d.requiredMarks || !/印记\s*或\s*(?:至多)?\s*\d+\s*枚/.test(d.sourceText)) { parts.push([d]); continue; }
      const group = alternatives.get(d.sourceText);
      if (group) group.push(d);
      else { const group = [d]; alternatives.set(d.sourceText, group); parts.push(group); }
    }
    return { parts, weight: 1 / (buckets.size * actions.length) };
  }));
}

/** 只用现有供给估算该段可触发程度；不声称模拟多次施放或抢印记。 */
export function markCoverage(need: Record<string, number> | undefined, available: Record<string, number>): number {
  let result = 1;
  for (const [element, count] of Object.entries(need ?? {})) {
    if (count > 0) result = Math.min(result, (available[element] ?? 0) / count);
  }
  return result;
}
