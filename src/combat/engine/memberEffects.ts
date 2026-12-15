import type { AxisResult } from '../../logic/axis';
import type { TeamContext } from '../../logic/teamSolve';
import type { EffectOrigin } from '../../logic/stats';
import type { Snapshot } from './timeline';
import { criticalRules } from '../rules/gear';

export type MemberEffects = Map<string, { stacks: number; conditional: boolean }>;

/** 只读结算结果，不能用显示名猜来源。命中过、但轴末已失效的增益也要保留记录。 */
export function memberEffects(ctx: TeamContext, self: readonly EffectOrigin[], axis: AxisResult, main: number, broken: boolean) {
  const result = new Map<number, MemberEffects>();
  function record(source: EffectOrigin & { kind?: string }, conditional = false) {
    if (!source.sourceId || (!broken && (source.kind === 'breakDamage' || source.kind === 'breakNonOverload'))) return;
    const member = source.member ?? main;
    const effects: MemberEffects = result.get(member) ?? new Map();
    result.set(member, effects);
    const prev = effects.get(source.sourceId);
    effects.set(source.sourceId, { stacks: Math.max(prev?.stacks ?? 0, source.stacks ?? 1), conditional: conditional && (prev?.conditional ?? true) });
  }
  // 空轴展示准备结束时的实际快照，不把任意主控技能预演成已释放。
  if (!axis.rows.length || axis.rows.some(row => row.parts?.length)) {
    for (const source of [...ctx.bundles, ...self, ...ctx.modEntries]) record(source);
  }
  if (!axis.rows.length && axis.final) {
    for (const source of [...axis.final.bonuses, ...axis.final.modifiers]) record(source);
  }
  const maple = ctx.support?.maple;
  if (maple && axis.rows.some(row => row.derived === '继承连击' && row.parts?.length)) {
    record({ member: maple.member, sourceId: '19900801' });
  }
  const seen = new Set<Snapshot>();
  for (const row of axis.rows) for (const part of row.parts ?? []) {
    const snapshot = part.snapshot;
    if (seen.has(snapshot)) continue;
    seen.add(snapshot);
    for (const entry of [...snapshot.bonuses, ...snapshot.modifiers]) record(entry, !!criticalRules[entry.sourceId ?? ''] && part.probability < 1);
  }
  return result;
}
