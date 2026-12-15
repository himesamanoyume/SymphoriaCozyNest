import { prepareAxis, type AxisEntry, type AxisResult } from '../../logic/axis';
import type { LayerInput } from '../../logic/layers';
import { actionOf, castSequence, isChase } from './casts';
import { healsAfterHit, immediateHeals } from '../formulas/healing';
import { skillShield } from '../rules/katalu';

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
  if (result.rows?.some(row => row.blocked || row.derived === '普攻自动追击' || row.derived === '露米响应' || row.derived === '木棺周期')) {
    const valid = result.rows.filter(row => !row.skipped && (!row.derived || row.derived === '普攻自动追击'
      || row.derived === '露米响应' || row.derived === '木棺周期'));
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

/** 读取实际动作及对应的治疗和护盾事件；同一页的其他条款不构成已施放事实。 */
export function axisFacts(entries: readonly Pick<AxisEntry, 'component' | 'delayMs' | 'beforeAction'>[]): LayerInput {
  if (!entries.length) return {};
  const components = entries.map(entry => entry.component);
  const sequence = castSequence(components);
  const castsByKind: Record<string, number> = {};
  let hits = 0, chase = 0, casts = 0;
  let heal = false, shield = false, summon = false;
  for (const [index, entry] of entries.entries()) {
    const { component } = entry;
    const action = sequence[index];
    if (action.start) {
      const kind = actionOf(component);
      castsByKind[kind] = (castsByKind[kind] ?? 0) + 1;
      casts++;
      if (isChase(component)) chase++;
      if (immediateHeals(component.key.split(':')[0], kind)) heal = true;
    }
    if (component.reference || component.inactiveVariant || component.mark || component.markParent || component.secondary) continue;
    if (action.summon) { summon = true; continue; }
    if (skillShield(component, action.start)) shield = true;
    if (component.hits && healsAfterHit(component, component.hits)) heal = true;
    hits += component.hits;
  }
  // 编辑行只有请求；实际到账、消费和溢出由各候选的 prepareAxis 提供。
  return {
    ...(entries.some(e => e.beforeAction?.hp) && { healthEvents: true }),
    ...(entries.some(e => e.beforeAction?.shieldLost) && { shieldEvents: true }),
    eventAxis: true, timedAxis: entries.some(e => e.delayMs !== undefined), casts, castsByKind, hits, chase,
    kit: { shield, heal, summon, chase, pickup: false, pickupItems: [] }, marksGained: 0, marksSpent: 0,
    castReason: Object.entries(castsByKind).map(([kind, count]) => `${kind}×${count}`).join('、'),
  };
}
