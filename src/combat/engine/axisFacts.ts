import { prepareAxis, type AxisEntry, type AxisResult } from '../../logic/axis';
import type { LayerInput } from '../../logic/layers';
import { scanKit } from '../../logic/conditions';
import { actionOf, castSequence, isChase } from './timeline';

import type { SeedReceipt } from '../rules/seeds';
import type { WillSource } from '../rules/will';
import { applyInheritedCombo, type MapleSource } from '../rules/maple';
import type { SupportPlan } from '../optimizer/supportPlan';

/** 准备阶段只有这些状态会改变主控动作和资源。三处复用同一个键，避免预选误剪或展示串队。 */
export function ledgerKey(heroId: string, { opening, lastMark, will, maple, coffin }: SupportPlan) {
  return (heroId === '199001' ? `${lastMark ?? ''}:` : '') + (will ? `will:${will.member}:${will.grade}:` : '')
    + (maple ? 'maple:' : '') + (coffin ? `coffin:${coffin.member}:${coffin.grade}:${coffin.stage}:${!!coffin.leaveHit}:` : '') + JSON.stringify(opening);
}

export function ledgerForPlan(axis: AxisEntry[], heroId: string, grade: number, plan: SupportPlan, mode: 'actual' | 'funded' = 'actual') {
  return mainLedger(axis, plan.opening, heroId, grade, plan.lastMark, plan.will, plan.maple, mode, plan.coffin);
}

/** 预选与最终结算共用开场库存、继承状态和同一套派生规则。 */
export function mainLedger(axis: AxisEntry[], opening: Record<string, number>, heroId: string, grade: number, lastMark?: string, will?: WillSource, maple?: MapleSource, mode: 'actual' | 'funded' = 'actual', coffin?: SupportPlan['coffin']) {
  const axisSources = heroId === '107001' ? [{ id: '10700161', level: grade, text: '', label: '' }] : [];
  const plan = prepareAxis(axis, opening, { axisSources, axisActor: { heroId, grade } }, lastMark, will, mode, coffin);
  return maple && heroId !== '199008' ? applyInheritedCombo(plan) : plan;
}

export function withReceipts(facts: LayerInput, result: Pick<AxisResult, 'paid' | 'gained'> & {
  rows?: { component: AxisEntry['component']; skipped?: string; derived?: string; blocked?: string; seed?: SeedReceipt; impacts?: AxisResult['rows'][number]['impacts'] }[];
}): LayerInput {
  const count = (dict: Record<string, number>) => Object.values(dict).reduce((n, x) => n + x, 0);
  if (result.rows?.some(row => row.blocked || row.derived === '普攻自动追击')) {
    const valid = result.rows.filter(row => !row.skipped && (!row.derived || row.derived === '普攻自动追击'));
    facts = { ...axisFacts(valid), eventAxis: true, timedAxis: facts.timedAxis, healthEvents: facts.healthEvents, shieldEvents: facts.shieldEvents };
  }
  if (result.rows?.some(row => row.seed)) {
    const pickups: Record<string, number> = {};
    let pickupEnergy = 0, pickupHeals = 0;
    for (const { seed, skipped } of result.rows) if (seed && !skipped) {
      pickups[seed.item] = (pickups[seed.item] ?? 0) + seed.picked;
      pickupEnergy += seed.energy;
      pickupHeals += seed.heals;
    }
    facts = { ...facts, pickups, pickupEnergy, pickupHeals,
      kit: facts.kit && { ...facts.kit, pickup: true, pickupItems: Object.keys(pickups), heal: !!pickupHeals || facts.kit.heal } };
  }
  let party = 0;
  for (const row of result.rows ?? []) if (row.impacts) for (const impact of row.impacts) party += count(impact.receipt?.gained ?? {});
  return { ...facts, marksSpent: count(result.paid), marksGained: count(result.gained) - party, spentElements: result.paid };
}

/** 供尚未完全迁移的效果读取同一份动作事实。不能用技能目录的 kind 推算施放次数。 */
export function axisFacts(entries: readonly Pick<AxisEntry, 'component' | 'delayMs' | 'beforeAction'>[]): LayerInput {
  if (!entries.length) return {};
  const components = entries.map(entry => entry.component);
  const sequence = castSequence(components);
  const castsByKind: Record<string, number> = {};
  const texts: string[] = [];
  let hits = 0, chase = 0;
  for (const [index, entry] of entries.entries()) {
    const { component } = entry;
    const action = sequence[index];
    if (action.start) {
      const kind = actionOf(component);
      castsByKind[kind] = (castsByKind[kind] ?? 0) + 1;
      texts.push(component.sourceText);
      if (isChase(component)) chase++;
    }
    if (!component.reference && !component.inactiveVariant && !action.summon && !component.mark && !component.markParent) hits += component.hits;
  }
  // 编辑行只有请求；实际到账、消费和溢出由各候选的 prepareAxis 提供。
  return {
    ...(entries.some(e => e.beforeAction?.hp) && { healthEvents: true }),
    ...(entries.some(e => e.beforeAction?.shieldLost) && { shieldEvents: true }),
    eventAxis: true, timedAxis: entries.some(e => e.delayMs !== undefined), casts: texts.length, castsByKind, hits, chase,
    kit: { ...scanKit(texts), chase }, marksGained: 0, marksSpent: 0,
    castReason: Object.entries(castsByKind).map(([kind, count]) => `${kind}×${count}`).join('、'),
  };
}
