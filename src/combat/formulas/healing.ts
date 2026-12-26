import type { DamageComponent, HealComponent, ParsedSkill } from '../../logic/skills';
import type { SupportStep } from '../optimizer/supportPlan';
import { resolveHeroFormula, type HeroFormulas } from './hero';
import evidence from '../../data/hit-windows.json';

const windows: Record<string, { el: number; levels: number; frames: number[] }> = evidence.healing;
const igniteHits = evidence.contacts['10800101:2'].sequence;
const windowsForIgnite = igniteHits.reduce((sum, [, hits]) => sum + hits, 0);
export const igniteThrusts = igniteHits.reduce((sum, [el, hits]) => sum + (el === 108001185 || el === 108001187 ? hits : 0), 0);

/** 只关联同技能、同等级、同倍率和同基准的治疗。不把 48006601 的 2053 静默改挂到星携。 */
export function compileHealing(skill: ParsedSkill, formulas?: HeroFormulas): HealComponent[] {
  return skill.heal.map(heal => {
    const text = heal.sourceText;
    const interval = Number(/每([\d.]+)秒/.exec(text)?.[1]);
    const duration = Number(/持续([\d.]+)秒/.exec(text)?.[1]);
    const repeated = /治疗全队(至多)?(\d+)次/.exec(text);
    const periodic = interval > 0 && duration >= interval;
    const trigger = periodic ? '周期' : text.includes('拾取后') ? '每次拾取' : text.includes('每击均会治疗') ? '每次命中'
      : skill.id === '10700213' || skill.id === '11200201' ? '每段命中' : '施放';
    const ticks = periodic ? Math.floor(duration / interval) : Number(repeated?.[2] ?? 1);
    const result: HealComponent = { ...heal, ticks, trigger, maximum: !!repeated?.[1], interval: periodic ? interval : undefined };
    const track = formulas && windows[skill.id];
    if (!formulas || !track || !(track.levels & (1 << skill.level))) return result;
    const ref = { skillId: skill.id, elementId: track.el, level: skill.level };
    const rule = resolveHeroFormula(formulas, ref, 0);
    if (rule?.kind !== 'heal' || rule.owner !== 'self' || rule.basis !== heal.basis || rule.ratio !== heal.ratio || track.frames.length !== ticks) {
      throw Error(`治疗来源不符 ${skill.id}:${skill.level}:${track.el}`);
    }
    return { ...result, evidence: { ...rule.evidence, frames: track.frames } };
  });
}

/** 星决与治疗窗逐一对齐。按全中估算，每个命中窗一次，不乘敌人数；同帧先伤害后治疗。 */
export function healsAfterHit(component: DamageComponent, hit: number): boolean {
  if (component.nativeElementId === 107002290) return hit <= windows['10700213'].frames.length;
  if (component.block === '10800101:2') return true;
  if (component.nativeElementId === 112002008 || component.nativeElementId === 112002116) return hit === component.hits;
  return false;
}

/** 施放与逐击分账；米砂离场只有治疗窗，不伪造敌方命中。 */
export function immediateHeals(skill: string, action: string) {
  if (skill === '11200212' && action === '星鸣技') return 1;
  if (skill === '10700222' && action === '星携技') return windows[skill].frames.length;
  return 0;
}

/** 准备期假设已等到第一次周期治疗；不能在主控施放瞬间复用此假设。 */
export function supportHealCount(skill: string, waitForTick = true, extension?: string) {
  if (skill === '10800101' && extension === 'igniteHeavy') return windowsForIgnite;
  if (skill === '11200201' && extension === 'lightHeavy') return 1;
  if (windows[skill]) return windows[skill].frames.length;
  if (skill === '11200212') return 1;
  return waitForTick && (skill === '10800222' || skill === '11200213') ? 1 : 0;
}

/** 只统计角色动作产生的治疗。种子归拾取，灵子治疗归装备，不能冒充星决或星携。 */
export function supportHealing(steps: readonly SupportStep[], waitForTick = true) {
  const counts: Record<string, number> = {};
  for (const { skill, extension } of steps) {
    const n = supportHealCount(skill, waitForTick, extension);
    if (n) counts[skill] = (counts[skill] ?? 0) + n;
  }
  return counts;
}
