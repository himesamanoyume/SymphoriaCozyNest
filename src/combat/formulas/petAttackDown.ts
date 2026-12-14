import { resolveAmount } from '../../logic/effects';
import { petSkillEffects } from '../../logic/petEffects';
import type { PetSkill } from '../../logic/team';
import { techniqueParts } from '../rules/petHits';

/** 只估算一次特技命中后的目标攻击力变化。没有敌方攻击时间线，不折成减伤、减防或输出分数。 */
export function petAttackDown(skill: PetSkill, sourceBase: Record<string, number>) {
  const source = petSkillEffects.get(skill.id);
  const effect = source?.effects.find(e => e.kind === 'attackReduction');
  if (!source || effect?.kind !== 'attackReduction' || effect.target.scope !== 'enemy') return;
  const spike = effect.trigger === 'iceSpike';
  if (!techniqueParts(skill).some(p => p.hits > 0 && (!spike || p.sourceText.includes('赋予敌方「蓝结晶」')))) return;
  const percent = resolveAmount(effect.amount, { sourceBase, sourceTotal: {} });
  if (percent == null) return;
  return { label: source.label, percent, seconds: effect.duration, spike };
}

export function attackDownText(skill: PetSkill, sourceBase: Record<string, number>) {
  const result = petAttackDown(skill, sourceBase);
  if (!result) return '';
  const basis = result.spike ? `冰刺命中后，按本奇波基础攻击力 ${sourceBase['1'].toFixed(2)} 估算` : '按特技命中一次估算';
  return `\n${basis}：敌方攻击力降低 ${Number(result.percent.toFixed(2))}%，持续 ${result.seconds} 秒。此效果不降低敌方防御力，不计入输出伤害。`;
}
