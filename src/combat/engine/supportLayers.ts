import type { LayerInput } from '../../logic/layers';
import type { PlannedCast } from '../../logic/team';
import { supportHealing } from '../formulas/healing';
import type { SupportPayment, SupportStep } from '../optimizer/supportPlan';
import { supportShield } from '../rules/katalu';
import { pickupFacts } from '../rules/preparation';

/** 只从本人的已执行步骤构建条件。星携入场不是召唤，生成不是拾取，技能存在不是实际施放。 */
export function supportLayers(hero: string, grade: number, casts: readonly PlannedCast[], steps: readonly SupportStep[],
  payments: readonly SupportPayment[], waitForHeal?: boolean): LayerInput {
  const castsByKind: Record<string, number> = {}, spentElements: Record<string, number> = {};
  let count = 0, chase = 0, shield = false, summon = false;
  let marksGained = 0, marksBeforeUltimate = 0, marksSpent = 0;
  let carryPhase: PlannedCast['phase'];
  const reasons: string[] = [];
  for (const cast of casts) {
    castsByKind[cast.kind] = (castsByKind[cast.kind] ?? 0) + cast.times;
    count += cast.times;
    reasons.push(`${cast.kind}「${cast.title}」×${cast.times}`);
    if (cast.kind === '星携技') {
      carryPhase = cast.phase;
      if (cast.id === '11100121') chase++;
    }
    if (cast.id === '10101412' || cast.id === '10101413' || cast.id === '10800212' || cast.id === '10800213' || cast.id === '10800222') summon = true;
  }
  for (const step of steps) {
    if (step.skill === `${hero}13` && !step.extension) marksBeforeUltimate = marksGained;
    if (step.chase) {
      count++;
      chase++;
      castsByKind.追击 = (castsByKind.追击 ?? 0) + 1;
    }
    if (step.guard) {
      count++;
      castsByKind[step.guard] = (castsByKind[step.guard] ?? 0) + 1;
      reasons.push(`${step.guard}×1`);
    }
    if (supportShield(step)) shield = true;
    for (const n of Object.values(step.gained)) marksGained += n;
    for (const n of Object.values(step.later)) marksGained += n;
    if (step.derived) for (const n of Object.values(step.derived.gained)) marksGained += n;
  }
  if (castsByKind.追击) reasons.push(`追击×${castsByKind.追击}`);
  if (hero === '111001' && grade >= 2 && chase) shield = true;
  for (const { element, count } of payments) {
    spentElements[element] = (spentElements[element] ?? 0) + count;
    marksSpent += count;
  }
  const { picked, energy, heals } = pickupFacts(steps), pickupItems = Object.keys(picked);
  const skillHeals = supportHealing(steps, waitForHeal);
  return { casts: count, castsByKind, castReason: reasons.join('、'), carryPhase, chase, marksBeforeUltimate,
    marksGained, marksSpent, spentElements, skillHeals, ultimateHeal: !!skillHeals[`${hero}13`],
    pickups: picked, pickupEnergy: energy, pickupHeals: heals,
    kit: { shield, summon, chase, pickup: !!pickupItems.length, pickupItems, heal: heals > 0 || Object.keys(skillHeals).length > 0 } };
}
