import type { PetProfile } from '../../logic/petBuild';
import type { PetSkill } from '../../logic/team';
import type { DamageComponent } from '../../logic/skills';
import type { Quantities } from '../engine/resources';
import { markExtras } from './markExtras';
import { markRatio } from './marks';
import { petProgram } from './petProgram';

export interface PetPayment {
  skill: string;
  element: string;
  count: number;
  criticalBonus?: number;
  control?: 'bind' | 'shock';
}

/** 主控奇波最后施放的可选方案：只允许消费奇波阶段已经产出的印记。默认不为非计分控制效果花费。 */
export function petPayment(skill: PetSkill | undefined, profile: PetProfile | undefined, inventory: Quantities, allowControl = false): PetPayment | undefined {
  if (!skill || !profile) return;
  const level = skill.descriptions[0]?.length;
  const mark = profile.marks.find(m => m.action === '消耗' && m.skillId === skill.id && m.levels.includes(level));
  if (!mark || mark.count !== 1 || !(inventory[mark.element] >= mark.count)) return;
  const spend = petProgram(skill)?.spend;
  if (!spend || spend.count !== mark.count || spend.element !== mark.element) return;
  if (spend.kind === 'critical') return { skill: skill.id, element: spend.element, count: 1, criticalBonus: spend.criticalBonus };
  if (allowControl && (spend.kind === 'bind' || spend.kind === 'shock')) {
    return { skill: skill.id, element: spend.element, count: 1, control: spend.kind };
  }
  if (spend.kind === 'overload') return { skill: skill.id, element: spend.element, count: 1 };
}

/** 按奇波自身攻击和超限面板估算；完整火灼烧与光真伤各自只附加一次。 */
export function petMarkDamage(payment: PetPayment): DamageComponent[] {
  if (payment.criticalBonus || payment.control) return [];
  const { skill, element } = payment;
  const name = `特技 · ${element}印记超限`;
  const component: DamageComponent = { key: `${skill}:paid:${element}`, name, label: name, category: '奇波特技',
    type: 'overload', ratio: markRatio(element), element, hits: 1, canCrit: true, secondary: true, basis: 'ATK', sourceText: '主控奇波实付1枚印记，按奇波自身面板估算。' };
  const parts = [component];
  for (const { hits, type, ratio, canCrit } of markExtras(skill, element, payment.count)) {
    const label = element === '火' ? '特技 · 火印记灼烧' : '特技 · 光印记真伤';
    parts.push({ ...component, key: `${component.key}:extra`, name: label, label, hits, type, ratio, canCrit });
  }
  return parts;
}
