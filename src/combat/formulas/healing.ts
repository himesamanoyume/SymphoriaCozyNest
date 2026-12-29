import type { DamageComponent, HealComponent, ParsedSkill } from '../../logic/skills';
import type { SupportStep } from '../optimizer/supportPlan';
import { resolveHeroFormula, type HeroFormulas } from './hero';
import { igniteGroups } from './hits';
import { healingPulse, vitality } from '../../data/combatRules';

export const misaLeaveHeals = [46, 61, 79, 98] as const;
const healing: Record<string, { el: number; ticks: number }> = {
  '10700213': { el: 107002022, ticks: 5 }, '10700222': { el: 107002240, ticks: misaLeaveHeals.length },
};
/** 同一普攻页还可能包含拾取、派生和跃击，不能把正文里的治疗广播给整页。 */
export function healingCast(skill: string, action: string, d: DamageComponent) {
  return (action === '星决技' && (skill === '10700213' || skill === '11200213')) || (action === '星鸣技' && skill === '11200212')
    || (action === '星携技' && (skill === '10700222' || skill === '10800222'))
    || d.nativeElementId === 112002008 || d.nativeElementId === 112002116 || d.block === '10800101:2';
}
/** 忒拉拉的派生重击和屋嘟娃娃只治疗来源本人。 */
export const selfHealSkills = new Set(['10800101','1900880']);
const windowsForIgnite = igniteGroups.reduce((sum, [, hits]) => sum + hits, 0);
export const igniteThrusts = igniteGroups.slice(0,2).reduce((sum, [, hits]) => sum + hits, 0);

/** 保留战场物的原生等级键。星携召唤关系由行为轨道证明，父技能字段仍指向星鸣。 */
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
    if (formulas && skill.id==='10800222') {
      const rule=resolveHeroFormula(formulas,{skillId:vitality.skill,elementId:vitality.element,level:skill.level},0);
      if (rule?.kind!=='heal' || rule.owner!=='source' || rule.statIndex!==4 || rule.flat!==0 || rule.basis!==heal.basis ||
        rule.ratio!==heal.ratio || ticks!==vitality.frames.length) throw Error(`活力之灵治疗来源不符 Lv${skill.level}`);
      return {...result,ratio:rule.ratio,evidence:rule.evidence};
    }
    const track = healing[skill.id];
    if (!formulas || !track) return result;
    const ref = { skillId: skill.id, elementId: track.el, level: skill.level };
    const rule = resolveHeroFormula(formulas, ref, 0);
    if (rule?.kind !== 'heal' || rule.owner !== 'self' || rule.basis !== heal.basis || rule.ratio !== heal.ratio || track.ticks !== ticks) {
      throw Error(`治疗来源不符 ${skill.id}:${skill.level}:${track.el}`);
    }
    return { ...result, evidence: rule.evidence };
  });
}

/** 按正文上限估算，单击治疗不乘敌人数，先伤害后治疗。 */
export function healsAfterHit(component: DamageComponent, hit: number): boolean {
  if (component.nativeElementId === 107002290) return hit <= healing['10700213'].ticks;
  if (component.block === '10800101:2') return true;
  if (component.nativeElementId === 112002008 || component.nativeElementId === 112002116) return hit === component.hits;
  return false;
}

/** 施放与逐击分账；米砂离场只有治疗窗，不伪造敌方命中。 */
export function immediateHeals(skill: string, action: string) {
  if (skill==='11200213' && action==='星决技' && healingPulse.immediate) return 1;
  if (skill === '11200212' && action === '星鸣技') return 1;
  if (skill === '10700222' && action === '星携技') return healing[skill].ticks;
  return 0;
}

/** 艾妮丝在注入帧立即治疗，活力之灵仍按是否等待首跳处理。 */
export function supportHealCount(skill: string, waitForTick = true, extension?: string) {
  if (skill === '10800101' && extension === 'igniteHeavy') return windowsForIgnite;
  if (skill === '11200201' && extension === 'lightHeavy') return 1;
  if (healing[skill]) return healing[skill].ticks;
  if (skill === '11200212') return 1;
  return skill==='11200213' && healingPulse.immediate || waitForTick && skill==='10800222' ? 1 : 0;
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
