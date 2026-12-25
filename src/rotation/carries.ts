import { carryPhase } from '../combat/engine/casts';
import type { DamageComponent, ParsedSkill } from '../logic/skills';
import type { RotationCastPlan } from './casts';
import type { RotationActorBuild, RotationCarryAction, RotationData } from './types';

export interface RotationCarryTiming {
  cooldownMs: number;
  energyCost: number;
}

/** 从角色已编译技能与施放计划中取出入场/离场星携技；无伤害的星携技也保留仅施放动作以触发事件与增益。 */
export function buildRotationCarries(
  actor: RotationActorBuild,
  parsed: readonly ParsedSkill[],
  plans: readonly RotationCastPlan[],
  data: RotationData,
  timingOf: (skillId: string) => RotationCarryTiming,
): RotationCarryAction[] {
  const out: RotationCarryAction[] = [];
  const skills = parsed.filter(skill => skill.kind === '星携技');
  for (const skill of skills) {
    const phase = carryPhase(skill.description);
    if (!phase) continue;
    const plan = plans.find(item => item.actor === actor.index && item.skillId === skill.id && item.kind === '星携技');
    if (plan) {
      const segment = plan.segment.parts?.length || !plan.segment.component.carryPhase
        ? {
            ...plan.segment,
            parts: plan.segment.parts?.map(part => ({
              ...part,
              component: part.component.carryPhase ? part.component : { ...part.component, carryPhase: phase },
            })),
            component: plan.segment.component.carryPhase
              ? plan.segment.component : { ...plan.segment.component, carryPhase: phase },
          }
        : plan.segment;
      out.push({ phase, segment });
      continue;
    }
    const placeholder = skill.damage.find(component => component.castOnly && component.category === '星携技');
    const component: DamageComponent = placeholder
      ? { ...placeholder, carryPhase: phase }
      : {
          key: `${skill.id}:carry`, name: '星携技（仅施放）', label: `星携技 · ${skill.title}`,
          basis: 'ATK', ratio: 0, hits: 0, element: '无', type: 'normal', category: '星携技',
          canCrit: false, castOnly: true, carryPhase: phase,
          sourceText: skill.description.split(/【(?:极限反击|精准防御|完美招架)】/)[0].trim(),
        };
    const timing = timingOf(skill.id);
    const durationMs = Math.max(150, (data.skills[skill.id]?.seconds ?? 1) * 1000);
    out.push({
      phase,
      segment: {
        id: `${actor.index}:${skill.id}:carry`,
        actor: actor.index,
        componentKey: component.key,
        component,
        skillTitle: skill.title,
        kind: '星携技',
        ...(skill.heal.length > 0 ? { heals: true } : {}),
        panel: actor.panel,
        heroLevel: actor.level,
        consume: {},
        produce: {},
        delayMs: 0,
        targets: 1,
        durationMs,
        chainMs: durationMs,
        cooldownMs: timing.cooldownMs,
        hitCooldownMs: timing.cooldownMs,
        energyCost: timing.energyCost,
        energyPool: 'hero',
        skillId: skill.id,
        source: 'hero',
        selfMods: actor.selfMods,
      },
    });
  }
  return out;
}
