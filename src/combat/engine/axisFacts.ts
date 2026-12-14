import type { AxisEntry } from '../../logic/axis';
import type { LayerInput } from '../../logic/layers';
import { scanKit } from '../../logic/conditions';
import { castSequence } from './timeline';

/** 供尚未完全迁移的效果读取同一份动作事实。不能用技能目录的 kind 推算施放次数。 */
export function axisFacts(entries: readonly AxisEntry[]): LayerInput {
  if (!entries.length) return {};
  const components = entries.map(entry => entry.component);
  const sequence = castSequence(components);
  const castsByKind: Record<string, number> = {};
  const texts: string[] = [];
  let hits = 0, gained = 0, spent = 0, chase = 0;
  for (const [index, entry] of entries.entries()) {
    const { component } = entry;
    const action = sequence[index];
    if (action.start) {
      castsByKind[component.category] = (castsByKind[component.category] ?? 0) + 1;
      texts.push(component.sourceText);
      if (component.nativeAction === '追击' || component.name === '追击') chase++;
    }
    if (!action.summon && !component.mark && !component.markParent) hits += component.hits;
    for (const n of Object.values(entry.produce)) gained += n;
    for (const n of Object.values(entry.consume)) spent += n;
  }
  return {
    eventAxis: true, casts: texts.length, castsByKind, hits, chase,
    kit: { ...scanKit(texts), chase }, marksGained: gained, marksSpent: spent,
    castReason: Object.entries(castsByKind).map(([kind, count]) => `${kind}×${count}`).join('、'),
  };
}
